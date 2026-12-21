import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfig } from '../netlify/functions/lib/config.mjs';
import { getModelEntry } from '../netlify/functions/lib/models.mjs';
import {
    generateMove,
    createClientOptions,
    defaultClientFactory,
} from '../netlify/functions/lib/llm.service.mjs';
import { createLogger } from '../netlify/functions/lib/logger.mjs';
import { AppError, ERROR_CODES, toPublicErrorPayload } from '../netlify/functions/lib/errors.mjs';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const LEGAL_MOVES = ['e4', 'd4', 'Nf3', 'c4'];

function makeConfig(overrides = {}) {
    return createConfig(
        (k) => (k === 'GROQ_API_KEY' ? 'secret-groq-key' : undefined),
        overrides
    );
}

function makeMockClient(impl) {
    const calls = [];
    const clientFactory = (provider, apiKey) => {
        calls.push({ kind: 'client', provider, apiKey });
        return {
            chat: {
                completions: {
                    create: async (params, options) => {
                        calls.push({ kind: 'create', params, options });
                        return impl(params, options, calls.filter((c) => c.kind === 'create').length);
                    },
                },
            },
        };
    };
    return { clientFactory, calls };
}

test('generateMove returns validated SAN move with source="llm" and reasoning params', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    const { clientFactory, calls } = makeMockClient(async () => ({
        model: 'openai/gpt-oss-20b',
        choices: [{ message: { content: 'e4' } }],
    }));

    const result = await generateMove({
        fen: START_FEN,
        turnName: 'white',
        moveNumber: 1,
        legalMoves: LEGAL_MOVES,
        modelEntry,
        config: makeConfig(),
        clientFactory,
    });

    assert.equal(result.move, 'e4');
    assert.equal(result.source, 'llm');
    assert.equal(result.attempts, 1);
    assert.equal(result.resolvedModelId, 'openai/gpt-oss-20b');

    const createCall = calls.find((c) => c.kind === 'create');
    assert.equal(createCall.params.max_tokens, 256);
    assert.equal(createCall.params.reasoning_effort, 'low');
});

test('generateMove fails with 503 MODEL_UNAVAILABLE when provider key is missing', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    const emptyConfig = createConfig(() => undefined);

    await assert.rejects(
        () => generateMove({
            fen: START_FEN,
            turnName: 'white',
            moveNumber: 1,
            legalMoves: LEGAL_MOVES,
            modelEntry,
            config: emptyConfig,
        }),
        (err) => err.code === ERROR_CODES.MODEL_UNAVAILABLE && err.status === 503
    );
});

test('generateMove allows at most ONE controlled re-prompt for invalid output (no random fallback)', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');

    // Case 1: invalid on attempt 1, valid on attempt 2
    const retryOk = makeMockClient(async (_params, _opts, n) => ({
        choices: [{ message: { content: n === 1 ? 'Qh9' : 'Nf3' } }],
    }));
    const okResult = await generateMove({
        fen: START_FEN,
        turnName: 'white',
        moveNumber: 1,
        legalMoves: LEGAL_MOVES,
        modelEntry,
        config: makeConfig(),
        clientFactory: retryOk.clientFactory,
    });
    assert.equal(okResult.move, 'Nf3');
    assert.equal(okResult.source, 'llm');
    assert.equal(okResult.attempts, 2);

    // Case 2: invalid on BOTH attempts -> non-2xx 422 INVALID_LLM_MOVE (never random!)
    const retryFail = makeMockClient(async () => ({
        choices: [{ message: { content: 'INVALID_MOVE' } }],
    }));
    await assert.rejects(
        () => generateMove({
            fen: START_FEN,
            turnName: 'white',
            moveNumber: 1,
            legalMoves: LEGAL_MOVES,
            modelEntry,
            config: makeConfig(),
            clientFactory: retryFail.clientFactory,
        }),
        (err) => err.code === ERROR_CODES.INVALID_LLM_MOVE && err.status === 422
    );
    assert.equal(retryFail.calls.filter((c) => c.kind === 'create').length, 2);
});

test('generateMove handles null/empty content with single retry then 422 EMPTY_LLM_RESPONSE', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    const mock = makeMockClient(async () => ({
        choices: [{ message: { content: null } }],
    }));

    await assert.rejects(
        () => generateMove({
            fen: START_FEN,
            turnName: 'white',
            moveNumber: 1,
            legalMoves: LEGAL_MOVES,
            modelEntry,
            config: makeConfig(),
            clientFactory: mock.clientFactory,
        }),
        (err) => err.code === ERROR_CODES.EMPTY_LLM_RESPONSE && err.status === 422
    );
    assert.equal(mock.calls.filter((c) => c.kind === 'create').length, 2);
});

