import {
    API_ENDPOINTS,
    ApiError,
    fetchHealth,
    fetchModels,
    requestMove,
    getFriendlyErrorMessage,
} from './api';

const originalFetch = global.fetch;

afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
});

test('uses same-origin relative /api/* paths and never references Render', () => {
    expect(API_ENDPOINTS.MOVE).toBe('/api/move');
    expect(API_ENDPOINTS.MODELS).toBe('/api/models');
    expect(API_ENDPOINTS.HEALTH).toBe('/api/health');
    for (const url of Object.values(API_ENDPOINTS)) {
        expect(url).not.toMatch(/onrender\.com/i);
    }
});

test('fetchModels and fetchHealth return parsed payloads from relative routes', async () => {
    global.fetch = jest.fn()
        .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: async () => ({ status: 'ok', publicModelCount: 0 }),
        })
        .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: async () => ({ models: [] }),
        });

    const health = await fetchHealth();
    const models = await fetchModels();

    expect(global.fetch.mock.calls[0][0]).toBe('/api/health');
    expect(global.fetch.mock.calls[1][0]).toBe('/api/models');
    expect(health.status).toBe('ok');
    expect(models).toEqual([]);
});

test('requestMove sends { fen, turn, model } to POST /api/move', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, move: 'e4', fen: 'new-fen', gameOver: false }),
    });

    const data = await requestMove({ fen: 'start-fen', turn: 'w', model: 'test-model' });
    expect(data.move).toBe('e4');
    expect(global.fetch).toHaveBeenCalledWith(
        '/api/move',
        expect.objectContaining({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fen: 'start-fen', turn: 'w', model: 'test-model' }),
        })
    );
});

test('requestMove maps non-2xx backend errors into typed ApiError', async () => {
    global.fetch = jest.fn()
        .mockResolvedValueOnce({
            ok: false,
            status: 429,
            json: async () => ({
                success: false,
                error: { code: 'PROVIDER_RATE_LIMIT', message: 'rate limited', retryable: true },
            }),
        })
        .mockResolvedValueOnce({
            ok: false,
            status: 504,
            json: async () => ({
                success: false,
                error: { code: 'PROVIDER_TIMEOUT', message: 'timeout', retryable: true },
            }),
        })
        .mockResolvedValueOnce({
            ok: false,
            status: 400,
            json: async () => ({
                success: false,
                error: { code: 'INVALID_REQUEST', message: 'bad', retryable: false },
            }),
        });

    await expect(requestMove({ fen: 'f', turn: 'w', model: 'm' })).rejects.toMatchObject({
        code: 'PROVIDER_RATE_LIMIT',
        status: 429,
        retryable: true,
    });
    await expect(requestMove({ fen: 'f', turn: 'w', model: 'm' })).rejects.toMatchObject({
        code: 'PROVIDER_TIMEOUT',
        status: 504,
        retryable: true,
    });
    await expect(requestMove({ fen: 'f', turn: 'w', model: 'm' })).rejects.toMatchObject({
        code: 'INVALID_REQUEST',
        status: 400,
        retryable: false,
    });

    const msg = getFriendlyErrorMessage(new ApiError('PROVIDER_TIMEOUT', 'x', { status: 504 }));
    expect(msg).toMatch(/timed out/i);
});

test('requestMove preserves intentional caller AbortError', async () => {
    const controller = new AbortController();
    global.fetch = jest.fn().mockImplementation((_url, { signal }) => new Promise((_res, rej) => {
        signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            rej(err);
        });
    }));

    const promise = requestMove({ fen: 'f', turn: 'w', model: 'm', signal: controller.signal });
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
});
