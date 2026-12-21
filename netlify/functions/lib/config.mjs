export const PROVIDER_DEFAULTS = Object.freeze({
    openai: Object.freeze({
        key: 'openai',
        envVar: 'OPENAI_API_KEY',
        baseURL: null, // Default OpenAI API endpoint (for future approved models)
    }),
    groq: Object.freeze({
        key: 'groq',
        envVar: 'GROQ_API_KEY',
        baseURL: 'https://api.groq.com/openai/v1',
    }),
    openrouter: Object.freeze({
        key: 'openrouter',
        envVar: 'OPENROUTER_API_KEY',
        baseURL: 'https://openrouter.ai/api/v1',
    }),
});

export const DEFAULT_TIMINGS = Object.freeze({
    // Initial target inside Netlify's 60s synchronous limit; tune using live latency metrics.
    requestDeadlineMs: 25000,
    attemptTimeoutMs: 12000,
    retryAttemptTimeoutMs: 10000,
    minRetryBudgetMs: 8000,
});

function readTrimmedEnv(getEnv, name) {
    if (typeof getEnv !== 'function') return '';
    const value = getEnv(name);
    return typeof value === 'string' ? value.trim() : '';
}

function parsePositiveInt(raw, fallback) {
    const num = Number.parseInt(String(raw ?? ''), 10);
    return Number.isFinite(num) && num > 0 ? num : fallback;
}

/**
 * Builds an isolated runtime configuration object from an injected env reader.
 * In production Netlify Functions (Phase 3), pass `(k) => Netlify.env.get(k)`.
 * In unit tests, pass `(k) => mockEnv[k]`.
 */
export function createConfig(getEnv = () => undefined, overrides = {}) {
    const apiKeys = {
        openai: readTrimmedEnv(getEnv, PROVIDER_DEFAULTS.openai.envVar),
        groq: readTrimmedEnv(getEnv, PROVIDER_DEFAULTS.groq.envVar),
        openrouter: readTrimmedEnv(getEnv, PROVIDER_DEFAULTS.openrouter.envVar),
    };

    const requestDeadlineMs = overrides.requestDeadlineMs ?? parsePositiveInt(
        readTrimmedEnv(getEnv, 'LLM_REQUEST_DEADLINE_MS'),
        DEFAULT_TIMINGS.requestDeadlineMs
    );
    const rawAttemptTimeoutMs = overrides.attemptTimeoutMs ?? parsePositiveInt(
        readTrimmedEnv(getEnv, 'LLM_ATTEMPT_TIMEOUT_MS'),
        DEFAULT_TIMINGS.attemptTimeoutMs
    );
    const rawRetryTimeoutMs = overrides.retryAttemptTimeoutMs ?? parsePositiveInt(
        readTrimmedEnv(getEnv, 'LLM_RETRY_TIMEOUT_MS'),
        DEFAULT_TIMINGS.retryAttemptTimeoutMs
    );
    const rawMinRetryBudgetMs = overrides.minRetryBudgetMs ?? parsePositiveInt(
        readTrimmedEnv(getEnv, 'LLM_MIN_RETRY_BUDGET_MS'),
        DEFAULT_TIMINGS.minRetryBudgetMs
    );

    const timings = {
        requestDeadlineMs,
        attemptTimeoutMs: Math.min(rawAttemptTimeoutMs, requestDeadlineMs),
        retryAttemptTimeoutMs: Math.min(rawRetryTimeoutMs, requestDeadlineMs),
        minRetryBudgetMs: Math.min(rawMinRetryBudgetMs, requestDeadlineMs),
    };

    const allowCandidates = overrides.allowCandidates ?? (
        readTrimmedEnv(getEnv, 'ALLOW_CANDIDATE_MODELS').toLowerCase() === 'true'
    );
    const allowUnverified = overrides.allowUnverified ?? (
        readTrimmedEnv(getEnv, 'ALLOW_UNVERIFIED_MODELS').toLowerCase() === 'true'
    );

    const generation = {
        temperature: overrides.temperature ?? 0.2,
        defaultMaxTokens: overrides.defaultMaxTokens ?? 32,
        retryMaxTokens: overrides.retryMaxTokens ?? 32,
    };

    return Object.freeze({
        apiKeys: Object.freeze(apiKeys),
        timings: Object.freeze(timings),
        generation: Object.freeze(generation),
        allowCandidates: Boolean(allowCandidates),
        allowUnverified: Boolean(allowUnverified),
        getApiKey(provider) {
            return Object.prototype.hasOwnProperty.call(apiKeys, provider)
                ? apiKeys[provider]
                : '';
        },
        isProviderConfigured(provider) {
            return this.getApiKey(provider).length > 0;
        },
        getProviderStatus() {
            return {
                openai: this.isProviderConfigured('openai'),
                groq: this.isProviderConfigured('groq'),
                openrouter: this.isProviderConfigured('openrouter'),
            };
        },
    });
}
