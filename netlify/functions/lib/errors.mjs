export const ERROR_CODES = Object.freeze({
    METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
    PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
    INVALID_JSON: 'INVALID_JSON',
    INVALID_REQUEST: 'INVALID_REQUEST',
    INVALID_FEN: 'INVALID_FEN',
    TURN_MISMATCH: 'TURN_MISMATCH',
    UNKNOWN_MODEL: 'UNKNOWN_MODEL',
    MODEL_UNAVAILABLE: 'MODEL_UNAVAILABLE',
    EMPTY_LLM_RESPONSE: 'EMPTY_LLM_RESPONSE',
    INVALID_LLM_MOVE: 'INVALID_LLM_MOVE',
    PROVIDER_AUTH_ERROR: 'PROVIDER_AUTH_ERROR',
    PROVIDER_RATE_LIMIT: 'PROVIDER_RATE_LIMIT',
    PROVIDER_MODEL_NOT_FOUND: 'PROVIDER_MODEL_NOT_FOUND',
    PROVIDER_TIMEOUT: 'PROVIDER_TIMEOUT',
    REQUEST_DEADLINE_EXCEEDED: 'REQUEST_DEADLINE_EXCEEDED',
    PROVIDER_ERROR: 'PROVIDER_ERROR',
    INTERNAL_ERROR: 'INTERNAL_ERROR',
});

export const ERROR_STATUS_MAP = Object.freeze({
    [ERROR_CODES.METHOD_NOT_ALLOWED]: 405,
    [ERROR_CODES.PAYLOAD_TOO_LARGE]: 413,
    [ERROR_CODES.INVALID_JSON]: 400,
    [ERROR_CODES.INVALID_REQUEST]: 400,
    [ERROR_CODES.INVALID_FEN]: 400,
    [ERROR_CODES.TURN_MISMATCH]: 400,
    [ERROR_CODES.UNKNOWN_MODEL]: 400,
    [ERROR_CODES.MODEL_UNAVAILABLE]: 503,
    [ERROR_CODES.EMPTY_LLM_RESPONSE]: 422,
    [ERROR_CODES.INVALID_LLM_MOVE]: 422,
    [ERROR_CODES.PROVIDER_AUTH_ERROR]: 502,
    [ERROR_CODES.PROVIDER_RATE_LIMIT]: 429,
    [ERROR_CODES.PROVIDER_MODEL_NOT_FOUND]: 502,
    [ERROR_CODES.PROVIDER_TIMEOUT]: 504,
    [ERROR_CODES.REQUEST_DEADLINE_EXCEEDED]: 504,
    [ERROR_CODES.PROVIDER_ERROR]: 502,
    [ERROR_CODES.INTERNAL_ERROR]: 500,
});

export class AppError extends Error {
    constructor(code, message, options = {}) {
        super(message);
        this.name = 'AppError';
        this.code = code || ERROR_CODES.INTERNAL_ERROR;
        this.status = options.status ?? ERROR_STATUS_MAP[this.code] ?? 500;
        this.retryable = Boolean(options.retryable);
        if (options.cause !== undefined) {
            this.cause = options.cause;
        }
        if (options.details !== undefined) {
            this.details = options.details;
        }
    }
}

export function isAppError(error) {
    return error instanceof AppError;
}

/**
 * Serializes any error into a safe, non-leaky public JSON envelope.
 * Never includes API keys, raw upstream payloads, or stack traces.
 */
export function toPublicErrorPayload(error) {
    if (isAppError(error)) {
        const errorBody = {
            code: error.code,
            message: error.message,
            retryable: error.retryable,
        };
        if (error.details !== undefined) {
            errorBody.details = error.details;
        }
        return {
            status: error.status,
            body: {
                success: false,
                error: errorBody,
            },
        };
    }

    return {
        status: 500,
        body: {
            success: false,
            error: {
                code: ERROR_CODES.INTERNAL_ERROR,
                message: 'An unexpected server error occurred',
                retryable: false,
            },
        },
    };
}
