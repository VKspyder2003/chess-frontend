import { createConfig } from './lib/config.mjs';
import { MODEL_REGISTRY } from './lib/models.mjs';
import { validateMoveRequest } from './lib/validation.mjs';
import { parsePosition, applyLegalMove } from './lib/chess.service.mjs';
import { generateMove } from './lib/llm.service.mjs';
import { createLogger } from './lib/logger.mjs';
import {
    DEFAULT_MAX_BODY_BYTES,
    createRuntimeEnvReader,
    checkAllowedMethod,
    readJsonBody,
    jsonResponse,
    handleFunctionError,
} from './lib/http.mjs';

/**
 * Native Netlify Functions v2 rate-limit configuration.
 * Conservative initial limit: 10 requests per IP per 60 seconds.
 * Note: Netlify Free plan supports config.rateLimit, but edge enforcement is asynchronous
 * (may take up to ~10 seconds to begin blocking bursts). Do NOT rely on this alone for
 * cost control — always pair with provider-side spend limits and client retry backoff.
 */
export const config = {
    path: '/api/move',
    rateLimit: {
        windowLimit: 10,
        windowSize: 60,
        aggregateBy: ['ip'],
        action: 'rate_limit',
    },
};

export function createMoveHandler({
    getEnv = createRuntimeEnvReader(),
    registry = MODEL_REGISTRY,
    clientFactory,
    now,
    logger = createLogger(),
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
} = {}) {
    return async (req) => {
        const methodError = checkAllowedMethod(req, ['POST']);
        if (methodError) return methodError;

        try {
            const runtimeConfig = createConfig(getEnv);
            const payload = await readJsonBody(req, maxBodyBytes);

            const validated = validateMoveRequest(payload, {
                registry,
                allowCandidates: runtimeConfig.allowCandidates,
                allowUnverified: runtimeConfig.allowUnverified,
            });

            const position = parsePosition(validated.fen, validated.turn);

            // Terminal position already reached — never call an external LLM provider.
            if (position.gameOver) {
                return jsonResponse({
                    success: true,
                    move: null,
                    fen: position.chess.fen(),
                    gameOver: true,
                    winner: position.winner,
                    reason: position.reason,
                    source: 'game_state',
                    attempts: 0,
                    latencyMs: 0,
                    model: validated.model,
                    resolvedModelId: null,
                });
            }

            const llmResult = await generateMove({
                fen: validated.fen,
                turnName: position.turnName,
                moveNumber: position.moveNumber,
                legalMoves: position.legalMoves,
                modelEntry: validated.modelEntry,
                config: runtimeConfig,
                clientFactory,
                now,
                logger,
            });

            // Double-check generated SAN move against authoritative chess.js rules.
            const applied = applyLegalMove(position.chess, llmResult.move);

            return jsonResponse({
                success: true,
                move: applied.san,
                fen: applied.fen,
                gameOver: applied.gameOver,
                winner: applied.winner,
                reason: applied.reason,
                source: llmResult.source,
                attempts: llmResult.attempts,
                latencyMs: llmResult.latencyMs,
                model: validated.model,
                resolvedModelId: llmResult.resolvedModelId,
            });
        } catch (error) {
            return handleFunctionError(error, logger, { endpoint: '/api/move' });
        }
    };
}

export default createMoveHandler();
