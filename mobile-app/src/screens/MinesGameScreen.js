import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    Dimensions,
    StatusBar,
    Platform,
    Modal,
    ScrollView,
    TextInput,
    Image,
    ImageBackground,
    InteractionManager,
    Animated,
    Easing,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import axios from 'axios';
import { API_URL } from '../config';
import { DARK_THEME, LIGHT_THEME, SHADOWS } from '../theme';
import { STORE_THEME } from '../constants/storeTheme';
import { useAppStore } from '../store/useAppStore';
import { useScreenActive } from '../utils/useScreenActive';
import {
    playMinesSfx,
    preloadMinesSfx,
    startChillMusic,
    stopChillMusic,
    unloadMinesSfx,
} from '../utils/minesAudio';
import ModernAlert from '../components/ui/ModernAlert';
import FioraLoader from '../components/ui/FioraLoader';
import WalletChip from '../components/store/WalletChip';
import MinesTile from '../components/games/MinesTile';
import MinesConfetti from '../components/games/MinesConfetti';

const { width } = Dimensions.get('window');
const BOARD_WIDTH = Math.min(width - 28, 368);
const BOARD_PADDING = 9;
const CELL_GAP = width < 375 ? 6 : 7;
// Account for 2px outer border so 5 columns always fit without wrapping
const CELL_SIZE = Math.floor((BOARD_WIDTH - BOARD_PADDING * 2 - 4 - CELL_GAP * 4) / 5);
const TOTAL_CELLS = 25;
const CASINO_WALLPAPER = require('../../assets/casinowallpaper.png');
const MINE_PRECACHE = require('../../assets/mine.png');
const COIN_IMAGE = require('../../assets/gold_coin_3f.png');

const FONT_EXTRABOLD = 'Outfit_800ExtraBold';
const FONT_MEDIUM = 'Outfit_500Medium';
const FONT_REGULAR = 'Outfit_400Regular';
const FONT_LIGHT = 'Outfit_300Light';

const getRiskMeta = (mines) => {
    if (mines <= 3) return { label: 'Dengeli', color: DARK_THEME.colors.success };
    if (mines <= 8) return { label: 'Riskli', color: DARK_THEME.colors.accent };
    return { label: 'Çok riskli', color: DARK_THEME.colors.danger };
};

