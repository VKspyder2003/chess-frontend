import test from 'node:test';
import assert from 'node:assert/strict';
import { createMoveHandler, config as moveConfig } from '../netlify/functions/move.mjs';
import { createModelsHandler, config as modelsConfig } from '../netlify/functions/models.mjs';
import { createHealthHandler, config as healthConfig } from '../netlify/functions/health.mjs';
import { createModelRegistry } from '../netlify/functions/lib/models.mjs';
import { ERROR_CODES } from '../netlify/functions/lib/errors.mjs';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STALEMATE_FEN = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
const SECRET_KEY = 'gsk_super_secret_test_value_never_expose';

const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

const verifiedRegistry = createModelRegistry([
    {
        key: 'verified-test-model',
        provider: 'groq',
        id: 'vendor/verified-model',
        label: 'Verified Test Model',
        status: 'verified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    },
]);

function assertSecurityHeaders(res) {
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
}

function makeMoveReq(body, { method = 'POST', headers = {} } = {}) {
    return new Request('http://localhost:8888/api/move', {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
}

function makeMockFactory(impl) {
    let calls = 0;
    const clientFactory = () => ({
        chat: {
            completions: {
                create: async (params, options) => {
                    calls += 1;
                    return impl(params, options, calls);
                },
            },
        },
    });
    return { clientFactory, getCalls: () => calls };
}

test('Function route and rate-limit configs are properly declared', () => {
    assert.equal(moveConfig.path, '/api/move');
    assert.equal(moveConfig.rateLimit.action, 'rate_limit');
    assert.equal(moveConfig.rateLimit.windowSize, 60);
    assert.equal(moveConfig.rateLimit.windowLimit, 30);
    assert.deepEqual(moveConfig.rateLimit.aggregateBy, ['ip']);
    assert.equal(modelsConfig.path, '/api/models');
    assert.equal(healthConfig.path, '/api/health');
});

test('GET /api/health returns lightweight runtime status with zero secret leaks', async () => {
    const handler = createHealthHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        logger: silentLogger,
        now: () => new Date('2026-12-21T12:00:00.000Z'),
    });

    const res = await handler(new Request('http://localhost:8888/api/health', { method: 'GET' }));
    assert.equal(res.status, 200);
    assertSecurityHeaders(res);

    const text = await res.text();
    assert.ok(!text.includes(SECRET_KEY));
    const body = JSON.parse(text);
    assert.deepEqual(body, {
        status: 'ok',
        service: 'ai-chess-arena-api',
        timestamp: '2026-12-21T12:00:00.000Z',
        providersConfigured: { openai: false, groq: true, openrouter: false },
        publicModelCount: 0,
    });

    // Reject non-GET with 405
    const badRes = await handler(new Request('http://localhost:8888/api/health', { method: 'POST' }));
    assert.equal(badRes.status, 405);
    assert.equal(badRes.headers.get('allow'), 'GET');
    assertSecurityHeaders(badRes);
});

test('GET /api/models honestly returns empty list when no models are verified, distinguishing credentials from availability', async () => {
    const handler = createModelsHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        logger: silentLogger,
    });

    const res = await handler(new Request('http://localhost:8888/api/models', { method: 'GET' }));
    assert.equal(res.status, 200);
    assertSecurityHeaders(res);

    const text = await res.text();
    assert.ok(!text.includes(SECRET_KEY));
    const body = JSON.parse(text);
    assert.deepEqual(body.models, []);
    assert.equal(body.providers.groq.credentialsConfigured, true);
    assert.equal(body.providers.openrouter.credentialsConfigured, false);
    assert.equal(body.providers.openai.credentialsConfigured, false);

    // Verified model appears cleanly with resolved metadata
    const verifiedHandler = createModelsHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        registry: verifiedRegistry,
        logger: silentLogger,
    });
    const vRes = await verifiedHandler(new Request('http://localhost:8888/api/models', { method: 'GET' }));
    const vBody = await vRes.json();
    assert.equal(vBody.models.length, 1);
    assert.equal(vBody.models[0].value, 'verified-test-model');
    assert.equal(vBody.models[0].available, true);
});

