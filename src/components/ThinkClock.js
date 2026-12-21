import React, { useState, useEffect } from 'react';
import { formatTime } from '../utils/chess';

/**
 * Isolated thinking clock component.
 * Ticking lives strictly inside this leaf component so 200ms updates never
 * re-render the Chessboard, model selectors, or move history list.
 */
function ThinkClock({ baseMs = 0, isRunning = false, startedAt = null }) {
    const [tickMs, setTickMs] = useState(0);

    useEffect(() => {
        if (!isRunning || startedAt == null) {
            setTickMs(0);
            return undefined;
        }
        const update = () => setTickMs(Math.max(0, Date.now() - startedAt));
        update();
        const interval = setInterval(update, 200);
        return () => clearInterval(interval);
    }, [isRunning, startedAt]);

    const displayMs = baseMs + (isRunning && startedAt != null ? tickMs : 0);
    return <span data-testid="think-clock">{formatTime(displayMs)}</span>;
}

export default ThinkClock;
