/**
 * Model registry backed by a Map to prevent prototype-chain lookups (e.g., "toString", "constructor").
 *
 * Removed models (not registered):
 * - gpt-3.5-turbo-instruct   (OpenAI retired Sept 28, 2026; legacy completions endpoint removed)
 * - gpt-4o-mini              (OpenAI shutdown Jan 14, 2027; paid OpenAI excluded initially)
 * - mixtral-8x7b-32768       (Groq decommissioned Mar 20, 2025)
 * - gemma2-9b-it             (Groq decommissioned Oct 8, 2025)
 * - llama-3.3-70b-versatile  (Groq free/dev-tier shutdown Aug 16, 2026)
 * - llama-3.1-8b-instant     (Groq free/dev-tier shutdown Aug 16, 2026)
 *
 * Auto-routers (e.g., openrouter/free) are intentionally excluded unless every move records
 * the actual underlying model ID.
 *
 * Pricing rule: never set pricingStatus to "free" until current provider pricing & access
 * policy explicitly confirm zero-cost availability.
 */

const MODEL_ENTRIES = [
    // ── Groq replacement candidates (require live smoke tests before promotion) ──
    Object.freeze({
        key: 'gpt-oss-20b',
        provider: 'groq',
        id: 'openai/gpt-oss-20b',
        label: 'GPT-OSS 20B (Groq — Candidate)',
        status: 'candidate',
        pricingStatus: 'unverified', // Verify current account pricing & free-tier quotas before promotion
        isReasoningModel: true,
        defaultMaxTokens: 256,       // Reasoning tokens share output token budget
        reasoningEffort: 'low',
    }),
    Object.freeze({
        key: 'gpt-oss-120b',
        provider: 'groq',
        id: 'openai/gpt-oss-120b',
        label: 'GPT-OSS 120B (Groq — Candidate)',
        status: 'candidate',
        pricingStatus: 'unverified', // Verify current account pricing & free-tier quotas before promotion
        isReasoningModel: true,
        defaultMaxTokens: 256,
        reasoningEffort: 'low',
    }),

    // ── OpenRouter legacy slugs (individually unverified — disabled until live-checked) ──
    Object.freeze({
        key: 'gemma-2-9b',
        provider: 'openrouter',
        id: 'google/gemma-2-9b-it:free',
        label: 'Gemma 2 9B (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'llama-3.1-8b-or',
        provider: 'openrouter',
        id: 'meta-llama/llama-3.1-8b-instruct:free',
        label: 'Llama 3.1 8B (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'phi-3-mini',
        provider: 'openrouter',
        id: 'microsoft/phi-3-mini-128k-instruct:free',
        label: 'Phi-3 Mini 128k (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'mistral-7b-instruct',
        provider: 'openrouter',
        id: 'mistralai/mistral-7b-instruct:free',
        label: 'Mistral 7B Instruct (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'gemma-7b-it',
        provider: 'openrouter',
        id: 'google/gemma-7b-it:free',
        label: 'Gemma 7B IT (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'openchat-7b',
        provider: 'openrouter',
        id: 'openchat/openchat-7b:free',
        label: 'OpenChat 3.5 (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'nous-capybara-7b',
        provider: 'openrouter',
        id: 'nousresearch/nous-capybara-7b:free',
        label: 'Nous Capybara 7B (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
    Object.freeze({
        key: 'qwen-2-7b',
        provider: 'openrouter',
        id: 'qwen/qwen-2-7b-instruct:free',
        label: 'Qwen 2 7B (OpenRouter — Unverified)',
        status: 'unverified',
        pricingStatus: 'unverified',
        isReasoningModel: false,
    }),
];

export const MODEL_REGISTRY = new Map(MODEL_ENTRIES.map((entry) => [entry.key, entry]));

export function createModelRegistry(entries = MODEL_ENTRIES) {
    return new Map(entries.map((entry) => [entry.key, Object.freeze({ ...entry })]));
}

export function getModelEntry(modelKey, registry = MODEL_REGISTRY) {
    if (typeof modelKey !== 'string' || !registry.has(modelKey)) {
        return null;
    }
    return registry.get(modelKey);
}

export function isModelEnabled(entry, { allowCandidates = false, allowUnverified = false } = {}) {
    if (!entry) return false;
    if (entry.status === 'verified') return true;
    if (entry.status === 'candidate') return Boolean(allowCandidates);
    if (entry.status === 'unverified') return Boolean(allowUnverified);
    return false;
}

export function listPublicModels({
    registry = MODEL_REGISTRY,
    config = null,
    allowCandidates = false,
    allowUnverified = false,
} = {}) {
    const models = [];
    for (const entry of registry.values()) {
        if (!isModelEnabled(entry, { allowCandidates, allowUnverified })) continue;
        models.push({
            value: entry.key,
            label: entry.label,
            provider: entry.provider,
            id: entry.id,
            status: entry.status,
            pricingStatus: entry.pricingStatus,
            available: config ? config.isProviderConfigured(entry.provider) : false,
        });
    }
    return models;
}
