import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Chessboard from 'chessboardjsx';
import { Chess } from 'chess.js';
import {
    Alert, Button, Typography, Select, MenuItem, Box, Chip,
    Paper, CircularProgress, Divider, FormControl, InputLabel,
    List, ListItem, Slider, Tooltip, Dialog, DialogTitle,
    DialogContent, DialogContentText, DialogActions, Switch, FormControlLabel
} from '@mui/material';
import ThinkClock from './ThinkClock';
import {
    ApiError,
    fetchHealth,
    fetchModels,
    requestMove,
    getFriendlyErrorMessage,
} from '../services/api';
import {
    PIECE_SYMBOLS,
    PIECE_VALUES,
    computeStatus,
    computeBoardMaterialBalance,
    computeCapturesFromHistory,
    buildPgnWithHeaders,
} from '../utils/chess';

// ── Theme definitions (preserved from existing UI) ──────────────────────────
const getTheme = (isDark) => ({
    bg: isDark ? '#1a1a2e' : '#f0f2f5',
    paper: isDark ? '#16213e' : '#ffffff',
    headerBg: isDark ? '#0f3460' : '#1976d2',
    headerTitle: isDark ? '#e94560' : '#ffffff',
    headerSub: isDark ? '#8899bb' : '#bbdefb',
    textMain: isDark ? '#e0e0e0' : '#1e293b',
    textMuted: isDark ? '#90a4ae' : '#64748b',
    primary: isDark ? '#90caf9' : '#1976d2',
    accent: isDark ? '#e94560' : '#d32f2f',
    border: isDark ? '#3a4a6a' : '#cbd5e1',
    menuBg: isDark ? '#1a2744' : '#ffffff',
    activeBg: isDark ? 'rgba(233,69,96,0.07)' : 'rgba(25,118,210,0.07)',
    activeBorder: isDark ? 'rgba(233,69,96,0.28)' : 'rgba(25,118,210,0.28)',
    boardBorder: isDark ? '#0f3460' : '#1976d2',
    boardDark: isDark ? '#1a3a5c' : '#b58863',
    boardLight: isDark ? '#e8d5b7' : '#f0d9b5',
    moveListBg: isDark ? '#0d1b2a' : '#f8fafc',
    moveListHover: isDark ? '#132032' : '#f1f5f9',
    moveListBorder: isDark ? '#1a2a3a' : '#e2e8f0',
    buttonStartBg: isDark ? '#1565c0' : '#1976d2',
    buttonStartHover: isDark ? '#0d47a1' : '#115293',
    buttonStopBg: isDark ? '#c62828' : '#d32f2f',
    buttonStopHover: isDark ? '#b71c1c' : '#b71c1c',
    thinkingColor: isDark ? '#ffb74d' : '#b45309',
});

function CapturedPieces({ pieces, side, netAdvantage, t }) {
    if (pieces.length === 0 && netAdvantage <= 0) {
        return <Typography sx={{ color: t.textMuted, fontSize: 13, lineHeight: '24px' }}>—</Typography>;
    }
    const opponentColor = side === 'w' ? 'b' : 'w';
    const sorted = [...pieces].sort((a, b) => (PIECE_VALUES[b] || 0) - (PIECE_VALUES[a] || 0));
    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.2, flexWrap: 'wrap', minHeight: 24 }}>
            {sorted.map((piece, i) => (
                <Typography key={`${piece}-${i}`} sx={{ fontSize: 17, lineHeight: 1, color: t.textMain }}>
                    {PIECE_SYMBOLS[opponentColor][piece]}
                </Typography>
            ))}
            {netAdvantage > 0 && (
                <Typography
                    data-testid={`material-advantage-${side}`}
                    sx={{ color: t.primary, fontSize: 11, ml: 0.5, fontWeight: 'bold' }}
                >
                    +{netAdvantage}
                </Typography>
            )}
        </Box>
    );
}

