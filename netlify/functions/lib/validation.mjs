import { AppError, ERROR_CODES } from './errors.mjs';
import { MODEL_REGISTRY, getModelEntry, isModelEnabled } from './models.mjs';

export const MAX_FEN_LENGTH = 100;
export const MAX_MODEL_KEY_LENGTH = 100;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates incoming move request payloads BEFORE any chess state or LLM execution.
 * Enforces strict types, bounds, turn values, Map-based model allowlisting, and model enablement.
 */
export function validateMoveRequest(payload, {
    registry = MODEL_REGISTRY,
    allowCandidates = false,
    allowUnverified = false,
} = {}) {
    if (!isPlainObject(payload)) {
        throw new AppError(ERROR_CODES.INVALID_REQUEST, 'Request body must be a JSON object');
    }

    const { fen, turn, model } = payload;

    if (typeof fen !== 'string' || fen.trim().length === 0) {
        throw new AppError(ERROR_CODES.INVALID_REQUEST, 'Field "fen" must be a non-empty string');
    }
    const normalizedFen = fen.trim();
    if (normalizedFen.length > MAX_FEN_LENGTH) {
        throw new AppError(ERROR_CODES.INVALID_REQUEST, `Field "fen" exceeds maximum length of ${MAX_FEN_LENGTH}`);
    }

    if (turn !== 'w' && turn !== 'b') {
        throw new AppError(ERROR_CODES.INVALID_REQUEST, 'Field "turn" must be "w" or "b"');
    }

    if (typeof model !== 'string' || model.trim().length === 0) {
        throw new AppError(ERROR_CODES.INVALID_REQUEST, 'Field "model" must be a non-empty string');
    }
    const normalizedModel = model.trim();
    if (normalizedModel.length > MAX_MODEL_KEY_LENGTH) {
        throw new AppError(ERROR_CODES.INVALID_REQUEST, `Field "model" exceeds maximum length of ${MAX_MODEL_KEY_LENGTH}`);
    }

    const modelEntry = getModelEntry(normalizedModel, registry);
    if (!modelEntry) {
        throw new AppError(ERROR_CODES.UNKNOWN_MODEL, `Unknown model: ${normalizedModel}`);
    }

    if (!isModelEnabled(modelEntry, { allowCandidates, allowUnverified })) {
        throw new AppError(
            ERROR_CODES.MODEL_UNAVAILABLE,
            `Model "${normalizedModel}" is currently disabled (${modelEntry.status})`
        );
    }

    return {
        fen: normalizedFen,
        turn,
        model: normalizedModel,
        modelEntry,
    };
}
