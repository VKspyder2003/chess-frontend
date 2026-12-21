import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, act } from '@testing-library/react';
import ThinkClock from './ThinkClock';

beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
});

afterEach(() => {
    jest.useRealTimers();
});

test('ThinkClock ticks while running, pauses cleanly, resumes, and resets', () => {
    const start = Date.now();
    const { rerender } = render(<ThinkClock baseMs={0} isRunning={false} startedAt={null} />);
    expect(screen.getByTestId('think-clock')).toHaveTextContent('00:00');

    // Start running
    rerender(<ThinkClock baseMs={0} isRunning startedAt={start} />);
    act(() => {
        jest.advanceTimersByTime(2200);
    });
    expect(screen.getByTestId('think-clock')).toHaveTextContent('00:02');

    // Pause with accumulated baseMs
    rerender(<ThinkClock baseMs={2200} isRunning={false} startedAt={null} />);
    act(() => {
        jest.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('think-clock')).toHaveTextContent('00:02');

    // Resume from baseMs
    const resumeStart = Date.now();
    rerender(<ThinkClock baseMs={2200} isRunning startedAt={resumeStart} />);
    act(() => {
        jest.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('think-clock')).toHaveTextContent('00:04');

    // Reset
    rerender(<ThinkClock baseMs={0} isRunning={false} startedAt={null} />);
    expect(screen.getByTestId('think-clock')).toHaveTextContent('00:00');
});
