import { Chess } from 'chess.js';

export const PIECE_SYMBOLS = {
    w: { p: '♙', n: '♘', b: '♗', r: '♖', q: '♕', k: '♔' },
    b: { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' },
};

export const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function formatTime(ms) {
    const safeMs = Math.max(0, Number(ms) || 0);
    const totalSec = Math.floor(safeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function computeStatus(game) {
    if (game.isCheckmate()) return `Checkmate! ${game.turn() === 'w' ? 'Black' : 'White'} wins!`;
    if (game.isStalemate()) return 'Draw by Stalemate';
    if (game.isThreefoldRepetition()) return 'Draw by Threefold Repetition';
    if (game.isInsufficientMaterial()) return 'Draw by Insufficient Material';
    if (game.isDraw()) return 'Draw (50-move rule)';
    if (game.isCheck()) return `Check! ${game.turn() === 'w' ? 'White' : 'Black'} to move`;
    return game.turn() === 'w' ? 'White to move' : 'Black to move';
}

/**
 * Computes net material balance from actual pieces on the board.
 * Unlike summing captured pieces, this accurately accounts for equal trades and pawn promotions.
 */
export function computeBoardMaterialBalance(game) {
    let whiteMaterial = 0;
    let blackMaterial = 0;
    for (const rank of game.board()) {
        for (const square of rank) {
            if (!square) continue;
            const value = PIECE_VALUES[square.type] || 0;
            if (square.color === 'w') whiteMaterial += value;
            else blackMaterial += value;
        }
    }
    return {
        whiteMaterial,
        blackMaterial,
        advantage: whiteMaterial - blackMaterial, // > 0 means White leads; < 0 means Black leads
    };
}

export function computeCapturesFromHistory(game) {
    const white = [];
    const black = [];
    for (const move of game.history({ verbose: true })) {
        if (!move.captured) continue;
        if (move.color === 'w') white.push(move.captured);
        else black.push(move.captured);
    }
    return { white, black };
}

export function getPgnResult(game) {
    if (game.isCheckmate()) {
        return game.turn() === 'w' ? '0-1' : '1-0';
    }
    if (game.isGameOver()) {
        return '1/2-1/2';
    }
    return '*';
}

/**
 * Exports PGN with standard Seven Tag Roster headers without mutating the live Chess instance.
 */
export function buildPgnWithHeaders(game, {
    whiteName = 'White',
    blackName = 'Black',
    date = new Date().toISOString().slice(0, 10),
} = {}) {
    const pgnGame = new Chess();
    const rawPgn = game.pgn();
    if (rawPgn) {
        pgnGame.loadPgn(rawPgn);
    }
    pgnGame.setHeader('Event', 'AI Chess Arena');
    pgnGame.setHeader('Site', 'Local / Netlify');
    pgnGame.setHeader('Date', date.replace(/-/g, '.'));
    pgnGame.setHeader('Round', '1');
    pgnGame.setHeader('White', whiteName);
    pgnGame.setHeader('Black', blackName);
    pgnGame.setHeader('Result', getPgnResult(game));
    return pgnGame.pgn();
}
