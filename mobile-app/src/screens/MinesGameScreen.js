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
    ActivityIndicator,
    Animated,
    Easing,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import axios from 'axios';
import { API_URL } from '../config';
import { useAppStore } from '../store/useAppStore';
import ModernAlert from '../components/ui/ModernAlert';

const { width } = Dimensions.get('window');
const BOARD_WIDTH = Math.min(width - 28, 376);
const CELL_GAP = 7;
const CELL_SIZE = Math.floor((BOARD_WIDTH - 20 - CELL_GAP * 4) / 5);
const TOTAL_CELLS = 25;

const getRiskMeta = (mines) => {
    if (mines <= 2) return { label: 'Düşük Risk', color: '#34D399' };
    if (mines <= 5) return { label: 'Dengeli', color: '#FFB020' };
    if (mines <= 10) return { label: 'Yüksek Kazanç', color: '#FB7185' };
    return { label: 'Ekstrem Çarpan', color: '#F43F5E' };
};

export default function MinesGameScreen({ navigation, route }) {
    const storeUser = useAppStore(state => state.user);
    const storeBalance = useAppStore(state => state.balance);

    const [balance, setBalance] = useState(() => Number(storeBalance ?? storeUser?.balance ?? route?.params?.user?.balance ?? 0));
    const [config, setConfig] = useState({
        enabled: true,
        min_bet: 10,
        max_bet: 500,
        bet_options: [10, 25, 50, 100, 250],
        mine_options: [1, 3, 5, 10, 15],
        max_payout_multiplier: 100,
    });

    const [selectedBet, setSelectedBet] = useState(25);
    const [selectedMines, setSelectedMines] = useState(3);

    // Active round state
    const [sessionId, setSessionId] = useState(null);
    const [gameStatus, setGameStatus] = useState('idle'); // 'idle' | 'active' | 'cashed_out' | 'busted'
    const [revealedSet, setRevealedSet] = useState(new Set());
    const [mineSet, setMineSet] = useState(new Set());
    const [explodedCell, setExplodedCell] = useState(null);
    const [currentMultiplier, setCurrentMultiplier] = useState(1.0);
    const [nextMultiplier, setNextMultiplier] = useState(1.0);
    const [currentWin, setCurrentWin] = useState(0);
    const [busyAction, setBusyAction] = useState(false);
    const [pendingCell, setPendingCell] = useState(null);

    const [recentHistory, setRecentHistory] = useState([]);
    const [showRulesModal, setShowRulesModal] = useState(false);
    const [alertState, setAlertState] = useState({
        visible: false,
        title: '',
        message: '',
        type: 'info',
        showCancel: false,
        confirmText: 'TAMAM',
        onConfirm: null,
    });

    const boardShakeAnim = useRef(new Animated.Value(0)).current;
    const cashoutGlowAnim = useRef(new Animated.Value(1)).current;
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    useEffect(() => {
        if (storeBalance !== undefined && storeBalance !== null) {
            setBalance(Number(storeBalance) || 0);
        }
    }, [storeBalance]);

    const syncLocalUserBalance = useCallback(async (nextBal) => {
        const cleanBal = Math.max(0, Number(nextBal) || 0);
        setBalance(cleanBal);
        useAppStore.getState().setBalance(cleanBal, true);
        try {
            const raw = await AsyncStorage.getItem('user');
            if (raw) {
                const parsed = JSON.parse(raw);
                parsed.balance = cleanBal;
                await AsyncStorage.setItem('user', JSON.stringify(parsed));
            }
        } catch (_) {}
    }, []);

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

            if (cfgRes.status === 'fulfilled' && cfgRes.value?.data) {
                const cfg = cfgRes.value.data;
                setConfig(cfg);
                if (Array.isArray(cfg.bet_options) && cfg.bet_options.length > 0) {
                    setSelectedBet(prev => (cfg.bet_options.includes(prev) ? prev : cfg.bet_options[0]));
                }
                if (Array.isArray(cfg.mine_options) && cfg.mine_options.length > 0) {
                    setSelectedMines(prev => (cfg.mine_options.includes(prev) ? prev : (cfg.mine_options.includes(3) ? 3 : cfg.mine_options[0])));
                }
                if (cfg.activeSession) {
                    const act = cfg.activeSession;
                    setSessionId(act.sessionId);
                    setSelectedBet(act.betAmount);
                    setSelectedMines(act.mineCount);
                    setRevealedSet(new Set(act.revealedIndices || []));
                    setMineSet(new Set());
                    setExplodedCell(null);
                    setCurrentMultiplier(act.currentMultiplier || 1.0);
                    setNextMultiplier(act.nextMultiplier || 1.0);
                    setCurrentWin(act.currentWin || 0);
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
        Animated.sequence([
            Animated.timing(boardShakeAnim, { toValue: 7, duration: 50, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: -7, duration: 50, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: 5, duration: 50, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: -5, duration: 50, useNativeDriver: true }),
            Animated.timing(boardShakeAnim, { toValue: 0, duration: 50, easing: Easing.out(Easing.ease), useNativeDriver: true }),
        ]).start();
    }, [boardShakeAnim]);

    const pulseCashout = useCallback(() => {
        cashoutGlowAnim.setValue(0.95);
        Animated.spring(cashoutGlowAnim, { toValue: 1, friction: 4, tension: 180, useNativeDriver: true }).start();
    }, [cashoutGlowAnim]);

    const handleStartGame = async () => {
        if (busyAction || gameStatus === 'active') return;
        if (!config.enabled) {
            setAlertState({ visible: true, title: 'Oyun Kapalı', message: 'Mayın Tarlası şu an geçici olarak kapalı.', type: 'info' });
            return;
        }
        if (balance < selectedBet) {
            setAlertState({
                visible: true,
                title: 'Yetersiz Bakiye',
                message: `Başlamak için ${selectedBet} Coin gerekiyor. Mevcut bakiyen: ${balance} Coin.`,
                type: 'warning',
                showCancel: true,
                confirmText: 'Coin Yükle',
                onConfirm: () => navigation.navigate('Shop', { user: storeUser }),
            });
            return;
        }

        setBusyAction(true);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) {
                setBusyAction(false);
                setAlertState({ visible: true, title: 'Oturum', message: 'Lütfen tekrar giriş yapın.', type: 'error' });
                return;
            }

            const res = await axios.post(
                `${API_URL}/games/mines/start`,
                { betAmount: selectedBet, mineCount: selectedMines },
                { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
            );
            if (!mountedRef.current) return;

            const d = res.data;
            setSessionId(d.sessionId);
            setSelectedBet(d.betAmount);
            setSelectedMines(d.mineCount);
            setRevealedSet(new Set(d.revealedIndices || []));
            setMineSet(new Set());
            setExplodedCell(null);
            setCurrentMultiplier(d.currentMultiplier || 1.0);
            setNextMultiplier(d.nextMultiplier || 1.0);
            setCurrentWin(d.currentWin || 0);
            setGameStatus('active');
            if (d.newBalance !== undefined) {
                await syncLocalUserBalance(d.newBalance);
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
            if (mountedRef.current) setBusyAction(false);
        }
    };

    const handlePickCell = async (cellIndex) => {
        if (gameStatus !== 'active' || busyAction || !sessionId) return;
        if (revealedSet.has(cellIndex)) return;

        setBusyAction(true);
        setPendingCell(cellIndex);

        try {
            const token = await AsyncStorage.getItem('token');
            const res = await axios.post(
                `${API_URL}/games/mines/pick`,
                { sessionId, cellIndex },
                { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
            );
            if (!mountedRef.current) return;
            const d = res.data;

            if (d.hitMine) {
                setExplodedCell(cellIndex);
                setMineSet(new Set(d.minePositions || []));
                setRevealedSet(new Set(d.revealedIndices || []));
                setCurrentMultiplier(0);
                setCurrentWin(0);
                setGameStatus('busted');
                if (d.newBalance !== undefined) await syncLocalUserBalance(d.newBalance);
                triggerShake();
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
                setRecentHistory(prev => [
                    { id: String(Date.now()), bet_amount: selectedBet, mine_count: selectedMines, status: 'busted', current_multiplier: 0, win_amount: 0 },
                    ...prev,
                ].slice(0, 10));
            } else if (d.autoCashedOut || d.status === 'cashed_out') {
                setRevealedSet(new Set(d.revealedIndices || []));
                setMineSet(new Set(d.minePositions || []));
                setCurrentMultiplier(d.currentMultiplier || 1);
                setCurrentWin(d.currentWin || 0);
                setGameStatus('cashed_out');
                if (d.newBalance !== undefined) await syncLocalUserBalance(d.newBalance);
                pulseCashout();
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                setRecentHistory(prev => [
                    { id: String(Date.now()), bet_amount: selectedBet, mine_count: selectedMines, status: 'cashed_out', current_multiplier: d.currentMultiplier, win_amount: d.currentWin },
                    ...prev,
                ].slice(0, 10));
            } else {
                setRevealedSet(new Set(d.revealedIndices || []));
                setCurrentMultiplier(d.currentMultiplier || 1);
                setNextMultiplier(d.nextMultiplier || 1);
                setCurrentWin(d.currentWin || 0);
                pulseCashout();
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
        } catch (err) {
            if (!mountedRef.current) return;
            console.log('[Mines] Pick error:', err.response?.data || err.message);
        } finally {
            if (mountedRef.current) {
                setPendingCell(null);
                setBusyAction(false);
            }
        }
    };

    const handleRandomPick = () => {
        if (gameStatus !== 'active' || busyAction) return;
        const unopened = [];
        for (let i = 0; i < TOTAL_CELLS; i++) {
            if (!revealedSet.has(i)) unopened.push(i);
        }
        if (unopened.length === 0) return;
        const randIdx = unopened[Math.floor(Math.random() * unopened.length)];
        handlePickCell(randIdx);
    };

    const handleCashout = async () => {
        if (gameStatus !== 'active' || busyAction || !sessionId || revealedSet.size === 0) return;
        setBusyAction(true);

        try {
            const token = await AsyncStorage.getItem('token');
            const res = await axios.post(
                `${API_URL}/games/mines/cashout`,
                { sessionId },
                { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
            );
            if (!mountedRef.current) return;
            const d = res.data;

            setMineSet(new Set(d.minePositions || []));
            setRevealedSet(new Set(d.revealedIndices || []));
            setCurrentWin(d.winAmount || 0);
            setCurrentMultiplier(d.multiplier || 1);
            setGameStatus('cashed_out');
            if (d.newBalance !== undefined) await syncLocalUserBalance(d.newBalance);
            pulseCashout();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

            setRecentHistory(prev => [
                { id: String(Date.now()), bet_amount: selectedBet, mine_count: selectedMines, status: 'cashed_out', current_multiplier: d.multiplier, win_amount: d.winAmount },
                ...prev,
            ].slice(0, 10));
        } catch (err) {
            if (!mountedRef.current) return;
            setAlertState({ visible: true, title: 'Hata', message: err.response?.data?.error || 'Kazanç bozdurulamadı.', type: 'error' });
        } finally {
            if (mountedRef.current) setBusyAction(false);
        }
    };

    const handleScaleBet = (factor) => {
        if (gameStatus === 'active' || busyAction) return;
        const raw = Math.round(selectedBet * factor);
        const clamped = Math.min(config.max_bet || 500, Math.max(config.min_bet || 10, raw));
        setSelectedBet(clamped);
    };

    const isRoundFinished = gameStatus === 'cashed_out' || gameStatus === 'busted';
    const safeRemaining = Math.max(0, (TOTAL_CELLS - selectedMines) - revealedSet.size);
    const riskMeta = getRiskMeta(selectedMines);
    const betChoices = Array.isArray(config.bet_options) && config.bet_options.length > 0 ? config.bet_options : [10, 25, 50, 100, 250];
    const mineChoices = Array.isArray(config.mine_options) && config.mine_options.length > 0 ? config.mine_options : [1, 3, 5, 10, 15];

    return (
        <LinearGradient colors={['#12080D', '#230F18', '#0D0609']} style={styles.container}>
            <StatusBar barStyle="light-content" />

            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn} activeOpacity={0.75}>
                    <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                </TouchableOpacity>

                <View style={styles.titleWrap}>
                    <View style={styles.titleRow}>
                        <Text style={styles.titleText}>Mayın Tarlası</Text>
                        <View style={styles.liveTag}>
                            <Text style={styles.liveTagText}>FIORA</Text>
                        </View>
                    </View>
                    <Text style={styles.subtitleText}>Elmasları bul, çarpanını katla, istediğin an bozdur!</Text>
                </View>

                <View style={styles.headerRight}>
                    <TouchableOpacity
                        onPress={() => navigation.navigate('Shop', { user: storeUser })}
                        style={styles.balancePill}
                        activeOpacity={0.8}
                    >
                        <Ionicons name="logo-bitcoin" size={14} color="#FFB020" />
                        <Text style={styles.balanceText}>{balance.toLocaleString('tr-TR')}</Text>
                        <Ionicons name="add-circle" size={15} color="#FFB020" />
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => setShowRulesModal(true)} style={styles.iconBtn} activeOpacity={0.75}>
                        <Ionicons name="help-circle-outline" size={20} color="#F5D0DC" />
                    </TouchableOpacity>
                </View>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
                {/* Live HUD Strip */}
                <View style={styles.hudCard}>
                    <View style={styles.hudCol}>
                        <Text style={styles.hudLabel}>MEVCUT ÇARPAN</Text>
                        <Text
                            style={[
                                styles.hudValue,
                                gameStatus === 'busted'
                                    ? { color: '#FB7185' }
                                    : gameStatus === 'cashed_out'
                                    ? { color: '#34D399' }
                                    : { color: '#FFD166' },
                            ]}
                        >
                            {gameStatus === 'busted' ? '0.00x' : `${Number(currentMultiplier).toFixed(2)}x`}
                        </Text>
                    </View>

                    <View style={styles.hudDivider} />

                    <View style={styles.hudCol}>
                        <Text style={styles.hudLabel}>
                            {gameStatus === 'active' ? 'SONRAKİ KARE' : gameStatus === 'cashed_out' ? 'KAZANÇ' : 'KALAN ELMAS'}
                        </Text>
                        <Text style={styles.hudValueWhite}>
                            {gameStatus === 'active'
                                ? `${Number(nextMultiplier).toFixed(2)}x`
                                : gameStatus === 'cashed_out'
                                ? `+${currentWin} Coin`
                                : `${TOTAL_CELLS - selectedMines} Elmas`}
                        </Text>
                    </View>

                    <View style={styles.hudDivider} />

                    <View style={styles.hudCol}>
                        <Text style={styles.hudLabel}>AÇILAN</Text>
                        <Text style={styles.hudValueEmerald}>
                            {revealedSet.size} / {TOTAL_CELLS - selectedMines}
                        </Text>
                    </View>
                </View>

                {/* Result Banner (if cashed_out or busted) */}
                {isRoundFinished && (
                    <LinearGradient
                        colors={
                            gameStatus === 'cashed_out'
                                ? ['rgba(16, 185, 129, 0.28)', 'rgba(5, 150, 105, 0.14)']
                                : ['rgba(239, 68, 68, 0.28)', 'rgba(185, 28, 28, 0.14)']
                        }
                        style={[
                            styles.resultBanner,
                            { borderColor: gameStatus === 'cashed_out' ? 'rgba(52, 211, 153, 0.48)' : 'rgba(248, 113, 113, 0.48)' },
                        ]}
                    >
                        <Ionicons
                            name={gameStatus === 'cashed_out' ? 'trophy' : 'flame'}
                            size={18}
                            color={gameStatus === 'cashed_out' ? '#34D399' : '#FB7185'}
                        />
                        <Text style={styles.resultBannerText}>
                            {gameStatus === 'cashed_out'
                                ? `Tebrikler! ${currentMultiplier}x ile +${currentWin.toLocaleString('tr-TR')} Coin kasaya eklendi!`
                                : 'Mayına bastın! Tekrar oyna veya mayın sayısını azalt.'}
                        </Text>
                    </LinearGradient>
                )}

                {/* 5x5 Interactive Mines Board */}
                <Animated.View style={[styles.boardShell, { transform: [{ translateX: boardShakeAnim }] }]}>
                    <View style={styles.gridWrap}>
                        {Array.from({ length: TOTAL_CELLS }, (_, idx) => {
                            const isRevealedSafe = revealedSet.has(idx);
                            const isMine = mineSet.has(idx);
                            const isExploded = explodedCell === idx;
                            const isLoadingThis = pendingCell === idx;

                            // After round finishes, show dimmed unrevealed gems/mines for transparent thrill
                            const isGhostGem = isRoundFinished && !isRevealedSafe && !isMine;
                            const isGhostMine = isRoundFinished && isMine && !isExploded;

                            let cellBg = '#2B141F';
                            let borderCol = '#472133';
                            let lipCol = '#170A10';

                            if (isRevealedSafe) {
                                cellBg = 'rgba(16, 185, 129, 0.24)';
                                borderCol = '#34D399';
                                lipCol = '#065F46';
                            } else if (isExploded) {
                                cellBg = 'rgba(239, 68, 68, 0.36)';
                                borderCol = '#F87171';
                                lipCol = '#991B1B';
                            } else if (isGhostMine) {
                                cellBg = 'rgba(239, 68, 68, 0.14)';
                                borderCol = 'rgba(248, 113, 113, 0.32)';
                                lipCol = '#3B1117';
                            } else if (isGhostGem) {
                                cellBg = 'rgba(16, 185, 129, 0.08)';
                                borderCol = 'rgba(52, 211, 153, 0.22)';
                                lipCol = '#152822';
                            }

                            const canTap = gameStatus === 'active' && !isRevealedSafe && !busyAction;

                            return (
                                <TouchableOpacity
                                    key={idx}
                                    disabled={!canTap}
                                    onPress={() => handlePickCell(idx)}
                                    activeOpacity={0.75}
                                    style={[
                                        styles.tile,
                                        {
                                            backgroundColor: cellBg,
                                            borderColor: borderCol,
                                            borderBottomColor: lipCol,
                                        },
                                    ]}
                                >
                                    {isLoadingThis ? (
                                        <ActivityIndicator size="small" color="#FFD166" />
                                    ) : isRevealedSafe ? (
                                        <Ionicons name="diamond" size={Math.floor(CELL_SIZE * 0.46)} color="#34D399" />
                                    ) : isExploded ? (
                                        <Ionicons name="flame" size={Math.floor(CELL_SIZE * 0.50)} color="#FCA5A5" />
                                    ) : isGhostMine ? (
                                        <Ionicons name="nuclear" size={Math.floor(CELL_SIZE * 0.38)} color="rgba(252, 165, 165, 0.72)" />
                                    ) : isGhostGem ? (
                                        <Ionicons name="diamond-outline" size={Math.floor(CELL_SIZE * 0.36)} color="rgba(110, 231, 183, 0.50)" />
                                    ) : (
                                        <View style={[styles.tilePip, gameStatus === 'active' && styles.tilePipActive]} />
                                    )}
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                </Animated.View>

                {/* Primary Controls Card */}
                <View style={styles.controlsCard}>
                    {gameStatus === 'active' ? (
                        <View style={styles.activeControlsWrap}>
                            <View style={styles.activeRow}>
                                <TouchableOpacity
                                    onPress={handleRandomPick}
                                    disabled={busyAction || safeRemaining <= 0}
                                    style={styles.randomPickBtn}
                                    activeOpacity={0.8}
                                >
                                    <Ionicons name="shuffle" size={16} color="#FDE68A" />
                                    <Text style={styles.randomPickText}>Şansına Kare Aç</Text>
                                </TouchableOpacity>

                                <View style={styles.activeStakeBadge}>
                                    <Text style={styles.activeStakeLabel}>Bahis: {selectedBet} · Mayın: {selectedMines}</Text>
                                </View>
                            </View>

                            <Animated.View style={{ transform: [{ scale: cashoutGlowAnim }] }}>
                                <TouchableOpacity
                                    onPress={handleCashout}
                                    disabled={busyAction || revealedSet.size === 0}
                                    activeOpacity={0.85}
                                    style={styles.ctaWrap}
                                >
                                    <LinearGradient
                                        colors={
                                            revealedSet.size === 0
                                                ? ['#3A1E2B', '#28131D']
                                                : ['#10B981', '#059669']
                                        }
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 0 }}
                                        style={styles.ctaBtn}
                                    >
                                        <Ionicons name="cash-outline" size={20} color="#FFFFFF" />
                                        <Text style={styles.ctaText}>
                                            {revealedSet.size === 0
                                                ? 'Başlamak için bir kare seç'
                                                : `BOZDUR • +${currentWin.toLocaleString('tr-TR')} Coin (${currentMultiplier}x)`}
                                        </Text>
                                    </LinearGradient>
                                </TouchableOpacity>
                            </Animated.View>
                        </View>
                    ) : (
                        <>
                            {/* Bet Selector */}
                            <View style={styles.sectionHeaderRow}>
                                <Text style={styles.controlLabel}>Bahis Tutarı ({selectedBet} Coin)</Text>
                                <View style={styles.quickScaleRow}>
                                    <TouchableOpacity onPress={() => handleScaleBet(0.5)} style={styles.scaleChip}>
                                        <Text style={styles.scaleChipText}>1/2</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity onPress={() => handleScaleBet(2)} style={styles.scaleChip}>
                                        <Text style={styles.scaleChipText}>2x</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>

                            <View style={styles.pillsRow}>
                                {betChoices.map((amt) => {
                                    const active = selectedBet === amt;
                                    return (
                                        <TouchableOpacity
                                            key={amt}
                                            onPress={() => setSelectedBet(amt)}
                                            style={[styles.choicePill, active && styles.betPillActive]}
                                            activeOpacity={0.8}
                                        >
                                            <Text style={[styles.choiceText, active && styles.choiceTextActive]}>{amt}</Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>

                            {/* Mine Count Selector */}
                            <View style={[styles.sectionHeaderRow, { marginTop: 4 }]}>
                                <Text style={styles.controlLabel}>Mayın Sayısı ({selectedMines} Mayın)</Text>
                                <Text style={[styles.riskBadgeText, { color: riskMeta.color }]}>{riskMeta.label}</Text>
                            </View>

                            <View style={styles.pillsRow}>
                                {mineChoices.map((m) => {
                                    const active = selectedMines === m;
                                    return (
                                        <TouchableOpacity
                                            key={m}
                                            onPress={() => setSelectedMines(m)}
                                            style={[styles.choicePill, active && styles.minePillActive]}
                                            activeOpacity={0.8}
                                        >
                                            <Text style={[styles.choiceText, active && styles.choiceTextActive]}>{m}</Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>

                            {/* Start Game Button */}
                            <TouchableOpacity
                                onPress={handleStartGame}
                                disabled={busyAction}
                                activeOpacity={0.86}
                                style={[styles.ctaWrap, { marginTop: 4 }]}
                            >
                                <LinearGradient
                                    colors={['#E83E50', '#B5123E']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={styles.ctaBtn}
                                >
                                    {busyAction ? (
                                        <ActivityIndicator size="small" color="#FFFFFF" />
                                    ) : (
                                        <Ionicons name="play" size={18} color="#FFFFFF" />
                                    )}
                                    <Text style={styles.ctaText}>
                                        {isRoundFinished ? `TEKRAR OYNA (${selectedBet} Coin)` : `OYUNA BAŞLA (${selectedBet} Coin)`}
                                    </Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </>
                    )}
                </View>

                {/* Recent Rounds History */}
                {recentHistory.length > 0 && (
                    <View style={styles.historyCard}>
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
                                                borderColor: won ? 'rgba(52, 211, 153, 0.38)' : 'rgba(248, 113, 113, 0.25)',
                                                backgroundColor: won ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.10)',
                                            },
                                        ]}
                                    >
                                        <Text style={styles.historyMeta}>{h.mine_count}M · </Text>
                                        <Text style={[styles.historyRes, { color: won ? '#34D399' : '#FB7185' }]}>
                                            {won ? `+${h.win_amount} (${h.current_multiplier}x)` : `-${h.bet_amount}`}
                                        </Text>
                                    </View>
                                );
                            })}
                        </ScrollView>
                    </View>
                )}

                <View style={{ height: 30 }} />
            </ScrollView>

            {/* Rules Modal */}
            <Modal visible={showRulesModal} transparent animationType="fade" onRequestClose={() => setShowRulesModal(false)}>
                <TouchableOpacity activeOpacity={1} onPress={() => setShowRulesModal(false)} style={styles.modalBackdrop}>
                    <View style={styles.rulesCard}>
                        <Text style={styles.rulesTitle}>Mayın Tarlası Kuralları</Text>
                        <Text style={styles.rulesText}>
                            1. Bahis tutarını ve 5×5 tahtada saklanacak mayın sayısını (1–15) seç.{'\n'}
                            2. Açtığın her elmas mevcut çarpanı ve kazancını katlar.{'\n'}
                            3. İstediğin an "BOZDUR" butonuna basarak mevcut kazancı bakiyene aktarabilirsin.{'\n'}
                            4. Mayına basarsan tur biter; risk ne kadar büyükse çarpanlar o kadar hızlı yükselir.{'\n\n'}
                            * Kazanılan coinler uygulama içi sohbet ve hediyelerde geçerlidir, nakite çevrilmez.
                        </Text>
                        <TouchableOpacity onPress={() => setShowRulesModal(false)} style={styles.rulesBtn}>
                            <Text style={styles.rulesBtnText}>Anladım</Text>
                        </TouchableOpacity>
                    </View>
                </TouchableOpacity>
            </Modal>

            <ModernAlert
                visible={alertState.visible}
                title={alertState.title}
                message={alertState.message}
                type={alertState.type}
                showCancel={alertState.showCancel}
                confirmText={alertState.confirmText || 'TAMAM'}
                onConfirm={alertState.onConfirm}
                onClose={() => setAlertState(prev => ({ ...prev, visible: false }))}
            />
        </LinearGradient>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: Platform.OS === 'ios' ? 54 : 38,
        paddingHorizontal: 14,
        paddingBottom: 8,
    },
    iconBtn: {
        width: 36,
        height: 36,
        borderRadius: 12,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.16)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    titleWrap: { flex: 1, paddingLeft: 10 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    titleText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
    liveTag: {
        backgroundColor: 'rgba(232, 62, 80, 0.25)',
        borderWidth: 1,
        borderColor: 'rgba(255, 120, 145, 0.4)',
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 6,
    },
    liveTagText: { color: '#FFB4C6', fontSize: 8.5, fontWeight: '900', letterSpacing: 0.8 },
    subtitleText: { color: '#C8A2B2', fontSize: 10, fontWeight: '600', marginTop: 1 },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    balancePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: 'rgba(255, 176, 32, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(255, 176, 32, 0.35)',
        paddingHorizontal: 9,
        paddingVertical: 6,
        borderRadius: 14,
    },
    balanceText: { color: '#FFF7E0', fontSize: 12, fontWeight: '800' },
    scrollBody: { paddingHorizontal: 14, alignItems: 'center' },
    hudCard: {
        width: BOARD_WIDTH,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: 'rgba(46, 20, 32, 0.85)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.16)',
        borderRadius: 14,
        paddingVertical: 9,
        paddingHorizontal: 10,
        marginTop: 4,
        marginBottom: 8,
    },
    hudCol: { flex: 1, alignItems: 'center' },
    hudDivider: { width: 1, height: 26, backgroundColor: 'rgba(255, 255, 255, 0.1)' },
    hudLabel: { color: '#BFA0AD', fontSize: 8.5, fontWeight: '800', letterSpacing: 0.7 },
    hudValue: { fontSize: 16, fontWeight: '900', marginTop: 2 },
    hudValueWhite: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800', marginTop: 3 },
    hudValueEmerald: { color: '#34D399', fontSize: 13.5, fontWeight: '800', marginTop: 3 },
    resultBanner: {
        width: BOARD_WIDTH,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        marginBottom: 8,
    },
    resultBannerText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '700', flex: 1 },
    boardShell: {
        width: BOARD_WIDTH,
        padding: 10,
        borderRadius: 20,
        backgroundColor: '#1B0C13',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.18)',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.45,
        shadowRadius: 18,
        elevation: 10,
    },
    gridWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: CELL_GAP,
        justifyContent: 'center',
    },
    tile: {
        width: CELL_SIZE,
        height: CELL_SIZE,
        borderRadius: 12,
        borderWidth: 1,
        borderBottomWidth: 3.5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    tilePip: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
    },
    tilePipActive: {
        backgroundColor: 'rgba(255, 184, 204, 0.24)',
    },
    controlsCard: {
        width: BOARD_WIDTH,
        marginTop: 10,
        padding: 12,
        borderRadius: 18,
        backgroundColor: 'rgba(42, 18, 29, 0.88)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.16)',
        gap: 8,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    controlLabel: { color: '#EAD6DF', fontSize: 11.5, fontWeight: '700' },
    quickScaleRow: { flexDirection: 'row', gap: 6 },
    scaleChip: {
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.12)',
        borderRadius: 8,
        paddingHorizontal: 9,
        paddingVertical: 3,
    },
    scaleChipText: { color: '#F5D0DC', fontSize: 10.5, fontWeight: '800' },
    riskBadgeText: { fontSize: 11, fontWeight: '800' },
    pillsRow: { flexDirection: 'row', gap: 6 },
    choicePill: {
        flex: 1,
        height: 33,
        borderRadius: 10,
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.12)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    betPillActive: {
        backgroundColor: 'rgba(232, 62, 80, 0.28)',
        borderColor: '#FF6B85',
    },
    minePillActive: {
        backgroundColor: 'rgba(255, 176, 32, 0.22)',
        borderColor: '#FFB020',
    },
    choiceText: { color: '#D4B6C2', fontSize: 12, fontWeight: '700' },
    choiceTextActive: { color: '#FFFFFF', fontWeight: '900' },
    activeControlsWrap: { gap: 10 },
    activeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    randomPickBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 11,
        backgroundColor: 'rgba(255, 176, 32, 0.16)',
        borderWidth: 1,
        borderColor: 'rgba(255, 176, 32, 0.35)',
    },
    randomPickText: { color: '#FDE68A', fontSize: 11.5, fontWeight: '800' },
    activeStakeBadge: {
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 11,
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
    },
    activeStakeLabel: { color: '#CCA6B5', fontSize: 11, fontWeight: '700' },
    ctaWrap: { borderRadius: 14, overflow: 'hidden' },
    ctaBtn: {
        height: 46,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    ctaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900', letterSpacing: 0.3 },
    historyCard: {
        width: BOARD_WIDTH,
        marginTop: 10,
        padding: 10,
        borderRadius: 14,
        backgroundColor: 'rgba(38, 16, 26, 0.72)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.12)',
        gap: 6,
    },
    historyTitle: { color: '#CCA6B5', fontSize: 10.5, fontWeight: '700' },
    historyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 10,
        borderWidth: 1,
    },
    historyMeta: { color: '#D4B6C2', fontSize: 10.5, fontWeight: '600' },
    historyRes: { fontSize: 11, fontWeight: '800' },
    modalBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.72)',
        justifyContent: 'center',
        padding: 22,
    },
    rulesCard: {
        backgroundColor: '#231018',
        borderRadius: 20,
        padding: 18,
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.22)',
    },
    rulesTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', marginBottom: 10 },
    rulesText: { color: '#EAD6DF', fontSize: 12.5, lineHeight: 19, marginBottom: 14 },
    rulesBtn: { backgroundColor: '#10B981', borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
    rulesBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
});

