import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    SafeAreaView,
    Dimensions,
    Platform,
    Alert,
    Image,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Video, ResizeMode } from 'expo-av';
import { getRegistrationMeta } from '../utils/attribution';
import Animated, {
    FadeIn,
    FadeInUp,
    Easing,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withTiming,
    withSequence,
    withSpring,
    cancelAnimation,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';

import WelcomeButton from '../components/ui/WelcomeButton';
import FioraLoader from '../components/ui/FioraLoader';
import { API_URL } from '../config';
import { useAppStore } from '../store/useAppStore';
import { useScreenActive } from '../utils/useScreenActive';

const WELCOME_VIDEO = require('../../assets/splashvideo.mp4');
const FIORA_WORDMARK = require('../../assets/fioralogo.png');

const { width, height } = Dimensions.get('window');

const WelcomeBackgroundVideo = React.memo(({ isActive }) => {
    const videoRef = useRef(null);
    const isLoadedRef = useRef(false);
    const loggedPlayRef = useRef(false);

    useEffect(() => {
        if (!isLoadedRef.current || !videoRef.current) return;
        if (isActive) {
            videoRef.current.playAsync?.().catch(() => {});
        } else {
            videoRef.current.pauseAsync?.().catch(() => {});
        }
    }, [isActive]);

    const handleLoad = useCallback((status) => {
        isLoadedRef.current = true;
        console.log('[WelcomeVideo] loaded:', {
            isLoaded: status?.isLoaded,
            isPlaying: status?.isPlaying,
            durationMillis: status?.durationMillis,
        });
        if (isActive) {
            videoRef.current?.playAsync?.().catch(() => {});
        }
    }, [isActive]);

    const handlePlaybackStatusUpdate = useCallback((status) => {
        if (!status?.isLoaded) return;
        if (!loggedPlayRef.current && status.isPlaying && (status.positionMillis || 0) > 100) {
            loggedPlayRef.current = true;
            console.log('[WelcomeVideo] playing:', status.positionMillis);
        }
        if (status.didJustFinish && isActive) {
            videoRef.current?.replayAsync?.().catch(() => {});
        }
    }, [isActive]);

    const handleError = useCallback((err) => {
        console.warn('[WelcomeVideo] playback error:', err);
    }, []);

    return (
        <Video
            ref={videoRef}
            source={WELCOME_VIDEO}
            style={StyleSheet.absoluteFill}
            resizeMode={ResizeMode.COVER}
            shouldPlay={true}
            isLooping={true}
            isMuted={true}
            useNativeControls={false}
            progressUpdateIntervalMillis={1000}
            onLoad={handleLoad}
            onPlaybackStatusUpdate={handlePlaybackStatusUpdate}
            onError={handleError}
        />
    );
});

const FioraAnimatedLogo = () => {
    const { shouldAnimate } = useScreenActive();
    const entryScale = useSharedValue(0.68);
    const entryOpacity = useSharedValue(0);
    const breathScale = useSharedValue(1);
    const floatY = useSharedValue(0);
    const tiltDeg = useSharedValue(0);

    useEffect(() => {
        entryOpacity.value = withTiming(1, { duration: 420 });
        entryScale.value = withSpring(1, { damping: 9, stiffness: 130 });

        if (!shouldAnimate) {
            cancelAnimation(breathScale);
            cancelAnimation(floatY);
            cancelAnimation(tiltDeg);
            breathScale.value = 1;
            floatY.value = 0;
            tiltDeg.value = 0;
            return undefined;
        }

        breathScale.value = withRepeat(
            withSequence(
                withTiming(1.05, { duration: 1900, easing: Easing.inOut(Easing.sin) }),
                withTiming(1.0, { duration: 1900, easing: Easing.inOut(Easing.sin) })
            ),
            -1,
            false
        );

        floatY.value = withRepeat(
            withSequence(
                withTiming(-4, { duration: 1350, easing: Easing.inOut(Easing.sin) }),
                withTiming(4, { duration: 2400, easing: Easing.inOut(Easing.sin) }),
                withTiming(0, { duration: 1350, easing: Easing.inOut(Easing.sin) })
            ),
            -1,
            false
        );

        tiltDeg.value = withRepeat(
            withSequence(
                withTiming(-1.6, { duration: 2200, easing: Easing.inOut(Easing.sin) }),
                withTiming(1.6, { duration: 2200, easing: Easing.inOut(Easing.sin) })
            ),
            -1,
            true
        );

        return () => {
            cancelAnimation(breathScale);
            cancelAnimation(floatY);
            cancelAnimation(tiltDeg);
        };
    }, [shouldAnimate]);

    const logoMotionStyle = useAnimatedStyle(() => ({
        opacity: entryOpacity.value,
        transform: [
            { translateY: floatY.value },
            { rotate: `${tiltDeg.value}deg` },
            { scale: entryScale.value * breathScale.value },
        ],
    }));

    return (
        <Animated.View style={[styles.fioraLogoHost, logoMotionStyle]}>
            <Image
                source={FIORA_WORDMARK}
                style={styles.fioraWordmarkShadow}
                blurRadius={4}
                resizeMode="contain"
            />
            <Image
                source={FIORA_WORDMARK}
                style={styles.fioraWordmark}
                resizeMode="contain"
            />
        </Animated.View>
    );
};

const AnimatedOnlineCount = React.memo(({ count }) => {
    const prevCountRef = useRef(count);
    const numTranslateY = useSharedValue(0);
    const numOpacity = useSharedValue(1);
    const numScale = useSharedValue(1);

    useEffect(() => {
        const prev = prevCountRef.current;
        if (count === prev) return;
        const isUp = count > prev;
        prevCountRef.current = count;

        cancelAnimation(numTranslateY);
        cancelAnimation(numOpacity);
        cancelAnimation(numScale);

        numTranslateY.value = isUp ? 7 : -7;
        numOpacity.value = 0.15;
        numScale.value = isUp ? 1.14 : 0.94;

        numTranslateY.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) });
        numOpacity.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.quad) });
        numScale.value = withSpring(1, { damping: 14, stiffness: 180 });
    }, [count, numTranslateY, numOpacity, numScale]);

    const numAnimatedStyle = useAnimatedStyle(() => ({
        opacity: numOpacity.value,
        transform: [
            { translateY: numTranslateY.value },
            { scale: numScale.value },
        ],
    }));

    return (
        <View style={styles.onlineRow}>
            <Text style={styles.bubbleText}>Şu an </Text>
            <Animated.View style={[styles.onlineCountBadge, numAnimatedStyle]}>
                <Text style={styles.onlineCountNumber}>{count}</Text>
            </Animated.View>
            <Text style={styles.bubbleText}> kişi online</Text>
        </View>
    );
});