export default function MinesGameScreen({ navigation, route }) {
    const storeUser = useAppStore((state) => state.user);
    const storeBalance = useAppStore((state) => state.balance);
    const { isActive, reducedMotion, shouldAnimate } = useScreenActive();
    const allowMotion = shouldAnimate;
    const allowCelebration = isActive && !reducedMotion;

    const [balance, setBalance] = useState(() => Number(storeBalance ?? storeUser?.balance ?? route?.params?.user?.balance ?? 0));
    const [displayBalance, setDisplayBalance] = useState(() => Number(storeBalance ?? storeUser?.balance ?? route?.params?.user?.balance ?? 0));
    const [config, setConfig] = useState({
        enabled: true,
        min_bet: 10,
        max_bet: 500,
        bet_options: [10, 25, 50, 100, 250],
        mine_options: [1, 3, 5, 10, 15],
        max_payout_multiplier: 100,
    });

    const [selectedBet, setSelectedBet] = useState(25);
    const [betInputText, setBetInputText] = useState('25');
    const [selectedMines, setSelectedMines] = useState(3);

    // Active round state (server-driven)
    const [sessionId, setSessionId] = useState(null);
    const [gameStatus, setGameStatus] = useState('idle'); // 'idle' | 'active' | 'cashed_out' | 'busted'
    const [revealedSet, setRevealedSet] = useState(new Set());
    const [mineSet, setMineSet] = useState(new Set());
    const [explodedCell, setExplodedCell] = useState(null);
    const [currentMultiplier, setCurrentMultiplier] = useState(1.0);
    const [nextMultiplier, setNextMultiplier] = useState(1.0);
    const [currentWin, setCurrentWin] = useState(0);
    const [startingGame, setStartingGame] = useState(false);
    const [cashingOut, setCashingOut] = useState(false);

    // Preferences & feedback UI state
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [musicEnabled, setMusicEnabled] = useState(true);
    const [showMusicPrompt, setShowMusicPrompt] = useState(true);
    const [resultDismissed, setResultDismissed] = useState(false);
    const [showWinConfetti, setShowWinConfetti] = useState(false);

    const [recentHistory, setRecentHistory] = useState([]);
    const [showRulesModal, setShowRulesModal] = useState(false);
    const [alertState, setAlertState] = useState({
        visible: false,
        title: '',
        message: '',
        type: 'info',
        showCancel: false,
        confirmText: 'Tamam',
        onConfirm: null,
    });

    const boardShakeAnim = useRef(new Animated.Value(0)).current;
    const multiplierPopAnim = useRef(new Animated.Value(1)).current;
    const walletPopAnim = useRef(new Animated.Value(1)).current;
    const walletFillAnim = useRef(new Animated.Value(-130)).current;
    const walletFillOpacityAnim = useRef(new Animated.Value(0)).current;
    const resultPopAnim = useRef(new Animated.Value(1)).current;
    const mountedRef = useRef(true);
    const displayBalanceRef = useRef(displayBalance);
    const balanceAnimRafRef = useRef(null);
    const balanceAnimTimerRef = useRef(null);
    const isAnimatingBalanceRef = useRef(false);
    const soundEnabledRef = useRef(soundEnabled);
    const allowMotionRef = useRef(allowMotion);
    const allowCelebrationRef = useRef(allowCelebration);
    const tokenRef = useRef(null);
    const sessionRef = useRef({ id: null, status: 'idle', bet: 25, mines: 3 });
    const revealedRef = useRef(new Set());
    const pickQueueRef = useRef([]);
    const inFlightCellRef = useRef(null);
    const inFlightPickPromiseRef = useRef(null);
    const pickWorkerRunningRef = useRef(false);
    const cashingOutRef = useRef(false);

    displayBalanceRef.current = displayBalance;
    soundEnabledRef.current = soundEnabled;
    allowMotionRef.current = allowMotion;
    allowCelebrationRef.current = allowCelebration;
    cashingOutRef.current = cashingOut;
    sessionRef.current = { id: sessionId, status: gameStatus, bet: selectedBet, mines: selectedMines };
    revealedRef.current = revealedSet;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (balanceAnimTimerRef.current) clearTimeout(balanceAnimTimerRef.current);
            if (balanceAnimRafRef.current) cancelAnimationFrame(balanceAnimRafRef.current);
            unloadMinesSfx();
        };
    }, []);

    useEffect(() => {
        if (soundEnabled) preloadMinesSfx();
    }, [soundEnabled]);

    useEffect(() => {
        if (isActive && musicEnabled) {
            startChillMusic();
        } else {
            stopChillMusic();
        }
    }, [isActive, musicEnabled]);

    useEffect(() => {
        if (storeBalance !== undefined && storeBalance !== null) {
            const next = Number(storeBalance) || 0;
            setBalance(next);
            if (!isAnimatingBalanceRef.current) {
                setDisplayBalance(next);
            }
        }
    }, [storeBalance]);

    const triggerHaptic = useCallback((kind) => {
        setTimeout(() => {
            if (kind === 'error') {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
            } else if (kind === 'success') {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            } else if (kind === 'medium') {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
            } else {
                Haptics.selectionAsync().catch(() => {});
            }
        }, 0);
    }, []);

    const animateDisplayBalanceTo = useCallback((targetBal, animateFill) => {
        if (balanceAnimTimerRef.current) {
            clearTimeout(balanceAnimTimerRef.current);
            balanceAnimTimerRef.current = null;
        }
        if (balanceAnimRafRef.current) {
            cancelAnimationFrame(balanceAnimRafRef.current);
            balanceAnimRafRef.current = null;
        }

        const startVal = displayBalanceRef.current;
        if (!animateFill || targetBal <= startVal || !allowCelebrationRef.current) {
            isAnimatingBalanceRef.current = false;
            setDisplayBalance(targetBal);
            return;
        }

        isAnimatingBalanceRef.current = true;
        // Start filling the top-right bar as the first coins arrive (~260ms)
        balanceAnimTimerRef.current = setTimeout(() => {
            balanceAnimTimerRef.current = null;
            if (!mountedRef.current) return;

            walletFillAnim.setValue(-130);
            walletFillOpacityAnim.setValue(0.88);
            Animated.parallel([
                Animated.timing(walletFillAnim, {
                    toValue: 0,
                    duration: 920,
                    easing: Easing.out(Easing.cubic),
                    useNativeDriver: true,
                }),
                Animated.sequence([
                    Animated.delay(580),
                    Animated.timing(walletFillOpacityAnim, {
                        toValue: 0,
                        duration: 360,
                        easing: Easing.out(Easing.quad),
                        useNativeDriver: true,
                    }),
                ]),
            ]).start();

            const startTime = Date.now();
            const duration = 950;
            const step = () => {
                if (!mountedRef.current) return;
                const elapsed = Date.now() - startTime;
                const t = Math.min(1, elapsed / duration);
                const eased = 1 - Math.pow(1 - t, 3);
                const val = Math.round(startVal + (targetBal - startVal) * eased);
                setDisplayBalance(val);
                if (t < 1) {
                    balanceAnimRafRef.current = requestAnimationFrame(step);
                } else {
                    balanceAnimRafRef.current = null;
                    isAnimatingBalanceRef.current = false;
                    setDisplayBalance(targetBal);
                }
            };
            balanceAnimRafRef.current = requestAnimationFrame(step);
        }, 260);
    }, [walletFillAnim, walletFillOpacityAnim]);

    const syncLocalUserBalance = useCallback((nextBal, animateFill = false) => {
        const cleanBal = Math.max(0, Number(nextBal) || 0);
        setBalance(cleanBal);
        animateDisplayBalanceTo(cleanBal, animateFill);
        useAppStore.getState().setBalance(cleanBal, true);
        InteractionManager.runAfterInteractions(() => {
            AsyncStorage.getItem('user')
                .then((raw) => {
                    if (!raw) return;
                    const parsed = JSON.parse(raw);
                    parsed.balance = cleanBal;
                    return AsyncStorage.setItem('user', JSON.stringify(parsed));
                })
                .catch(() => {});
        });
    }, [animateDisplayBalanceTo]);

    const loadInitial = useCallback(async () => {
        try {
            const token = await AsyncStorage.getItem('token');
            const headers = token ? { Authorization: `Bearer ${token}` } : {};
            const [cfgRes, histRes, meRes] = await Promise.allSettled([
                axios.get(`${API_URL}/games/mines/config`, { headers, timeout: 6000 }),
                token ? axios.get(`${API_URL}/games/mines/history`, { headers, timeout: 6000 }) : Promise.resolve({ data: [] }),
                token ? axios.get(`${API_URL}/auth/me`, { headers, timeout: 6000 }) : Promise.resolve(null),
            ]);

            if (!mountedRef.current) return;
            tokenRef.current = token;

            if (cfgRes.status === 'fulfilled' && cfgRes.value?.data) {
                const cfg = cfgRes.value.data;
                setConfig(cfg);
                if (Array.isArray(cfg.bet_options) && cfg.bet_options.length > 0) {
                    setSelectedBet((prev) => {
                        const next = cfg.bet_options.includes(prev) ? prev : cfg.bet_options[0];
                        setBetInputText(String(next));
                        return next;
                    });
                }
                if (Array.isArray(cfg.mine_options) && cfg.mine_options.length > 0) {
                    setSelectedMines((prev) => (cfg.mine_options.includes(prev) ? prev : (cfg.mine_options.includes(3) ? 3 : cfg.mine_options[0])));
                }
                if (cfg.activeSession) {
                    const act = cfg.activeSession;
                    setSessionId(act.sessionId);
                    setSelectedBet(act.betAmount);
                    setBetInputText(String(act.betAmount));
                    setSelectedMines(act.mineCount);
                    setRevealedSet(new Set(act.revealedIndices || []));
                    setMineSet(new Set());
                    setExplodedCell(null);
                    setCurrentMultiplier(act.currentMultiplier || 1.0);
                    setNextMultiplier(act.nextMultiplier || 1.0);
                    setCurrentWin(act.currentWin || 0);
                    setResultDismissed(false);
                    setShowWinConfetti(false);
                    setGameStatus('active');
                }
            }
            if (histRes.status === 'fulfilled' && Array.isArray(histRes.value?.data)) {
                setRecentHistory(histRes.value.data.slice(0, 10));
            }
            if (meRes.status === 'fulfilled' && meRes.value?.data?.balance !== undefined) {
                syncLocalUserBalance(meRes.value.data.balance);
            }
        } catch (err) {
            console.log('[Mines] Init warning:', err?.message);
        }
    }, [syncLocalUserBalance]);

    useEffect(() => {
        loadInitial();
    }, [loadInitial]);

    const triggerShake = useCallback(() => {
        if (!allowMotionRef.current) return;
        Animated.sequence([
            Animated.timing(boardShakeAnim, { toValue: 8, duration: 45, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: -8, duration: 45, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: 6, duration: 45, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: -5, duration: 45, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: 0, duration: 45, easing: Easing.out(Easing.ease), useNativeDriver: true }),
        ]).start();
    }, [boardShakeAnim]);

    const popMultiplier = useCallback(() => {
        if (!allowMotionRef.current) return;
        multiplierPopAnim.setValue(1.16);
        Animated.spring(multiplierPopAnim, {
            toValue: 1,
            friction: 5,
            tension: 200,
            useNativeDriver: true,
        }).start();
    }, [multiplierPopAnim]);

    const triggerWinCelebration = useCallback(() => {
        if (!allowCelebrationRef.current) return;
        setShowWinConfetti(true);
        resultPopAnim.setValue(0.84);
        Animated.spring(resultPopAnim, {
            toValue: 1,
            friction: 5,
            tension: 170,
            useNativeDriver: true,
        }).start();

        Animated.sequence([
            Animated.delay(280),
            Animated.timing(walletPopAnim, { toValue: 1.07, duration: 480, easing: Easing.out(Easing.quad), useNativeDriver: true }),
            Animated.timing(walletPopAnim, { toValue: 1.12, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }),
            Animated.spring(walletPopAnim, { toValue: 1, friction: 5, tension: 180, useNativeDriver: true }),
        ]).start();
    }, [resultPopAnim, walletPopAnim]);

    const clampBet = useCallback((rawVal) => {
        const minBet = Number(config.min_bet) || 10;
        const maxBet = Number(config.max_bet) || 500;
        const n = parseInt(rawVal, 10);
        if (!Number.isFinite(n)) return minBet;
        return Math.min(maxBet, Math.max(minBet, n));
    }, [config.min_bet, config.max_bet]);

    const handleStartGame = async () => {
        if (startingGame || cashingOut || gameStatus === 'active') return;
        const effectiveBet = clampBet(betInputText !== '' ? betInputText : selectedBet);
        setSelectedBet(effectiveBet);
        setBetInputText(String(effectiveBet));
        if (!config.enabled) {
            setAlertState({ visible: true, title: 'Oyun Kapalı', message: 'Mayın Tarlası şu an geçici olarak kapalı.', type: 'info' });
            return;
        }
        if (balance < effectiveBet) {
            setAlertState({
                visible: true,
                title: 'Yetersiz Bakiye',
                message: `Başlamak için ${effectiveBet} Coin gerekiyor. Mevcut bakiyen: ${balance} Coin.`,
                type: 'warning',
                showCancel: true,
                confirmText: 'Coin Yükle',
                onConfirm: () => navigation.navigate('Shop', { user: storeUser }),
            });
            return;
        }

        pickQueueRef.current = [];
        inFlightCellRef.current = null;
        setStartingGame(true);
        setResultDismissed(false);
        setShowWinConfetti(false);
        triggerHaptic('medium');

        try {
            const token = tokenRef.current || await AsyncStorage.getItem('token');
            if (!token) {
                setStartingGame(false);
                setAlertState({ visible: true, title: 'Oturum', message: 'Lütfen tekrar giriş yapın.', type: 'error' });
                return;
            }
            tokenRef.current = token;

            const res = await axios.post(
                `${API_URL}/games/mines/start`,
                { betAmount: effectiveBet, mineCount: selectedMines },
                { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
            );
            if (!mountedRef.current) return;

            const d = res.data;
            const initialRevealed = new Set(d.revealedIndices || []);
            revealedRef.current = initialRevealed;
            sessionRef.current = { id: d.sessionId, status: 'active', bet: d.betAmount, mines: d.mineCount };
            setSessionId(d.sessionId);
            setSelectedBet(d.betAmount);
            setBetInputText(String(d.betAmount));
            setSelectedMines(d.mineCount);
            setRevealedSet(initialRevealed);
            setMineSet(new Set());
            setExplodedCell(null);
            setCurrentMultiplier(d.currentMultiplier || 1.0);
            setNextMultiplier(d.nextMultiplier || 1.0);
            setCurrentWin(d.currentWin || 0);
            setGameStatus('active');
            if (d.newBalance !== undefined) {
                syncLocalUserBalance(d.newBalance);
            }
        } catch (err) {
            if (!mountedRef.current) return;
            const errData = err.response?.data;
            if (errData?.insufficientFunds) {
                setAlertState({
                    visible: true,
                    title: 'Yetersiz Bakiye',
                    message: 'Devam etmek için coin yükleyebilirsiniz.',
                    type: 'warning',
                    showCancel: true,
                    confirmText: 'Coin Yükle',
                    onConfirm: () => navigation.navigate('Shop', { user: storeUser }),
                });
            } else {
                setAlertState({ visible: true, title: 'Hata', message: errData?.error || 'Oyun başlatılamadı.', type: 'error' });
            }
        } finally {
            if (mountedRef.current) setStartingGame(false);
        }
    };

    const drainPickQueue = useCallback(async () => {
        if (pickWorkerRunningRef.current) return;
        pickWorkerRunningRef.current = true;

        try {
            while (
                mountedRef.current &&
                pickQueueRef.current.length > 0 &&
                sessionRef.current.status === 'active' &&
                !cashingOutRef.current
            ) {
                const cellIndex = pickQueueRef.current.shift();
                const activeSessId = sessionRef.current.id;
                if (!activeSessId || revealedRef.current.has(cellIndex)) {
                    continue;
                }

                inFlightCellRef.current = cellIndex;
                const reqPromise = (async () => {
                    const token = tokenRef.current || await AsyncStorage.getItem('token');
                    tokenRef.current = token;
                    return axios.post(
                        `${API_URL}/games/mines/pick`,
                        { sessionId: activeSessId, cellIndex },
                        { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
                    );
                })();
                inFlightPickPromiseRef.current = reqPromise;

                try {
                    const res = await reqPromise;
                    if (!mountedRef.current) break;
                    const d = res.data;
                    const nextRevealed = new Set(d.revealedIndices || []);
                    revealedRef.current = nextRevealed;

                    if (d.hitMine) {
                        pickQueueRef.current = [];
                        sessionRef.current.status = 'busted';
                        setExplodedCell(cellIndex);
                        setMineSet(new Set(d.minePositions || []));
                        setRevealedSet(nextRevealed);
                        setCurrentMultiplier(0);
                        setCurrentWin(0);
                        setResultDismissed(false);
                        setShowWinConfetti(false);
                        setGameStatus('busted');
                        if (d.newBalance !== undefined) syncLocalUserBalance(d.newBalance);
                        triggerShake();
                        triggerHaptic('error');
                        playMinesSfx('mine', soundEnabledRef.current);
                        setRecentHistory((prev) => [
                            { id: String(Date.now()), bet_amount: sessionRef.current.bet, mine_count: sessionRef.current.mines, status: 'busted', current_multiplier: 0, win_amount: 0 },
                            ...prev,
                        ].slice(0, 10));
                        break;
                    } else if (d.autoCashedOut || d.status === 'cashed_out') {
                        pickQueueRef.current = [];
                        sessionRef.current.status = 'cashed_out';
                        setRevealedSet(nextRevealed);
                        setMineSet(new Set(d.minePositions || []));
                        setCurrentMultiplier(d.currentMultiplier || 1);
                        setCurrentWin(d.currentWin || 0);
                        setResultDismissed(false);
                        setGameStatus('cashed_out');
                        if (d.newBalance !== undefined) syncLocalUserBalance(d.newBalance, true);
                        popMultiplier();
                        triggerWinCelebration();
                        triggerHaptic('success');
                        playMinesSfx('cashout', soundEnabledRef.current);
                        setRecentHistory((prev) => [
                            { id: String(Date.now()), bet_amount: sessionRef.current.bet, mine_count: sessionRef.current.mines, status: 'cashed_out', current_multiplier: d.currentMultiplier, win_amount: d.currentWin },
                            ...prev,
                        ].slice(0, 10));
                        break;
                    } else {
                        setRevealedSet(nextRevealed);
                        setCurrentMultiplier(d.currentMultiplier || 1);
                        setNextMultiplier(d.nextMultiplier || 1);
                        setCurrentWin(d.currentWin || 0);
                        popMultiplier();
                        triggerHaptic('light');
                        playMinesSfx('diamond', soundEnabledRef.current);
                    }
                } catch (err) {
                    if (!mountedRef.current) break;
                    console.log('[Mines] Pick error:', err.response?.data || err.message);
                } finally {
                    inFlightCellRef.current = null;
                    inFlightPickPromiseRef.current = null;
                }
            }
        } finally {
            pickWorkerRunningRef.current = false;
        }
    }, [syncLocalUserBalance, triggerShake, triggerHaptic, popMultiplier]);

    const handlePickCell = useCallback((cellIndex) => {
        if (sessionRef.current.status !== 'active' || !sessionRef.current.id || cashingOutRef.current) return;
        if (revealedRef.current.has(cellIndex)) return;
        if (inFlightCellRef.current === cellIndex || pickQueueRef.current.includes(cellIndex)) return;

        pickQueueRef.current.push(cellIndex);
        drainPickQueue();
    }, [drainPickQueue]);

    const handleRandomPick = () => {
        if (gameStatus !== 'active' || cashingOut) return;
        const unopened = [];
        for (let i = 0; i < TOTAL_CELLS; i++) {
            if (!revealedSet.has(i) && inFlightCellRef.current !== i && !pickQueueRef.current.includes(i)) unopened.push(i);
        }
        if (unopened.length === 0) return;
        const randIdx = unopened[Math.floor(Math.random() * unopened.length)];
        handlePickCell(randIdx);
    };

    const handleCashout = async () => {
        if (gameStatus !== 'active' || cashingOut || !sessionId || revealedSet.size === 0) return;
        cashingOutRef.current = true;
        pickQueueRef.current = [];
        setCashingOut(true);

        try {
            if (inFlightPickPromiseRef.current) {
                try { await inFlightPickPromiseRef.current; } catch (_) {}
            }
            if (!mountedRef.current || sessionRef.current.status !== 'active') return;

            const token = tokenRef.current || await AsyncStorage.getItem('token');
            const res = await axios.post(
                `${API_URL}/games/mines/cashout`,
                { sessionId },
                { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
            );
            if (!mountedRef.current) return;
            const d = res.data;

            sessionRef.current.status = 'cashed_out';
            setMineSet(new Set(d.minePositions || []));
            setRevealedSet(new Set(d.revealedIndices || []));
            setCurrentWin(d.winAmount || 0);
            setCurrentMultiplier(d.multiplier || 1);
            setResultDismissed(false);
            setGameStatus('cashed_out');
            if (d.newBalance !== undefined) syncLocalUserBalance(d.newBalance, true);
            popMultiplier();
            triggerWinCelebration();
            triggerHaptic('success');
            playMinesSfx('cashout', soundEnabledRef.current);

            setRecentHistory((prev) => [
                { id: String(Date.now()), bet_amount: selectedBet, mine_count: selectedMines, status: 'cashed_out', current_multiplier: d.multiplier, win_amount: d.winAmount },
                ...prev,
            ].slice(0, 10));
        } catch (err) {
            if (!mountedRef.current) return;
            setAlertState({ visible: true, title: 'Hata', message: err.response?.data?.error || 'Ödül bozdurulamadı.', type: 'error' });
        } finally {
            cashingOutRef.current = false;
            if (mountedRef.current) setCashingOut(false);
        }
    };

    const handleStepBet = (direction) => {
        if (gameStatus === 'active' || startingGame || cashingOut) return;
        const base = clampBet(betInputText !== '' ? betInputText : selectedBet);
        const step = (direction < 0 ? base <= 50 : base < 50) ? 5 : 10;
        const next = clampBet(base + direction * step);
        setSelectedBet(next);
        setBetInputText(String(next));
    };

    const handleBetInputChange = (text) => {
        if (gameStatus === 'active' || startingGame || cashingOut) return;
        const digitsOnly = text.replace(/[^0-9]/g, '');
        setBetInputText(digitsOnly);
        if (digitsOnly !== '') {
            const parsed = parseInt(digitsOnly, 10);
            if (Number.isFinite(parsed) && parsed > 0) {
                setSelectedBet(clampBet(parsed));
            }
        }
    };

    const handleBetInputBlur = () => {
        const clamped = clampBet(betInputText !== '' ? betInputText : selectedBet);
        setSelectedBet(clamped);
        setBetInputText(String(clamped));
    };

    const isActiveRound = gameStatus === 'active';
    const isRoundFinished = gameStatus === 'cashed_out' || gameStatus === 'busted';
    const safeTotal = Math.max(1, TOTAL_CELLS - selectedMines);
    const safeRemaining = Math.max(0, safeTotal - revealedSet.size);
    const progressPct = Math.min(100, Math.max(0, Math.round((revealedSet.size / safeTotal) * 100)));
    const riskMeta = getRiskMeta(selectedMines);
    const mineChoices = Array.isArray(config.mine_options) && config.mine_options.length > 0 ? config.mine_options : [1, 3, 5, 10, 15];

    return (
        <ImageBackground source={CASINO_WALLPAPER} style={styles.container} resizeMode="cover">
            <LinearGradient
                colors={['rgba(16, 9, 34, 0.56)', 'rgba(20, 11, 42, 0.42)', 'rgba(11, 6, 24, 0.72)']}
                locations={[0, 0.45, 1]}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
            />
            <StatusBar barStyle="light-content" />
            <Image source={MINE_PRECACHE} fadeDuration={0} style={styles.hiddenPrecache} />

            <MinesConfetti
                visible={showWinConfetti}
                allowMotion={allowCelebration}
                onFinish={() => setShowWinConfetti(false)}
            />

            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.ghostIconBtn} activeOpacity={0.75}>
                    <Ionicons name="chevron-back" size={22} color={DARK_THEME.colors.text} />
                </TouchableOpacity>

                <View style={styles.titleWrap}>
                    <Text style={styles.titleText} numberOfLines={1}>Mayın Tarlası</Text>
                </View>

                <View style={styles.headerRight}>
                    <TouchableOpacity
                        onPress={() => setMusicEnabled((prev) => !prev)}
                        style={styles.ghostIconBtn}
                        activeOpacity={0.75}
                        accessibilityLabel="Arka plan müziğini aç/kapat"
                    >
                        <Ionicons
                            name="musical-notes-outline"
                            size={16}
                            color={musicEnabled ? STORE_THEME.colors.accentGold : STORE_THEME.colors.textGray}
                        />
                    </TouchableOpacity>

                    <TouchableOpacity
                        onPress={() => setSoundEnabled((prev) => !prev)}
                        style={styles.ghostIconBtn}
                        activeOpacity={0.75}
                        accessibilityLabel="Ses efektlerini aç/kapat"
                    >
                        <Ionicons
                            name={soundEnabled ? 'volume-high-outline' : 'volume-mute-outline'}
                            size={17}
                            color={soundEnabled ? STORE_THEME.colors.accentGold : STORE_THEME.colors.textGray}
                        />
                    </TouchableOpacity>

                    <Animated.View style={[styles.walletChipWrap, { transform: [{ scale: walletPopAnim }] }]}>
                        <Animated.View
                            pointerEvents="none"
                            style={[
                                styles.walletFillOverlay,
                                {
                                    opacity: walletFillOpacityAnim,
                                    transform: [{ translateX: walletFillAnim }],
                                },
                            ]}
                        >
                            <LinearGradient
                                colors={[
                                    'rgba(251, 191, 36, 0.14)',
                                    'rgba(251, 191, 36, 0.48)',
                                    'rgba(254, 243, 199, 0.65)',
                                ]}
                                start={{ x: 0, y: 0.5 }}
                                end={{ x: 1, y: 0.5 }}
                                style={StyleSheet.absoluteFill}
                            />
                        </Animated.View>
                        <WalletChip
                            balance={displayBalance}
                            onRecharge={() => navigation.navigate('Shop', { user: storeUser })}
                        />
                    </Animated.View>

                    <TouchableOpacity onPress={() => setShowRulesModal(true)} style={styles.ghostIconBtn} activeOpacity={0.75}>
                        <Ionicons name="help-circle-outline" size={18} color={STORE_THEME.colors.textMuted} />
                    </TouchableOpacity>
                </View>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
                {/* Minimal Multiplier & Progress Strip */}
                <View style={styles.hudCard}>
                    <View style={styles.hudTopRow}>
                        <View style={styles.hudMultiplierBlock}>
                            <Text style={styles.hudLabel}>Ödül</Text>
                            <Animated.Text
                                style={[
                                    styles.hudMultiplierValue,
                                    {
                                        color: gameStatus === 'busted'
                                            ? DARK_THEME.colors.danger
                                            : gameStatus === 'cashed_out'
                                            ? DARK_THEME.colors.success
                                            : STORE_THEME.colors.accentGold,
                                        transform: [{ scale: multiplierPopAnim }],
                                    },
                                ]}
                            >
                                {gameStatus === 'busted' ? '0.00x' : `${Number(currentMultiplier).toFixed(2)}x`}
                            </Animated.Text>
                        </View>

                        <View style={styles.hudMetaColumn}>
                            <Text style={styles.nextMultText}>
                                Sonraki <Text style={styles.nextMultStrong}>{isActiveRound ? `${Number(nextMultiplier).toFixed(2)}x` : '--'}</Text>
                            </Text>
                            <Text style={styles.progressCountText}>
                                {revealedSet.size} / {safeTotal} Elmas
                            </Text>
                        </View>
                    </View>

                    <View style={styles.progressTrack}>
                        <LinearGradient
                            colors={
                                gameStatus === 'busted'
                                    ? [DARK_THEME.colors.danger, DARK_THEME.colors.secondary]
                                    : [STORE_THEME.colors.accentGold, DARK_THEME.colors.success]
                            }
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={[styles.progressFill, { width: `${progressPct}%` }]}
                        />
                    </View>
                </View>

                {/* 5x5 Board (floating dismissible outcome pill so board never jumps!) */}
                <Animated.View style={[styles.boardShell, { transform: [{ translateX: boardShakeAnim }] }]}>
                    <View style={styles.gridWrap}>
                        {Array.from({ length: TOTAL_CELLS }, (_, idx) => {
                            const isRevealedSafe = revealedSet.has(idx);
                            const isMine = mineSet.has(idx);
                            const isExploded = explodedCell === idx;

                            let stateKind = 'covered';
                            if (isRevealedSafe) {
                                stateKind = 'diamond';
                            } else if (isExploded) {
                                stateKind = 'exploded';
                            } else if (isRoundFinished && isMine) {
                                stateKind = 'ghost_mine';
                            } else if (isRoundFinished) {
                                stateKind = 'ghost_diamond';
                            }

                            const canTap = isActiveRound && !isRevealedSafe && !cashingOut;

                            return (
                                <MinesTile
                                    key={idx}
                                    index={idx}
                                    size={CELL_SIZE}
                                    stateKind={stateKind}
                                    canTap={canTap}
                                    isActiveRound={isActiveRound}
                                    allowMotion={allowMotion}
                                    onSelect={handlePickCell}
                                />
                            );
                        })}
                    </View>

                    {isRoundFinished && !resultDismissed && (
                        <View style={styles.resultOverlayAnchor} pointerEvents="box-none">
                            <Animated.View
                                style={[
                                    styles.resultFloatingCard,
                                    {
                                        borderColor: gameStatus === 'cashed_out'
                                            ? 'rgba(255, 197, 61, 0.65)'
                                            : 'rgba(244, 63, 94, 0.50)',
                                        transform: [{ scale: gameStatus === 'cashed_out' ? resultPopAnim : 1 }],
                                    },
                                ]}
                            >
                                {gameStatus === 'cashed_out' ? (
                                    <View style={styles.winMedallionWrap}>
                                        <Image source={COIN_IMAGE} fadeDuration={0} style={styles.winMedallionImg} resizeMode="contain" />
                                    </View>
                                ) : (
                                    <Ionicons
                                        name="alert-circle"
                                        size={20}
                                        color={DARK_THEME.colors.danger}
                                    />
                                )}
                                <View style={styles.resultBody}>
                                    <Text style={[styles.resultTitle, gameStatus === 'cashed_out' && styles.resultTitleWin]}>
                                        {gameStatus === 'cashed_out'
                                            ? `+${currentWin.toLocaleString('tr-TR')} Coin · ${Number(currentMultiplier).toFixed(2)}x`
                                            : 'Mayına bastın'}
                                    </Text>
                                    <Text style={styles.resultSubtitle}>
                                        {gameStatus === 'cashed_out'
                                            ? 'Tebrikler! Ödül cüzdanına eklendi'
                                            : `${selectedBet} Coin tur sonlandı`}
                                    </Text>
                                </View>
                                <TouchableOpacity
                                    onPress={() => setResultDismissed(true)}
                                    style={styles.resultCloseBtn}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    accessibilityLabel="Sonuç panelini kapat"
                                >
                                    <Ionicons name="close" size={15} color={STORE_THEME.colors.textWhite} />
                                </TouchableOpacity>
                            </Animated.View>
                        </View>
                    )}
                </Animated.View>

                {/* Primary Controls Panel */}
                <View style={styles.controlsCard}>
                    {isActiveRound ? (
                        <View style={styles.activeActionGroup}>
                            <View style={styles.activeRow}>
                                <TouchableOpacity
                                    onPress={handleRandomPick}
                                    disabled={cashingOut || safeRemaining <= 0}
                                    style={styles.randomPickBtn}
                                    activeOpacity={0.8}
                                >
                                    <Ionicons name="shuffle" size={14} color={STORE_THEME.colors.accentGold} />
                                    <Text style={styles.randomPickText}>Rastgele Aç</Text>
                                </TouchableOpacity>

                                <View style={styles.activeStakeRow}>
                                    <Ionicons name="lock-closed" size={11} color={STORE_THEME.colors.textGray} />
                                    <Text style={styles.activeStakeLabel}>
                                        {selectedBet} Coin · {selectedMines} Mayın
                                    </Text>
                                </View>
                            </View>

                            <TouchableOpacity
                                onPress={handleCashout}
                                disabled={cashingOut || revealedSet.size === 0}
                                activeOpacity={0.86}
                                style={[
                                    styles.ctaWrap,
                                    revealedSet.size > 0 && SHADOWS.goldGlow,
                                    revealedSet.size === 0 && styles.ctaDisabledOpacity,
                                ]}
                            >
                                <LinearGradient
                                    colors={
                                        revealedSet.size === 0
                                            ? [DARK_THEME.colors.card, DARK_THEME.colors.surface]
                                            : [STORE_THEME.colors.accentGold, '#D97706']
                                    }
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={styles.ctaBtn}
                                >
                                    {cashingOut ? (
                                        <FioraLoader size="small" />
                                    ) : (
                                        <>
                                            <Ionicons
                                                name="cash-outline"
                                                size={18}
                                                color={revealedSet.size === 0 ? STORE_THEME.colors.textMuted : DARK_THEME.colors.background}
                                            />
                                            <Text
                                                style={[
                                                    styles.ctaTextGold,
                                                    revealedSet.size === 0 && { color: STORE_THEME.colors.textMuted },
                                                ]}
                                                numberOfLines={1}
                                                adjustsFontSizeToFit
                                            >
                                                {`ÖDÜLÜ AL: ${Number(currentMultiplier).toFixed(2)}x = ${currentWin.toLocaleString('tr-TR')} Coin`}
                                            </Text>
                                        </>
                                    )}
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>
                    ) : (
                        <View style={styles.startStepperRow}>
                            <View style={styles.betStepperBox}>
                                <TouchableOpacity
                                    onPress={() => handleStepBet(-1)}
                                    disabled={startingGame}
                                    style={styles.stepperBtn}
                                    activeOpacity={0.75}
                                    accessibilityLabel="Katılımı azalt"
                                >
                                    <Ionicons name="remove" size={16} color={STORE_THEME.colors.textWhite} />
                                </TouchableOpacity>

                                <TextInput
                                    value={betInputText}
                                    onChangeText={handleBetInputChange}
                                    onBlur={handleBetInputBlur}
                                    keyboardType="number-pad"
                                    returnKeyType="done"
                                    maxLength={4}
                                    selectTextOnFocus
                                    style={styles.betInput}
                                    placeholder={String(config.min_bet || 10)}
                                    placeholderTextColor={STORE_THEME.colors.textGray}
                                />

                                <TouchableOpacity
                                    onPress={() => handleStepBet(1)}
                                    disabled={startingGame}
                                    style={styles.stepperBtn}
                                    activeOpacity={0.75}
                                    accessibilityLabel="Katılımı artır"
                                >
                                    <Ionicons name="add" size={16} color={STORE_THEME.colors.textWhite} />
                                </TouchableOpacity>
                            </View>

                            <TouchableOpacity
                                onPress={handleStartGame}
                                disabled={startingGame}
                                activeOpacity={0.86}
                                style={[styles.ctaWrap, styles.startCtaFlex, SHADOWS.buttonShadow]}
                            >
                                <LinearGradient
                                    colors={LIGHT_THEME.gradients.primary}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={styles.ctaBtn}
                                >
                                    {startingGame ? (
                                        <FioraLoader size="small" />
                                    ) : (
                                        <Ionicons name="play" size={16} color={DARK_THEME.colors.text} />
                                    )}
                                    <Text style={styles.ctaText} numberOfLines={1}>
                                        {isRoundFinished ? 'Tekrar Oyna' : 'Oyuna Başla'}
                                    </Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>
                    )}

                    {/* Mine Segmented Selector (locked & dimmed during active game) */}
                    <View
                        style={[styles.selectorsWrap, isActiveRound && styles.selectorsLocked]}
                        pointerEvents={isActiveRound ? 'none' : 'auto'}
                    >
                        <View style={styles.sectionHeaderRow}>
                            <View style={styles.labelWithLock}>
                                {isActiveRound && <Ionicons name="lock-closed" size={11} color={STORE_THEME.colors.textMuted} />}
                                <Text style={styles.controlLabel}>Mayın sayısı</Text>
                            </View>
                            <View style={styles.riskRow}>
                                <View style={[styles.riskDot, { backgroundColor: riskMeta.color }]} />
                                <Text style={[styles.riskBadgeText, { color: riskMeta.color }]}>{riskMeta.label}</Text>
                            </View>
                        </View>

                        <View style={styles.segmentedTrack}>
                            {mineChoices.map((m) => {
                                const active = selectedMines === m;
                                return (
                                    <TouchableOpacity
                                        key={m}
                                        onPress={() => setSelectedMines(m)}
                                        disabled={isActiveRound}
                                        style={[styles.segmentedOption, active && styles.segmentedOptionActive]}
                                        activeOpacity={0.8}
                                    >
                                        <Text style={[styles.segmentedText, active && styles.segmentedTextActive]}>{m}</Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    </View>
                </View>

                {/* Recent Rounds History */}
                {recentHistory.length > 0 && (
                    <View style={styles.historyWrap}>
                        <Text style={styles.historyTitle}>Son Oynanan Eller</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                            {recentHistory.map((h, i) => {
                                const won = h.status === 'cashed_out' && Number(h.win_amount) > 0;
                                return (
                                    <View
                                        key={h.id || i}
                                        style={[
                                            styles.historyPill,
                                            {
                                                backgroundColor: won ? 'rgba(16, 185, 129, 0.10)' : 'rgba(244, 63, 94, 0.08)',
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.historyStatusLabel,
                                                { color: won ? DARK_THEME.colors.success : DARK_THEME.colors.danger },
                                            ]}
                                        >
                                            {won ? 'Ödül' : 'Kayıp'}
                                        </Text>
                                        <Text style={styles.historyMeta}> · {h.mine_count}M · </Text>
                                        <Text
                                            style={[
                                                styles.historyRes,
                                                { color: won ? DARK_THEME.colors.success : STORE_THEME.colors.textWhite },
                                            ]}
                                        >
                                            {won ? `+${h.win_amount} (${h.current_multiplier}x)` : `-${h.bet_amount}`}
                                        </Text>
                                    </View>
                                );
                            })}
                        </ScrollView>
                    </View>
                )}

                {/* 18+ Responsible Info Row */}
                <View style={styles.ageInfoRow}>
                    <Text style={styles.ageInfoText}>Bu oyun 18 yaş ve üzeri içindir</Text>
                    <Text style={styles.ageDivider}>·</Text>
                    <TouchableOpacity onPress={() => setShowRulesModal(true)} activeOpacity={0.7}>
                        <Text style={styles.helpLinkText}>Yardım</Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>

            {/* Rules & Formula Modal */}
            <Modal visible={showRulesModal} transparent animationType="fade" onRequestClose={() => setShowRulesModal(false)}>
                <TouchableOpacity activeOpacity={1} onPress={() => setShowRulesModal(false)} style={styles.modalBackdrop}>
                    <View style={styles.rulesCard}>
                        <View style={styles.rulesHeader}>
                            <Text style={styles.rulesTitle}>Kurallar ve Ödül Hesabı</Text>
                            <TouchableOpacity onPress={() => setShowRulesModal(false)}>
                                <Ionicons name="close" size={20} color={STORE_THEME.colors.textMuted} />
                            </TouchableOpacity>
                        </View>
                        <Text style={styles.rulesText}>
                            1. Katılım tutarını ve 5×5 tahtada saklanacak mayın sayısını seç. Mayın konumları tur başlarken sunucuda rastgele belirlenir.{'\n'}
                            2. Açtığın her güvenli kare mevcut ödül oranını artırır. İlk elması açtıktan sonra istediğin an "ÖDÜLÜ AL" butonuyla biriken tutarı cüzdanına alabilirsin.{'\n'}
                            3. Mayına basarsan tur biter; mayın sayısı arttıkça ödül oranı daha hızlı yükselir.{'\n\n'}
                            Ödül Oranı Formülü:{'\n'}
                            Açılan k elmas ve M mayın için olasılık hesabı sunucu denge oranı (%RTP) ile ölçeklenir:{'\n'}
                            Ödül(k) = (%RTP / 100) × Çarpım[i = 0..k-1] ((25 - i) / (25 - M - i)){'\n'}
                            (En az 1.01x ve azami tavan sınırı dahilindedir. Alınan coinler uygulama içi bakiyeye eklenir.)
                        </Text>
                        <TouchableOpacity onPress={() => setShowRulesModal(false)} style={styles.rulesBtn}>
                            <Text style={styles.rulesBtnText}>Tamam</Text>
                        </TouchableOpacity>
                    </View>
                </TouchableOpacity>
            </Modal>

            {/* Chill Background Music Entry Prompt */}
            <Modal
                visible={showMusicPrompt}
                transparent
                animationType="fade"
                onRequestClose={() => setShowMusicPrompt(false)}
            >
                <View style={styles.modalBackdrop}>
                    <View style={styles.musicPromptCard}>
                        <View style={styles.musicIconCircle}>
                            <Ionicons name="musical-notes" size={24} color={STORE_THEME.colors.accentGold} />
                        </View>
                        <Text style={styles.musicPromptTitle}>Arka Plan Müziği</Text>
                        <Text style={styles.musicPromptDesc}>
                            Oyun sırasında müzik açık kalsın mı?
                        </Text>
                        <View style={styles.musicPromptActions}>
                            <TouchableOpacity
                                onPress={() => {
                                    setMusicEnabled(false);
                                    setShowMusicPrompt(false);
                                }}
                                style={styles.musicBtnMuted}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.musicBtnMutedText}>Kapalı Kalsın</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => {
                                    setMusicEnabled(true);
                                    setShowMusicPrompt(false);
                                }}
                                style={styles.musicBtnActiveWrap}
                                activeOpacity={0.85}
                            >
                                <LinearGradient
                                    colors={LIGHT_THEME.gradients.primary}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={styles.musicBtnActiveGrad}
                                >
                                    <Text style={styles.musicBtnActiveText}>Açık Olsun</Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Chill Background Music Entry Prompt */}
            <Modal
                visible={showMusicPrompt}
                transparent
                animationType="fade"
                onRequestClose={() => setShowMusicPrompt(false)}
            >
                <View style={styles.modalBackdrop}>
                    <View style={styles.musicPromptCard}>
                        <View style={styles.musicIconCircle}>
                            <Ionicons name="musical-notes" size={24} color={STORE_THEME.colors.accentGold} />
                        </View>
                        <Text style={styles.musicPromptTitle}>Arka Plan Müziği</Text>
                        <Text style={styles.musicPromptDesc}>
                            Oyun sırasında bu chill fon müziği açık kalsın mı?
                        </Text>
                        <View style={styles.musicPromptActions}>
                            <TouchableOpacity
                                onPress={() => {
                                    setMusicEnabled(false);
                                    setShowMusicPrompt(false);
                                }}
                                style={styles.musicBtnMuted}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.musicBtnMutedText}>Kapalı Kalsın</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => {
                                    setMusicEnabled(true);
                                    setShowMusicPrompt(false);
                                }}
                                style={styles.musicBtnActiveWrap}
                                activeOpacity={0.85}
                            >
                                <LinearGradient
                                    colors={LIGHT_THEME.gradients.primary}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={styles.musicBtnActiveGrad}
                                >
                                    <Text style={styles.musicBtnActiveText}>Açık Olsun</Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            <ModernAlert
                visible={alertState.visible}
                title={alertState.title}
                message={alertState.message}
                type={alertState.type}
                showCancel={alertState.showCancel}
                confirmText={alertState.confirmText || 'Tamam'}
                onConfirm={alertState.onConfirm}
                onClose={() => setAlertState((prev) => ({ ...prev, visible: false }))}
            />
        </ImageBackground>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#120A24' },
    hiddenPrecache: { position: 'absolute', width: 1, height: 1, opacity: 0 },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: Platform.OS === 'ios' ? 50 : 34,
        paddingHorizontal: 10,
        paddingBottom: 6,
        gap: 4,
    },
    ghostIconBtn: {
        width: 29,
        height: 29,
        borderRadius: 14.5,
        backgroundColor: 'rgba(20, 12, 42, 0.65)',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.16)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    titleWrap: { flex: 1, minWidth: 50, paddingLeft: 2 },
    titleText: {
        color: STORE_THEME.colors.textWhite,
        fontSize: 15.5,
        fontFamily: FONT_EXTRABOLD,
        letterSpacing: -0.3,
        textShadowColor: 'rgba(0, 0, 0, 0.55)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 4,
    },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    walletChipWrap: {
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 20,
    },
    walletFillOverlay: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 1,
        borderRadius: 20,
    },
    scrollBody: { paddingHorizontal: 14, alignItems: 'center', paddingBottom: 18 },
    hudCard: {
        width: BOARD_WIDTH,
        backgroundColor: 'rgba(22, 13, 46, 0.72)',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.15)',
        borderRadius: 16,
        paddingTop: 9,
        paddingBottom: 9,
        paddingHorizontal: 14,
        marginTop: 2,
        marginBottom: 8,
        gap: 7,
    },
    hudTopRow: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
    },
    hudMultiplierBlock: { justifyContent: 'center' },
    hudLabel: {
        color: '#C4B5FD',
        fontSize: 11,
        fontFamily: FONT_MEDIUM,
    },
    hudMultiplierValue: {
        fontSize: 27,
        fontFamily: FONT_EXTRABOLD,
        fontVariant: ['tabular-nums'],
        lineHeight: 31,
    },
    hudMetaColumn: {
        alignItems: 'flex-end',
        gap: 2,
    },
    nextMultText: {
        color: '#DDD6FE',
        fontSize: 11.5,
        fontFamily: FONT_REGULAR,
    },
    nextMultStrong: {
        color: STORE_THEME.colors.textWhite,
        fontFamily: FONT_MEDIUM,
        fontVariant: ['tabular-nums'],
    },
    progressCountText: {
        color: DARK_THEME.colors.success,
        fontSize: 11.5,
        fontFamily: FONT_MEDIUM,
        fontVariant: ['tabular-nums'],
    },
    progressTrack: {
        width: '100%',
        height: 4,
        borderRadius: 2,
        backgroundColor: 'rgba(196, 181, 253, 0.14)',
        overflow: 'hidden',
    },
    progressFill: {
        height: '100%',
        borderRadius: 2,
    },
    boardShell: {
        width: BOARD_WIDTH,
        padding: BOARD_PADDING,
        borderRadius: 20,
        backgroundColor: 'rgba(17, 10, 36, 0.78)',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.16)',
        position: 'relative',
        ...SHADOWS.medium,
    },
    gridWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: CELL_GAP,
        justifyContent: 'center',
    },
    resultOverlayAnchor: {
        ...StyleSheet.absoluteFillObject,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 18,
    },
    resultFloatingCard: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 11,
        paddingHorizontal: 13,
        borderRadius: 16,
        backgroundColor: 'rgba(18, 10, 38, 0.94)',
        borderWidth: 1,
        ...SHADOWS.medium,
    },
    resultBody: { flex: 1 },
    resultTitle: {
        color: STORE_THEME.colors.textWhite,
        fontSize: 14,
        fontFamily: FONT_EXTRABOLD,
    },
    resultTitleWin: {
        color: STORE_THEME.colors.accentGold,
    },
    winMedallionWrap: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: 'rgba(255, 197, 61, 0.16)',
        borderWidth: 1,
        borderColor: 'rgba(255, 197, 61, 0.45)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    winMedallionImg: {
        width: 22,
        height: 22,
    },
    resultSubtitle: {
        color: '#C4B5FD',
        fontSize: 11.5,
        fontFamily: FONT_REGULAR,
        marginTop: 1,
    },
    resultCloseBtn: {
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: 'rgba(255, 255, 255, 0.12)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    controlsCard: {
        width: BOARD_WIDTH,
        marginTop: 8,
        padding: 11,
        borderRadius: 18,
        backgroundColor: 'rgba(22, 13, 46, 0.76)',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.14)',
        gap: 10,
    },
    activeActionGroup: { gap: 8 },
    activeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    randomPickBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 10,
        backgroundColor: 'rgba(255, 197, 61, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(255, 197, 61, 0.30)',
    },
    randomPickText: {
        color: STORE_THEME.colors.accentGold,
        fontSize: 11.5,
        fontFamily: FONT_MEDIUM,
    },
    activeStakeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    activeStakeLabel: {
        color: '#C4B5FD',
        fontSize: 11.5,
        fontFamily: FONT_REGULAR,
    },
    ctaWrap: { borderRadius: 14, overflow: 'hidden' },
    ctaDisabledOpacity: { opacity: 0.55 },
    ctaBtn: {
        height: 46,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        paddingHorizontal: 14,
    },
    ctaText: {
        color: STORE_THEME.colors.textWhite,
        fontSize: 14.5,
        fontFamily: FONT_EXTRABOLD,
    },
    ctaTextGold: {
        color: '#180E2E',
        fontSize: 14,
        fontFamily: FONT_EXTRABOLD,
    },
    startStepperRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    betStepperBox: {
        width: 128,
        height: 46,
        borderRadius: 14,
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(12, 7, 26, 0.65)',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.18)',
        paddingHorizontal: 4,
    },
    stepperBtn: {
        width: 34,
        height: 38,
        borderRadius: 10,
        backgroundColor: 'rgba(139, 92, 246, 0.18)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    betInput: {
        flex: 1,
        color: STORE_THEME.colors.accentGold,
        fontSize: 15,
        fontFamily: FONT_EXTRABOLD,
        fontVariant: ['tabular-nums'],
        textAlign: 'center',
        paddingVertical: 0,
        paddingHorizontal: 2,
    },
    startCtaFlex: { flex: 1 },
    selectorsWrap: { gap: 6 },
    selectorsLocked: { opacity: 0.42 },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    labelWithLock: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    controlLabel: {
        color: '#DDD6FE',
        fontSize: 11.5,
        fontFamily: FONT_MEDIUM,
    },
    riskRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    riskDot: { width: 6, height: 6, borderRadius: 3 },
    riskBadgeText: { fontSize: 11, fontFamily: FONT_MEDIUM },
    segmentedTrack: {
        flexDirection: 'row',
        backgroundColor: 'rgba(12, 7, 26, 0.56)',
        borderRadius: 12,
        padding: 3,
        gap: 3,
    },
    segmentedOption: {
        flex: 1,
        height: 30,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
    },
    segmentedOptionActive: {
        backgroundColor: 'rgba(139, 92, 246, 0.28)',
        borderWidth: 1,
        borderColor: 'rgba(255, 197, 61, 0.52)',
    },
    segmentedText: {
        color: '#A78BFA',
        fontSize: 12.5,
        fontFamily: FONT_MEDIUM,
        fontVariant: ['tabular-nums'],
    },
    segmentedTextActive: {
        color: STORE_THEME.colors.accentGold,
        fontFamily: FONT_EXTRABOLD,
    },
    historyWrap: {
        width: BOARD_WIDTH,
        marginTop: 10,
        gap: 6,
    },
    historyTitle: {
        color: '#C4B5FD',
        fontSize: 11,
        fontFamily: FONT_MEDIUM,
        paddingHorizontal: 2,
    },
    historyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 11,
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.14)',
    },
    historyStatusLabel: {
        fontSize: 11,
        fontFamily: FONT_EXTRABOLD,
    },
    historyMeta: {
        color: '#DDD6FE',
        fontSize: 11,
        fontFamily: FONT_REGULAR,
    },
    historyRes: {
        fontSize: 11,
        fontFamily: FONT_MEDIUM,
        fontVariant: ['tabular-nums'],
    },
    ageInfoRow: {
        width: BOARD_WIDTH,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        marginTop: 12,
        paddingBottom: 4,
    },
    ageInfoText: { color: 'rgba(221, 214, 254, 0.72)', fontSize: 11, fontFamily: FONT_LIGHT },
    ageDivider: { color: 'rgba(221, 214, 254, 0.6)', fontSize: 11 },
    helpLinkText: {
        color: '#DDD6FE',
        fontSize: 11,
        fontFamily: FONT_MEDIUM,
        textDecorationLine: 'underline',
    },
    modalBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(8, 4, 18, 0.78)',
        justifyContent: 'center',
        padding: 22,
    },
    rulesCard: {
        backgroundColor: '#1B1035',
        borderRadius: 20,
        padding: 18,
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.22)',
    },
    rulesHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 10,
    },
    rulesTitle: {
        color: STORE_THEME.colors.textWhite,
        fontSize: 16,
        fontFamily: FONT_EXTRABOLD,
        flex: 1,
    },
    rulesText: {
        color: '#DDD6FE',
        fontSize: 12.5,
        fontFamily: FONT_REGULAR,
        lineHeight: 19,
        marginBottom: 14,
    },
    rulesBtn: { backgroundColor: '#8B5CF6', borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
    rulesBtnText: { color: STORE_THEME.colors.textWhite, fontSize: 13, fontFamily: FONT_EXTRABOLD },
    musicPromptCard: {
        backgroundColor: '#1B1035',
        borderRadius: 22,
        padding: 20,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.24)',
        ...SHADOWS.medium,
    },
    musicIconCircle: {
        width: 52,
        height: 52,
        borderRadius: 26,
        backgroundColor: 'rgba(255, 197, 61, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(255, 197, 61, 0.35)',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 12,
    },
    musicPromptTitle: {
        color: STORE_THEME.colors.textWhite,
        fontSize: 17,
        fontFamily: FONT_EXTRABOLD,
        marginBottom: 6,
    },
    musicPromptDesc: {
        color: '#DDD6FE',
        fontSize: 13,
        fontFamily: FONT_REGULAR,
        textAlign: 'center',
        lineHeight: 19,
        marginBottom: 18,
    },
    musicPromptActions: {
        flexDirection: 'row',
        gap: 10,
        width: '100%',
    },
    musicBtnMuted: {
        flex: 1,
        height: 42,
        borderRadius: 13,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.2)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    musicBtnMutedText: {
        color: '#DDD6FE',
        fontSize: 13,
        fontFamily: FONT_MEDIUM,
    },
    musicBtnActiveWrap: {
        flex: 1,
        borderRadius: 13,
        overflow: 'hidden',
    },
    musicBtnActiveGrad: {
        height: 42,
        alignItems: 'center',
        justifyContent: 'center',
    },
    musicBtnActiveText: {
        color: STORE_THEME.colors.textWhite,
        fontSize: 13,
        fontFamily: FONT_EXTRABOLD,
    },
});