function PlayerStrip({
    side,
    modelLabel,
    captures,
    netAdvantage,
    thinkMs,
    isThinking,
    thinkStartedAt,
    isActive,
    gameOver,
    t,
}) {
    const isWhite = side === 'w';
    return (
        <Box sx={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            px: 1.5, py: 0.75,
            bgcolor: isActive && !gameOver ? t.activeBg : 'transparent',
            border: isActive && !gameOver ? `1px solid ${t.activeBorder}` : '1px solid transparent',
            borderRadius: 1.5, transition: 'all 0.3s',
        }}>
            {/* Left: colour dot + name */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1 }}>
                <Box sx={{
                    width: 16, height: 16, borderRadius: '50%', flexShrink: 0,
                    bgcolor: isWhite ? '#f5f5f5' : '#212121',
                    border: `2px solid ${t.border}`,
                }} />
                <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 11, color: t.primary, fontWeight: 'bold', lineHeight: 1.2 }}>
                        {isWhite ? 'White' : 'Black'}
                    </Typography>
                    <Typography noWrap sx={{ fontSize: 10, color: t.textMuted, lineHeight: 1.2, maxWidth: 130 }}>
                        {modelLabel}
                    </Typography>
                </Box>
            </Box>
            {/* Centre: captured pieces & net material advantage */}
            <Box sx={{ flex: 1, px: 1 }}>
                <CapturedPieces pieces={captures} side={side} netAdvantage={netAdvantage} t={t} />
            </Box>
            {/* Right: isolated ticking clock */}
            <Box sx={{
                display: 'flex', alignItems: 'center', gap: 0.5,
                fontFamily: 'monospace', fontSize: 14, fontWeight: 'bold',
                color: isThinking ? t.thinkingColor : t.textMuted,
                flexShrink: 0,
            }}>
                {isThinking && <CircularProgress size={10} sx={{ color: t.thinkingColor }} />}
                <ThinkClock baseMs={thinkMs} isRunning={isThinking} startedAt={thinkStartedAt} />
            </Box>
        </Box>
    );
}

