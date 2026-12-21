import test from 'node:test';
import assert from 'node:assert/strict';
import {
    parseMoveFromResponse,
    normalizeCastling,
    stripAnnotations,
    buildChatUserMessage,
    buildRetryUserMessage,
} from '../netlify/functions/lib/prompt.mjs';

test('stripAnnotations and normalizeCastling handle SAN suffixes and castling variants', () => {
    assert.equal(stripAnnotations('Qh4#'), 'Qh4');
    assert.equal(stripAnnotations('Bb5+'), 'Bb5');
    assert.equal(stripAnnotations('e4!'), 'e4');
    assert.equal(normalizeCastling('0-0'), 'O-O');
    assert.equal(normalizeCastling('0-0-0'), 'O-O-O');
    assert.equal(normalizeCastling('o-o+'), 'O-O+');
    assert.equal(normalizeCastling('0-0-0#'), 'O-O-O#');
});

test('parseMoveFromResponse extracts exact, normalized, markdown, and castling moves', () => {
    const legalMoves = ['e4', 'Nf3', 'O-O', 'O-O-O', 'Qh5+', 'e8=Q', 'e8=N+'];

    assert.equal(parseMoveFromResponse('e4', legalMoves), 'e4');
    assert.equal(parseMoveFromResponse('  Nf3  ', legalMoves), 'Nf3');
    assert.equal(parseMoveFromResponse('Qh5', legalMoves), 'Qh5+');
    assert.equal(parseMoveFromResponse('`e4`', legalMoves), 'e4');
    assert.equal(parseMoveFromResponse('**Nf3**', legalMoves), 'Nf3');
    assert.equal(parseMoveFromResponse('I will play e4.', legalMoves), 'e4');
    assert.equal(parseMoveFromResponse('0-0', legalMoves), 'O-O');
    assert.equal(parseMoveFromResponse('0-0-0', legalMoves), 'O-O-O');
    assert.equal(parseMoveFromResponse('Move: 0-0-0.', legalMoves), 'O-O-O');
    assert.equal(parseMoveFromResponse('e8=Q', legalMoves), 'e8=Q');
    assert.equal(parseMoveFromResponse('e8=N', legalMoves), 'e8=N+');
    // Stage 4 regex matches when non-whitespace delimiters surround the move
    assert.equal(parseMoveFromResponse('best/Qh5+/now', legalMoves), 'Qh5+');
    assert.equal(parseMoveFromResponse('choice:e8=N/strong', legalMoves), 'e8=N+');
});

test('parseMoveFromResponse rejects illegal, empty, and non-string outputs', () => {
    const legalMoves = ['e4', 'd4', 'Nf3'];

    assert.equal(parseMoveFromResponse('', legalMoves), null);
    assert.equal(parseMoveFromResponse('   ', legalMoves), null);
    assert.equal(parseMoveFromResponse(null, legalMoves), null);
    assert.equal(parseMoveFromResponse(undefined, legalMoves), null);
    assert.equal(parseMoveFromResponse(42, legalMoves), null);
    assert.equal(parseMoveFromResponse('Ke8', legalMoves), null);
    assert.equal(parseMoveFromResponse('I resign', legalMoves), null);
    assert.equal(parseMoveFromResponse('e4', []), null);
});

test('prompt builders include FEN, turn, move number, legal moves, and invalid snippet on retry', () => {
    const userMsg = buildChatUserMessage('fen-str', ['e4', 'd4'], 'white', 1);
    assert.match(userMsg, /Position \(FEN\): fen-str/);
    assert.match(userMsg, /Move number: 1/);
    assert.match(userMsg, /You are playing: white/);
    assert.match(userMsg, /Legal moves: e4, d4/);

    const retryMsg = buildRetryUserMessage('fen-str', ['e4', 'd4'], 'white', 1, 'Ke9');
    assert.match(retryMsg, /"Ke9"/);
    assert.match(retryMsg, /EXACTLY ONE move/);
});
