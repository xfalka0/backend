import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    View,
    Text,
    Modal,
    Image,
    TouchableOpacity,
    StyleSheet,
    Dimensions,
    ScrollView,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import * as Haptics from 'expo-haptics';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withSpring,
    withTiming,
    withRepeat,
    cancelAnimation,
    withSequence,
    withDelay,
    Easing,
} from 'react-native-reanimated';
import { API_URL } from '../config';
import { resolveImageUrl } from '../utils/imageUtils';
import { useAppStore } from '../store/useAppStore';

const { width, height } = Dimensions.get('window');

const RELATIONSHIP_LABELS = {
    sohbet: 'Sohbet',
    flort: 'Flört',
    ciddi: 'Ciddi İlişki',
    arkadaslik: 'Arkadaşlık',
    sesli: 'Sesli Odalar',
    eglence: 'Eğlence',
};

const normalizeTr = (val) => String(val || '').trim().toLocaleLowerCase('tr-TR');

const parseTagList = (raw) => {
    if (!raw) return [];
    let items = [];
    if (Array.isArray(raw)) {
        items = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) items = parsed;
            } catch (_) {
                items = trimmed.split(/[,;|]+/);
            }
        } else {
            items = trimmed.replace(/[{}]/g, '').split(/[,;|]+/);
        }
    }
    const seen = new Set();
    const out = [];
    for (const item of items) {
        const clean = String(item || '').replace(/^["']|["']$/g, '').trim();
        if (!clean) continue;
        const key = normalizeTr(clean);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
    }
    return out;
};

const computeLocalFallback = (me, pool = [], excludeIds = []) => {
    const excludeSet = new Set(excludeIds.map(String));
    const available = pool.filter(op => !excludeSet.has(String(op.id)));
    const source = available.length > 0 ? available : pool;
    if (!source.length) return null;

    const myInterests = parseTagList(me?.interests);
    const myCity = normalizeTr(me?.city);
    const myRels = new Set(parseTagList(me?.relationship).map(normalizeTr));

    const scored = source.map(cand => {
        const candInterests = parseTagList(cand?.interests);
        const candMap = new Map(candInterests.map(t => [normalizeTr(t), t]));
        const sharedInterests = myInterests.filter(t => candMap.has(normalizeTr(t)));
        const sharedCity = myCity && myCity === normalizeTr(cand?.city) ? String(cand.city).trim() : null;
        const sharedRels = parseTagList(cand?.relationship)
            .filter(r => myRels.has(normalizeTr(r)))
            .map(r => RELATIONSHIP_LABELS[normalizeTr(r)] || r);
        const isOnline = Boolean(cand?.is_online);

        let score = 58 + Math.min(sharedInterests.length, 3) * 8 + (sharedCity ? 10 : 0) + (sharedRels.length ? 8 : 0) + (isOnline ? 12 : 0) + (cand?.avatar_url ? 4 : -10);
        score = Math.max(64, Math.min(98, Math.round(score)));

        const commonTags = [
            ...sharedInterests.slice(0, 3).map(label => ({ type: 'interest', label })),
            ...(sharedCity ? [{ type: 'city', label: sharedCity }] : []),
            ...sharedRels.slice(0, 1).map(label => ({ type: 'relationship', label })),
            ...(isOnline ? [{ type: 'online', label: 'Şu an çevrimiçi' }] : []),
        ];

        const overlapLabels = [
            ...sharedInterests,
            ...(sharedCity ? [sharedCity] : []),
            ...sharedRels,
        ];
        const summaryText = overlapLabels.length > 0
            ? `Ortak Noktalarınız (%${score} Uyum - ${overlapLabels.slice(0, 3).join(', ')})`
            : (isOnline ? `%${score} Uyum • Şu an çevrimiçi seninle eşleşmeye hazır` : `%${score} Uyum • Sana özel seçildi`);

        const firstName = String(cand?.name || cand?.display_name || '').trim().split(/\s+/)[0];
        const icebreakers = [
            sharedInterests[0]
                ? `Selam${firstName ? ` ${firstName}` : ''}! İkimizin de ${sharedInterests[0]} ilgisi ortakmış, bu aralar neler yapıyorsun? ✨`
                : `Selam${firstName ? ` ${firstName}` : ''}! Kader eşleşmesinde seni yakaladım, nasılsın? 💖`,
            sharedCity
                ? `Selam! Ben de ${sharedCity}'dayım, en sevdiğin yer neresi? 📍`
                : `Şu an buralardaysan biraz sohbet edelim mi? 😊`,
        ];

        return {
            match: cand,
            compatibilityScore: score,
            commonTags,
            summaryText,
            icebreakers,
        };
    });

    scored.sort((a, b) => b.compatibilityScore - a.compatibilityScore);
    const topBand = scored.slice(0, Math.min(4, scored.length));
    return topBand[Math.floor(Math.random() * topBand.length)];
};

const getTagAppearance = (type) => {
    if (type === 'online') {
        return { icon: 'ellipse', color: '#34d399', bg: 'rgba(16, 185, 129, 0.16)', border: 'rgba(52, 211, 153, 0.35)' };
    }
    if (type === 'city') {
        return { icon: 'location', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)', border: 'rgba(56, 189, 248, 0.35)' };
    }
    if (type === 'relationship') {
        return { icon: 'heart', color: '#f472b6', bg: 'rgba(244, 114, 182, 0.16)', border: 'rgba(244, 114, 182, 0.35)' };
    }
    return { icon: 'sparkles', color: '#c084fc', bg: 'rgba(168, 85, 247, 0.18)', border: 'rgba(192, 132, 252, 0.38)' };
};

const FallbackImage = ({ url, name, style }) => {
    const [hasError, setHasError] = useState(false);

    useEffect(() => {
        setHasError(false);
    }, [url]);

    if (hasError || !url) {
        const fallbackUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent((name && name.charAt(0)) || '?')}&background=ec4899&color=fff&size=200`;
        return <Image source={{ uri: fallbackUrl }} style={style} fadeDuration={0} />;
    }

    return (
        <Image
            source={{ uri: url }}
            style={style}
            fadeDuration={0}
            onError={() => setHasError(true)}
        />
    );
};

const DestinyMatchModal = ({ visible, onClose, operators = [], navigation, user, onMatchDrawn }) => {
    const [matchState, setMatchState] = useState('idle'); // idle, searching, found, empty
    const [matchedProfile, setMatchedProfile] = useState(null);
    const [displayProfile, setDisplayProfile] = useState(null);
    const [compatibilityScore, setCompatibilityScore] = useState(0);
    const [commonTags, setCommonTags] = useState([]);
    const [summaryText, setSummaryText] = useState('');
    const [icebreakers, setIcebreakers] = useState([]);
    const [selectedIcebreaker, setSelectedIcebreaker] = useState('');
    const [missingProfileHint, setMissingProfileHint] = useState(false);

    const pulseScale = useSharedValue(1);
    const pulseOpacity = useSharedValue(0.6);
    const contentScale = useSharedValue(0.9);
    const contentOpacity = useSharedValue(0);
    const cardTranslateY = useSharedValue(50);
    const cardOpacity = useSharedValue(0);

    const shuffleIntervalRef = useRef(null);
    const drawSeqRef = useRef(0);
    const sessionExcludedIdsRef = useRef([]);
    const navigatingRef = useRef(false);
    const isVisibleRef = useRef(visible);
    isVisibleRef.current = visible;

    const resetState = useCallback(() => {
        drawSeqRef.current += 1;
        if (shuffleIntervalRef.current) {
            clearInterval(shuffleIntervalRef.current);
            shuffleIntervalRef.current = null;
        }
        cancelAnimation(pulseScale);
        cancelAnimation(pulseOpacity);
        setMatchState('idle');
        setMatchedProfile(null);
        setDisplayProfile(null);
        setCompatibilityScore(0);
        setCommonTags([]);
        setSummaryText('');
        setIcebreakers([]);
        setSelectedIcebreaker('');
        setMissingProfileHint(false);
        pulseScale.value = 1;
        pulseOpacity.value = 0.6;
        contentScale.value = 0.9;
        contentOpacity.value = 0;
        cardTranslateY.value = 50;
        cardOpacity.value = 0;
    }, [cardOpacity, cardTranslateY, contentOpacity, contentScale, pulseOpacity, pulseScale]);

    const finalizeMatch = useCallback((payload) => {
        if (!isVisibleRef.current || !payload?.match) {
            setMatchState('empty');
            return;
        }
        if (shuffleIntervalRef.current) {
            clearInterval(shuffleIntervalRef.current);
            shuffleIntervalRef.current = null;
        }

        const profile = payload.match;
        const matchId = profile?.id ? String(profile.id) : null;
        if (matchId && !sessionExcludedIdsRef.current.includes(matchId)) {
            sessionExcludedIdsRef.current = [...sessionExcludedIdsRef.current, matchId].slice(-30);
        }

        const tips = Array.isArray(payload.icebreakers) ? payload.icebreakers.filter(Boolean) : [];

        setMatchedProfile(profile);
        setDisplayProfile(profile);
        setCompatibilityScore(Number(payload.compatibilityScore || 78));
        setCommonTags(Array.isArray(payload.commonTags) ? payload.commonTags : []);
        setSummaryText(payload.summaryText || '');
        setIcebreakers(tips);
        setSelectedIcebreaker(tips[0] || '');
        setMissingProfileHint(Boolean(payload.missingOwnProfileHint));
        setMatchState('found');

        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

        pulseScale.value = withTiming(20, { duration: 700 });
        pulseOpacity.value = withTiming(0, { duration: 450 });

        contentScale.value = withSequence(
            withTiming(1.08, { duration: 180 }),
            withSpring(1, { damping: 12 })
        );

        cardOpacity.value = withDelay(180, withTiming(1, { duration: 420 }));
        cardTranslateY.value = withDelay(180, withSpring(0, { damping: 15 }));

        onMatchDrawn?.(payload);
    }, [cardOpacity, cardTranslateY, contentScale, onMatchDrawn, pulseOpacity, pulseScale]);

    const startSearchSequence = useCallback(async () => {
        const mySeq = ++drawSeqRef.current;
        if (shuffleIntervalRef.current) {
            clearInterval(shuffleIntervalRef.current);
            shuffleIntervalRef.current = null;
        }

        setMatchState('searching');
        setMatchedProfile(null);
        setCommonTags([]);
        setSummaryText('');
        setIcebreakers([]);
        setSelectedIcebreaker('');
        cardOpacity.value = 0;
        cardTranslateY.value = 40;

        pulseScale.value = withRepeat(
            withSequence(
                withTiming(1.45, { duration: 900, easing: Easing.out(Easing.ease) }),
                withTiming(1, { duration: 900, easing: Easing.in(Easing.ease) })
            ),
            -1,
            true
        );
        pulseOpacity.value = withRepeat(
            withSequence(
                withTiming(0, { duration: 900 }),
                withTiming(0.6, { duration: 900 })
            ),
            -1,
            true
        );

        contentOpacity.value = withTiming(1, { duration: 350 });
        contentScale.value = withSpring(1);

        if (operators && operators.length > 0) {
            shuffleIntervalRef.current = setInterval(() => {
                const idx = Math.floor(Math.random() * operators.length);
                setDisplayProfile(operators[idx]);
            }, 220);
        }

        const minAnimPromise = new Promise(resolve => setTimeout(resolve, 1650));

        const fetchPromise = (async () => {
            try {
                const token = useAppStore.getState().token || await AsyncStorage.getItem('token');
                if (!token) throw new Error('No auth token');
                const res = await axios.post(
                    `${API_URL}/destiny-match/draw`,
                    { excludeIds: sessionExcludedIdsRef.current },
                    {
                        headers: { Authorization: `Bearer ${token}` },
                        timeout: 8000,
                    }
                );
                if (res.data?.match) return res.data;
                throw new Error('Empty match');
            } catch (_) {
                const activeUser = useAppStore.getState().user || user;
                return computeLocalFallback(activeUser, operators, sessionExcludedIdsRef.current);
            }
        })();

        const [, result] = await Promise.all([minAnimPromise, fetchPromise]);
        if (!isVisibleRef.current || mySeq !== drawSeqRef.current) return;

        if (result?.match) {
            finalizeMatch(result);
        } else {
            if (shuffleIntervalRef.current) {
                clearInterval(shuffleIntervalRef.current);
                shuffleIntervalRef.current = null;
            }
            setMatchState('empty');
        }
    }, [cardOpacity, cardTranslateY, contentOpacity, contentScale, finalizeMatch, operators, pulseOpacity, pulseScale, user]);

    useEffect(() => {
        if (visible) {
            navigatingRef.current = false;
            startSearchSequence();
        } else {
            navigatingRef.current = false;
            sessionExcludedIdsRef.current = [];
            resetState();
        }

        return () => {
            if (shuffleIntervalRef.current) {
                clearInterval(shuffleIntervalRef.current);
                shuffleIntervalRef.current = null;
            }
            cancelAnimation(pulseScale);
            cancelAnimation(pulseOpacity);
        };
    }, [visible]);

    const handleStartChat = () => {
        if (!matchedProfile || navigatingRef.current) return;
        navigatingRef.current = true;
        const targetProfile = matchedProfile;
        const prefill = selectedIcebreaker || icebreakers[0] || '';
        const meta = {
            compatibilityScore,
            summaryText,
            commonTags,
        };
        onClose();
        navigation.navigate('Chat', {
            operatorId: targetProfile.id,
            name: targetProfile.name || targetProfile.display_name,
            gender: targetProfile.gender,
            avatar_url: targetProfile.avatar_url || targetProfile.avatar,
            vip_level: targetProfile.vip_level || 0,
            is_online: Boolean(targetProfile.is_online),
            user: useAppStore.getState().user || user,
            prefillMessage: prefill,
            icebreakers,
            destinyMeta: meta,
        });
    };

    const handleOpenProfile = () => {
        if (!matchedProfile || navigatingRef.current) return;
        navigatingRef.current = true;
        const targetProfile = matchedProfile;
        onClose();
        navigation.navigate('OperatorProfile', {
            operator: targetProfile,
            user: useAppStore.getState().user || user,
        });
    };

    const handleDrawAgain = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        startSearchSequence();
    };

    const pulseStyle = useAnimatedStyle(() => ({
        transform: [{ scale: pulseScale.value }],
        opacity: pulseOpacity.value,
    }));

    const contentStyle = useAnimatedStyle(() => ({
        transform: [{ scale: contentScale.value }],
        opacity: contentOpacity.value,
    }));

    const cardStyle = useAnimatedStyle(() => ({
        opacity: cardOpacity.value,
        transform: [{ translateY: cardTranslateY.value }],
    }));

    if (!visible) return null;

    return (
        <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
            <View style={styles.container}>
                <BlurView intensity={90} tint="dark" style={StyleSheet.absoluteFill} />

                <LinearGradient
                    colors={['rgba(76, 29, 149, 0.45)', 'rgba(236, 72, 153, 0.22)', 'rgba(15, 23, 42, 0.5)']}
                    style={StyleSheet.absoluteFill}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                />

                <TouchableOpacity onPress={onClose} style={styles.closeIconBtn} activeOpacity={0.7}>
                    <Ionicons name="close" size={22} color="#fff" />
                </TouchableOpacity>

                <ScrollView
                    contentContainerStyle={styles.scrollCenter}
                    showsVerticalScrollIndicator={false}
                    bounces={false}
                >
                    <View style={styles.centerContainer}>
                        <Animated.View style={[styles.pulseCircle, pulseStyle]}>
                            <LinearGradient
                                colors={['rgba(236, 72, 153, 0.5)', 'rgba(139, 92, 246, 0.5)']}
                                style={StyleSheet.absoluteFill}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                            />
                        </Animated.View>

                        <Animated.View style={[styles.avatarContainer, contentStyle]}>
                            <View style={styles.avatarBorder}>
                                {matchState === 'searching' && !displayProfile ? (
                                    <Image
                                        source={{ uri: 'https://ui-avatars.com/api/?name=?&background=ec4899&color=fff&size=200' }}
                                        style={styles.avatar}
                                        fadeDuration={0}
                                    />
                                ) : (
                                    <FallbackImage
                                        url={resolveImageUrl(displayProfile?.avatar_url || displayProfile?.avatar, 'avatar')}
                                        name={displayProfile?.name}
                                        style={styles.avatar}
                                    />
                                )}
                            </View>

                            {matchState === 'searching' && (
                                <View style={styles.searchingBadge}>
                                    <Text style={styles.searchingText}>İlgi alanlarına göre taranıyor...</Text>
                                </View>
                            )}

                            {matchState === 'found' && (
                                <LinearGradient
                                    colors={['#ec4899', '#8b5cf6']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 1 }}
                                    style={styles.scoreBadgePill}
                                >
                                    <Ionicons name="sparkles" size={14} color="#fff" />
                                    <Text style={styles.scoreBadgeText}>%{compatibilityScore} Uyum</Text>
                                </LinearGradient>
                            )}
                        </Animated.View>

                        {matchState === 'found' && matchedProfile && (
                            <Animated.View style={[styles.card, cardStyle]}>
                                <View style={styles.freeTagRow}>
                                    <Text style={styles.matchTitle}>Kader Eşleşmen Hazır</Text>
                                    <View style={styles.freeBadge}>
                                        <Text style={styles.freeBadgeText}>ÜCRETSİZ</Text>
                                    </View>
                                </View>

                                <Text style={styles.name} numberOfLines={1}>
                                    {matchedProfile.name}
                                    {matchedProfile.age ? <Text style={styles.age}>, {matchedProfile.age}</Text> : null}
                                </Text>

                                <Text style={styles.subMeta} numberOfLines={1}>
                                    {[matchedProfile.city, matchedProfile.job || 'Yeni Üye'].filter(Boolean).join(' • ')}
                                </Text>

                                {!!summaryText && (
                                    <View style={styles.summaryBox}>
                                        <Text style={styles.summaryText}>{summaryText}</Text>
                                    </View>
                                )}

                                {commonTags.length > 0 && (
                                    <View style={styles.tagsWrap}>
                                        {commonTags.map((tag, idx) => {
                                            const look = getTagAppearance(tag.type);
                                            return (
                                                <View
                                                    key={`${tag.type}-${tag.label}-${idx}`}
                                                    style={[
                                                        styles.tagChip,
                                                        { backgroundColor: look.bg, borderColor: look.border },
                                                    ]}
                                                >
                                                    <Ionicons name={look.icon} size={tag.type === 'online' ? 8 : 12} color={look.color} />
                                                    <Text style={[styles.tagChipText, { color: look.color }]}>{tag.label}</Text>
                                                </View>
                                            );
                                        })}
                                    </View>
                                )}

                                {icebreakers.length > 0 && (
                                    <View style={styles.icebreakerSection}>
                                        <Text style={styles.icebreakerLabel}>Hazır Buz Kırıcı Mesaj Seç:</Text>
                                        {icebreakers.map((msg, idx) => {
                                            const isSelected = selectedIcebreaker === msg;
                                            return (
                                                <TouchableOpacity
                                                    key={idx}
                                                    activeOpacity={0.8}
                                                    onPress={() => {
                                                        setSelectedIcebreaker(msg);
                                                        Haptics.selectionAsync().catch(() => {});
                                                    }}
                                                    style={[
                                                        styles.icebreakerOption,
                                                        isSelected && styles.icebreakerOptionActive,
                                                    ]}
                                                >
                                                    <Ionicons
                                                        name={isSelected ? 'checkmark-circle' : 'chatbubble-outline'}
                                                        size={16}
                                                        color={isSelected ? '#f472b6' : '#94a3b8'}
                                                        style={{ marginTop: 1 }}
                                                    />
                                                    <Text
                                                        style={[
                                                            styles.icebreakerText,
                                                            isSelected && styles.icebreakerTextActive,
                                                        ]}
                                                        numberOfLines={2}
                                                    >
                                                        {msg}
                                                    </Text>
                                                </TouchableOpacity>
                                            );
                                        })}
                                    </View>
                                )}

                                {missingProfileHint && (
                                    <Text style={styles.profileHint}>
                                        İpucu: Profiline ilgi alanları ve şehir ekleyerek daha yüksek uyum yakalayabilirsin.
                                    </Text>
                                )}

                                <View style={styles.actionButtons}>
                                    <TouchableOpacity
                                        style={styles.primaryButtonWrapper}
                                        onPress={handleStartChat}
                                        activeOpacity={0.85}
                                    >
                                        <LinearGradient
                                            colors={['#8b5cf6', '#ec4899']}
                                            start={{ x: 0, y: 0 }}
                                            end={{ x: 1, y: 0 }}
                                            style={styles.primaryButton}
                                        >
                                            <Ionicons name="chatbubble-ellipses" size={19} color="white" style={{ marginRight: 8 }} />
                                            <Text style={styles.primaryButtonText}>Mesaj Gönder</Text>
                                        </LinearGradient>
                                    </TouchableOpacity>

                                    <View style={styles.secondaryRow}>
                                        <TouchableOpacity onPress={handleDrawAgain} style={styles.secondaryPillBtn} activeOpacity={0.8}>
                                            <Ionicons name="refresh" size={15} color="#e2e8f0" />
                                            <Text style={styles.secondaryPillText}>Yeni Eşleşme Bul</Text>
                                        </TouchableOpacity>

                                        <TouchableOpacity onPress={handleOpenProfile} style={styles.secondaryPillBtn} activeOpacity={0.8}>
                                            <Ionicons name="person-outline" size={15} color="#e2e8f0" />
                                            <Text style={styles.secondaryPillText}>Profili Gör</Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            </Animated.View>
                        )}

                        {matchState === 'empty' && (
                            <View style={styles.card}>
                                <Text style={styles.name}>Şu an aday bulunamadı</Text>
                                <Text style={styles.subMeta}>Biraz sonra tekrar deneyebilir veya keşfet listesine göz atabilirsin.</Text>
                                <TouchableOpacity onPress={handleDrawAgain} style={[styles.secondaryPillBtn, { marginTop: 14 }]}>
                                    <Ionicons name="refresh" size={15} color="#e2e8f0" />
                                    <Text style={styles.secondaryPillText}>Tekrar Dene</Text>
                                </TouchableOpacity>
                            </View>
                        )}
                    </View>
                </ScrollView>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    closeIconBtn: {
        position: 'absolute',
        top: 52,
        right: 20,
        zIndex: 30,
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.18)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    scrollCenter: {
        flexGrow: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingVertical: 40,
    },
    centerContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
    },
    pulseCircle: {
        position: 'absolute',
        width: 280,
        height: 280,
        borderRadius: 140,
        zIndex: -1,
        overflow: 'hidden',
    },
    avatarContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 22,
        position: 'relative',
    },
    avatarBorder: {
        width: Math.min(168, height * 0.21),
        height: Math.min(168, height * 0.21),
        borderRadius: 90,
        borderWidth: 4,
        borderColor: 'rgba(255, 255, 255, 0.25)',
        padding: 5,
        backgroundColor: 'rgba(0,0,0,0.35)',
        overflow: 'hidden',
    },
    avatar: {
        width: '100%',
        height: '100%',
        borderRadius: 90,
        backgroundColor: '#333',
    },
    searchingBadge: {
        position: 'absolute',
        bottom: -14,
        backgroundColor: 'rgba(0,0,0,0.68)',
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.2)',
    },
    searchingText: {
        color: '#fff',
        fontSize: 13,
        fontWeight: '600',
        letterSpacing: 0.3,
    },
    scoreBadgePill: {
        position: 'absolute',
        bottom: -10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 14,
        paddingVertical: 6,
        borderRadius: 18,
        borderWidth: 2,
        borderColor: '#1e1b4b',
        elevation: 8,
    },
    scoreBadgeText: {
        color: '#fff',
        fontSize: 13,
        fontWeight: '800',
        letterSpacing: 0.3,
    },
    card: {
        width: width * 0.89,
        backgroundColor: 'rgba(22, 18, 56, 0.94)',
        borderRadius: 26,
        padding: 20,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.12)',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 18 },
        shadowOpacity: 0.5,
        shadowRadius: 28,
        elevation: 20,
    },
    freeTagRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 8,
    },
    matchTitle: {
        color: '#f472b6',
        fontSize: 12,
        fontWeight: '900',
        textTransform: 'uppercase',
        letterSpacing: 1.5,
    },
    freeBadge: {
        backgroundColor: 'rgba(16, 185, 129, 0.18)',
        borderWidth: 1,
        borderColor: 'rgba(52, 211, 153, 0.4)',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 10,
    },
    freeBadgeText: {
        color: '#6ee7b7',
        fontSize: 10,
        fontWeight: '800',
    },
    name: {
        color: 'white',
        fontSize: 24,
        fontWeight: 'bold',
        marginBottom: 2,
        textAlign: 'center',
    },
    age: {
        fontWeight: 'normal',
        opacity: 0.85,
    },
    subMeta: {
        color: '#cbd5e1',
        fontSize: 13,
        textAlign: 'center',
        marginBottom: 12,
        opacity: 0.85,
    },
    summaryBox: {
        width: '100%',
        backgroundColor: 'rgba(236, 72, 153, 0.12)',
        borderWidth: 1,
        borderColor: 'rgba(236, 72, 153, 0.28)',
        borderRadius: 14,
        paddingHorizontal: 12,
        paddingVertical: 9,
        marginBottom: 10,
    },
    summaryText: {
        color: '#fbcfe8',
        fontSize: 12.5,
        fontWeight: '700',
        textAlign: 'center',
        lineHeight: 18,
    },
    tagsWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 6,
        marginBottom: 14,
    },
    tagChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 14,
        borderWidth: 1,
    },
    tagChipText: {
        fontSize: 11.5,
        fontWeight: '700',
    },
    icebreakerSection: {
        width: '100%',
        marginBottom: 14,
        gap: 6,
    },
    icebreakerLabel: {
        color: '#94a3b8',
        fontSize: 11.5,
        fontWeight: '700',
        marginBottom: 2,
    },
    icebreakerOption: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        paddingHorizontal: 11,
        paddingVertical: 9,
        borderRadius: 14,
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.09)',
    },
    icebreakerOptionActive: {
        backgroundColor: 'rgba(236, 72, 153, 0.15)',
        borderColor: 'rgba(236, 72, 153, 0.5)',
    },
    icebreakerText: {
        flex: 1,
        color: '#cbd5e1',
        fontSize: 12.5,
        lineHeight: 17,
    },
    icebreakerTextActive: {
        color: '#fff',
        fontWeight: '600',
    },
    profileHint: {
        color: '#94a3b8',
        fontSize: 11,
        textAlign: 'center',
        marginBottom: 12,
        lineHeight: 15,
    },
    actionButtons: {
        width: '100%',
        gap: 10,
    },
    primaryButtonWrapper: {
        width: '100%',
        height: 52,
        borderRadius: 26,
        shadowColor: '#ec4899',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.4,
        shadowRadius: 16,
        elevation: 8,
    },
    primaryButton: {
        flex: 1,
        borderRadius: 26,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryButtonText: {
        color: 'white',
        fontSize: 16.5,
        fontWeight: 'bold',
    },
    secondaryRow: {
        flexDirection: 'row',
        gap: 8,
    },
    secondaryPillBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: 11,
        paddingHorizontal: 10,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.12)',
    },
    secondaryPillText: {
        color: '#e2e8f0',
        fontSize: 12.5,
        fontWeight: '700',
    },
});

export default DestinyMatchModal;
