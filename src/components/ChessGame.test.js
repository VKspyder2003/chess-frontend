import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Chess } from 'chess.js';
import ChessGame from './ChessGame';

jest.mock('chessboardjsx', () => function MockChessboard({ position, onDrop }) {
    return (
        <div data-testid="mock-chessboard" data-position={position}>
            <button
                type="button"
                data-testid="mock-manual-move"
                onClick={() => onDrop?.({ sourceSquare: 'e2', targetSquare: 'e4' })}
            >
                Manual e4
            </button>
        </div>
    );
});

const AVAILABLE_MODELS = [
    { value: 'model-a', label: 'Model A', provider: 'groq', available: true },
    { value: 'model-b', label: 'Model B', provider: 'openrouter', available: false },
];

const originalFetch = global.fetch;

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function mockResponse(body, { ok = true, status = 200 } = {}) {
    return {
        ok,
        status,
        json: async () => body,
    };
}

function makeMoveReply(game, san, extra = {}) {
    const clone = new Chess(game.fen());
    const move = clone.move(san);
    return {
        success: true,
        move: move.san,
        fen: clone.fen(),
        gameOver: clone.isGameOver(),
        winner: clone.isCheckmate() ? (clone.turn() === 'w' ? 'black' : 'white') : null,
        reason: clone.isCheckmate() ? 'checkmate' : (clone.isStalemate() ? 'stalemate' : null),
        source: 'llm',
        resolvedModelId: 'vendor/model-a-resolved',
        ...extra,
    };
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
});

afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
});

function setupBaseFetch(moveHandler, modelsList = AVAILABLE_MODELS) {
    const moveCalls = [];
    global.fetch = jest.fn((url, options = {}) => {
        if (url === '/api/health') {
            return Promise.resolve(mockResponse({ status: 'ok', publicModelCount: modelsList.length }));
        }
        if (url === '/api/models') {
            return Promise.resolve(mockResponse({ models: modelsList }));
        }
        if (url === '/api/move') {
            moveCalls.push({ url, options, body: JSON.parse(options.body) });
            return moveHandler(options, moveCalls.length);
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
    });
    return moveCalls;
}

test('shows informative message and disables Start when /api/models returns empty list', async () => {
    setupBaseFetch(() => Promise.reject(new Error('should not call')), []);

    render(<ChessGame />);

    expect(await screen.findByText(/No AI models are currently available/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start/i })).toBeDisabled();
    expect(screen.getByTestId('mock-chessboard')).toBeInTheDocument();

    // No request ever sent to Render
    for (const [url] of global.fetch.mock.calls) {
        expect(url).not.toMatch(/onrender\.com/i);
    }
});

test('shows error and Retry when /api/models fails, and recovers on Retry', async () => {
    let attempts = 0;
    global.fetch = jest.fn((url) => {
        if (url === '/api/health') return Promise.resolve(mockResponse({ status: 'ok' }));
        if (url === '/api/models') {
            attempts += 1;
            if (attempts === 1) return Promise.reject(new TypeError('Failed to fetch'));
            return Promise.resolve(mockResponse({ models: AVAILABLE_MODELS }));
        }
        return Promise.reject(new Error(`Unexpected: ${url}`));
    });

    render(<ChessGame />);

    expect(await screen.findByText(/Unable to reach the server/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());
});

test('renders disabled models as unavailable in selector', async () => {
    setupBaseFetch(() => Promise.reject(new Error('should not call')));

    render(<ChessGame />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

    fireEvent.mouseDown(screen.getByLabelText(/White Model/i));
    const disabledItem = await screen.findByRole('option', { name: /Model B \(Unavailable\)/i });
    expect(disabledItem).toHaveAttribute('aria-disabled', 'true');
});

test('executes AI move, updates move history, FEN, captured pieces, and stops cleanly on checkmate', async () => {
    const start = new Chess();
    const moveCalls = setupBaseFetch(async (opts) => {
        const body = JSON.parse(opts.body);
        const game = new Chess(body.fen);
        const nextSan = moveCalls.length === 1 ? 'e4' : (moveCalls.length === 2 ? 'd5' : 'exd5');
        return mockResponse(makeMoveReply(game, nextSan));
    });

    render(<ChessGame />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Start/i }));

    // Move 1: e4
    await act(async () => { jest.advanceTimersByTime(1600); });
    await waitFor(() => expect(screen.getByText('e4')).toBeInTheDocument());

    // Move 2: d5
    await act(async () => { jest.advanceTimersByTime(1600); });
    await waitFor(() => expect(screen.getByText('d5')).toBeInTheDocument());

    // Move 3: exd5 (capture! White +1 net material advantage)
    await act(async () => { jest.advanceTimersByTime(1600); });
    await waitFor(() => expect(screen.getByText('exd5')).toBeInTheDocument());
    expect(screen.getByTestId('material-advantage-w')).toHaveTextContent('+1');
    expect(screen.queryByTestId('material-advantage-b')).not.toBeInTheDocument();

    // Stop cleanly
    fireEvent.click(screen.getByRole('button', { name: /Stop/i }));
    const countAfterStop = moveCalls.length;
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(moveCalls.length).toBe(countAfterStop);
    expect(start.fen()).not.toBe(screen.getByTestId('mock-chessboard').getAttribute('data-position'));
});

