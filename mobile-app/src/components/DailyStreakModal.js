import React, { useState, useEffect, useRef } from 'react';
import {
    Modal,
    View,
    Text,
    TouchableOpacity,
    Animated,
    Easing,
    StyleSheet,
} from 'react-native';
import FioraLoader from './ui/FioraLoader';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, FontAwesome5 } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { API_URL } from '../config';
import { useAppStore } from '../store/useAppStore';

const FALLBACK_DAYS = [
    { day: 1, coins: 10, label: '1. Gün', status: 'claimable' },
    { day: 2, coins: 10, label: '2. Gün', status: 'locked' },
    { day: 3, coins: 10, label: '3. Gün', status: 'locked' },
    { day: 4, coins: 10, label: '4. Gün', status: 'locked' },
    { day: 5, coins: 10, label: '5. Gün', status: 'locked' },
    { day: 6, coins: 10, label: '6. Gün', status: 'locked' },
    { day: 7, coins: 100, label: '7. Gün', isGrand: true, status: 'locked' },
];

export default function DailyStreakModal({ visible, onClose, initialStatus = null, onClaimSuccess }) {
    const [status, setStatus] = useState(initialStatus);
    const [loading, setLoading] = useState(false);
    const [claiming, setClaiming] = useState(false);
    const [claimedResult, setClaimedResult] = useState(null);
    const [errorMsg, setErrorMsg] = useState('');
    const scaleAnim = useRef(new Animated.Value(0.92)).current;
    const flameAnim = useRef(new Animated.Value(0)).current;
    const haloAnim = useRef(new Animated.Value(0)).current;
    const ctaPulseAnim = useRef(new Animated.Value(1)).current;

    useEffect(() => {
        if (initialStatus) {
            setStatus(initialStatus);
        }
    }, [initialStatus]);

    useEffect(() => {
        if (!visible) {
            setClaimedResult(null);
            setErrorMsg('');
            return;
        }
        Animated.spring(scaleAnim, {
            toValue: 1,
            friction: 7,
            tension: 70,
            useNativeDriver: true,
        }).start();

        const flameLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(flameAnim, {
                    toValue: 1,
                    duration: 550,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
                Animated.timing(flameAnim, {
                    toValue: -1,
                    duration: 550,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
                Animated.timing(flameAnim, {
                    toValue: 0,
                    duration: 450,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
            ])
        );

        const haloLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(haloAnim, {
                    toValue: 1,
                    duration: 1200,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
                Animated.timing(haloAnim, {
                    toValue: 0,
                    duration: 1200,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
            ])
        );

        const ctaLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(ctaPulseAnim, {
                    toValue: 1.03,
                    duration: 900,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
                Animated.timing(ctaPulseAnim, {
                    toValue: 1,
                    duration: 900,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
            ])
        );

        flameLoop.start();
        haloLoop.start();
        ctaLoop.start();

        if (!initialStatus) {
            fetchStatus();
        }

        return () => {
            flameLoop.stop();
            haloLoop.stop();
            ctaLoop.stop();
        };
    }, [visible]);

    const fetchStatus = async () => {
        setLoading(true);
        setErrorMsg('');
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) {
                setErrorMsg('Oturum bilgisi bulunamadı.');
                return;
            }
            const res = await axios.get(`${API_URL}/daily-streak/status`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            setStatus(res.data);
        } catch (err) {
            setErrorMsg('Günlük seri bilgisi yüklenemedi.');
        } finally {
            setLoading(false);
        }
    };

    const handleClaim = async () => {
        if (claiming || !status?.canClaim) return;
        setClaiming(true);
        setErrorMsg('');
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) {
                setErrorMsg('Oturum bilgisi bulunamadı.');
                return;
            }
            const res = await axios.post(
                `${API_URL}/daily-streak/claim`,
                {},
                { headers: { Authorization: `Bearer ${token}` } }
            );
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => { });
            if (res.data?.newBalance !== undefined) {
                useAppStore.getState().setBalance(res.data.newBalance, true);
            }
            setStatus(res.data);
            setClaimedResult({
                coinsAwarded: res.data.coinsAwarded,
                dayInCycle: res.data.dayInCycle,
                message: res.data.message,
            });
            if (onClaimSuccess) onClaimSuccess(res.data);
        } catch (err) {
            const msg = err.response?.data?.error || 'Ödül alınamadı, tekrar dene.';
            setErrorMsg(msg);
            if (err.response?.data?.days) {
                setStatus(err.response.data);
            }
        } finally {
            setClaiming(false);
        }
    };

    const days = status?.days?.length ? status.days : FALLBACK_DAYS;
    const regularDays = days.filter((d) => !d.isGrand);
    const grandDay = days.find((d) => d.isGrand);
    const completedDays = days.filter((d) => d.status === 'claimed').length;
    const progressPct = Math.round((completedDays / 7) * 100);

    const flameRotate = flameAnim.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: ['-10deg', '0deg', '10deg'],
    });
    const flameScale = flameAnim.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: [1.04, 0.98, 1.1],
    });
    const haloScale = haloAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 1.42],
    });
    const haloOpacity = haloAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.55, 0],
    });

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <Animated.View style={[styles.cardWrapper, { transform: [{ scale: scaleAnim }] }]}>
                    <LinearGradient
                        colors={['#1a0b2e', '#11071f', '#1c0b2b']}
                        style={styles.card}
                    >
                        <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
                            <Ionicons name="close" size={20} color="#cbd5e1" />
                        </TouchableOpacity>

                        {/* Header */}
                        <View style={styles.header}>
                            <View style={styles.flameWrap}>
                                <Animated.View
                                    style={[
                                        styles.flameHalo,
                                        {
                                            opacity: haloOpacity,
                                            transform: [{ scale: haloScale }],
                                        },
                                    ]}
                                />
                                <LinearGradient colors={['#f59e0b', '#ec4899']} style={styles.flameCircle}>
                                    <Animated.View
                                        style={{
                                            transform: [{ rotate: flameRotate }, { scale: flameScale }],
                                        }}
                                    >
                                        <Ionicons name="flame" size={28} color="#fff" />
                                    </Animated.View>
                                </LinearGradient>
                            </View>
                            <Text style={styles.title}>Günlük Giriş Serisi</Text>
                            <Text style={styles.subtitle}>
                                Her gün giriş yap +10 Coin kazan 7. günde +100 Coin kap! Bir gün girmezsen seri baştan başlar.
                            </Text>
                            {status && (
                                <View style={styles.streakPill}>
                                    <Text style={styles.streakPillText}>
                                        Seri: {status.currentStreak || 0} Gün
                                    </Text>
                                </View>
                            )}
                            {(status?.premiumRequired || status?.firstDayLocked) && (
                                <View style={styles.brokenPill}>
                                    <Ionicons name="lock-closed" size={14} color="#fbbf24" />
                                    <Text style={[styles.brokenPillText, { color: '#fde68a' }]}>
                                        {status.lockReason || 'Günlük giriş ödülü yalnızca Premium üyelere özeldir.'}
                                    </Text>
                                </View>
                            )}
                            {!status?.premiumRequired && !status?.firstDayLocked && status?.streakBroken && (
                                <View style={styles.brokenPill}>
                                    <Ionicons name="refresh-circle" size={14} color="#fda4af" />
                                    <Text style={styles.brokenPillText}>
                                        Dün giriş yapılmadığı için serin bozuldu (bugün 0 Coin), yeniden başlatıp yarın +10 Coin kazan!
                                    </Text>
                                </View>
                            )}
                        </View>

                        <View style={styles.progressSection}>
                            <View style={styles.progressHeader}>
                                <Text style={styles.progressLabel}>Haftalık Seri İlerlemesi</Text>
                                <Text style={styles.progressCount}>{completedDays} / 7 Gün</Text>
                            </View>
                            <View style={styles.progressTrack}>
                                <LinearGradient
                                    colors={['#f59e0b', '#ec4899', '#8b5cf6']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={[styles.progressFill, { width: `${Math.max(progressPct, 6)}%` }]}
                                />
                            </View>
                            <View style={styles.milestoneRow}>
                                {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                                    const done = d <= completedDays;
                                    const current = !(status?.claimedToday) && d === (status?.activeDay || 1);
                                    return (
                                        <View
                                            key={d}
                                            style={[
                                                styles.milestoneDot,
                                                done && styles.milestoneDotDone,
                                                current && styles.milestoneDotCurrent,
                                            ]}
                                        >
                                            <Text style={[styles.milestoneText, (done || current) && { color: '#fff' }]}>
                                                {d}
                                            </Text>
                                        </View>
                                    );
                                })}
                            </View>
                        </View>

                        {loading && !status ? (
                            <View style={styles.loaderBox}>
                                <FioraLoader size="large" color="#ec4899" />
                            </View>
                        ) : (
                            <>
                                {/* Days 1-6 Grid */}
                                <View style={styles.grid}>
                                    {regularDays.map((item) => {
                                        const isClaimed = item.status === 'claimed';
                                        const isClaimable = item.status === 'claimable';
                                        return (
                                            <View
                                                key={item.day}
                                                style={[
                                                    styles.dayTile,
                                                    isClaimed && styles.dayTileClaimed,
                                                    isClaimable && styles.dayTileClaimable,
                                                ]}
                                            >
                                                {isClaimable && (
                                                    <View style={styles.todayTag}>
                                                        <Text style={styles.todayTagText}>BUGÜN</Text>
                                                    </View>
                                                )}
                                                <Text style={styles.dayLabel}>{item.label}</Text>
                                                <View style={styles.coinRow}>
                                                    {isClaimed ? (
                                                        <Ionicons name="checkmark-circle" size={18} color="#34d399" />
                                                    ) : (
                                                        <FontAwesome5 name="coins" size={15} color="#fbbf24" />
                                                    )}
                                                    <Text
                                                        style={[
                                                            styles.coinValue,
                                                            isClaimed && { color: '#6ee7b7' },
                                                        ]}
                                                    >
                                                        +{item.coins}
                                                    </Text>
                                                </View>
                                                <Text style={styles.coinUnit}>
                                                    {isClaimed ? 'Alındı' : 'Coin'}
                                                </Text>
                                            </View>
                                        );
                                    })}
                                </View>

                                {/* Day 7 Grand Reward */}
                                {grandDay && (
                                    <LinearGradient
                                        colors={
                                            grandDay.status === 'claimable'
                                                ? ['rgba(245, 158, 11, 0.28)', 'rgba(236, 72, 153, 0.28)']
                                                : ['rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.03)']
                                        }
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 0 }}
                                        style={[
                                            styles.grandTile,
                                            grandDay.status === 'claimable' && styles.dayTileClaimable,
                                            grandDay.status === 'claimed' && styles.dayTileClaimed,
                                        ]}
                                    >
                                        <View style={styles.grandLeft}>
                                            <View style={styles.giftBadge}>
                                                <Ionicons name="gift" size={20} color="#fde047" />
                                            </View>
                                            <View style={{ flex: 1, minWidth: 0 }}>
                                                <Text style={styles.grandTitle}>7. Gün Büyük Ödül</Text>
                                                <Text style={styles.grandSub} numberOfLines={1}>
                                                    {grandDay.status === 'claimed'
                                                        ? 'Haftalık büyük ödül alındı!'
                                                        : 'Seriyi bozma, bonusu kap'}
                                                </Text>
                                            </View>
                                        </View>
                                        <View style={styles.grandCoinBadge}>
                                            <FontAwesome5 name="coins" size={11} color="#fde047" />
                                            <Text style={styles.grandCoinText}>+{grandDay.coins} Coin</Text>
                                        </View>
                                    </LinearGradient>
                                )}

                                {claimedResult && (
                                    <View style={styles.successBanner}>
                                        <Ionicons name="checkmark-circle" size={18} color="#34d399" />
                                        <Text style={styles.successText}>{claimedResult.message}</Text>
                                    </View>
                                )}

                                {!!errorMsg && (
                                    <Text style={styles.errorText}>{errorMsg}</Text>
                                )}

                                {/* Action Button */}
                                {status?.canClaim ? (
                                    <Animated.View style={{ marginTop: 14, transform: [{ scale: ctaPulseAnim }] }}>
                                        <TouchableOpacity
                                            onPress={handleClaim}
                                            disabled={claiming}
                                            activeOpacity={0.9}
                                        >
                                            <LinearGradient
                                                colors={['#ec4899', '#8b5cf6']}
                                                start={{ x: 0, y: 0 }}
                                                end={{ x: 1, y: 0 }}
                                                style={styles.ctaButton}
                                            >
                                                {claiming ? (
                                                    <FioraLoader color="#fff" />
                                                ) : (
                                                    <>
                                                        <Ionicons name={status.todayRewardCoins > 0 ? 'gift-outline' : 'refresh-circle-outline'} size={20} color="#fff" />
                                                        <Text style={styles.ctaText}>
                                                            {status.todayRewardCoins > 0
                                                                ? `+${status.todayRewardCoins} Coin Ödülünü Al`
                                                                : 'Seriyi Yeniden Başlat (0 Coin)'}
                                                        </Text>
                                                    </>
                                                )}
                                            </LinearGradient>
                                        </TouchableOpacity>
                                    </Animated.View>
                                ) : (
                                    <TouchableOpacity
                                        onPress={onClose}
                                        activeOpacity={0.85}
                                        style={[styles.secondaryBtn, { marginTop: 14 }]}
                                    >
                                        <Text style={styles.secondaryBtnText}>
                                            {claimedResult
                                                ? 'Devam Et'
                                                : status?.premiumRequired
                                                    ? 'Premium Üyelere Özel'
                                                    : status?.firstDayLocked
                                                        ? '2. Günden İtibaren Açılır'
                                                        : 'Yarın görüşürüz! 🔥'}
                                        </Text>
                                    </TouchableOpacity>
                                )}
                            </>
                        )}
                    </LinearGradient>
                </Animated.View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(6, 4, 14, 0.82)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 18,
    },
    cardWrapper: {
        width: '100%',
        maxWidth: 380,
    },
    card: {
        borderRadius: 24,
        padding: 20,
        borderWidth: 1.5,
        borderColor: 'rgba(236, 72, 153, 0.35)',
        shadowColor: '#ec4899',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.25,
        shadowRadius: 20,
        elevation: 12,
    },
    closeBtn: {
        position: 'absolute',
        top: 14,
        right: 14,
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: 'rgba(255,255,255,0.08)',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
    },
    header: {
        alignItems: 'center',
        marginBottom: 16,
    },
    flameWrap: {
        width: 58,
        height: 58,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 10,
    },
    flameHalo: {
        position: 'absolute',
        width: 54,
        height: 54,
        borderRadius: 27,
        borderWidth: 2,
        borderColor: '#f59e0b',
    },
    flameCircle: {
        width: 52,
        height: 52,
        borderRadius: 26,
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        color: '#fff',
        fontSize: 20,
        fontWeight: '900',
        letterSpacing: 0.2,
    },
    subtitle: {
        color: '#cbd5e1',
        fontSize: 12.5,
        textAlign: 'center',
        marginTop: 4,
        lineHeight: 17,
    },
    streakPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        marginTop: 10,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: 'rgba(245, 158, 11, 0.16)',
        borderWidth: 1,
        borderColor: 'rgba(251, 191, 36, 0.35)',
    },
    streakPillText: {
        color: '#fde68a',
        fontSize: 11.5,
        fontWeight: '800',
    },
    brokenPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 10,
        backgroundColor: 'rgba(244, 63, 94, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(251, 113, 133, 0.35)',
    },
    brokenPillText: {
        color: '#fecdd3',
        fontSize: 10.5,
        fontWeight: '700',
        flex: 1,
    },
    progressSection: {
        marginBottom: 14,
        backgroundColor: 'rgba(255, 255, 255, 0.04)',
        borderRadius: 14,
        padding: 10,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.07)',
    },
    progressHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    progressLabel: {
        color: '#cbd5e1',
        fontSize: 11,
        fontWeight: '700',
    },
    progressCount: {
        color: '#fde047',
        fontSize: 11.5,
        fontWeight: '900',
    },
    progressTrack: {
        height: 8,
        borderRadius: 999,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        overflow: 'hidden',
    },
    progressFill: {
        height: '100%',
        borderRadius: 999,
    },
    milestoneRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginTop: 8,
    },
    milestoneDot: {
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: 'rgba(255, 255, 255, 0.07)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.12)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    milestoneDotDone: {
        backgroundColor: '#10b981',
        borderColor: '#34d399',
    },
    milestoneDotCurrent: {
        backgroundColor: '#ec4899',
        borderColor: '#f9a8d4',
    },
    milestoneText: {
        color: '#94a3b8',
        fontSize: 10,
        fontWeight: '900',
    },
    loaderBox: {
        paddingVertical: 40,
        alignItems: 'center',
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        gap: 8,
    },
    dayTile: {
        width: '31.5%',
        borderRadius: 16,
        paddingVertical: 11,
        paddingHorizontal: 8,
        alignItems: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        position: 'relative',
    },
    dayTileClaimed: {
        backgroundColor: 'rgba(16, 185, 129, 0.12)',
        borderColor: 'rgba(52, 211, 153, 0.35)',
    },
    dayTileClaimable: {
        backgroundColor: 'rgba(236, 72, 153, 0.18)',
        borderColor: '#f472b6',
        borderWidth: 1.5,
    },
    todayTag: {
        position: 'absolute',
        top: -8,
        backgroundColor: '#ec4899',
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
    },
    todayTagText: {
        color: '#fff',
        fontSize: 8.5,
        fontWeight: '900',
        letterSpacing: 0.4,
    },
    dayLabel: {
        color: '#94a3b8',
        fontSize: 10.5,
        fontWeight: '700',
        marginBottom: 4,
    },
    coinRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    coinValue: {
        color: '#fde047',
        fontSize: 15,
        fontWeight: '900',
    },
    coinUnit: {
        color: '#cbd5e1',
        fontSize: 10,
        fontWeight: '600',
        marginTop: 2,
    },
    grandTile: {
        marginTop: 10,
        borderRadius: 16,
        padding: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderWidth: 1,
        borderColor: 'rgba(251, 191, 36, 0.3)',
    },
    grandLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flex: 1,
        minWidth: 0,
        paddingRight: 8,
    },
    giftBadge: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: 'rgba(251, 191, 36, 0.16)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    grandTitle: {
        color: '#fef08a',
        fontSize: 13,
        fontWeight: '900',
    },
    grandSub: {
        color: '#cbd5e1',
        fontSize: 10.5,
        marginTop: 1,
    },
    grandCoinBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        flexShrink: 0,
        backgroundColor: 'rgba(245, 158, 11, 0.25)',
        borderWidth: 1,
        borderColor: 'rgba(251, 191, 36, 0.45)',
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 999,
    },
    grandCoinText: {
        color: '#fde047',
        fontSize: 11.5,
        fontWeight: '900',
    },
    successBanner: {
        marginTop: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: 'rgba(16, 185, 129, 0.15)',
        borderWidth: 1,
        borderColor: 'rgba(52, 211, 153, 0.4)',
        borderRadius: 12,
        padding: 10,
    },
    successText: {
        color: '#a7f3d0',
        fontSize: 12,
        fontWeight: '700',
        flex: 1,
    },
    errorText: {
        color: '#fda4af',
        fontSize: 12,
        fontWeight: '700',
        textAlign: 'center',
        marginTop: 10,
    },
    ctaButton: {
        borderRadius: 14,
        paddingVertical: 14,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    ctaText: {
        color: '#fff',
        fontSize: 15,
        fontWeight: '900',
    },
    secondaryBtn: {
        borderRadius: 14,
        paddingVertical: 13,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.14)',
    },
    secondaryBtnText: {
        color: '#e2e8f0',
        fontSize: 14,
        fontWeight: '800',
    },
});

