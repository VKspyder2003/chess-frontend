import test from 'node:test';
import assert from 'node:assert/strict';
import {
    parsePosition,
    applyLegalMove,
    getGameOverDetails,
} from '../netlify/functions/lib/chess.service.mjs';
import { ERROR_CODES } from '../netlify/functions/lib/errors.mjs';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CHECKMATE_WHITE_WINS_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'; // Fool's mate: Black wins
const STALEMATE_FEN = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
const INSUFFICIENT_MATERIAL_FEN = '8/8/8/8/4k3/8/4K3/8 w - - 0 1';
const FIFTY_MOVE_FEN = '8/8/8/8/4k3/8/4K2R/8 w - - 100 60';
const CASTLING_FEN = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
const PROMOTION_FEN = '8/P7/8/8/8/8/7k/4K3 w - - 0 1';

test('parsePosition validates valid starting position', () => {
    const pos = parsePosition(START_FEN, 'w');
    assert.equal(pos.gameOver, false);
    assert.equal(pos.winner, null);
    assert.equal(pos.reason, null);
    assert.equal(pos.turnName, 'white');
    assert.equal(pos.moveNumber, 1);
    assert.equal(pos.legalMoves.length, 20);
});

test('parsePosition rejects invalid FEN with 400 INVALID_FEN', () => {
    assert.throws(
        () => parsePosition('not-a-valid-fen', 'w'),
        (err) => err.code === ERROR_CODES.INVALID_FEN && err.status === 400
    );
});

test('parsePosition rejects turn mismatch with 400 TURN_MISMATCH', () => {
    assert.throws(
        () => parsePosition(START_FEN, 'b'),
        (err) => err.code === ERROR_CODES.TURN_MISMATCH && err.status === 400
    );
});

test('parsePosition detects checkmate correctly (winner is opposite of side to move)', () => {
    const pos = parsePosition(CHECKMATE_WHITE_WINS_FEN, 'w');
    assert.equal(pos.gameOver, true);
    assert.equal(pos.winner, 'black');
    assert.equal(pos.reason, 'checkmate');
    assert.equal(pos.legalMoves.length, 0);
});

test('parsePosition distinguishes stalemate from checkmate (winner must be null)', () => {
    const pos = parsePosition(STALEMATE_FEN, 'b');
    assert.equal(pos.gameOver, true);
    assert.equal(pos.winner, null);
    assert.equal(pos.reason, 'stalemate');
    assert.equal(pos.legalMoves.length, 0);
});

test('parsePosition detects pre-move draws before calling LLM', () => {
    const insufficient = parsePosition(INSUFFICIENT_MATERIAL_FEN, 'w');
    assert.equal(insufficient.gameOver, true);
    assert.equal(insufficient.winner, null);
    assert.equal(insufficient.reason, 'insufficient_material');
    assert.ok(insufficient.legalMoves.length > 0);

    const fifty = parsePosition(FIFTY_MOVE_FEN, 'w');
    assert.equal(fifty.gameOver, true);
    assert.equal(fifty.winner, null);
    assert.equal(fifty.reason, 'fifty_move_rule');
    assert.ok(fifty.legalMoves.length > 0);
});

test('applyLegalMove supports kingside/queenside castling, promotion, underpromotion, and rejects illegal moves', () => {
    const castleKingside = parsePosition(CASTLING_FEN, 'w');
    const ks = applyLegalMove(castleKingside.chess, 'O-O');
    assert.equal(ks.san, 'O-O');
    assert.equal(ks.gameOver, false);

    const castleQueenside = parsePosition(CASTLING_FEN, 'w');
    const qs = applyLegalMove(castleQueenside.chess, 'O-O-O');
    assert.equal(qs.san, 'O-O-O');
    assert.equal(qs.gameOver, false);

    const promoPos = parsePosition(PROMOTION_FEN, 'w');
    const promoted = applyLegalMove(promoPos.chess, 'a8=Q');
    assert.equal(promoted.san, 'a8=Q');
    assert.equal(promoted.moveResult.promotion, 'q');

    const underPromoPos = parsePosition(PROMOTION_FEN, 'w');
    const underPromoted = applyLegalMove(underPromoPos.chess, 'a8=N');
    assert.equal(underPromoted.san, 'a8=N');
    assert.equal(underPromoted.moveResult.promotion, 'n');

    const freshPos = parsePosition(START_FEN, 'w');
    assert.throws(
        () => applyLegalMove(freshPos.chess, 'Ke5'),
        (err) => err.code === ERROR_CODES.INVALID_LLM_MOVE && err.status === 422
    );

    // Post-move checkmate detection (Fool's mate)
    const preMate = parsePosition('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', 'b');
    const mated = applyLegalMove(preMate.chess, 'Qh4#');
    assert.equal(mated.gameOver, true);
    assert.equal(mated.winner, 'black');
    assert.equal(mated.reason, 'checkmate');
    assert.deepEqual(getGameOverDetails(preMate.chess), {
        gameOver: true,
        winner: 'black',
        reason: 'checkmate',
    });
});