function ChessGame() {
    const gameRef = useRef(new Chess());

    // Chess state
    const [fen, setFen] = useState('start');
    const [lastMove, setLastMove] = useState(null);
    const [moveHistory, setMoveHistory] = useState([]);
    const [whiteCaptured, setWhiteCaptured] = useState([]);
    const [blackCaptured, setBlackCaptured] = useState([]);
    const [materialAdvantage, setMaterialAdvantage] = useState(0);
    const [status, setStatus] = useState('White to move');
    const [gameOver, setGameOver] = useState(false);

    // Game loop & error states
    const [isGameStarted, setIsGameStarted] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [moveDelay, setMoveDelay] = useState(1500);
    const [moveError, setMoveError] = useState(null); // { code, message, retryable } | null

    // Dynamic model registry state (from GET /api/models)
    const [models, setModels] = useState([]);
    const [modelsLoading, setModelsLoading] = useState(true);
    const [modelsError, setModelsError] = useState(null);
    const [whiteModel, setWhiteModel] = useState('');
    const [blackModel, setBlackModel] = useState('');
    const [lastResolvedModels, setLastResolvedModels] = useState({ w: null, b: null });

    // UI states
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [resetDialogOpen, setResetDialogOpen] = useState(false);

    // Accumulated think time + active clock start (ticking is isolated inside ThinkClock)
    const [whiteThinkMs, setWhiteThinkMs] = useState(0);
    const [blackThinkMs, setBlackThinkMs] = useState(0);
    const [thinkState, setThinkState] = useState({ side: null, startedAt: null });

    // Stable lifecycle & cancellation refs
    const requestIdRef = useRef(0);
    const isMovePendingRef = useRef(false);
    const isGameStartedRef = useRef(false);
    const gameOverRef = useRef(false);
    const whiteModelRef = useRef(whiteModel);
    const blackModelRef = useRef(blackModel);
    const moveDelayRef = useRef(moveDelay);
    const abortControllerRef = useRef(null);
    const modelsAbortRef = useRef(null);
    const healthAbortRef = useRef(null);
    const isMountedRef = useRef(true);
    const historyEndRef = useRef(null);

    useEffect(() => { isGameStartedRef.current = isGameStarted; }, [isGameStarted]);
    useEffect(() => { gameOverRef.current = gameOver; }, [gameOver]);
    useEffect(() => { whiteModelRef.current = whiteModel; }, [whiteModel]);
    useEffect(() => { blackModelRef.current = blackModel; }, [blackModel]);
    useEffect(() => { moveDelayRef.current = moveDelay; }, [moveDelay]);

    const t = useMemo(() => getTheme(isDarkMode), [isDarkMode]);

    const selectSx = useMemo(() => ({
        color: t.textMain,
        '& .MuiOutlinedInput-notchedOutline': { borderColor: t.border },
        '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: t.primary },
        '& .MuiSvgIcon-root': { color: t.primary },
    }), [t]);

    const menuProps = useMemo(() => ({
        PaperProps: { sx: { bgcolor: t.menuBg, color: t.textMain } },
    }), [t]);

    // Auto-scroll move list
    useEffect(() => {
        historyEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
    }, [moveHistory]);

    // Clean up all in-flight requests on unmount
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            requestIdRef.current += 1;
            abortControllerRef.current?.abort();
            abortControllerRef.current = null;
            modelsAbortRef.current?.abort();
            healthAbortRef.current?.abort();
        };
    }, []);

    // Load available models (and lightweight health check) from local/same-origin Netlify Functions
    const loadModels = useCallback(async () => {
        modelsAbortRef.current?.abort();
        const controller = new AbortController();
        modelsAbortRef.current = controller;

        setModelsLoading(true);
        setModelsError(null);

        try {
            const list = await fetchModels({ signal: controller.signal });
            if (!isMountedRef.current || controller.signal.aborted) return;

            setModels(list);
            const firstAvailable = list.find((m) => m.available !== false)?.value || '';
            setWhiteModel((prev) => (
                list.some((m) => m.value === prev && m.available !== false) ? prev : firstAvailable
            ));
            setBlackModel((prev) => (
                list.some((m) => m.value === prev && m.available !== false) ? prev : firstAvailable
            ));
        } catch (err) {
            if (err?.name === 'AbortError' || !isMountedRef.current) return;
            setModels([]);
            setWhiteModel('');
            setBlackModel('');
            setModelsError(getFriendlyErrorMessage(err));
        } finally {
            if (isMountedRef.current && modelsAbortRef.current === controller) {
                setModelsLoading(false);
                modelsAbortRef.current = null;
            }
        }
    }, []);

    useEffect(() => {
        loadModels();
        healthAbortRef.current?.abort();
        const healthController = new AbortController();
        healthAbortRef.current = healthController;
        fetchHealth({ signal: healthController.signal }).catch(() => {
            // Non-blocking readiness check; model loading surfaces API errors to the user.
        });
    }, [loadModels]);

    const cancelActiveRequest = useCallback(() => {
        requestIdRef.current += 1;
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        isMovePendingRef.current = false;
        setIsLoading(false);
        setThinkState({ side: null, startedAt: null });
    }, []);

    const syncBoardFromEngine = useCallback((moveResult = null) => {
        const g = gameRef.current;
        setFen(g.fen());
        if (moveResult) {
            setLastMove({ from: moveResult.from, to: moveResult.to });
        }
        const history = g.history({ verbose: true });
        setMoveHistory(history.map((m) => ({ san: m.san, color: m.color })));
        const captures = computeCapturesFromHistory(g);
        setWhiteCaptured(captures.white);
        setBlackCaptured(captures.black);
        setMaterialAdvantage(computeBoardMaterialBalance(g).advantage);
        setStatus(computeStatus(g));
        const over = g.isGameOver();
        setGameOver(over);
        gameOverRef.current = over;
        return over;
    }, []);

    const stopGame = useCallback((nextStatus = null) => {
        cancelActiveRequest();
        isGameStartedRef.current = false;
        setIsGameStarted(false);
        if (nextStatus !== null) {
            setStatus(nextStatus);
        } else if (!gameOverRef.current) {
            setStatus(computeStatus(gameRef.current));
        }
    }, [cancelActiveRequest]);

    const isSelectedModelUsable = useCallback((modelKey) => (
        Boolean(modelKey) && models.some((m) => m.value === modelKey && m.available !== false)
    ), [models]);

    const canStartGame = (
        !gameOver
        && !modelsLoading
        && models.length > 0
        && isSelectedModelUsable(whiteModel)
        && isSelectedModelUsable(blackModel)
    );

    const startGame = useCallback(() => {
        if (gameOverRef.current || isGameStartedRef.current || isMovePendingRef.current) return;
        if (!canStartGame) return;

        setMoveError(null);
        setStatus(computeStatus(gameRef.current));
        isGameStartedRef.current = true;
        setIsGameStarted(true);
    }, [canStartGame]);

    const resetGame = useCallback(() => {
        cancelActiveRequest();
        gameRef.current = new Chess();
        gameOverRef.current = false;
        isGameStartedRef.current = false;
        setFen('start');
        setLastMove(null);
        setMoveHistory([]);
        setStatus('White to move');
        setGameOver(false);
        setIsGameStarted(false);
        setMoveError(null);
        setWhiteCaptured([]);
        setBlackCaptured([]);
        setMaterialAdvantage(0);
        setWhiteThinkMs(0);
        setBlackThinkMs(0);
        setLastResolvedModels({ w: null, b: null });
    }, [cancelActiveRequest]);

    const handleResetClick = () => {
        if (isGameStarted || isLoading) {
            setResetDialogOpen(true);
        } else {
            resetGame();
        }
    };

    const confirmReset = () => {
        setResetDialogOpen(false);
        resetGame();
    };

    const makeAutoMove = useCallback(async () => {
        if (isMovePendingRef.current || !isGameStartedRef.current || gameOverRef.current) return;
        const game = gameRef.current;

        if (game.isGameOver()) {
            syncBoardFromEngine(null);
            stopGame();
            return;
        }

        const currentTurn = game.turn();
        const model = currentTurn === 'w' ? whiteModelRef.current : blackModelRef.current;
        if (!model) {
            stopGame('Paused — no model selected');
            return;
        }

        const reqId = requestIdRef.current + 1;
        requestIdRef.current = reqId;
        isMovePendingRef.current = true;

        const controller = new AbortController();
        abortControllerRef.current = controller;

        const requestStart = Date.now();
        setMoveError(null);
        setIsLoading(true);
        setThinkState({ side: currentTurn, startedAt: requestStart });

        try {
            const data = await requestMove({
                fen: game.fen(),
                turn: currentTurn,
                model,
                signal: controller.signal,
            });

            // Ignore stale or cancelled responses completely.
            if (!isMountedRef.current || reqId !== requestIdRef.current || !isGameStartedRef.current) {
                return;
            }

            if (data.gameOver && !data.move) {
                syncBoardFromEngine(null);
                stopGame();
                return;
            }

            if (typeof data.move !== 'string' || !data.move) {
                throw new ApiError('INVALID_LLM_MOVE', 'Server response did not contain a valid move.');
            }

            let moveResult;
            try {
                moveResult = game.move(data.move);
            } catch {
                throw new ApiError('STATE_SYNC_ERROR', `Server returned illegal move "${data.move}".`);
            }

            if (!moveResult) {
                throw new ApiError('STATE_SYNC_ERROR', `Server returned illegal move "${data.move}".`);
            }

            // Ensure local chess.js state agrees with backend FEN.
            if (typeof data.fen === 'string' && data.fen !== game.fen()) {
                game.undo();
                throw new ApiError(
                    'STATE_SYNC_ERROR',
                    'Board state mismatch detected between client and server.'
                );
            }

            const elapsed = Math.max(0, Date.now() - requestStart);
            if (currentTurn === 'w') {
                setWhiteThinkMs((prev) => prev + elapsed);
            } else {
                setBlackThinkMs((prev) => prev + elapsed);
            }

            if (data.resolvedModelId) {
                setLastResolvedModels((prev) => ({ ...prev, [currentTurn]: data.resolvedModelId }));
            }

            const isOver = syncBoardFromEngine(moveResult);
            if (data.gameOver || isOver) {
                setGameOver(true);
                gameOverRef.current = true;
                stopGame();
            }
        } catch (error) {
            // Intentional cancellation or stale request — never surface as an error.
            if (
                !isMountedRef.current
                || reqId !== requestIdRef.current
                || error?.name === 'AbortError'
            ) {
                return;
            }

            const friendlyMessage = getFriendlyErrorMessage(error);
            const code = error instanceof ApiError ? error.code : 'NETWORK_ERROR';
            const retryable = error instanceof ApiError ? error.retryable : true;

            isGameStartedRef.current = false;
            setIsGameStarted(false);
            setMoveError({ code, message: friendlyMessage, retryable });
            setStatus('Paused — error fetching move');
        } finally {
            // Never let an outdated request mutate state or refs of a newer/stopped/reset game.
            if (isMountedRef.current && reqId === requestIdRef.current) {
                if (abortControllerRef.current === controller) {
                    abortControllerRef.current = null;
                }
                isMovePendingRef.current = false;
                setIsLoading(false);
                setThinkState({ side: null, startedAt: null });
            }
        }
    }, [stopGame, syncBoardFromEngine]);

    const makeAutoMoveRef = useRef(makeAutoMove);
    useEffect(() => { makeAutoMoveRef.current = makeAutoMove; }, [makeAutoMove]);

    // Sequential scheduling: fires next move only when started, not over, and after move completes.
    // No automatic retry trigger — backend owns controlled retry; frontend pauses on errors.
    useEffect(() => {
        if (!isGameStarted || gameOver) return undefined;
        const timer = setTimeout(() => makeAutoMoveRef.current(), moveDelayRef.current);
        return () => clearTimeout(timer);
    }, [isGameStarted, gameOver, fen]);

    const exportPGN = useCallback(() => {
        const whiteEntry = models.find((m) => m.value === whiteModel);
        const blackEntry = models.find((m) => m.value === blackModel);
        const pgn = buildPgnWithHeaders(gameRef.current, {
            whiteName: lastResolvedModels.w || whiteEntry?.label || whiteModel || 'White',
            blackName: lastResolvedModels.b || blackEntry?.label || blackModel || 'Black',
        });
        const blob = new Blob([pgn], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ai-chess-${new Date().toISOString().replace(/[:.]/g, '-')}.pgn`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, [models, whiteModel, blackModel, lastResolvedModels]);

    const currentTurn = gameRef.current.turn();

    const squareStyles = useMemo(() => (lastMove ? {
        [lastMove.from]: { backgroundColor: 'rgba(255, 214, 0, 0.30)' },
        [lastMove.to]: { backgroundColor: 'rgba(255, 214, 0, 0.55)' },
    } : {}), [lastMove]);

    const movePairs = useMemo(() => {
        const pairs = [];
        for (let i = 0; i < moveHistory.length; i += 2) {
            pairs.push({
                number: Math.floor(i / 2) + 1,
                white: moveHistory[i]?.san || '',
                black: moveHistory[i + 1]?.san || '',
            });
        }
        return pairs;
    }, [moveHistory]);

    const whiteModelLabel = models.find((m) => m.value === whiteModel)?.label || (whiteModel || 'None selected');
    const blackModelLabel = models.find((m) => m.value === blackModel)?.label || (blackModel || 'None selected');

    const whiteAdvantage = materialAdvantage > 0 ? materialAdvantage : 0;
    const blackAdvantage = materialAdvantage < 0 ? Math.abs(materialAdvantage) : 0;

    return (
        <Box sx={{ minHeight: '100vh', bgcolor: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, transition: 'background-color 0.3s' }}>
            <Paper elevation={12} sx={{ maxWidth: 980, width: '100%', bgcolor: t.paper, color: t.textMain, borderRadius: 3, overflow: 'hidden', transition: 'background-color 0.3s' }}>

                {/* ── Header ──────────────────────────────────────────────── */}
                <Box sx={{ bgcolor: t.headerBg, p: 2.5, textAlign: 'center', position: 'relative' }}>
                    <Typography variant="h4" sx={{ fontWeight: 800, color: t.headerTitle, letterSpacing: 3 }}>
                        ♟ AI Chess Arena
                    </Typography>
                    <Typography variant="subtitle2" sx={{ color: t.headerSub, mt: 0.5 }}>
                        LLM vs LLM · Watch AI models battle on the board
                    </Typography>

                    <Box sx={{ position: 'absolute', top: 16, right: 16 }}>
                        <FormControlLabel
                            control={(
                                <Switch
                                    checked={isDarkMode}
                                    onChange={(e) => setIsDarkMode(e.target.checked)}
                                    color="default"
                                    inputProps={{ 'aria-label': isDarkMode ? 'Switch to light theme' : 'Switch to dark theme' }}
                                />
                            )}
                            label={isDarkMode ? '🌙' : '☀️'}
                            sx={{ color: t.headerTitle, m: 0 }}
                        />
                    </Box>
                </Box>

                <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' } }}>

                    {/* ── Left: model selectors, alerts, player strips, board, controls ── */}
                    <Box sx={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', p: 3, minWidth: 0 }}>

                        {/* Model selectors */}
                        <Box sx={{ display: 'flex', gap: 2, mb: 1.5, flexWrap: 'wrap', justifyContent: 'center' }}>
                            <FormControl size="small" sx={{ minWidth: 210 }}>
                                <InputLabel id="white-model-label" sx={{ color: t.primary }}>⬜ White Model</InputLabel>
                                <Select
                                    labelId="white-model-label"
                                    id="white-model-select"
                                    value={whiteModel}
                                    label="⬜ White Model"
                                    onChange={(e) => setWhiteModel(e.target.value)}
                                    disabled={isGameStarted || isLoading || modelsLoading || models.length === 0}
                                    sx={selectSx}
                                    MenuProps={menuProps}
                                >
                                    {models.map((m) => (
                                        <MenuItem key={m.value} value={m.value} disabled={m.available === false}>
                                            <Box sx={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                                                <Typography sx={{ fontSize: 13 }}>
                                                    {m.label}{m.available === false ? ' (Unavailable)' : ''}
                                                </Typography>
                                                <Typography sx={{ fontSize: 10, color: t.textMuted }}>{m.provider}</Typography>
                                            </Box>
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>

                            <FormControl size="small" sx={{ minWidth: 210 }}>
                                <InputLabel id="black-model-label" sx={{ color: t.primary }}>⬛ Black Model</InputLabel>
                                <Select
                                    labelId="black-model-label"
                                    id="black-model-select"
                                    value={blackModel}
                                    label="⬛ Black Model"
                                    onChange={(e) => setBlackModel(e.target.value)}
                                    disabled={isGameStarted || isLoading || modelsLoading || models.length === 0}
                                    sx={selectSx}
                                    MenuProps={menuProps}
                                >
                                    {models.map((m) => (
                                        <MenuItem key={m.value} value={m.value} disabled={m.available === false}>
                                            <Box sx={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                                                <Typography sx={{ fontSize: 13 }}>
                                                    {m.label}{m.available === false ? ' (Unavailable)' : ''}
                                                </Typography>
                                                <Typography sx={{ fontSize: 10, color: t.textMuted }}>{m.provider}</Typography>
                                            </Box>
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>
                        </Box>

                        {/* Model availability banners */}
                        {modelsLoading && (
                            <Alert severity="info" sx={{ width: '100%', maxWidth: 436, mb: 1.5 }}>
                                Loading available AI models…
                            </Alert>
                        )}
                        {!modelsLoading && modelsError && (
                            <Alert
                                severity="error"
                                sx={{ width: '100%', maxWidth: 436, mb: 1.5 }}
                                action={(
                                    <Button color="inherit" size="small" onClick={loadModels}>
                                        Retry
                                    </Button>
                                )}
                            >
                                {modelsError}
                            </Alert>
                        )}
                        {!modelsLoading && !modelsError && models.length === 0 && (
                            <Alert severity="info" sx={{ width: '100%', maxWidth: 436, mb: 1.5 }}>
                                No AI models are currently available. Please check back later.
                            </Alert>
                        )}

                        {/* Move error banner (no auto-retry) */}
                        {moveError && (
                            <Alert
                                severity="error"
                                role="alert"
                                sx={{ width: '100%', maxWidth: 436, mb: 1.5 }}
                                action={moveError.retryable && canStartGame ? (
                                    <Button color="inherit" size="small" onClick={startGame}>
                                        Retry Move
                                    </Button>
                                ) : null}
                            >
                                {moveError.message}
                            </Alert>
                        )}

                        {/* Status bar */}
                        <Box
                            aria-live="polite"
                            sx={{ mb: 1.5, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', justifyContent: 'center' }}
                        >
                            {!gameOver && (
                                <Chip
                                    label={currentTurn === 'w' ? '⬜ White' : '⬛ Black'}
                                    size="small"
                                    sx={{
                                        bgcolor: currentTurn === 'w' ? '#f5f5f5' : '#212121',
                                        color: currentTurn === 'w' ? '#000' : '#fff',
                                        fontWeight: 'bold',
                                        border: `1px solid ${t.accent}`,
                                    }}
                                />
                            )}
                            <Typography variant="body2" sx={{
                                fontWeight: 'bold',
                                color: gameOver ? t.accent : isLoading ? t.thinkingColor : t.primary,
                            }}>
                                {status}
                            </Typography>
                            {isLoading && <CircularProgress size={16} sx={{ color: t.thinkingColor }} />}
                        </Box>

                        {/* Black player strip */}
                        <Box sx={{ width: '100%', maxWidth: 426, mb: 0.5 }}>
                            <PlayerStrip
                                side="b"
                                modelLabel={blackModelLabel}
                                captures={blackCaptured}
                                netAdvantage={blackAdvantage}
                                thinkMs={blackThinkMs}
                                isThinking={isLoading && thinkState.side === 'b'}
                                thinkStartedAt={thinkState.side === 'b' ? thinkState.startedAt : null}
                                isActive={currentTurn === 'b' && isGameStarted}
                                gameOver={gameOver}
                                t={t}
                            />
                        </Box>

                        {/* Chessboard */}
                        <Box sx={{ border: `3px solid ${t.boardBorder}`, borderRadius: 1, overflow: 'hidden', boxShadow: isDarkMode ? '0 0 32px rgba(233,69,96,0.25)' : '0 0 32px rgba(25,118,210,0.15)' }}>
                            <Chessboard
                                width={420}
                                position={fen}
                                squareStyles={squareStyles}
                                darkSquareStyle={{ backgroundColor: t.boardDark }}
                                lightSquareStyle={{ backgroundColor: t.boardLight }}
                                onDrop={(move) => {
                                    if (isGameStarted || isLoading || gameOver) return;
                                    const game = gameRef.current;
                                    const savedFen = game.fen();
                                    try {
                                        const result = game.move({
                                            from: move.sourceSquare,
                                            to: move.targetSquare,
                                            promotion: 'q',
                                        });
                                        if (result) {
                                            setMoveError(null);
                                            syncBoardFromEngine(result);
                                        } else {
                                            setFen(savedFen);
                                        }
                                    } catch {
                                        setFen(savedFen);
                                    }
                                }}
                            />
                        </Box>

                        {/* White player strip */}
                        <Box sx={{ width: '100%', maxWidth: 426, mt: 0.5 }}>
                            <PlayerStrip
                                side="w"
                                modelLabel={whiteModelLabel}
                                captures={whiteCaptured}
                                netAdvantage={whiteAdvantage}
                                thinkMs={whiteThinkMs}
                                isThinking={isLoading && thinkState.side === 'w'}
                                thinkStartedAt={thinkState.side === 'w' ? thinkState.startedAt : null}
                                isActive={currentTurn === 'w' && isGameStarted}
                                gameOver={gameOver}
                                t={t}
                            />
                        </Box>

                        {/* Action buttons */}
                        <Box sx={{ display: 'flex', gap: 1.5, mt: 2, flexWrap: 'wrap', justifyContent: 'center' }}>
                            <Button
                                variant="contained"
                                onClick={() => (isGameStarted ? stopGame() : startGame())}
                                disabled={!isGameStarted && !canStartGame}
                                sx={{
                                    bgcolor: isGameStarted ? t.buttonStopBg : t.buttonStartBg,
                                    '&:hover': { bgcolor: isGameStarted ? t.buttonStopHover : t.buttonStartHover },
                                    '&.Mui-disabled': { bgcolor: isDarkMode ? '#2a2a2a' : '#e0e0e0', color: isDarkMode ? '#555' : '#9e9e9e' },
                                    minWidth: 120, fontWeight: 'bold', fontSize: 15, py: 1,
                                }}
                            >
                                {isGameStarted ? '⏹ Stop' : '▶ Start'}
                            </Button>

                            <Button
                                variant="outlined"
                                onClick={handleResetClick}
                                sx={{
                                    borderColor: t.accent, color: t.accent, fontWeight: 'bold', py: 1,
                                    '&:hover': { borderColor: t.accent, color: t.accent, bgcolor: t.activeBg },
                                }}
                            >
                                ↺ Reset
                            </Button>

                            {moveHistory.length > 0 && (
                                <Tooltip title={isGameStarted ? 'Stop the game before downloading PGN' : 'Download game as .pgn file'} arrow>
                                    <span>
                                        <Button
                                            variant="outlined"
                                            onClick={exportPGN}
                                            disabled={isGameStarted || isLoading}
                                            sx={{
                                                borderColor: t.textMuted, color: t.primary, fontWeight: 'bold', py: 1,
                                                '&:hover': { borderColor: t.primary, bgcolor: isDarkMode ? 'rgba(144,202,249,0.08)' : 'rgba(25,118,210,0.08)' },
                                                '&.Mui-disabled': { borderColor: isDarkMode ? '#555' : '#ccc', color: isDarkMode ? '#555' : '#aaa' },
                                            }}
                                        >
                                            ↓ PGN
                                        </Button>
                                    </span>
                                </Tooltip>
                            )}
                        </Box>

                        {/* Move delay slider */}
                        <Box sx={{ width: '100%', maxWidth: 426, mt: 2, px: 1 }}>
                            <Typography variant="caption" sx={{ color: t.textMuted, display: 'block', mb: 0.5, textAlign: 'center' }}>
                                Delay between moves: {moveDelay >= 1000 ? `${moveDelay / 1000}s` : `${moveDelay}ms`}
                            </Typography>
                            <Slider
                                value={moveDelay}
                                min={500}
                                max={5000}
                                step={500}
                                onChange={(_, v) => setMoveDelay(v)}
                                disabled={isLoading}
                                marks
                                sx={{
                                    color: t.accent,
                                    '& .MuiSlider-thumb': { bgcolor: t.accent },
                                    '& .MuiSlider-track': { bgcolor: t.accent },
                                    '& .MuiSlider-rail': { bgcolor: t.border },
                                }}
                            />
                        </Box>
                    </Box>

                    <Divider orientation="vertical" flexItem sx={{ borderColor: t.border }} />

                    {/* ── Right: move history + match summary ─────────────── */}
                    <Box sx={{ flex: 1, p: 3, display: 'flex', flexDirection: 'column', minWidth: 0 }}>

                        <Typography variant="h6" sx={{ color: t.accent, mb: 1.5, fontWeight: 'bold', letterSpacing: 1 }}>
                            📋 Move History
                        </Typography>

                        <Box sx={{ display: 'flex', gap: 1, px: 1, mb: 0.5 }}>
                            <Typography variant="caption" sx={{ color: t.textMuted, minWidth: 32 }}>#</Typography>
                            <Typography variant="caption" sx={{ color: t.textMuted, minWidth: 80 }}>White</Typography>
                            <Typography variant="caption" sx={{ color: t.textMuted }}>Black</Typography>
                        </Box>

                        <Box sx={{ bgcolor: t.moveListBg, borderRadius: 2, flex: 1, overflow: 'auto', maxHeight: 420 }}>
                            {movePairs.length === 0 ? (
                                <Typography sx={{ color: t.textMuted, p: 3, textAlign: 'center', fontStyle: 'italic', fontSize: 14 }}>
                                    {models.length === 0 && !modelsLoading
                                        ? 'No AI models enabled yet. You can still move pieces manually on the board.'
                                        : 'No moves yet. Press ▶ Start to begin!'}
                                </Typography>
                            ) : (
                                <List dense disablePadding>
                                    {movePairs.map((pair) => (
                                        <ListItem
                                            key={pair.number}
                                            sx={{
                                                borderBottom: `1px solid ${t.moveListBorder}`, py: 0.5,
                                                '&:last-child': { borderBottom: 'none' },
                                                '&:hover': { bgcolor: t.moveListHover },
                                            }}
                                        >
                                            <Box sx={{ display: 'flex', width: '100%', alignItems: 'center', gap: 1 }}>
                                                <Typography sx={{ color: t.textMuted, minWidth: 32, fontSize: 12 }}>
                                                    {pair.number}.
                                                </Typography>
                                                <Typography sx={{ color: t.textMain, minWidth: 80, fontFamily: 'monospace', fontSize: 14, fontWeight: 'bold' }}>
                                                    {pair.white}
                                                </Typography>
                                                <Typography sx={{ color: t.textMuted, fontFamily: 'monospace', fontSize: 14 }}>
                                                    {pair.black}
                                                </Typography>
                                            </Box>
                                        </ListItem>
                                    ))}
                                    <div ref={historyEndRef} />
                                </List>
                            )}
                        </Box>

                        {/* Match summary */}
                        <Box sx={{ mt: 2, p: 1.5, bgcolor: t.moveListBg, borderRadius: 2 }}>
                            <Typography variant="caption" sx={{ color: t.textMuted, display: 'block' }}>
                                ⬜ White: <strong style={{ color: t.primary }}>{whiteModelLabel}</strong>
                            </Typography>
                            <Typography variant="caption" sx={{ color: t.textMuted, display: 'block', mt: 0.5 }}>
                                ⬛ Black: <strong style={{ color: t.primary }}>{blackModelLabel}</strong>
                            </Typography>
                            <Typography variant="caption" sx={{ color: t.textMuted, display: 'block', mt: 0.5 }}>
                                Total moves: <strong style={{ color: t.primary }}>{moveHistory.length}</strong>
                            </Typography>
                            <Divider sx={{ borderColor: t.moveListBorder, my: 0.75 }} />
                            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                                <Typography variant="caption" sx={{ color: t.textMuted }}>
                                    ⬜ Think time:{' '}
                                    <strong style={{ color: t.primary }}>
                                        <ThinkClock
                                            baseMs={whiteThinkMs}
                                            isRunning={isLoading && thinkState.side === 'w'}
                                            startedAt={thinkState.side === 'w' ? thinkState.startedAt : null}
                                        />
                                    </strong>
                                </Typography>
                                <Typography variant="caption" sx={{ color: t.textMuted }}>
                                    ⬛ Think time:{' '}
                                    <strong style={{ color: t.primary }}>
                                        <ThinkClock
                                            baseMs={blackThinkMs}
                                            isRunning={isLoading && thinkState.side === 'b'}
                                            startedAt={thinkState.side === 'b' ? thinkState.startedAt : null}
                                        />
                                    </strong>
                                </Typography>
                            </Box>
                        </Box>

                        <Typography variant="caption" sx={{ color: t.textMuted, mt: 1.5, display: 'block', textAlign: 'center', fontSize: 11 }}>
                            Powered by Netlify Functions (same-origin /api/*)
                        </Typography>
                    </Box>
                </Box>
            </Paper>

            {/* Confirmation Dialog for Reset */}
            <Dialog
                open={resetDialogOpen}
                onClose={() => setResetDialogOpen(false)}
                PaperProps={{ sx: { bgcolor: t.paper, color: t.textMain } }}
            >
                <DialogTitle sx={{ color: t.accent }}>Reset Game?</DialogTitle>
                <DialogContent>
                    <DialogContentText sx={{ color: t.textMuted }}>
                        Are you sure you want to reset the game? All current progress will be lost.
                    </DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setResetDialogOpen(false)} sx={{ color: t.primary }}>Cancel</Button>
                    <Button onClick={confirmReset} color="error" variant="contained">Reset</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

export default ChessGame;