test('POST /api/move succeeds with validated move, resolvedModelId, and source="llm"', async () => {
    const mock = makeMockFactory(async () => ({
        model: 'vendor/verified-model-2026',
        choices: [{ message: { content: 'e4' } }],
    }));

    const handler = createMoveHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        registry: verifiedRegistry,
        clientFactory: mock.clientFactory,
        logger: silentLogger,
    });

    const res = await handler(makeMoveReq({ fen: START_FEN, turn: 'w', model: 'verified-test-model' }));
    assert.equal(res.status, 200);
    assertSecurityHeaders(res);

    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.move, 'e4');
    assert.equal(body.source, 'llm');
    assert.equal(body.gameOver, false);
    assert.equal(body.winner, null);
    assert.equal(body.reason, null);
    assert.equal(body.attempts, 1);
    assert.equal(body.model, 'verified-test-model');
    assert.equal(body.resolvedModelId, 'vendor/verified-model-2026');
    assert.equal(mock.getCalls(), 1);
});

test('POST /api/move handles terminal stalemate pre-move without calling LLM', async () => {
    const mock = makeMockFactory(async () => { throw new Error('Should not be called'); });
    const handler = createMoveHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        registry: verifiedRegistry,
        clientFactory: mock.clientFactory,
        logger: silentLogger,
    });

    const res = await handler(makeMoveReq({ fen: STALEMATE_FEN, turn: 'b', model: 'verified-test-model' }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.gameOver, true);
    assert.equal(body.winner, null);
    assert.equal(body.reason, 'stalemate');
    assert.equal(body.move, null);
    assert.equal(body.source, 'game_state');
    assert.equal(mock.getCalls(), 0);
});

test('POST /api/move rejects wrong method, malformed JSON, oversized body, invalid inputs, disabled & unknown models', async () => {
    const mock = makeMockFactory(async () => { throw new Error('Should not be called'); });
    const handler = createMoveHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        clientFactory: mock.clientFactory,
        logger: silentLogger,
        maxBodyBytes: 256,
    });

    // 405 Method Not Allowed
    const mRes = await handler(new Request('http://localhost:8888/api/move', { method: 'GET' }));
    assert.equal(mRes.status, 405);
    assertSecurityHeaders(mRes);

    // 400 Malformed JSON
    const badJson = await handler(makeMoveReq('{not valid json'));
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error.code, ERROR_CODES.INVALID_JSON);

    // 400 Empty body
    const emptyJson = await handler(makeMoveReq('   '));
    assert.equal(emptyJson.status, 400);
    assert.equal((await emptyJson.json()).error.code, ERROR_CODES.INVALID_JSON);

    // 413 Oversized body
    const bigRes = await handler(makeMoveReq({ fen: 'a'.repeat(300), turn: 'w', model: 'x' }));
    assert.equal(bigRes.status, 413);
    assert.equal((await bigRes.json()).error.code, ERROR_CODES.PAYLOAD_TOO_LARGE);

    // 400 Missing field
    const missRes = await handler(makeMoveReq({ fen: START_FEN, turn: 'w' }));
    assert.equal(missRes.status, 400);
    assert.equal((await missRes.json()).error.code, ERROR_CODES.INVALID_REQUEST);

    // 400 Unknown & prototype model key
    const protoRes = await handler(makeMoveReq({ fen: START_FEN, turn: 'w', model: 'constructor' }));
    assert.equal(protoRes.status, 400);
    assert.equal((await protoRes.json()).error.code, ERROR_CODES.UNKNOWN_MODEL);

    // 503 Disabled candidate model
    const disabledRes = await handler(makeMoveReq({ fen: START_FEN, turn: 'w', model: 'gpt-oss-20b' }));
    assert.equal(disabledRes.status, 503);
    assert.equal((await disabledRes.json()).error.code, ERROR_CODES.MODEL_UNAVAILABLE);

    // 400 Invalid FEN and turn mismatch (using verifiedRegistry)
    const vHandler = createMoveHandler({
        getEnv: (k) => (k === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        registry: verifiedRegistry,
        clientFactory: mock.clientFactory,
        logger: silentLogger,
    });
    const fenRes = await vHandler(makeMoveReq({ fen: 'bad-fen', turn: 'w', model: 'verified-test-model' }));
    assert.equal(fenRes.status, 400);
    assert.equal((await fenRes.json()).error.code, ERROR_CODES.INVALID_FEN);

    const turnRes = await vHandler(makeMoveReq({ fen: START_FEN, turn: 'b', model: 'verified-test-model' }));
    assert.equal(turnRes.status, 400);
    assert.equal((await turnRes.json()).error.code, ERROR_CODES.TURN_MISMATCH);

    assert.equal(mock.getCalls(), 0);
});