const getInitialOnlineState = () => {
    const hour = new Date().getHours();
    const isPeakHours = hour >= 19 || hour < 2;
    const min = isPeakHours ? 205 : 175;
    const max = isPeakHours ? 335 : 305;
    // Sometimes opens around 190, sometimes 230-300+ naturally
    const initial = Math.floor(min + Math.random() * (max - min + 1));
    return { initial, min: min - 20, max: max + 20 };
};

export default function WelcomeScreen({ navigation }) {
    const insets = useSafeAreaInsets();
    const { isActive, shouldAnimate } = useScreenActive();
    const bubbleY = useSharedValue(0);
    const [loading, setLoading] = useState(false);
    const initialOnlineRef = React.useRef(null);
    if (!initialOnlineRef.current) {
        initialOnlineRef.current = getInitialOnlineState();
    }
    const [onlineCount, setOnlineCount] = useState(() => initialOnlineRef.current.initial);

    useEffect(() => {
        if (!shouldAnimate) {
            cancelAnimation(bubbleY);
            bubbleY.value = 0;
            return;
        }
        bubbleY.value = withRepeat(
            withSequence(
                withSpring(-8, { damping: 10, stiffness: 100 }),
                withSpring(0, { damping: 10, stiffness: 100 })
            ),
            -1,
            true
        );
        return () => {
            cancelAnimation(bubbleY);
            bubbleY.value = 0;
        };
    }, [shouldAnimate]);

    useEffect(() => {
        try {
            GoogleSignin.configure({
                webClientId: '46669084263-drv76chuoahgvfitcdmctvvqm3cbudl7.apps.googleusercontent.com',
                androidClientId: '46669084263-vk43fvjtff4f95ep61rr8cv5mvj4t1h6.apps.googleusercontent.com',
                offlineAccess: true,
            });
        } catch (err) {
            console.error('GoogleSignin Config Error:', err);
        }

        let timeoutId = null;
        let cancelled = false;
        let driftBias = Math.random() < 0.5 ? 1 : -1;

        const scheduleNextTick = () => {
            if (cancelled) return;
            // Natural irregular interval (5.5s - 12s) so updates feel real, not mechanical
            const delayMs = 5500 + Math.floor(Math.random() * 6500);
            timeoutId = setTimeout(() => {
                if (cancelled) return;
                // Occasionally flip/neutralize drift direction
                if (Math.random() < 0.25) {
                    driftBias = [-1, 0, 1][Math.floor(Math.random() * 3)];
                }
                setOnlineCount((prev) => {
                    const { min, max } = initialOnlineRef.current;
                    const roll = Math.random();
                    let delta = 0;
                    if (roll < 0.28) {
                        delta = 0; // Pause without changing every tick
                    } else if (roll < 0.85) {
                        delta = Math.random() < 0.62 ? (driftBias || (Math.random() < 0.5 ? 1 : -1)) : (Math.random() < 0.5 ? 1 : -1);
                    } else {
                        delta = Math.random() < 0.5 ? 2 : -2;
                    }
                    const next = prev + delta;
                    if (next <= min) {
                        driftBias = 1;
                        return min + Math.floor(Math.random() * 3);
                    }
                    if (next >= max) {
                        driftBias = -1;
                        return max - Math.floor(Math.random() * 3);
                    }
                    return next;
                });
                scheduleNextTick();
            }, delayMs);
        };

        scheduleNextTick();

        return () => {
            cancelled = true;
            if (timeoutId) clearTimeout(timeoutId);
        };
    }, []);

    const bubbleStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: bubbleY.value }],
    }));

    const handleGoogleLogin = async () => {
        if (loading) return;
        setLoading(true);
        try {
            await GoogleSignin.hasPlayServices();
            const userInfo = await GoogleSignin.signIn();
            const idToken = userInfo.idToken;
            const meta = await getRegistrationMeta();

            // Verify with backend
            const res = await axios.post(`${API_URL}/auth/google`, { idToken, ...meta });

            if (res.data.user) {
                const { user, token, isNewUser } = res.data;
                await AsyncStorage.setItem('token', token);
                await AsyncStorage.setItem('user', JSON.stringify(user));

                if (isNewUser || res.status === 201) {
                    const { trackRegistration } = require('../utils/analytics');
                    trackRegistration('google');
                }
                const store = useAppStore.getState();
                store.setUser(user);
                store.setServerAuthSync(true);
                store.setSessionStatus('verified');

                if (user.onboarding_completed) {
                    navigation.replace('Main', { user: { ...user, token } });
                } else {
                    navigation.replace('Onboarding', { userId: user.id, token });
                }
            }
        } catch (error) {
            if (error.code === statusCodes.SIGN_IN_CANCELLED) {
                // ignore
            } else if (error.code === statusCodes.IN_PROGRESS) {
                // ignore
            } else if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
                Alert.alert('Hata', 'Google Play Servisleri güncel değil.');
            } else {
                Alert.alert('Giriş Hatası', `Google ile giriş yapılamadı.\nHata: ${error.message || error.code || 'Bilinmiyor'}`);
                console.error('Google Sign-in Error:', error);
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <View style={styles.container}>
            {/* 1. BACKGROUND LAYER (LOOPING VIDEO) */}
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
                <LinearGradient
                    colors={['#0f172a', '#1e1b4b', '#4c1d95', '#1e1b4b', '#0f172a']}
                    style={StyleSheet.absoluteFill}
                />
                <WelcomeBackgroundVideo isActive={isActive && !loading} />
                <LinearGradient
                    colors={['transparent', 'transparent', 'rgba(12, 8, 18, 0.35)', 'rgba(12, 8, 18, 0.72)']}
                    locations={[0, 0.55, 0.78, 1]}
                    style={StyleSheet.absoluteFill}
                />
            </View>

            {/* 2. INTERACTIVE LAYER */}
            <SafeAreaView style={[styles.safeArea, { paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 16) }]}>
                <View style={styles.content}>
                    {/* Top Logo & Online Count */}
                    <View style={styles.header}>
                        <FioraAnimatedLogo />
                        <Animated.View style={[styles.onlineBubble, bubbleStyle]}>
                            <AnimatedOnlineCount count={onlineCount} />
                        </Animated.View>
                    </View>

                    {/* Bottom Section: Buttons & Footer */}
                    <View style={styles.bottomSection}>
                        <View style={styles.buttonContainer}>
                            <Animated.View entering={FadeInUp.delay(600).duration(800)} style={styles.buttonWrapper}>
                                <WelcomeButton
                                    title="Google ile Devam Et"
                                    icon="logo-google"
                                    onPress={handleGoogleLogin}
                                    loading={loading}
                                    compact={true}
                                    variant="gradient"
                                    gradient={['#4285F4', '#34A853']}
                                />
                            </Animated.View>

                            <Animated.View entering={FadeInUp.delay(750).duration(800)} style={styles.buttonWrapper}>
                                <WelcomeButton
                                    title="E-posta ile Devam Et"
                                    icon="mail-outline"
                                    onPress={() => navigation.navigate('Auth', { mode: 'email' })}
                                    loading={loading}
                                    compact={true}
                                    variant="gradient"
                                    gradient={['#8b5cf6', '#ec4899']}
                                />
                            </Animated.View>
                        </View>

                        <Animated.View entering={FadeInUp.delay(900).duration(800)} style={styles.footerLinks}>
                            <Text style={styles.footerText}>
                                Devam ederek{' '}
                                <Text style={styles.linkText} onPress={() => navigation.navigate('Legal', { type: 'terms' })}>
                                    Kullanım Koşulları
                                </Text>
                                'nı ve{' '}
                                <Text style={styles.linkText} onPress={() => navigation.navigate('Legal', { type: 'privacy' })}>
                                    Gizlilik Politikası
                                </Text>
                                {"'nı\nkabul etmiş olursunuz."}
                            </Text>
                        </Animated.View>
                    </View>
                </View>
            </SafeAreaView>

            {loading && (
                <View style={[StyleSheet.absoluteFill, { zIndex: 99999, elevation: 10 }]}>
                    <Animated.View
                        entering={FadeIn.duration(400)}
                        style={styles.loadingOverlay}
                    >
                        <LinearGradient
                            colors={['#0f172a', '#1e1b4b']}
                            style={StyleSheet.absoluteFill}
                        />
                        <View style={styles.loadingContent}>
                            <FioraLoader size="large" style={{ marginBottom: 20 }} />
                            <Animated.View entering={FadeIn.delay(200)}>
                                <Text style={styles.loadingText}>Hazırlanıyor...</Text>
                            </Animated.View>
                        </View>
                    </Animated.View>
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0f172a',
    },
    safeArea: {
        flex: 1,
    },
    content: {
        flex: 1,
        paddingHorizontal: 28,
        justifyContent: 'space-between',
        paddingTop: Platform.OS === 'ios' ? 10 : 20,
        paddingBottom: Platform.OS === 'ios' ? 24 : 32,
    },
    header: {
        alignItems: 'center',
        paddingTop: Platform.OS === 'ios' ? 48 : 54,
    },
    onlineBubble: {
        marginTop: 8,
        backgroundColor: 'transparent',
    },
    onlineRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    onlineCountBadge: {
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    onlineCountNumber: {
        color: '#6EE7B7',
        fontSize: 13,
        fontWeight: '400',
        fontFamily: 'Outfit_400Regular',
        fontVariant: ['tabular-nums'],
        textShadowColor: 'rgba(0, 0, 0, 0.72)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 4,
    },
    bubbleText: {
        color: 'rgba(255, 255, 255, 0.88)',
        fontSize: 12.5,
        fontWeight: '300',
        fontFamily: 'Outfit_300Light',
        letterSpacing: 0.2,
        textShadowColor: 'rgba(0, 0, 0, 0.7)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 4,
    },
    fioraLogoHost: {
        width: 172,
        height: 58,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        alignSelf: 'center',
    },
    fioraWordmarkShadow: {
        position: 'absolute',
        width: 146,
        height: 50,
        tintColor: '#070210',
        opacity: 0.68,
        transform: [{ translateY: 5 }, { scale: 1.02 }],
    },
    fioraWordmark: {
        width: 144,
        height: 48,
        alignSelf: 'center',
        shadowColor: '#070210',
        shadowOffset: { width: 0, height: 5 },
        shadowOpacity: 0.65,
        shadowRadius: 8,
    },
    bottomSection: {
        width: '100%',
        alignItems: 'center',
        marginBottom: Platform.OS === 'ios' ? 56 : 64,
    },
    buttonContainer: {
        width: '86%',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 4,
    },
    buttonWrapper: {
        width: '100%',
    },
    footerLinks: {
        marginTop: 12,
        width: '100%',
        paddingHorizontal: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    footerText: {
        color: 'rgba(255,255,255,0.58)',
        fontSize: 10.5,
        textAlign: 'center',
        lineHeight: 15,
    },
    linkText: {
        color: 'rgba(255,255,255,0.75)',
        fontWeight: '600',
        textDecorationLine: 'underline',
    },
    loadingOverlay: {
        ...StyleSheet.absoluteFillObject,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
    },
    loadingContent: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    loadingText: {
        color: 'white',
        fontSize: 18,
        fontWeight: '600',
        fontFamily: 'Outfit_800ExtraBold',
        letterSpacing: 1,
        opacity: 0.8,
    },
});
