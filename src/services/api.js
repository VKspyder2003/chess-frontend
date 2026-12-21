const DEFAULT_MOVE_TIMEOUT_MS = 32000;
const DEFAULT_META_TIMEOUT_MS = 10000;

export const API_ENDPOINTS = Object.freeze({
    MOVE: '/api/move',
    MODELS: '/api/models',
    HEALTH: '/api/health',
});

const ERROR_MESSAGES = Object.freeze({
    INVALID_REQUEST: 'The move request was invalid. Please reset and try again.',
    INVALID_JSON: 'The server could not parse the move request.',
    INVALID_FEN: 'The chess position (FEN) was rejected by the server.',
    TURN_MISMATCH: 'The active turn does not match the current board position.',
    UNKNOWN_MODEL: 'The selected AI model is not supported.',
    MODEL_UNAVAILABLE: 'The selected AI model is currently unavailable or disabled.',
    EMPTY_LLM_RESPONSE: 'The AI model returned an empty response. You can retry the move.',
    INVALID_LLM_MOVE: 'The AI model did not return a legal chess move. You can retry the move.',
    PROVIDER_AUTH_ERROR: 'AI provider authentication failed on the server.',
    PROVIDER_RATE_LIMIT: 'AI provider rate limit or quota reached. Please wait before retrying.',
    PROVIDER_MODEL_NOT_FOUND: 'The selected AI model is unavailable on its provider.',
    PROVIDER_TIMEOUT: 'The AI provider timed out. You can retry the move.',
    REQUEST_DEADLINE_EXCEEDED: 'The move request exceeded the server time limit. You can retry.',
    PROVIDER_ERROR: 'The AI provider returned an error. Please try again later.',
    PAYLOAD_TOO_LARGE: 'The move request was too large for the server.',
    METHOD_NOT_ALLOWED: 'The API endpoint rejected the HTTP method.',
    INTERNAL_ERROR: 'An unexpected server error occurred.',
    CLIENT_TIMEOUT: 'The request timed out waiting for the server. You can retry.',
    NETWORK_ERROR: 'Unable to reach the server. Check your connection and try again.',
    STATE_SYNC_ERROR: 'Board state mismatch detected between client and server.',
});

export class ApiError extends Error {
    constructor(code, message, { status = 0, retryable = false } = {}) {
        super(message || ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR);
        this.name = 'ApiError';
        this.code = code || 'INTERNAL_ERROR';
        this.status = status;
        this.retryable = Boolean(retryable);
    }
}

export function getFriendlyErrorMessage(error) {
    if (error instanceof ApiError) {
        return ERROR_MESSAGES[error.code] || error.message || ERROR_MESSAGES.INTERNAL_ERROR;
    }
    return ERROR_MESSAGES.NETWORK_ERROR;
}

function createAbortError() {
    const err = new Error('Request cancelled');
    err.name = 'AbortError';
    return err;
}

async function fetchJson(url, options = {}, { signal, timeoutMs = DEFAULT_META_TIMEOUT_MS } = {}) {
    if (signal?.aborted) {
        throw createAbortError();
    }

    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);

    try {
        let response;
        try {
            response = await fetch(url, { ...options, signal: controller.signal });
        } catch (err) {
            if (signal?.aborted) {
                throw createAbortError();
            }
            if (timedOut) {
                throw new ApiError('CLIENT_TIMEOUT', ERROR_MESSAGES.CLIENT_TIMEOUT, { retryable: true });
            }
            if (err?.name === 'AbortError') {
                throw createAbortError();
            }
            throw new ApiError('NETWORK_ERROR', ERROR_MESSAGES.NETWORK_ERROR, { retryable: true });
        }

        let data = null;
        try {
            data = await response.json();
        } catch {
            data = null;
        }

        if (!response.ok) {
            const code = data?.error?.code || (response.status === 429 ? 'PROVIDER_RATE_LIMIT' : 'INTERNAL_ERROR');
            const retryable = typeof data?.error?.retryable === 'boolean'
                ? data.error.retryable
                : (response.status === 429 || response.status >= 500);
            const fallbackMsg = ERROR_MESSAGES[code] || data?.error?.message || `Server error (${response.status})`;
            throw new ApiError(code, fallbackMsg, {
                status: response.status,
                retryable,
            });
        }

        if (!data || typeof data !== 'object') {
            throw new ApiError('INTERNAL_ERROR', 'Received an invalid response from the server.', {
                status: response.status,
                retryable: false,
            });
        }

        return data;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onExternalAbort);
    }
}

export async function fetchHealth({ signal, timeoutMs } = {}) {
    return fetchJson(API_ENDPOINTS.HEALTH, { method: 'GET' }, { signal, timeoutMs });
}

export async function fetchModels({ signal, timeoutMs } = {}) {
    const data = await fetchJson(API_ENDPOINTS.MODELS, { method: 'GET' }, { signal, timeoutMs });
    return Array.isArray(data.models) ? data.models : [];
}

export async function requestMove({ fen, turn, model, signal, timeoutMs = DEFAULT_MOVE_TIMEOUT_MS }) {
    return fetchJson(
        API_ENDPOINTS.MOVE,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fen, turn, model }),
        },
        { signal, timeoutMs }
    );
}