test('generateMove skips re-prompt when remaining deadline budget is below minRetryBudgetMs', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    let clock = 1000;
    const mock = makeMockClient(async () => {
        clock += 20000; // Leaves 5000ms out of 25000ms (< 8000ms minRetryBudgetMs)
        return { choices: [{ message: { content: 'BAD' } }] };
    });

    await assert.rejects(
        () => generateMove({
            fen: START_FEN,
            turnName: 'white',
            moveNumber: 1,
            legalMoves: LEGAL_MOVES,
            modelEntry,
            config: makeConfig({ requestDeadlineMs: 25000, minRetryBudgetMs: 8000 }),
            clientFactory: mock.clientFactory,
            now: () => clock,
        }),
        (err) => err.code === ERROR_CODES.INVALID_LLM_MOVE && err.details?.attempts === 1
    );
    assert.equal(mock.calls.filter((c) => c.kind === 'create').length, 1);
});

test('generateMove throws 504 REQUEST_DEADLINE_EXCEEDED if deadline already expired', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    let clock = 1000;
    const mock = makeMockClient(async () => ({ choices: [{ message: { content: 'e4' } }] }));

    await assert.rejects(
        () => generateMove({
            fen: START_FEN,
            turnName: 'white',
            moveNumber: 1,
            legalMoves: LEGAL_MOVES,
            modelEntry,
            config: makeConfig({ requestDeadlineMs: 1000 }),
            clientFactory: mock.clientFactory,
            now: () => {
                const v = clock;
                clock += 2000;
                return v;
            },
        }),
        (err) => err.code === ERROR_CODES.REQUEST_DEADLINE_EXCEEDED && err.status === 504
    );
    assert.equal(mock.calls.filter((c) => c.kind === 'create').length, 0);
});

test('createClientOptions and defaultClientFactory enforce baseURL, maxRetries=0, and bounded timeout', () => {
    const config = createConfig(() => undefined, {
        requestDeadlineMs: 15000,
        attemptTimeoutMs: 12000,
    });

    const groqOpts = createClientOptions('groq', 'mock-groq-key', config);
    assert.equal(groqOpts.baseURL, 'https://api.groq.com/openai/v1');
    assert.equal(groqOpts.apiKey, 'mock-groq-key');
    assert.equal(groqOpts.maxRetries, 0);
    assert.equal(groqOpts.timeout, 12000);

    const orOpts = createClientOptions('openrouter', 'mock-or-key', config);
    assert.equal(orOpts.baseURL, 'https://openrouter.ai/api/v1');
    assert.equal(orOpts.apiKey, 'mock-or-key');
    assert.equal(orOpts.maxRetries, 0);
    assert.equal(orOpts.timeout, 12000);

    const openaiOpts = createClientOptions('openai', 'mock-oai-key', config);
    assert.equal('baseURL' in openaiOpts, false);
    assert.equal(openaiOpts.maxRetries, 0);
    assert.equal(openaiOpts.timeout, 12000);

    // Ensure timeout is clamped to requestDeadlineMs even when raw config exceeds it
    const tightOpts = createClientOptions('groq', 'mock-groq-key', {
        timings: { requestDeadlineMs: 5000, attemptTimeoutMs: 20000 },
    });
    assert.equal(tightOpts.timeout, 5000);

    // Reject unknown and prototype provider names
    for (const bad of ['unknown', 'toString', 'constructor', '__proto__']) {
        assert.throws(
            () => createClientOptions(bad, 'mock-key', config),
            (err) => err.code === ERROR_CODES.MODEL_UNAVAILABLE && err.status === 503
        );
    }

    // Smoke-construct real SDK instance without making any network call
    const sdkClient = defaultClientFactory('groq', 'mock-groq-key', config);
    assert.equal(sdkClient.maxRetries, 0);
    assert.equal(sdkClient.timeout, 12000);
    assert.equal(sdkClient.baseURL, 'https://api.groq.com/openai/v1');
});

