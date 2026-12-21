import OpenAI from 'openai';
import { PROVIDER_DEFAULTS } from './config.mjs';
import { AppError, ERROR_CODES } from './errors.mjs';
import {
    CHESS_SYSTEM_PROMPT,
    buildChatUserMessage,
    buildRetryUserMessage,
    parseMoveFromResponse,
} from './prompt.mjs';

export function createClientOptions(provider, apiKey, config) {
    if (typeof provider !== 'string' || !Object.prototype.hasOwnProperty.call(PROVIDER_DEFAULTS, provider)) {
        throw new AppError(ERROR_CODES.MODEL_UNAVAILABLE, `Unsupported provider: ${String(provider)}`);
    }
    const providerInfo = PROVIDER_DEFAULTS[provider];
    const requestDeadlineMs = config?.timings?.requestDeadlineMs ?? 25000;
    const attemptTimeoutMs = config?.timings?.attemptTimeoutMs ?? 12000;
    const clientTimeoutMs = Math.max(1, Math.min(attemptTimeoutMs, requestDeadlineMs));

    const options = {
        apiKey,
        // Disable SDK-internal retries so only our explicit deadline-aware retry policy runs.
        maxRetries: 0,
        // Bound the SDK client itself so no request can ever exceed the attempt budget.
        timeout: clientTimeoutMs,
    };
    if (providerInfo.baseURL) {
        options.baseURL = providerInfo.baseURL;
    }
    return options;
}

export function defaultClientFactory(provider, apiKey, config) {
    return new OpenAI(createClientOptions(provider, apiKey, config));
}

function isAbortOrTimeoutError(error) {
    if (!error) return false;
    if (error.name === 'AbortError' || error.name === 'APIConnectionTimeoutError') return true;
    const msg = typeof error.message === 'string' ? error.message.toLowerCase() : '';
    return msg.includes('timed out') || msg.includes('timeout') || msg.includes('aborted');
}

function mapProviderError(error, provider, modelId) {
    if (error instanceof AppError) return error;

    if (isAbortOrTimeoutError(error)) {
        return new AppError(
            ERROR_CODES.PROVIDER_TIMEOUT,
            `Provider "${provider}" timed out while querying "${modelId}"`,
            { retryable: true, cause: error }
        );
    }

    const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);

    if (status === 401 || status === 403) {
        return new AppError(
            ERROR_CODES.PROVIDER_AUTH_ERROR,
            `Provider "${provider}" authentication failed`,
            { retryable: false, cause: error }
        );
    }

    if (status === 404 || status === 410) {
        return new AppError(
            ERROR_CODES.PROVIDER_MODEL_NOT_FOUND,
            `Model "${modelId}" is unavailable on provider "${provider}"`,
            { retryable: false, cause: error }
        );
    }

    if (status === 429) {
        return new AppError(
            ERROR_CODES.PROVIDER_RATE_LIMIT,
            `Provider "${provider}" rate limit exceeded`,
            { retryable: true, cause: error }
        );
    }

    return new AppError(
        ERROR_CODES.PROVIDER_ERROR,
        `Provider "${provider}" request failed`,
        { retryable: Number.isFinite(status) && status >= 500, cause: error }
    );
}

function buildCompletionRequest(modelEntry, userMessage, config, isRetry) {
    const maxTokens = isRetry
        ? (modelEntry.retryMaxTokens ?? modelEntry.defaultMaxTokens ?? config.generation.retryMaxTokens)
        : (modelEntry.defaultMaxTokens ?? config.generation.defaultMaxTokens);

    const params = {
        model: modelEntry.id,
        messages: [
            { role: 'system', content: CHESS_SYSTEM_PROMPT },
            { role: 'user', content: userMessage },
        ],
        max_tokens: maxTokens,
        temperature: modelEntry.temperature ?? config.generation.temperature,
    };

    if (modelEntry.isReasoningModel && modelEntry.reasoningEffort) {
        params.reasoning_effort = modelEntry.reasoningEffort;
    }

    return params;
}

function extractResponseContent(response) {
    const content = response?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return '';
    return content.trim();
}

