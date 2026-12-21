import { Chess } from 'chess.js';
import {
    formatTime,
    computeStatus,
    computeBoardMaterialBalance,
    computeCapturesFromHistory,
    getPgnResult,
    buildPgnWithHeaders,
} from './chess';

test('formatTime handles zero, negative, and multi-minute values', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(-5000)).toBe('00:00');
    expect(formatTime(5900)).toBe('00:05');
    expect(formatTime(65000)).toBe('01:05');
});

test('computeBoardMaterialBalance handles equal queen trade and pawn promotion', () => {
    // Equal queen trade -> 0 net advantage (old bug showed +9 for both sides!)
    const queenTrade = new Chess('rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1');
    expect(computeBoardMaterialBalance(queenTrade)).toEqual({
        whiteMaterial: 30,
        blackMaterial: 30,
        advantage: 0,
    });

    // Promotion adds +8 net material for White
    const promo = new Chess('Q7/8/8/8/8/8/7k/4K3 b - - 0 1');
    expect(computeBoardMaterialBalance(promo).advantage).toBe(9);
});

test('computeCapturesFromHistory tracks captured pieces by capturing side', () => {
    const game = new Chess();
    game.move('e4');
    game.move('d5');
    game.move('exd5');
    game.move('Qxd5');

    expect(computeCapturesFromHistory(game)).toEqual({
        white: ['p'],
        black: ['p'],
    });
});

test('computeStatus and getPgnResult handle checkmate, stalemate, check, and turns', () => {
    const fresh = new Chess();
    expect(computeStatus(fresh)).toBe('White to move');
    expect(getPgnResult(fresh)).toBe('*');

    const mate = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    expect(computeStatus(mate)).toBe('Checkmate! Black wins!');
    expect(getPgnResult(mate)).toBe('0-1');

    const stalemate = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(computeStatus(stalemate)).toBe('Draw by Stalemate');
    expect(getPgnResult(stalemate)).toBe('1/2-1/2');
});

test('buildPgnWithHeaders includes Seven Tag Roster headers without mutating live game', () => {
    const game = new Chess();
    game.move('e4');
    game.move('e5');

    const pgn = buildPgnWithHeaders(game, {
        whiteName: 'Model A',
        blackName: 'Model B',
        date: '2026-12-21',
    });

    expect(pgn).toContain('[Event "AI Chess Arena"]');
    expect(pgn).toContain('[Date "2026.12.21"]');
    expect(pgn).toContain('[White "Model A"]');
    expect(pgn).toContain('[Black "Model B"]');
    expect(pgn).toContain('[Result "*"]');
    expect(pgn).toContain('1. e4 e5');
    expect(game.getHeaders().White).toBe('?');
});
