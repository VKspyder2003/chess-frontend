import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfig, PROVIDER_DEFAULTS } from '../netlify/functions/lib/config.mjs';
import {
    MODEL_REGISTRY,
    getModelEntry,
    listPublicModels,
    createModelRegistry,
} from '../netlify/functions/lib/models.mjs';
import { validateMoveRequest, MAX_FEN_LENGTH } from '../netlify/functions/lib/validation.mjs';
import { ERROR_CODES } from '../netlify/functions/lib/errors.mjs';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('createConfig reads injected env vars without Netlify runtime', () => {
    const env = {
        GROQ_API_KEY: '  mock-groq-key  ',
        OPENROUTER_API_KEY: 'mock-or-key',
        LLM_REQUEST_DEADLINE_MS: '20000',
        ALLOW_CANDIDATE_MODELS: 'true',
    };
    const config = createConfig((k) => env[k]);

    assert.equal(config.getApiKey('groq'), 'mock-groq-key');
    assert.equal(config.getApiKey('openrouter'), 'mock-or-key');
    assert.equal(config.getApiKey('openai'), '');
    assert.equal(config.getApiKey('toString'), '');
    assert.deepEqual(config.getProviderStatus(), {
        openai: false,
        groq: true,
        openrouter: true,
    });
    assert.equal(config.timings.requestDeadlineMs, 20000);
    assert.equal(config.allowCandidates, true);
    assert.equal(config.allowUnverified, false);
    assert.equal(PROVIDER_DEFAULTS.groq.baseURL, 'https://api.groq.com/openai/v1');
    assert.equal(PROVIDER_DEFAULTS.openrouter.baseURL, 'https://openrouter.ai/api/v1');
    assert.equal(PROVIDER_DEFAULTS.openai.baseURL, null);

    // Verify attemptTimeoutMs and retryAttemptTimeoutMs clamp to requestDeadlineMs
    const clamped = createConfig((k) => ({
        LLM_REQUEST_DEADLINE_MS: '10000',
        LLM_ATTEMPT_TIMEOUT_MS: '30000',
        LLM_RETRY_TIMEOUT_MS: '25000',
        LLM_MIN_RETRY_BUDGET_MS: '20000',
    })[k]);
    assert.equal(clamped.timings.attemptTimeoutMs, 10000);
    assert.equal(clamped.timings.retryAttemptTimeoutMs, 10000);
    assert.equal(clamped.timings.minRetryBudgetMs, 10000);
});

test('retired OpenAI and Groq models are absent from MODEL_REGISTRY', () => {
    const removedKeys = [
        'gpt-3.5-turbo-instruct',
        'gpt-4o-mini',
        'mixtral-8x7b-32768',
        'gemma2-9b-groq',
        'llama-3.3-70b',
        'llama-3.1-8b',
        'openrouter/free',
    ];
    for (const key of removedKeys) {
        assert.equal(getModelEntry(key), null, `Expected "${key}" to be absent`);
    }
});

test('Groq replacement candidates exist with candidate status and unverified pricing', () => {
    const small = getModelEntry('gpt-oss-20b');
    const large = getModelEntry('gpt-oss-120b');

    assert.equal(small?.id, 'openai/gpt-oss-20b');
    assert.equal(small?.provider, 'groq');
    assert.equal(small?.status, 'candidate');
    assert.notEqual(small?.pricingStatus, 'free');
    assert.equal(small?.isReasoningModel, true);

    assert.equal(large?.id, 'openai/gpt-oss-120b');
    assert.equal(large?.provider, 'groq');
    assert.equal(large?.status, 'candidate');
    assert.notEqual(large?.pricingStatus, 'free');
    assert.equal(large?.isReasoningModel, true);
});

test('prototype property keys are rejected by Map-backed registry and validator', () => {
    for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
        assert.equal(getModelEntry(key), null);
        assert.throws(
            () => validateMoveRequest({ fen: START_FEN, turn: 'w', model: key }),
            (err) => err.code === ERROR_CODES.UNKNOWN_MODEL && err.status === 400
        );
    }
});

test('validateMoveRequest enforces strict types, bounds, and turn values', () => {
    const badPayloads = [
        null,
        [],
        'string',
        { fen: '', turn: 'w', model: 'gpt-oss-20b' },
        { fen: 123, turn: 'w', model: 'gpt-oss-20b' },
        { fen: 'a'.repeat(MAX_FEN_LENGTH + 1), turn: 'w', model: 'gpt-oss-20b' },
        { fen: START_FEN, turn: 'x', model: 'gpt-oss-20b' },
        { fen: START_FEN, turn: 'w', model: '' },
        { fen: START_FEN, turn: 'w', model: 'm'.repeat(101) },
        { fen: START_FEN, turn: 'w', model: {} },
    ];

    for (const payload of badPayloads) {
        assert.throws(
            () => validateMoveRequest(payload, { allowCandidates: true }),
            (err) => err.code === ERROR_CODES.INVALID_REQUEST && err.status === 400
        );
    }
});

test('validateMoveRequest blocks candidate and unverified models unless explicitly allowed', () => {
    assert.throws(
        () => validateMoveRequest({ fen: START_FEN, turn: 'w', model: 'gpt-oss-20b' }),
        (err) => err.code === ERROR_CODES.MODEL_UNAVAILABLE && err.status === 503
    );

    const okCandidate = validateMoveRequest(
        { fen: START_FEN, turn: 'w', model: 'gpt-oss-20b' },
        { allowCandidates: true }
    );
    assert.equal(okCandidate.modelEntry.id, 'openai/gpt-oss-20b');

    assert.throws(
        () => validateMoveRequest(
            { fen: START_FEN, turn: 'w', model: 'gemma-2-9b' },
            { allowCandidates: true }
        ),
        (err) => err.code === ERROR_CODES.MODEL_UNAVAILABLE && err.status === 503
    );

    const okUnverified = validateMoveRequest(
        { fen: START_FEN, turn: 'w', model: 'gemma-2-9b' },
        { allowUnverified: true }
    );
    assert.equal(okUnverified.modelEntry.provider, 'openrouter');
});

test('listPublicModels exposes only verified models by default and reports key availability', () => {
    assert.deepEqual(listPublicModels({ registry: MODEL_REGISTRY }), []);

    const config = createConfig((k) => (k === 'GROQ_API_KEY' ? 'test-key' : undefined));
    const candidates = listPublicModels({ config, allowCandidates: true });
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].available, true);

    const customRegistry = createModelRegistry([
        {
            key: 'verified-test',
            provider: 'groq',
            id: 'test/model',
            label: 'Verified Test',
            status: 'verified',
            pricingStatus: 'unverified',
        },
    ]);
    const verifiedList = listPublicModels({ registry: customRegistry, config });
    assert.equal(verifiedList.length, 1);
    assert.equal(verifiedList[0].value, 'verified-test');
});