async function callWithTimeout(client, params, timeoutMs) {
    const controller = new AbortController();
    let timer;
    let timedOut = false;

    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
            const err = new Error(`Request timed out after ${timeoutMs}ms`);
            err.name = 'AbortError';
            reject(err);
        }, timeoutMs);
    });

    try {
        const apiPromise = client.chat.completions.create(params, {
            signal: controller.signal,
            timeout: timeoutMs,
        });
        // Prevent Node unhandledRejection if timeoutPromise wins and apiPromise rejects later.
        apiPromise.catch(() => {});
        return await Promise.race([apiPromise, timeoutPromise]);
    } catch (err) {
        if (timedOut) {
            const timeoutErr = new Error(`Request timed out after ${timeoutMs}ms`);
            timeoutErr.name = 'AbortError';
            throw timeoutErr;
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Generates a validated legal SAN move from the configured LLM provider.
 *
 * Guarantees:
 * - Never returns a random fallback move.
 * - Throws typed AppError on missing key, timeout, provider error, empty response, or illegal output.
 * - Allows at most ONE controlled re-prompt strictly for empty or invalid/unparseable output
 *   when sufficient request deadline budget remains.
 */
export async function generateMove({
    fen,
    turnName,
    moveNumber,
    legalMoves,
    modelEntry,
    config,
    clientFactory = defaultClientFactory,
    now = () => Date.now(),
    logger = null,
}) {
    const apiKey = config.getApiKey(modelEntry.provider);
    if (!apiKey) {
        throw new AppError(
            ERROR_CODES.MODEL_UNAVAILABLE,
            `API key is not configured for provider "${modelEntry.provider}"`
        );
    }

    const startMs = now();
    const deadlineAt = startMs + config.timings.requestDeadlineMs;
    const client = clientFactory(modelEntry.provider, apiKey, config);

    let lastRawOutput = '';
    let attempts = 0;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
        const remainingMs = deadlineAt - now();

        if (attempt === 1 && remainingMs <= 0) {
            throw new AppError(
                ERROR_CODES.REQUEST_DEADLINE_EXCEEDED,
                'Request deadline exceeded before calling LLM provider',
                { retryable: true }
            );
        }

        if (attempt === 2 && remainingMs < config.timings.minRetryBudgetMs) {
            logger?.warn('skipping_reprompt_low_budget', {
                model: modelEntry.key,
                remainingMs,
                minRetryBudgetMs: config.timings.minRetryBudgetMs,
            });
            break;
        }

        const maxAttemptMs = attempt === 1
            ? config.timings.attemptTimeoutMs
            : config.timings.retryAttemptTimeoutMs;
        const timeoutMs = Math.max(1, Math.min(maxAttemptMs, remainingMs));

        const userMessage = attempt === 1
            ? buildChatUserMessage(fen, legalMoves, turnName, moveNumber)
            : buildRetryUserMessage(fen, legalMoves, turnName, moveNumber, lastRawOutput);

        const params = buildCompletionRequest(modelEntry, userMessage, config, attempt === 2);

        attempts = attempt;
        let response;
        try {
            response = await callWithTimeout(client, params, timeoutMs);
        } catch (error) {
            const mapped = mapProviderError(error, modelEntry.provider, modelEntry.id);
            logger?.error('llm_provider_error', {
                provider: modelEntry.provider,
                model: modelEntry.key,
                code: mapped.code,
                attempt,
                latencyMs: now() - startMs,
            });
            throw mapped;
        }

        const rawContent = extractResponseContent(response);
        lastRawOutput = rawContent;

        if (!rawContent) {
            logger?.warn('llm_empty_response', {
                provider: modelEntry.provider,
                model: modelEntry.key,
                attempt,
            });
            continue;
        }

        const parsedMove = parseMoveFromResponse(rawContent, legalMoves);
        if (parsedMove) {
            const latencyMs = now() - startMs;
            logger?.info('llm_move_success', {
                provider: modelEntry.provider,
                model: modelEntry.key,
                resolvedModelId: response?.model || modelEntry.id,
                move: parsedMove,
                attempts,
                latencyMs,
            });
            return {
                move: parsedMove,
                rawMove: rawContent,
                source: 'llm',
                attempts,
                latencyMs,
                resolvedModelId: typeof response?.model === 'string' && response.model.trim()
                    ? response.model.trim()
                    : modelEntry.id,
            };
        }

        logger?.warn('llm_invalid_move', {
            provider: modelEntry.provider,
            model: modelEntry.key,
            attempt,
            rawSample: rawContent.slice(0, 60),
        });
    }

    if (!lastRawOutput) {
        throw new AppError(
            ERROR_CODES.EMPTY_LLM_RESPONSE,
            `Model "${modelEntry.key}" returned an empty response`,
            { retryable: false, details: { attempts } }
        );
    }

    throw new AppError(
        ERROR_CODES.INVALID_LLM_MOVE,
        `Model "${modelEntry.key}" did not return a legal SAN move after ${attempts} attempt(s)`,
        { retryable: false, details: { attempts } }
    );
}
