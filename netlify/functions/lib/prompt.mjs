// Reused and refined from chess-backend/server.js (legacy completion prompt removed).

export const CHESS_SYSTEM_PROMPT =
    'You are a silent chess engine. ' +
    'Given a board position you must respond with exactly one legal move in standard algebraic notation (SAN). ' +
    'Rules: (1) Output only the move — no explanation, no commentary, no move number. ' +
    '(2) Do NOT append check (+) or checkmate (#) symbols. ' +
    '(3) If you output anything other than a single move token the response is invalid.';

export function buildChatUserMessage(fen, moves, turn, moveNumber) {
    return (
        `Position (FEN): ${fen}\n` +
        `Move number: ${moveNumber}\n` +
        `You are playing: ${turn}\n` +
        `Legal moves: ${moves.join(', ')}\n` +
        `Your move:`
    );
}

/**
 * Controlled single re-prompt used only when Attempt 1 returned an empty or illegal move.
 */
export function buildRetryUserMessage(fen, moves, turn, moveNumber, previousInvalidOutput) {
    const snippet = typeof previousInvalidOutput === 'string'
        ? previousInvalidOutput.trim().slice(0, 80)
        : '';
    return (
        `Your previous response ${snippet ? `("${snippet}") ` : ''}was invalid or not a legal move.\n` +
        `Reply with EXACTLY ONE move copied verbatim from the legal moves list below. No extra text.\n` +
        `Position (FEN): ${fen}\n` +
        `Move number: ${moveNumber}\n` +
        `You are playing: ${turn}\n` +
        `Legal moves: ${moves.join(', ')}\n` +
        `Your move:`
    );
}

export function stripAnnotations(san) {
    return san.replace(/[+#!?]+$/, '');
}

/**
 * Normalizes common digit-zero or lowercase castling representations to canonical SAN.
 */
export function normalizeCastling(token) {
    if (/^[0oO]-[0oO]-[0oO]([+#!?]*)$/.test(token)) {
        return token.replace(/^[0oO]-[0oO]-[0oO]/, 'O-O-O');
    }
    if (/^[0oO]-[0oO]([+#!?]*)$/.test(token)) {
        return token.replace(/^[0oO]-[0oO]/, 'O-O');
    }
    return token;
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanToken(token) {
    return token.replace(/^[.,!?;:'"()[\]`*~]+|[.,!?;:'"()[\]`*~]+$/g, '');
}

/**
 * Extracts a legal SAN move from a free-form LLM response.
 * Four-stage strategy (stops at first match):
 *   1. Exact match of trimmed (castling-normalized) response against legal moves.
 *   2. Normalized exact match (strips check/mate/quality annotations).
 *   3. Exact or normalized match on individual whitespace-split tokens (markdown-stripped).
 *   4. Longest-first whole-word regex match against the full response text.
 */
export function parseMoveFromResponse(responseText, legalMoves) {
    if (typeof responseText !== 'string' || !Array.isArray(legalMoves) || legalMoves.length === 0) {
        return null;
    }

    const trimmed = responseText.trim();
    if (!trimmed) return null;

    const normalizedText = trimmed.replace(/\b[0oO]-[0oO]-[0oO]\b/g, 'O-O-O').replace(/\b[0oO]-[0oO]\b/g, 'O-O');
    const legalSet = new Set(legalMoves);

    // Pre-compute normalized → canonical map once
    const normalizedToCanonical = new Map();
    for (const m of legalMoves) {
        const norm = stripAnnotations(m);
        if (!normalizedToCanonical.has(norm)) {
            normalizedToCanonical.set(norm, m);
        }
    }

    // Stage 1 — exact (with castling normalization)
    const exactCandidate = normalizeCastling(trimmed);
    if (legalSet.has(exactCandidate)) return exactCandidate;

    // Stage 2 — normalized exact
    const normTrimmed = stripAnnotations(exactCandidate);
    if (normalizedToCanonical.has(normTrimmed)) return normalizedToCanonical.get(normTrimmed);

    // Stage 3 — token-by-token (strips punctuation and markdown delimiters)
    const tokens = normalizedText.split(/\s+/);
    for (const token of tokens) {
        const cleaned = normalizeCastling(cleanToken(token));
        if (!cleaned) continue;
        if (legalSet.has(cleaned)) return cleaned;
        const normClean = stripAnnotations(cleaned);
        if (normalizedToCanonical.has(normClean)) return normalizedToCanonical.get(normClean);
    }

    // Stage 4 — whole-word substring, longest first (original annotations)
    const sortedByLength = [...legalMoves].sort((a, b) => b.length - a.length);
    for (const m of sortedByLength) {
        const escaped = escapeRegExp(m);
        if (new RegExp(`(?<![a-zA-Z0-9])${escaped}(?![a-zA-Z0-9])`).test(normalizedText)) {
            return m;
        }
    }

    // Stage 4b — whole-word substring, longest first (stripped annotations)
    const sortedNorm = [...normalizedToCanonical.keys()].sort((a, b) => b.length - a.length);
    for (const norm of sortedNorm) {
        const escaped = escapeRegExp(norm);
        if (new RegExp(`(?<![a-zA-Z0-9])${escaped}(?![a-zA-Z0-9])`).test(normalizedText)) {
            return normalizedToCanonical.get(norm);
        }
    }

    return null;
}
