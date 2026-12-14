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
import { useTheme } from '../contexts/ThemeContext';
import { useAppStore } from '../store/useAppStore';
import ModernAlert from '../components/ui/ModernAlert';

const { width } = Dimensions.get('window');
const BOARD_WIDTH = Math.min(width - 28, 380);
const CELL_GAP = 6;
const CELL_SIZE = Math.floor((BOARD_WIDTH - 20 - CELL_GAP * 4) / 5);

const GEM_META = {
    heart: {
        label: 'Yakut Kalp',
        icon: 'heart',
        color: '#FF3B6B',
        bg: 'rgba(255, 59, 107, 0.22)',
        border: 'rgba(255, 130, 165, 0.45)',
        rule: '6+ eşleşme',
    },
    crown: {
        label: 'Altın Taç',
        icon: 'trophy',
        color: '#FFB020',
        bg: 'rgba(255, 176, 32, 0.20)',
        border: 'rgba(255, 206, 95, 0.45)',
        rule: '6+ eşleşme',
    },
    diamond: {
        label: 'Elmas',
        icon: 'diamond',
        color: '#22D3EE',
        bg: 'rgba(34, 211, 238, 0.18)',
        border: 'rgba(103, 232, 249, 0.40)',
        rule: '7+ eşleşme',
    },
    rose: {
        label: 'Fiora Gülü',
        icon: 'rose',
        color: '#EC4899',
        bg: 'rgba(236, 72, 153, 0.20)',
        border: 'rgba(244, 114, 182, 0.40)',
        rule: '7+ eşleşme',
    },
    ring: {
        label: 'Altın Yüzük',
        icon: 'aperture',
        color: '#FDBA74',
        bg: 'rgba(253, 186, 116, 0.17)',
        border: 'rgba(254, 215, 170, 0.36)',
        rule: '8+ eşleşme',
    },
    star: {
        label: 'Aşk Yıldızı',
        icon: 'star',
        color: '#C084FC',
        bg: 'rgba(168, 85, 247, 0.19)',
        border: 'rgba(192, 132, 252, 0.40)',
        rule: '8+ eşleşme',
    },
};

const INITIAL_PREVIEW_GRID = [
    'heart', 'diamond', 'crown', 'star', 'rose',
    'ring', 'heart', 'rose', 'crown', 'diamond',
    'diamond', 'star', 'heart', 'ring', 'crown',
    'crown', 'rose', 'diamond', 'star', 'heart',
    'star', 'ring', 'crown', 'heart', 'rose',
];