test('generateMove maps provider errors accurately and NEVER retries or falls back', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    const cases = [
        { err: Object.assign(new Error('Invalid secret-groq-key'), { status: 401 }), code: ERROR_CODES.PROVIDER_AUTH_ERROR, status: 502 },
        { err: Object.assign(new Error('Forbidden'), { status: 403 }), code: ERROR_CODES.PROVIDER_AUTH_ERROR, status: 502 },
        { err: Object.assign(new Error('Model shut down'), { status: 404 }), code: ERROR_CODES.PROVIDER_MODEL_NOT_FOUND, status: 502 },
        { err: Object.assign(new Error('Gone'), { status: 410 }), code: ERROR_CODES.PROVIDER_MODEL_NOT_FOUND, status: 502 },
        { err: Object.assign(new Error('Insufficient quota'), { status: 429 }), code: ERROR_CODES.PROVIDER_RATE_LIMIT, status: 429 },
        { err: Object.assign(new Error('Rate limited'), { status: 429 }), code: ERROR_CODES.PROVIDER_RATE_LIMIT, status: 429 },
        { err: Object.assign(new Error('ECONNRESET'), { name: 'APIConnectionError' }), code: ERROR_CODES.PROVIDER_ERROR, status: 502 },
        { err: Object.assign(new Error('Server down'), { status: 500 }), code: ERROR_CODES.PROVIDER_ERROR, status: 502 },
    ];

    for (const c of cases) {
        const mock = makeMockClient(async () => { throw c.err; });
        await assert.rejects(
            () => generateMove({
                fen: START_FEN,
                turnName: 'white',
                moveNumber: 1,
                legalMoves: LEGAL_MOVES,
                modelEntry,
                config: makeConfig(),
                clientFactory: mock.clientFactory,
            }),
            (err) => {
                assert.equal(err.code, c.code);
                assert.equal(err.status, c.status);
                const payload = toPublicErrorPayload(err);
                assert.equal(payload.body.success, false);
                assert.ok(!JSON.stringify(payload).includes('secret-groq-key'));
                return true;
            }
        );
        assert.equal(mock.calls.filter((x) => x.kind === 'create').length, 1);
    }
});

test('generateMove passes AbortSignal & bounded timeout and recovers from empty attempt 1', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    const mock = makeMockClient(async (_params, options, attempt) => {
        assert.ok(options.signal instanceof AbortSignal);
        assert.equal(options.timeout, attempt === 1 ? 12000 : 10000);
        return { choices: [{ message: { content: attempt === 1 ? '' : 'd4' } }] };
    });

    const result = await generateMove({
        fen: START_FEN,
        turnName: 'white',
        moveNumber: 1,
        legalMoves: LEGAL_MOVES,
        modelEntry,
        config: makeConfig(),
        clientFactory: mock.clientFactory,
    });
    assert.equal(result.move, 'd4');
    assert.equal(result.source, 'llm');
    assert.equal(result.attempts, 2);
});

test('generateMove enforces per-attempt timeout with 504 PROVIDER_TIMEOUT', async () => {
    const modelEntry = getModelEntry('gpt-oss-20b');
    const mock = makeMockClient(async (_params, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
        });
    }));

    await assert.rejects(
        () => generateMove({
            fen: START_FEN,
            turnName: 'white',
            moveNumber: 1,
            legalMoves: LEGAL_MOVES,
            modelEntry,
            config: makeConfig({ attemptTimeoutMs: 25, requestDeadlineMs: 200 }),
            clientFactory: mock.clientFactory,
        }),
        (err) => err.code === ERROR_CODES.PROVIDER_TIMEOUT && err.status === 504 && err.retryable === true
    );
});

test('toPublicErrorPayload sanitizes unexpected errors and logger emits structured JSON', () => {
    const unknown = toPublicErrorPayload(new Error('leaky internal db password'));
    assert.equal(unknown.status, 500);
    assert.equal(unknown.body.error.code, ERROR_CODES.INTERNAL_ERROR);
    assert.ok(!JSON.stringify(unknown).includes('leaky internal'));

    const appErr = toPublicErrorPayload(new AppError(ERROR_CODES.INVALID_FEN, 'Bad FEN'));
    assert.equal(appErr.status, 400);
    assert.equal(appErr.body.error.code, ERROR_CODES.INVALID_FEN);

    const lines = [];
    const logger = createLogger({
        sink: {
            log: (l) => lines.push(l),
            warn: (l) => lines.push(l),
            error: (l) => lines.push(l),
        },
    });
    logger.info('test_event', { move: 'e4' });
    logger.warn('test_warn', { attempts: 1 });
    logger.error('test_err', { code: 'TIMEOUT' });
    assert.equal(lines.length, 3);
    assert.equal(JSON.parse(lines[0]).move, 'e4');
});
