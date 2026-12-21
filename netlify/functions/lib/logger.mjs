export function createLogger({ sink = console, enabled = true } = {}) {
    function emit(level, message, meta) {
        if (!enabled) return;
        const entry = {
            ts: new Date().toISOString(),
            level,
            msg: message,
            ...(meta && Object.keys(meta).length > 0 ? meta : {}),
        };
        const line = JSON.stringify(entry);
        if (level === 'error' && typeof sink.error === 'function') {
            sink.error(line);
        } else if (level === 'warn' && typeof sink.warn === 'function') {
            sink.warn(line);
        } else if (typeof sink.log === 'function') {
            sink.log(line);
        }
    }

    return {
        info: (message, meta) => emit('info', message, meta),
        warn: (message, meta) => emit('warn', message, meta),
        error: (message, meta) => emit('error', message, meta),
    };
}