export default function GemGameScreen({ navigation, route }) {
    const { theme } = useTheme();
    const storeUser = useAppStore(state => state.user);
    const storeBalance = useAppStore(state => state.balance);

    const [balance, setBalance] = useState(() => Number(storeBalance ?? storeUser?.balance ?? route?.params?.user?.balance ?? 0));
    const [config, setConfig] = useState({
        enabled: true,
        min_bet: 10,
        max_bet: 500,
        bet_options: [10, 25, 50, 100, 250],
        max_payout_multiplier: 50,
    });
    const [selectedBet, setSelectedBet] = useState(25);
    const [turboMode, setTurboMode] = useState(false);

    const [grid, setGrid] = useState(INITIAL_PREVIEW_GRID);
    const [matchedSet, setMatchedSet] = useState(new Set());
    const [activeOrbsMap, setActiveOrbsMap] = useState({});
    const [roundOrbs, setRoundOrbs] = useState([]);

    const [isPlaying, setIsPlaying] = useState(false);
    const [cascadeStepNum, setCascadeStepNum] = useState(0);
    const [lastWin, setLastWin] = useState(0);
    const [lastMult, setLastMult] = useState(0);
    const [statusBanner, setStatusBanner] = useState('Aynı taştan en az 6-8 adet topla, çarpanları yakala!');
    const [showRulesModal, setShowRulesModal] = useState(false);
    const [recentHistory, setRecentHistory] = useState([]);
    const [alertState, setAlertState] = useState({
        visible: false,
        title: '',
        message: '',
        type: 'info',
        showCancel: false,
        confirmText: 'TAMAM',
        onConfirm: null,
    });

    const boardPulseAnim = useRef(new Animated.Value(1)).current;
    const winPopAnim = useRef(new Animated.Value(1)).current;
    const mountedRef = useRef(true);
    const timersRef = useRef([]);

    const clearPendingTimers = useCallback(() => {
        timersRef.current.forEach(t => clearTimeout(t));
        timersRef.current = [];
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            clearPendingTimers();
        };
    }, [clearPendingTimers]);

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
                axios.get(`${API_URL}/games/gems/config`, { timeout: 6000 }),
                token ? axios.get(`${API_URL}/games/gems/history`, { headers, timeout: 6000 }) : Promise.resolve({ data: [] }),
                token ? axios.get(`${API_URL}/auth/me`, { headers, timeout: 6000 }) : Promise.resolve(null),
            ]);

            if (!mountedRef.current) return;

            if (cfgRes.status === 'fulfilled' && cfgRes.value?.data) {
                const cfg = cfgRes.value.data;
                setConfig(cfg);
                if (Array.isArray(cfg.bet_options) && cfg.bet_options.length > 0) {
                    setSelectedBet(prev => (cfg.bet_options.includes(prev) ? prev : cfg.bet_options[0]));
                }
            }
            if (histRes.status === 'fulfilled' && Array.isArray(histRes.value?.data)) {
                setRecentHistory(histRes.value.data.slice(0, 8));
            }
            if (meRes.status === 'fulfilled' && meRes.value?.data?.balance !== undefined) {
                syncLocalUserBalance(meRes.value.data.balance);
            }
        } catch (err) {
            console.log('[GemGame] Init warning:', err?.message);
        }
    }, [syncLocalUserBalance]);

    useEffect(() => {
        loadInitial();
    }, [loadInitial]);

    const sleepMs = useCallback((ms) => new Promise(resolve => {
        const id = setTimeout(resolve, ms);
        timersRef.current.push(id);
    }), []);

    const triggerBoardShake = useCallback(() => {
        Animated.sequence([
            Animated.timing(boardPulseAnim, { toValue: 1.025, duration: 110, easing: Easing.out(Easing.ease), useNativeDriver: true }),
            Animated.timing(boardPulseAnim, { toValue: 1, duration: 140, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ]).start();
    }, [boardPulseAnim]);

    const triggerWinPop = useCallback(() => {
        winPopAnim.setValue(0.86);
        Animated.spring(winPopAnim, { toValue: 1, friction: 5, tension: 180, useNativeDriver: true }).start();
    }, [winPopAnim]);

    const handleSpin = async () => {
        if (isPlaying) return;
        if (!config.enabled) {
            setAlertState({
                visible: true,
                title: 'Oyun Kapalı',
                message: 'Fiora Hazine şu an geçici olarak bakımda.',
                type: 'info',
            });
            return;
        }

        if (balance < selectedBet) {
            setAlertState({
                visible: true,
                title: 'Yetersiz Bakiye',
                message: `Bu el için ${selectedBet} Coin gerekiyor. Mevcut bakiyen: ${balance} Coin.`,
                type: 'warning',
                showCancel: true,
                confirmText: 'Coin Yükle',
                onConfirm: () => navigation.navigate('Shop', { user: storeUser }),
            });
            return;
        }

        setIsPlaying(true);
        setLastWin(0);
        setLastMult(0);
        setRoundOrbs([]);
        setMatchedSet(new Set());
        setActiveOrbsMap({});
        setCascadeStepNum(0);
        setStatusBanner('Taşlar düşüyor...');

        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) {
                setIsPlaying(false);
                setAlertState({ visible: true, title: 'Oturum', message: 'Lütfen tekrar giriş yapın.', type: 'error' });
                return;
            }

            // Deduct optimistically during animation, then reconcile with authoritative server result
            setBalance(prev => Math.max(0, prev - selectedBet));

            const res = await axios.post(
                `${API_URL}/games/gems/play`,
                { betAmount: selectedBet },
                { headers: { Authorization: `Bearer ${token}` }, timeout: 10000 }
            );

            if (!mountedRef.current) return;
            const { steps = [], totalWin = 0, totalMultiplier = 0, orbMultipliers = [], newBalance } = res.data || {};
            const delayBurst = turboMode ? 240 : 480;
            const delayDrop = turboMode ? 140 : 280;

            let runningOrbs = [];

            for (let i = 0; i < steps.length; i++) {
                if (!mountedRef.current) return;
                const step = steps[i];
                setCascadeStepNum(i + 1);
                setGrid(step.grid || INITIAL_PREVIEW_GRID);

                const matches = Array.isArray(step.matchedIndices) ? step.matchedIndices : [];
                if (matches.length > 0) {
                    setMatchedSet(new Set(matches));
                    const orbMap = {};
                    if (Array.isArray(step.orbs)) {
                        for (const o of step.orbs) {
                            orbMap[o.cellIndex] = o.multiplier;
                            runningOrbs = [...runningOrbs, o.multiplier];
                        }
                    }
                    setActiveOrbsMap(orbMap);
                    if (runningOrbs.length > 0) {
                        setRoundOrbs(runningOrbs);
                    }
                    setStatusBanner(
                        step.orbs?.length > 0
                            ? `${matches.length} taş patladı • ${step.orbs.map(o => `${o.multiplier}x`).join(' + ')} Küre!`
                            : `${matches.length} taş eşleşti! Zincir devam ediyor...`
                    );
                    triggerBoardShake();
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    await sleepMs(delayBurst);
                } else {
                    setMatchedSet(new Set());
                    setActiveOrbsMap({});
                    await sleepMs(delayDrop);
                }
            }

            if (!mountedRef.current) return;
            setMatchedSet(new Set());
            setActiveOrbsMap({});
            await syncLocalUserBalance(newBalance);
            setLastWin(totalWin);
            setLastMult(totalMultiplier);
            setRoundOrbs(orbMultipliers);

            if (totalWin > 0) {
                triggerWinPop();
                setStatusBanner(
                    totalWin >= selectedBet * 5
                        ? `SÜPER KAZANÇ! +${totalWin} Coin (${totalMultiplier}x)`
                        : `Tebrikler! +${totalWin} Coin kazandın!`
                );
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            } else {
                setStatusBanner('Bu elde eşleşme olmadı — tekrar çevir!');
            }

            setRecentHistory(prev => [
                {
                    id: String(Date.now()),
                    bet_amount: selectedBet,
                    win_amount: totalWin,
                    multiplier: totalMultiplier,
                    created_at: new Date().toISOString(),
                },
                ...prev,
            ].slice(0, 8));
        } catch (err) {
            if (!mountedRef.current) return;
            const errData = err.response?.data;
            if (errData?.balance !== undefined) {
                syncLocalUserBalance(errData.balance);
            } else {
                // Restore optimistic deduction on failure
                setBalance(prev => prev + selectedBet);
            }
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
            } else if (errData?.disabled) {
                setConfig(prev => ({ ...prev, enabled: false }));
                setAlertState({ visible: true, title: 'Oyun Kapalı', message: errData.error, type: 'info' });
            } else {
                setStatusBanner('Bağlantı hatası, tekrar deneyin.');
            }
        } finally {
            if (mountedRef.current) setIsPlaying(false);
        }
    };

    const betChoices = Array.isArray(config.bet_options) && config.bet_options.length > 0
        ? config.bet_options
        : [10, 25, 50, 100, 250];

    return (
        <LinearGradient colors={['#1A0D13', '#2F1320', '#160A0F']} style={styles.container}>
            <StatusBar barStyle="light-content" />

            {/* Top Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn} activeOpacity={0.75}>
                    <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                </TouchableOpacity>

                <View style={styles.titleWrap}>
                    <Text style={styles.titleText}>Fiora Hazine</Text>
                    <Text style={styles.subtitleText}>5×5 Çarpanlı Taş Oyunu</Text>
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
                {/* Win / Multiplier Banner */}
                <Animated.View style={[styles.winBannerCard, { transform: [{ scale: winPopAnim }] }]}>
                    <LinearGradient
                        colors={lastWin > 0 ? ['rgba(232, 62, 80, 0.34)', 'rgba(255, 176, 32, 0.24)'] : ['rgba(54, 22, 36, 0.72)', 'rgba(35, 14, 23, 0.85)']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.winBannerInner}
                    >
                        <View style={{ flex: 1 }}>
                            <Text style={styles.winBannerLabel}>
                                {lastWin > 0 ? 'TUR KAZANCI' : (isPlaying ? `ZİNCİR ADIM #${cascadeStepNum || 1}` : 'HAZIR')}
                            </Text>
                            <Text style={[styles.winBannerValue, lastWin > 0 && { color: '#FFD56B' }]}>
                                {lastWin > 0 ? `+${lastWin.toLocaleString('tr-TR')} Coin` : statusBanner}
                            </Text>
                        </View>

                        {(roundOrbs.length > 0 || lastMult > 0) && (
                            <View style={styles.multBadge}>
                                <Text style={styles.multBadgeText}>
                                    {roundOrbs.length > 0
                                        ? `${roundOrbs.reduce((a, b) => a + b, 0)}x`
                                        : `${lastMult}x`}
                                </Text>
                            </View>
                        )}
                    </LinearGradient>
                </Animated.View>

                {/* 5x5 Gem Board */}
                <Animated.View style={[styles.boardOuter, { transform: [{ scale: boardPulseAnim }] }]}>
                    <LinearGradient
                        colors={['#3A1727', '#240E18', '#2E111E']}
                        style={styles.boardGradient}
                    >
                        <View style={styles.gridWrap}>
                            {grid.map((gemId, index) => {
                                const meta = GEM_META[gemId] || GEM_META.star;
                                const isMatched = matchedSet.has(index);
                                const orbMult = activeOrbsMap[index];
                                return (
                                    <View
                                        key={index}
                                        style={[
                                            styles.gemCell,
                                            {
                                                backgroundColor: isMatched ? 'rgba(255, 176, 32, 0.28)' : meta.bg,
                                                borderColor: isMatched ? '#FFD166' : meta.border,
                                                transform: [{ scale: isMatched ? 1.06 : 1 }],
                                            },
                                            isMatched && styles.gemCellMatched,
                                        ]}
                                    >
                                        <Ionicons
                                            name={meta.icon}
                                            size={Math.max(20, Math.floor(CELL_SIZE * 0.46))}
                                            color={isMatched ? '#FFE699' : meta.color}
                                        />
                                        {orbMult && (
                                            <LinearGradient colors={['#FFB020', '#E83E50']} style={styles.orbChip}>
                                                <Text style={styles.orbChipText}>{orbMult}x</Text>
                                            </LinearGradient>
                                        )}
                                    </View>
                                );
                            })}
                        </View>
                    </LinearGradient>
                </Animated.View>

                {/* Bet Controls */}
                <View style={styles.controlsCard}>
                    <View style={styles.betHeaderRow}>
                        <Text style={styles.betTitle}>Bahis Tutarı</Text>
                        <TouchableOpacity
                            onPress={() => setTurboMode(prev => !prev)}
                            style={[styles.turboBtn, turboMode && styles.turboBtnActive]}
                            activeOpacity={0.8}
                        >
                            <Ionicons name="flash" size={13} color={turboMode ? '#FFD166' : '#CCA6B5'} />
                            <Text style={[styles.turboBtnText, turboMode && { color: '#FFD166' }]}>
                                Hızlı Mod
                            </Text>
                        </TouchableOpacity>
                    </View>

                    <View style={styles.betOptionsRow}>
                        {betChoices.map((amt) => {
                            const active = selectedBet === amt;
                            return (
                                <TouchableOpacity
                                    key={amt}
                                    disabled={isPlaying}
                                    onPress={() => setSelectedBet(amt)}
                                    style={[
                                        styles.betPill,
                                        active && styles.betPillActive,
                                    ]}
                                    activeOpacity={0.8}
                                >
                                    <Text style={[styles.betPillText, active && styles.betPillTextActive]}>
                                        {amt}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>

                    <TouchableOpacity
                        onPress={handleSpin}
                        disabled={isPlaying}
                        activeOpacity={0.85}
                        style={styles.spinBtnWrap}
                    >
                        <LinearGradient
                            colors={isPlaying ? ['#4B2535', '#341825'] : ['#E83E50', '#B5123E']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={styles.spinBtn}
                        >
                            {isPlaying ? (
                                <ActivityIndicator size="small" color="#FFD1DC" />
                            ) : (
                                <Ionicons name="sparkles" size={19} color="#FFFFFF" />
                            )}
                            <Text style={styles.spinBtnText}>
                                {isPlaying ? 'Taşlar Patlıyor...' : `ÇEVİR (${selectedBet} Coin)`}
                            </Text>
                        </LinearGradient>
                    </TouchableOpacity>
                </View>

                {/* Recent Rounds Strip */}
                {recentHistory.length > 0 && (
                    <View style={styles.historyCard}>
                        <Text style={styles.historyTitle}>Son Turlar</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                            {recentHistory.map((h, i) => {
                                const won = Number(h.win_amount) > 0;
                                return (
                                    <View
                                        key={h.id || i}
                                        style={[
                                            styles.historyPill,
                                            {
                                                borderColor: won ? 'rgba(255, 176, 32, 0.35)' : 'rgba(255, 255, 255, 0.08)',
                                                backgroundColor: won ? 'rgba(255, 176, 32, 0.12)' : 'rgba(255, 255, 255, 0.04)',
                                            }
                                        ]}
                                    >
                                        <Text style={styles.historyBet}>{h.bet_amount} → </Text>
                                        <Text style={[styles.historyWin, { color: won ? '#FFD56B' : '#9E7B89' }]}>
                                            {won ? `+${h.win_amount}` : '0'}
                                        </Text>
                                    </View>
                                );
                            })}
                        </ScrollView>
                    </View>
                )}

                <View style={{ height: 32 }} />
            </ScrollView>

            {/* Rules / Paytable Modal */}
            <Modal visible={showRulesModal} transparent animationType="fade" onRequestClose={() => setShowRulesModal(false)}>
                <TouchableOpacity activeOpacity={1} onPress={() => setShowRulesModal(false)} style={styles.modalBackdrop}>
                    <View style={styles.rulesModalCard}>
                        <Text style={styles.rulesTitle}>Fiora Hazine Nasıl Oynanır?</Text>
                        <Text style={styles.rulesDesc}>
                            5×5 alanda aynı taştan en az 6–8 adet bir araya geldiğinde taşlar patlar ve yukarıdan yeni taşlar düşerek zincir kazanç oluşturur. Patlamalarda çıkan altın çarpan küreleri (2x–50x) tur kazancını katlar.
                        </Text>

                        <View style={styles.paytableGrid}>
                            {Object.entries(GEM_META).map(([key, g]) => (
                                <View key={key} style={styles.paytableRow}>
                                    <View style={[styles.paytableIconBox, { backgroundColor: g.bg, borderColor: g.border }]}>
                                        <Ionicons name={g.icon} size={18} color={g.color} />
                                    </View>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.paytableName}>{g.label}</Text>
                                        <Text style={styles.paytableRule}>{g.rule}</Text>
                                    </View>
                                </View>
                            ))}
                        </View>

                        <Text style={styles.rulesNote}>
                            • Kazanılan coin’ler uygulama içi hediye ve sohbetlerde geçerlidir, nakite çevrilmez.
                        </Text>

                        <TouchableOpacity onPress={() => setShowRulesModal(false)} style={styles.rulesCloseBtn}>
                            <Text style={styles.rulesCloseText}>Anladım</Text>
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
    container: {
        flex: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: Platform.OS === 'ios' ? 54 : 38,
        paddingHorizontal: 14,
        paddingBottom: 10,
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
    titleWrap: {
        flex: 1,
        paddingLeft: 10,
    },
    titleText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '800',
    },
    subtitleText: {
        color: '#CCA6B5',
        fontSize: 10.5,
        fontWeight: '600',
    },
    headerRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    balancePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: 'rgba(255, 176, 32, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(255, 176, 32, 0.35)',
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 14,
    },
    balanceText: {
        color: '#FFF7E0',
        fontSize: 12.5,
        fontWeight: '800',
    },
    scrollBody: {
        paddingHorizontal: 14,
        alignItems: 'center',
    },
    winBannerCard: {
        width: BOARD_WIDTH,
        borderRadius: 14,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.18)',
        marginTop: 6,
        marginBottom: 10,
    },
    winBannerInner: {
        paddingVertical: 10,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    winBannerLabel: {
        color: '#F3B4C6',
        fontSize: 9.5,
        fontWeight: '800',
        letterSpacing: 1,
    },
    winBannerValue: {
        color: '#FFFFFF',
        fontSize: 13.5,
        fontWeight: '800',
        marginTop: 2,
    },
    multBadge: {
        backgroundColor: '#FFB020',
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 10,
    },
    multBadgeText: {
        color: '#2A1016',
        fontSize: 13,
        fontWeight: '900',
    },
    boardOuter: {
        width: BOARD_WIDTH,
        borderRadius: 20,
        padding: 2,
        backgroundColor: 'rgba(255, 176, 32, 0.28)',
        shadowColor: '#E83E50',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.25,
        shadowRadius: 16,
        elevation: 10,
    },
    boardGradient: {
        borderRadius: 18,
        padding: 9,
    },
    gridWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: CELL_GAP,
        justifyContent: 'center',
    },
    gemCell: {
        width: CELL_SIZE,
        height: CELL_SIZE,
        borderRadius: 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    gemCellMatched: {
        shadowColor: '#FFB020',
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.8,
        shadowRadius: 8,
        elevation: 6,
    },
    orbChip: {
        position: 'absolute',
        bottom: -4,
        right: -4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#FFFFFF',
    },
    orbChipText: {
        color: '#FFFFFF',
        fontSize: 9,
        fontWeight: '900',
    },
    controlsCard: {
        width: BOARD_WIDTH,
        marginTop: 12,
        padding: 12,
        borderRadius: 18,
        backgroundColor: 'rgba(46, 20, 32, 0.85)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.16)',
        gap: 10,
    },
    betHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    betTitle: {
        color: '#F3DCE5',
        fontSize: 12,
        fontWeight: '700',
    },
    turboBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 10,
        backgroundColor: 'rgba(255, 255, 255, 0.06)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.10)',
    },
    turboBtnActive: {
        backgroundColor: 'rgba(255, 176, 32, 0.16)',
        borderColor: 'rgba(255, 176, 32, 0.45)',
    },
    turboBtnText: {
        color: '#CCA6B5',
        fontSize: 10.5,
        fontWeight: '700',
    },
    betOptionsRow: {
        flexDirection: 'row',
        gap: 6,
    },
    betPill: {
        flex: 1,
        height: 34,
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
    betPillText: {
        color: '#D4B6C2',
        fontSize: 12,
        fontWeight: '700',
    },
    betPillTextActive: {
        color: '#FFFFFF',
        fontWeight: '900',
    },
    spinBtnWrap: {
        borderRadius: 14,
        overflow: 'hidden',
    },
    spinBtn: {
        height: 48,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    spinBtnText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '900',
        letterSpacing: 0.4,
    },
    historyCard: {
        width: BOARD_WIDTH,
        marginTop: 10,
        padding: 10,
        borderRadius: 14,
        backgroundColor: 'rgba(42, 18, 28, 0.65)',
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.12)',
        gap: 6,
    },
    historyTitle: {
        color: '#CCA6B5',
        fontSize: 10.5,
        fontWeight: '700',
    },
    historyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 10,
        borderWidth: 1,
    },
    historyBet: {
        color: '#D4B6C2',
        fontSize: 11,
        fontWeight: '600',
    },
    historyWin: {
        fontSize: 11,
        fontWeight: '800',
    },
    modalBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.72)',
        justifyContent: 'center',
        padding: 20,
    },
    rulesModalCard: {
        backgroundColor: '#241018',
        borderRadius: 20,
        padding: 18,
        borderWidth: 1,
        borderColor: 'rgba(255, 184, 204, 0.2)',
    },
    rulesTitle: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '800',
        marginBottom: 8,
    },
    rulesDesc: {
        color: '#EAD6DF',
        fontSize: 12,
        lineHeight: 17,
        marginBottom: 12,
    },
    paytableGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 12,
    },
    paytableRow: {
        width: '48%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        padding: 6,
        borderRadius: 10,
        backgroundColor: 'rgba(255,255,255,0.04)',
    },
    paytableIconBox: {
        width: 30,
        height: 30,
        borderRadius: 8,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    paytableName: {
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: '700',
    },
    paytableRule: {
        color: '#CCA6B5',
        fontSize: 9.5,
    },
    rulesNote: {
        color: '#9E7B89',
        fontSize: 10.5,
        marginBottom: 12,
    },
    rulesCloseBtn: {
        backgroundColor: '#E83E50',
        borderRadius: 12,
        paddingVertical: 10,
        alignItems: 'center',
    },
    rulesCloseText: {
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '800',
    },
});

