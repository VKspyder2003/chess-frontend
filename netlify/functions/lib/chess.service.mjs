import { Chess } from 'chess.js';
import { AppError, ERROR_CODES } from './errors.mjs';

/**
 * Classifies terminal game states without assuming zero legal moves means checkmate.
 * Note: Threefold repetition cannot be detected from a single stateless FEN without move history.
 */
export function getGameOverDetails(chess) {
    if (chess.isCheckmate()) {
        return {
            gameOver: true,
            winner: chess.turn() === 'w' ? 'black' : 'white',
            reason: 'checkmate',
        };
    }
    if (chess.isStalemate()) {
        return {
            gameOver: true,
            winner: null,
            reason: 'stalemate',
        };
    }
    if (chess.isInsufficientMaterial()) {
        return {
            gameOver: true,
            winner: null,
            reason: 'insufficient_material',
        };
    }
    if (typeof chess.isDrawByFiftyMoves === 'function' && chess.isDrawByFiftyMoves()) {
        return {
            gameOver: true,
            winner: null,
            reason: 'fifty_move_rule',
        };
    }
    if (chess.isDraw()) {
        return {
            gameOver: true,
            winner: null,
            reason: 'draw',
        };
    }
    return {
        gameOver: false,
        winner: null,
        reason: null,
    };
}

export function getMoveNumber(fen) {
    const parts = fen.split(/\s+/);
    const parsed = Number.parseInt(parts[5], 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/**
 * Parses and validates a FEN position and verifies side-to-move matches the requested turn.
 */
export function parsePosition(fen, expectedTurn) {
    let chess;
    try {
        chess = new Chess(fen);
    } catch {
        throw new AppError(ERROR_CODES.INVALID_FEN, 'Invalid FEN string');
    }

    if (chess.turn() !== expectedTurn) {
        throw new AppError(
            ERROR_CODES.TURN_MISMATCH,
            `Requested turn "${expectedTurn}" does not match FEN side to move "${chess.turn()}"`
        );
    }

    const legalMoves = chess.moves();
    const gameOverDetails = getGameOverDetails(chess);

    return {
        chess,
        legalMoves,
        moveNumber: getMoveNumber(fen),
        turnName: expectedTurn === 'w' ? 'white' : 'black',
        ...gameOverDetails,
    };
}

/**
 * Applies a SAN move strictly and returns move metadata + post-move game state.
 */
export function applyLegalMove(chess, san) {
    let moveResult;
    try {
        moveResult = chess.move(san);
    } catch {
        throw new AppError(
            ERROR_CODES.INVALID_LLM_MOVE,
            `Move "${san}" is not legal in the current position`
        );
    }

    if (!moveResult) {
        throw new AppError(
            ERROR_CODES.INVALID_LLM_MOVE,
            `Move "${san}" is not legal in the current position`
        );
    }

    const gameOverDetails = getGameOverDetails(chess);

    return {
        moveResult,
        san: moveResult.san,
        fen: chess.fen(),
        ...gameOverDetails,
    };
}