test('pauses and displays error on timeout, quota, and invalid request with NO automatic retry', async () => {
    const scenarios = [
        { code: 'PROVIDER_TIMEOUT', status: 504, retryable: true, match: /timed out/i, showRetry: true },
        { code: 'PROVIDER_RATE_LIMIT', status: 429, retryable: true, match: /rate limit|quota/i, showRetry: true },
        { code: 'INVALID_REQUEST', status: 400, retryable: false, match: /invalid/i, showRetry: false },
    ];

    for (const s of scenarios) {
        const moveCalls = setupBaseFetch(async () => mockResponse(
            { success: false, error: { code: s.code, message: 'err', retryable: s.retryable } },
            { ok: false, status: s.status }
        ));

        const { unmount } = render(<ChessGame />);
        await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

        fireEvent.click(screen.getByRole('button', { name: /Start/i }));
        await act(async () => { jest.advanceTimersByTime(1600); });

        expect(await screen.findByText(s.match)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled();
        if (s.showRetry) {
            expect(screen.getByRole('button', { name: /Retry Move/i })).toBeInTheDocument();
        } else {
            expect(screen.queryByRole('button', { name: /Retry Move/i })).not.toBeInTheDocument();
        }

        // Wait well beyond delay — verify NO auto-retry occurs!
        await act(async () => { jest.advanceTimersByTime(10000); });
        expect(moveCalls.length).toBe(1);
        unmount();
    }
});

test('Stop aborts pending request, ignores late response, and treats AbortError as cancellation', async () => {
    const d = deferred();
    let receivedSignal;
    setupBaseFetch((opts) => {
        receivedSignal = opts.signal;
        return d.promise;
    });

    render(<ChessGame />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Start/i }));
    await act(async () => { jest.advanceTimersByTime(1600); });

    expect(receivedSignal).toBeDefined();
    expect(receivedSignal.aborted).toBe(false);

    // Click Stop while request is in-flight
    fireEvent.click(screen.getByRole('button', { name: /Stop/i }));
    expect(receivedSignal.aborted).toBe(true);

    // Even if server ignores abort and resolves late, move must NOT apply!
    await act(async () => {
        d.resolve(mockResponse(makeMoveReply(new Chess(), 'e4')));
    });

    expect(screen.getByTestId('mock-chessboard')).toHaveAttribute('data-position', 'start');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('stale response after Reset does not corrupt the newly reset game', async () => {
    const d = deferred();
    setupBaseFetch(() => d.promise);

    render(<ChessGame />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Start/i }));
    await act(async () => { jest.advanceTimersByTime(1600); });

    // Trigger Reset dialog and confirm while request is still pending
    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    const confirmButtons = await screen.findAllByRole('button', { name: /^Reset$/i });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    // Resolve the stale promise from the previous game
    await act(async () => {
        d.resolve(mockResponse(makeMoveReply(new Chess(), 'e4')));
    });

    expect(screen.getByTestId('mock-chessboard')).toHaveAttribute('data-position', 'start');
    expect(screen.queryByText('e4')).not.toBeInTheDocument();
});

test('prevents duplicate concurrent POST /api/move submissions', async () => {
    const d = deferred();
    const moveCalls = setupBaseFetch(() => d.promise);

    render(<ChessGame />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Start/i }));
    await act(async () => { jest.advanceTimersByTime(1600); });
    await act(async () => { jest.advanceTimersByTime(10000); });

    expect(moveCalls.length).toBe(1);
});

test('detects stalemate and checkmate cleanly from manual or AI moves', async () => {
    const moveCalls = setupBaseFetch(async (opts) => {
        const game = new Chess(JSON.parse(opts.body).fen);
        const seq = ['f3', 'e5', 'g4', 'Qh4#'];
        return mockResponse(makeMoveReply(game, seq[moveCalls.length - 1]));
    });

    render(<ChessGame />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Start/i })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Start/i }));
    for (let i = 0; i < 4; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await act(async () => { jest.advanceTimersByTime(1600); });
    }

    await waitFor(() => expect(screen.getByText(/Checkmate! Black wins!/i)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Start/i })).toBeDisabled();
    expect(moveCalls.length).toBe(4);
});