test('POST /api/move returns sanitized non-2xx errors for missing key, auth, quota, timeout, and illegal move (no random fallback)', async () => {
    // Missing credentials -> 503
    const noKeyHandler = createMoveHandler({
        getEnv: () => undefined,
        registry: verifiedRegistry,
        logger: silentLogger,
    });
    const noKeyRes = await noKeyHandler(makeMoveReq({ fen: START_FEN, turn: 'w', model: 'verified-test-model' }));
    assert.equal(noKeyRes.status, 503);
    assert.equal((await noKeyRes.json()).error.code, ERROR_CODES.MODEL_UNAVAILABLE);

    const failureCases = [
        {
            name: 'auth error',
            impl: async () => { throw Object.assign(new Error(`bad key ${SECRET_KEY}`), { status: 401 }); },
            expectedStatus: 502,
            expectedCode: ERROR_CODES.PROVIDER_AUTH_ERROR,
            expectedCalls: 1,
        },
        {
            name: 'quota / rate limit',
            impl: async () => { throw Object.assign(new Error(`quota hit ${SECRET_KEY}`), { status: 429 }); },
            expectedStatus: 429,
            expectedCode: ERROR_CODES.PROVIDER_RATE_LIMIT,
            expectedCalls: 1,
        },
        {
            name: 'timeout',
            impl: async (_p, opts) => new Promise((_r, rej) => {
                opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' })));
            }),
            expectedStatus: 504,
            expectedCode: ERROR_CODES.PROVIDER_TIMEOUT,
            expectedCalls: 1,
        },
        {
            name: 'illegal move after 1 retry',
            impl: async () => ({ choices: [{ message: { content: 'Ke9' } }] }),
            expectedStatus: 422,
            expectedCode: ERROR_CODES.INVALID_LLM_MOVE,
            expectedCalls: 2,
        },
    ];

    for (const tc of failureCases) {
        const mock = makeMockFactory(tc.impl);
        const handler = createMoveHandler({
            getEnv: (k) => {
                if (k === 'GROQ_API_KEY') return SECRET_KEY;
                if (k === 'LLM_ATTEMPT_TIMEOUT_MS') return '30';
                if (k === 'LLM_REQUEST_DEADLINE_MS') return '200';
                if (k === 'LLM_MIN_RETRY_BUDGET_MS') return '10';
                return undefined;
            },
            registry: verifiedRegistry,
            clientFactory: mock.clientFactory,
            logger: silentLogger,
        });

        const res = await handler(makeMoveReq({ fen: START_FEN, turn: 'w', model: 'verified-test-model' }));
        assert.equal(res.status, tc.expectedStatus, tc.name);
        assertSecurityHeaders(res);

        const text = await res.text();
        assert.ok(!text.includes(SECRET_KEY), `secret leaked in ${tc.name}`);
        assert.ok(!text.includes('at async'), `stack trace leaked in ${tc.name}`);
        const body = JSON.parse(text);
        assert.equal(body.success, false);
        assert.equal(body.error.code, tc.expectedCode);
        assert.equal(mock.getCalls(), tc.expectedCalls, `call count mismatch for ${tc.name}`);
    }
});

test('createMoveHandler reads Netlify.env.get() when Netlify global is present', async () => {
    const prevNetlify = globalThis.Netlify;
    globalThis.Netlify = {
        env: {
            get: (key) => (key === 'GROQ_API_KEY' ? SECRET_KEY : undefined),
        },
    };
    try {
        const mock = makeMockFactory(async () => ({
            model: 'vendor/verified-model',
            choices: [{ message: { content: 'Nf3' } }],
        }));
        const handler = createMoveHandler({
            registry: verifiedRegistry,
            clientFactory: mock.clientFactory,
            logger: silentLogger,
        });
        const res = await handler(makeMoveReq({ fen: START_FEN, turn: 'w', model: 'verified-test-model' }));
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.move, 'Nf3');
    } finally {
        if (prevNetlify === undefined) delete globalThis.Netlify;
        else globalThis.Netlify = prevNetlify;
    }
});
