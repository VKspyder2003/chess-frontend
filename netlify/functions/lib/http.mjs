import { AppError, ERROR_CODES, toPublicErrorPayload } from './errors.mjs';

export const DEFAULT_MAX_BODY_BYTES = 4096;

/**
 * Security and caching headers set directly on every Function Response.
 * Note: Netlify [[headers]] / _headers apply to static CDN assets, NOT Function responses.
 */
export const FUNCTION_RESPONSE_HEADERS = Object.freeze({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
});

/**
 * Runtime environment reader for Netlify Functions v2 (`Netlify.env.get()`),
 * falling back to `process.env` only when running directly under local Node.
 */
export function createRuntimeEnvReader() {
    return (key) => {
        if (typeof globalThis.Netlify?.env?.get === 'function') {
            return globalThis.Netlify.env.get(key);
        }
        return process.env?.[key];
    };
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...FUNCTION_RESPONSE_HEADERS,
            ...extraHeaders,
        },
    });
}

export function checkAllowedMethod(req, allowedMethods) {
    const method = typeof req?.method === 'string' ? req.method.toUpperCase() : '';
    if (allowedMethods.includes(method)) {
        return null;
    }
    return jsonResponse(
        {
            success: false,
            error: {
                code: ERROR_CODES.METHOD_NOT_ALLOWED,
                message: `Method ${method || 'UNKNOWN'} not allowed. Use ${allowedMethods.join(', ')}`,
                retryable: false,
            },
        },
        405,
        { Allow: allowedMethods.join(', ') }
    );
}

export async function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
    const contentLengthHeader = req?.headers?.get?.('content-length');
    if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
        const declaredLength = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
            throw new AppError(
                ERROR_CODES.PAYLOAD_TOO_LARGE,
                `Request body exceeds maximum allowed size of ${maxBytes} bytes`
            );
        }
    }

    let rawText;
    try {
        rawText = await req.text();
    } catch {
        throw new AppError(ERROR_CODES.INVALID_JSON, 'Failed to read request body');
    }

    if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
        throw new AppError(
            ERROR_CODES.PAYLOAD_TOO_LARGE,
            `Request body exceeds maximum allowed size of ${maxBytes} bytes`
        );
    }

    if (!rawText.trim()) {
        throw new AppError(ERROR_CODES.INVALID_JSON, 'Request body must be valid JSON');
    }

    try {
        return JSON.parse(rawText);
    } catch {
        throw new AppError(ERROR_CODES.INVALID_JSON, 'Request body must be valid JSON');
    }
}

export function handleFunctionError(error, logger = null, meta = {}) {
    const { status, body } = toPublicErrorPayload(error);
    if (status >= 500) {
        logger?.error('function_error', {
            ...meta,
            status,
            code: body.error.code,
            errorName: error?.name || 'Error',
        });
    } else {
        logger?.warn('function_client_error', {
            ...meta,
            status,
            code: body.error.code,
        });
    }
    return jsonResponse(body, status);
}
