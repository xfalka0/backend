import React from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Pressable, Image, SafeAreaView, Dimensions, StatusBar, Platform, Animated, Easing } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import { API_URL, PERFORMANCE } from '../config';
import { useTheme } from '../contexts/ThemeContext';
import { PurchaseService } from '../services/purchaseService';
import { useEffect, useState, useRef } from 'react';
import { Motion } from '../components/motion/MotionSystem';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ModernAlert from '../components/ui/ModernAlert';
import { STORE_THEME } from '../constants/storeTheme';
import { Modal } from 'react-native';
import { useScreenActive } from '../utils/useScreenActive';

const { width } = Dimensions.get('window');

const getBalanceGlowStyle = (bal) => {
    const numBal = Number(bal) || 0;
    if (numBal >= 20000) {
        return {
            textShadowColor: 'rgba(255, 215, 0, 0.7)',
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 8,
            color: '#FFF9E6'
        };
    } else if (numBal >= 10000) {
        return {
            textShadowColor: 'rgba(0, 255, 255, 0.7)',
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 6,
            color: '#E0FFFF'
        };
    } else if (numBal >= 5000) {
        return {
            textShadowColor: 'rgba(255, 255, 255, 0.6)',
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 4,
            color: '#FFFFFF'
        };
    }
    return { color: '#FFFFFF' };
};


const COIN_IMAGE = require('../../assets/gold_coin_3f.png');

const getCoinAmount = (pack) => {
    const product = pack?.product || {};
    const raw = product.title ? product.title.split(' ')[0] : (product.coins || '0');
    return parseInt(raw, 10) || 0;
};

const computeAdvantage = (coinAmount, price, baseRate) => {
    const effectiveBaseRate = (baseRate && baseRate > 0) ? baseRate : (price > 0 && coinAmount === 100 ? (price / 100) : 0.4399);
    const currentRate = (price > 0 && coinAmount > 0) ? (price / coinAmount) : 0;
    if (currentRate > 0 && currentRate < effectiveBaseRate && coinAmount > 100) {
        return Math.round((1 - (currentRate / effectiveBaseRate)) * 100);
    }
    return 0;
};

/**
 * Renders a tiered coin stack visual so larger packs feel tangibly richer.
 */
const CoinStackVisual = React.memo(({ coinAmount, size = 'md' }) => {
    const scale = size === 'lg' ? 0.96 : 0.84;

    return (
        <View style={[styles.stackWrapper, { transform: [{ scale }] }]}>

            {coinAmount >= 5000 ? (
                <View style={styles.stackCluster}>
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 22, height: 22, left: 2, top: 8, transform: [{ rotate: '-18deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 22, height: 22, right: 2, top: 8, transform: [{ rotate: '18deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 26, height: 26, top: 0, alignSelf: 'center' }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 28, height: 28, bottom: 0, alignSelf: 'center' }]} resizeMode="contain" />
                </View>
            ) : coinAmount >= 1200 ? (
                <View style={styles.stackCluster}>
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 24, height: 24, left: 4, bottom: 2, transform: [{ rotate: '-14deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 24, height: 24, right: 4, bottom: 2, transform: [{ rotate: '14deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 28, height: 28, top: 1, alignSelf: 'center' }]} resizeMode="contain" />
                </View>
            ) : coinAmount >= 400 ? (
                <View style={styles.stackCluster}>
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 25, height: 25, left: 7, top: 6, transform: [{ rotate: '-12deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} style={[styles.stackCoin, { width: 27, height: 27, right: 7, top: 4, transform: [{ rotate: '10deg' }] }]} resizeMode="contain" />
                </View>
            ) : (
                <Image source={COIN_IMAGE} style={{ width: 32, height: 32 }} resizeMode="contain" />
            )}
        </View>
    );
});

/**
 * Tactile spring-press wrapper with haptic feedback for satisfying card taps.
 */
const TactilePressCard = React.memo(({ children, onPress, style, accessibilityLabel, pressScale = 0.945 }) => {
    const scaleAnim = useRef(new Animated.Value(1)).current;
    const translateYAnim = useRef(new Animated.Value(0)).current;

    const handlePressIn = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        Animated.parallel([
            Animated.spring(scaleAnim, {
                toValue: pressScale,
                speed: 45,
                bounciness: 4,
                useNativeDriver: true,
            }),
            Animated.timing(translateYAnim, {
                toValue: 2.5,
                duration: 70,
                useNativeDriver: true,
            }),
        ]).start();
    };

    const handlePressOut = () => {
        Animated.parallel([
            Animated.spring(scaleAnim, {
                toValue: 1,
                friction: 4,
                tension: 260,
                useNativeDriver: true,
            }),
            Animated.spring(translateYAnim, {
                toValue: 0,
                friction: 5,
                tension: 220,
                useNativeDriver: true,
            }),
        ]).start();
    };

    const handlePress = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onPress?.();
    };

    return (
        <Pressable
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            onPress={handlePress}
            accessibilityLabel={accessibilityLabel}
            accessibilityRole="button"
        >
            <Animated.View
                style={[
                    style,
                    {
                        transform: [
                            { scale: scaleAnim },
                            { translateY: translateYAnim },
                        ],
                    },
                ]}
            >
                {children}
            </Animated.View>
        </Pressable>
    );
});

const HeroPackageCard = React.memo(({ pack, handlePurchaseIntent, baseRate, shimmerAnim, borderBeamAnim }) => {
    const product = pack.product;
    const coinAmount = getCoinAmount(pack);
    const realAdvantage = computeAdvantage(coinAmount, product.price, baseRate);

    const beamRotate = borderBeamAnim
        ? borderBeamAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
        : '0deg';
    const cardSheenX = borderBeamAnim
        ? borderBeamAnim.interpolate({ inputRange: [0, 0.45, 1], outputRange: [-width * 0.6, width, width] })
        : -width;

    return (
        <Motion.SlideUp delay={80}>
            <TactilePressCard
                style={styles.heroCardOuter}
                onPress={() => handlePurchaseIntent(pack)}
                pressScale={0.96}
                accessibilityLabel={`En Popüler, ${coinAmount} coin, ${product.priceString}`}
            >
                {/* Animated Golden Border Light Beam Frame */}
                <View style={styles.heroBorderFrame}>
                    {borderBeamAnim && (
                        <View style={styles.heroBeamClip} pointerEvents="none">
                            <Animated.View
                                style={[
                                    styles.heroBeamRotator,
                                    { transform: [{ rotate: beamRotate }] }
                                ]}
                            >
                                <LinearGradient
                                    colors={[
                                        'transparent',
                                        'rgba(255, 197, 61, 0.25)',
                                        '#FFE58F',
                                        '#FFFDF0',
                                        '#FFD451',
                                        'rgba(255, 197, 61, 0.25)',
                                        'transparent',
                                    ]}
                                    locations={[0, 0.36, 0.46, 0.5, 0.54, 0.64, 1]}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={StyleSheet.absoluteFill}
                                />
                            </Animated.View>
                        </View>
                    )}

                    <LinearGradient
                        colors={['#331B0A', '#220E12', '#3A1F0C']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.heroCard}
                    >
                        {/* Subtle Surface Light Sweep */}
                        {borderBeamAnim && (
                            <Animated.View
                                pointerEvents="none"
                                style={[
                                    styles.heroSurfaceSheen,
                                    { transform: [{ translateX: cardSheenX }, { rotate: '22deg' }] }
                                ]}
                            >
                                <LinearGradient
                                    colors={['transparent', 'rgba(255, 224, 125, 0.14)', 'transparent']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={StyleSheet.absoluteFill}
                                />
                            </Animated.View>
                        )}

                        {/* Left Gold Accent Bar */}
                        <LinearGradient
                            colors={['#FFE07D', '#F59E0B', '#D97706']}
                            style={styles.heroAccentStripe}
                        />

                        <View style={styles.heroBody}>
                            <View style={styles.heroLeft}>
                                <CoinStackVisual coinAmount={coinAmount} size="lg" />
                                <View style={styles.heroInfo}>
                                    <View style={styles.heroCoinRow}>
                                        <Text style={styles.heroCoinCount}>{coinAmount.toLocaleString('tr-TR')}</Text>
                                        <Text style={styles.heroCoinUnit}>COIN</Text>
                                    </View>
                                    {realAdvantage > 0 && (
                                        <View style={styles.heroAdvantageWrap}>
                                            <View style={styles.advantagePill}>
                                                <Text style={styles.advantagePillText}>+%{realAdvantage} AVANTAJ</Text>
                                            </View>
                                        </View>
                                    )}
                                </View>
                            </View>

                            <LinearGradient
                                colors={['#FFE07D', '#F59E0B']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={styles.heroCtaBtn}
                            >
                                {shimmerAnim && (
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.ctaShimmer,
                                            { transform: [{ translateX: shimmerAnim }, { rotate: '20deg' }] }
                                        ]}
                                    >
                                        <LinearGradient
                                            colors={['transparent', 'rgba(255,255,255,0.5)', 'transparent']}
                                            start={{ x: 0, y: 0 }}
                                            end={{ x: 1, y: 0 }}
                                            style={StyleSheet.absoluteFill}
                                        />
                                    </Animated.View>
                                )}
                                <Text style={styles.heroCtaPrice}>{product.priceString}</Text>
                                <View style={styles.heroCtaArrow}>
                                    <Ionicons name="chevron-forward" size={14} color="#FFE07D" />
                                </View>
                            </LinearGradient>
                        </View>
                    </LinearGradient>
                </View>

                {/* Floating Top-Left Flagship Ribbon */}
                <View style={styles.heroFloatingBadgeWrap} pointerEvents="none">
                    <LinearGradient
                        colors={['#FFE07D', '#F59E0B']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.heroPopularBadge}
                    >
                        <Ionicons name="flame" size={11} color="#1A0A00" />
                        <Text style={styles.heroPopularText}>EN POPÜLER</Text>
                    </LinearGradient>
                </View>
            </TactilePressCard>
        </Motion.SlideUp>
    );
});

const CoinPackageCard = React.memo(({ pack, index, handlePurchaseIntent, isCheapest, baseRate, isFullWidth }) => {
    const product = pack.product;
    const coinAmount = getCoinAmount(pack);
    const realAdvantage = computeAdvantage(coinAmount, product.price, baseRate);

    const cardColors = isCheapest
        ? ['rgba(255, 61, 110, 0.14)', 'rgba(38, 10, 22, 0.9)']
        : ['rgba(255, 255, 255, 0.06)', 'rgba(255, 255, 255, 0.02)'];

    const borderColor = isCheapest
        ? 'rgba(255, 61, 110, 0.55)'
        : STORE_THEME.colors.surfaceDarkBorder;

    if (isFullWidth) {
        return (
            <Motion.SlideUp delay={index * 45}>
                <TactilePressCard
                    style={styles.cardContainerFull}
                    onPress={() => handlePurchaseIntent(pack)}
                    pressScale={0.96}
                    accessibilityLabel={`${coinAmount} coin, ${product.priceString}`}
                >
                    <LinearGradient
                        colors={isCheapest ? ['#3A0E20', '#210813', '#2E0B1A'] : cardColors}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={[
                            styles.cardFull,
                            { borderColor: isCheapest ? 'rgba(255, 77, 121, 0.6)' : borderColor }
                        ]}
                    >
                        {isCheapest && (
                            <LinearGradient
                                colors={['#FF7597', '#FF3D6E', '#C2185B']}
                                style={styles.heroAccentStripe}
                            />
                        )}

                        <View style={styles.cardFullLeft}>
                            <CoinStackVisual coinAmount={coinAmount} size="lg" />
                            <View>
                                <View style={styles.packageInfoFull}>
                                    <Text style={styles.cardFullCoinCount}>
                                        {coinAmount.toLocaleString('tr-TR')}
                                    </Text>
                                    <Text style={styles.cardFullCoinUnit}>COIN</Text>
                                </View>
                                {realAdvantage > 0 && (
                                    <View style={{ flexDirection: 'row', marginTop: 3 }}>
                                        <View style={styles.advantagePill}>
                                            <Text style={styles.advantagePillText}>+%{realAdvantage} AVANTAJ</Text>
                                        </View>
                                    </View>
                                )}
                            </View>
                        </View>

                        <LinearGradient
                            colors={STORE_THEME.colors.primaryGradient}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={styles.priceButtonFull}
                        >
                            <Text style={styles.priceButtonText}>{product.priceString}</Text>
                            <View style={styles.priceButtonFullArrow}>
                                <Ionicons name="chevron-forward" size={13} color="#FFF" />
                            </View>
                        </LinearGradient>
                    </LinearGradient>

                    {isCheapest && (
                        <View style={styles.badgeRowLeft} pointerEvents="none">
                            <LinearGradient
                                colors={['#BE123C', '#881337']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={styles.royalRibbon}
                            >
                                <Ionicons name="trophy" size={10} color="#FFD451" />
                                <Text style={styles.royalRibbonText}>KRAL PAKET</Text>
                            </LinearGradient>
                        </View>
                    )}
                </TactilePressCard>
            </Motion.SlideUp>
        );
    }

    return (
        <Motion.SlideUp delay={index * 45}>
            <TactilePressCard
                style={styles.cardContainer}
                onPress={() => handlePurchaseIntent(pack)}
                pressScale={0.935}
                accessibilityLabel={`${coinAmount} coin, ${product.priceString}`}
            >
                <LinearGradient
                    colors={cardColors}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[styles.card, { borderColor }]}
                >
                    {/* Top Badge (only for best value, crisp vector icon) */}
                    {isCheapest && (
                        <View style={styles.badgeRow}>
                            <View style={[styles.ribbon, { backgroundColor: '#FF3D6E' }]}>
                                <Ionicons name="trophy" size={9} color="#FFF" />
                                <Text style={styles.ribbonText}>KRAL PAKET</Text>
                            </View>
                        </View>
                    )}

                    {/* Tiered Coin Visual */}
                    <View style={styles.coinImageContainer}>
                        <CoinStackVisual coinAmount={coinAmount} />
                    </View>

                    {/* Coin Count */}
                    <View style={styles.packageInfo}>
                        <Text style={[styles.coinCount, { color: STORE_THEME.colors.textWhite }]}>
                            {coinAmount.toLocaleString('tr-TR')}
                        </Text>
                        <Text style={styles.coinLabel}>COIN</Text>
                    </View>

                    {/* High-Contrast Advantage Pill */}
                    <View style={styles.bonusBadgeContainer}>
                        {realAdvantage > 0 ? (
                            <View style={styles.advantagePill}>
                                <Text style={styles.advantagePillText}>+%{realAdvantage} AVANTAJ</Text>
                            </View>
                        ) : (
                            <View style={styles.starterPill}>
                                <Text style={styles.starterPillText}>Hızlı Başlangıç</Text>
                            </View>
                        )}
                    </View>

                    {/* Price CTA Button */}
                    <LinearGradient
                        colors={STORE_THEME.colors.primaryGradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.priceButton}
                    >
                        <Text style={styles.priceButtonText}>{product.priceString}</Text>
                    </LinearGradient>
                </LinearGradient>
            </TactilePressCard>
        </Motion.SlideUp>
    );
});

export default function ShopScreen({ navigation, route }) {
    const { theme, themeMode } = useTheme();
    const { user, initialTab } = route.params || {};
    const [currentUserId, setCurrentUserId] = useState(user?.id);
    const [balance, setBalance] = useState(user?.balance || 0);
    const [offerings, setOfferings] = useState([]);
    const [loading, setLoading] = useState(true);
    const [dealer, setDealer] = useState(null);
    const [alertConfig, setAlertConfig] = useState({ visible: false, title: '', message: '', type: 'info' });

    const handlePurchaseIntent = (pack) => {
        handlePurchase(pack);
    };

    // Load userId from AsyncStorage if missing
    useEffect(() => {
        if (!currentUserId) {
            AsyncStorage.getItem('user').then(storedUser => {
                if (storedUser) {
                    const parsed = JSON.parse(storedUser);
                    console.log('[Shop] Loaded userId from storage:', parsed.id);
                    setCurrentUserId(parsed.id);
                    if (parsed.balance !== undefined) setBalance(parsed.balance);
                    PurchaseService.identifyUser(parsed.id);
                }
            });
        } else {
            PurchaseService.identifyUser(currentUserId);
        }
    }, [currentUserId]);

    // Premium Animations
    const { shouldAnimate } = useScreenActive();
    const shimmerAnim = useRef(new Animated.Value(-width)).current;
    const floatAnim = useRef(new Animated.Value(0)).current;
    const balanceScaleAnim = useRef(new Animated.Value(1)).current;
    const continuousPulse = useRef(new Animated.Value(0)).current;
    const borderBeamAnim = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (!shouldAnimate) {
            shimmerAnim.stopAnimation();
            floatAnim.stopAnimation();
            continuousPulse.stopAnimation();
            borderBeamAnim.stopAnimation();
            shimmerAnim.setValue(-width);
            floatAnim.setValue(0);
            continuousPulse.setValue(0);
            borderBeamAnim.setValue(0);
            return;
        }
        // Default ('balanced'): cap to 2 concurrent loops (floatLoop + pulseLoop);
        // shimmerLoop is gated under PERFORMANCE.enableExtendedIdleAnimations.
        let shimmerLoop = null;
        if (PERFORMANCE.enableExtendedIdleAnimations) {
            shimmerLoop = Animated.loop(
                Animated.sequence([
                    Animated.timing(shimmerAnim, {
                        toValue: width + 200,
                        duration: 6000, // Drastically slowed down to 6 seconds
                        useNativeDriver: true,
                    }),
                    Animated.delay(3000), // Adjusted delay
                ])
            );
            shimmerLoop.start();
        } else {
            shimmerAnim.stopAnimation();
            shimmerAnim.setValue(-width);
        }

        // Continuous Floating Icon
        const floatLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(floatAnim, {
                    toValue: -10,
                    duration: 1500,
                    useNativeDriver: true,
                }),
                Animated.timing(floatAnim, {
                    toValue: 0,
                    duration: 1500,
                    useNativeDriver: true,
                })
            ])
        );

        const pulseLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(continuousPulse, { toValue: 1, duration: 2500, useNativeDriver: true }),
                Animated.timing(continuousPulse, { toValue: 0, duration: 2500, useNativeDriver: true })
            ])
        );

        const beamLoop = Animated.loop(
            Animated.timing(borderBeamAnim, {
                toValue: 1,
                duration: 3600,
                easing: Easing.linear,
                useNativeDriver: true,
            })
        );

        floatLoop.start();
        pulseLoop.start();
        beamLoop.start();

        return () => {
            shimmerLoop?.stop();
            floatLoop.stop();
            pulseLoop.stop();
            beamLoop.stop();
        };
    }, [shouldAnimate, shimmerAnim, floatAnim, continuousPulse, borderBeamAnim]);

    useFocusEffect(
        React.useCallback(() => {
            console.log('[Shop] Focus triggered, currentUserId:', currentUserId);
            if (currentUserId) {
                AsyncStorage.getItem('token').then(token => {
                    axios.get(`${API_URL}/users/${currentUserId}`, {
                        headers: { Authorization: `Bearer ${token}` }
                    })
                        .then(res => {
                            console.log('[Shop] Balance fetch success:', res.data.balance);
                            if (res.data && res.data.balance !== undefined) {
                                setBalance(res.data.balance);
                                // Also update stored user for consistency
                                AsyncStorage.getItem('user').then(storedUser => {
                                    if (storedUser) {
                                        const parsed = JSON.parse(storedUser);
                                        parsed.balance = res.data.balance;
                                        AsyncStorage.setItem('user', JSON.stringify(parsed));
                                    }
                                });
                            }
                        })
                        .catch(err => console.log('[Shop] Balance sync error:', err.message));
                });
            }
        }, [currentUserId])
    );

    // Pulse balance when it changes
    useEffect(() => {
        Animated.sequence([
            Animated.timing(balanceScaleAnim, {
                toValue: 1.2,
                duration: 200,
                useNativeDriver: true,
            }),
            Animated.spring(balanceScaleAnim, {
                toValue: 1,
                friction: 4,
                useNativeDriver: true,
            })
        ]).start();
    }, [balance]);

    useEffect(() => {
        const fetchOfferings = async () => {
            setLoading(true);
            try {
                const token = await AsyncStorage.getItem('token');
                const authHeader = token ? { Authorization: `Bearer ${token}` } : {};

                // 1. Fetch live backend packages
                let backendPackages = [];
                try {
                    const res = await axios.get(`${API_URL}/offerings`, { headers: authHeader });
                    if (Array.isArray(res.data)) {
                        backendPackages = res.data;
                    }
                } catch (e) {
                    console.log('[Shop] Backend offerings fetch error:', e.message);
                }

                // 2. Fetch RevenueCat offerings
                let availablePackages = [];
                try {
                    availablePackages = await PurchaseService.getOfferings() || [];
                } catch (e) {
                    console.log('[Shop] RevenueCat offerings fetch error:', e.message);
                }

                // Filter out Starter Packs and Premium subscription packages
                const filteredRC = availablePackages.filter(p =>
                    !p.product.identifier.toLowerCase().includes('starter') &&
                    !p.product.title.toLowerCase().includes('başlangıç') &&
                    !p.product.identifier.toLowerCase().includes('premium')
                );

                // Map of RevenueCat product identifiers that are active
                const rcIdentifiers = new Set(
                    filteredRC.map(p => p.product.identifier.toLowerCase())
                );

                // Start with RevenueCat packages
                const mergedList = [...filteredRC];

                // Add backend packages whose revenuecat_id is NOT in RevenueCat active offerings
                backendPackages.forEach(pkg => {
                    const rcId = (pkg.revenuecat_id || '').toLowerCase();
                    const coinCount = parseInt(pkg.coins, 10);
                    // Skip if this exact product is already returned from RevenueCat
                    if (coinCount > 0 && (!rcId || !rcIdentifiers.has(rcId))) {
                        mergedList.push({
                            isLocal: true,
                            product: {
                                identifier: pkg.revenuecat_id || `local_${pkg.coins}`,
                                title: `${pkg.coins} Coin`,
                                description: pkg.name || 'Altın Paketi',
                                priceString: `₺${parseFloat(pkg.price).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`,
                                price: parseFloat(pkg.price),
                                coins: pkg.coins
                            }
                        });
                    }
                });

                // Sort all packages by coin count (ascending)
                mergedList.sort((a, b) => {
                    const amountA = parseInt(a.product.title ? a.product.title.split(' ')[0] : a.product.coins, 10) || 0;
                    const amountB = parseInt(b.product.title ? b.product.title.split(' ')[0] : b.product.coins, 10) || 0;
                    return amountA - amountB;
                });

                setOfferings(mergedList);

                // Fetch Dealer Profile (gender: coin_bayisi)
                const opRes = await axios.get(`${API_URL}/operators?limit=50`, { headers: authHeader });
                if (Array.isArray(opRes.data)) {
                    const coinDealer = opRes.data.find(op => op.gender === 'coin_bayisi');
                    if (coinDealer) {
                        setDealer(coinDealer);
                    }
                }
            } catch (err) {
                console.error('[Shop] Fetch error:', err);
            } finally {
                setLoading(false);
            }
        };
        fetchOfferings();
    }, []);

    const handleDealerPress = () => {
        if (dealer) {
            navigation.navigate('OperatorProfile', { operator: dealer, user: { id: currentUserId } });
        } else {
            setAlertConfig({
                visible: true,
                title: 'Coin Bayisi',
                message: 'Şu an aktif coin bayisi bulunamadı. Paket satın almak için uygulama içi coin paketlerini kullanabilirsiniz.',
                type: 'info'
            });
        }
    };

    const handlePurchase = async (pack) => {
        try {
            let transactionId = null;
            let success = false;

            if (pack.isLocal) {
                // Try purchasing directly via product identifier on RevenueCat / Google Play
                const directRes = await PurchaseService.purchaseProductByIdentifier(
                    pack.product.identifier,
                    'INAPP',
                    { price: pack.product.price, currency: pack.product.currencyCode || 'TRY' }
                );
                if (directRes.success) {
                    success = true;
                    transactionId = directRes.transactionId || transactionId;
                } else if (directRes.cancelled) {
                    return;
                } else {
                    setAlertConfig({
                        visible: true,
                        title: 'Ödeme Bağlantısı',
                        message: `"${pack.product.title}" paketi Google Play Console ve RevenueCat sisteminde yayına alındığında ödeme ekranı açılacaktır.`,
                        type: 'info'
                    });
                    return;
                }
            } else {
                const result = await PurchaseService.purchasePackage(pack);
                if (result.success) {
                    success = true;
                    transactionId = result.transactionId || transactionId;
                } else if (result.pending) {
                    setAlertConfig({
                        visible: true,
                        title: 'Ödeme İşleniyor',
                        message: 'Ödemeniz şu an beklemede. Onaylandığında bakiyeniz otomatik olarak güncellenecektir. Lütfen bekleyiniz.',
                        type: 'info'
                    });
                    return;
                } else if (!result.cancelled) {
                    let errorMessage = 'Satın alma işlemi şu an gerçekleştirilemiyor. Lütfen daha sonra tekrar deneyiniz.';
                    if (result.error?.includes('not allowed')) {
                        errorMessage = 'Cihazınız veya hesabınız satın alma işlemine izin vermiyor. Lütfen kısıtlamaları kontrol edin.';
                    } else if (result.error?.includes('network')) {
                        errorMessage = 'Bağlantı hatası oluştu. Lütfen internetinizi kontrol edip tekrar deneyin.';
                    }
                    setAlertConfig({
                        visible: true,
                        title: 'İşlem Başarısız',
                        message: errorMessage,
                        type: 'error'
                    });
                    return;
                } else {
                    return;
                }
            }

            if (success) {
                const token = user?.token || await AsyncStorage.getItem('token');
                let liveBalance = balance;
                let coinsCredited = 0;

                const product = pack.product || {};
                const coinAmountStr = product.title ? product.title.split(' ')[0] : (product.coins || '0');
                const parsedCoinAmount = parseInt(coinAmountStr, 10) || 0;
                const productId = product.identifier || (parsedCoinAmount ? `coins_${parsedCoinAmount}` : null) || pack.id;

                let isPendingWebhook = false;
                let syncErrorDetail = null;
                try {
                    const syncRes = await axios.post(`${API_URL}/purchase`, {
                        productId: productId,
                        transactionId: transactionId
                    }, {
                        headers: { 'Authorization': `Bearer ${token}` },
                        timeout: 12000
                    });

                    if (syncRes.data && syncRes.data.balance !== undefined) {
                        liveBalance = syncRes.data.balance;
                        coinsCredited = syncRes.data.coins_added || 0;
                        isPendingWebhook = Boolean(syncRes.data.pending);
                    }
                } catch (syncError) {
                    console.error('[SHOP] Purchase sync error:', syncError.message);
                    syncErrorDetail = syncError.response?.data?.details || syncError.response?.data?.error || syncError.message;
                    isPendingWebhook = true;
                }

                if (isPendingWebhook) {
                    for (let attempt = 0; attempt < 3; attempt++) {
                        await new Promise((r) => setTimeout(r, 1200));
                        try {
                            const balRes = await axios.get(`${API_URL}/users/balance`, {
                                headers: { 'Authorization': `Bearer ${token}` },
                                timeout: 8000
                            });
                            if (balRes.data && balRes.data.balance !== undefined) {
                                liveBalance = balRes.data.balance;
                                if (liveBalance > (balance || 0)) {
                                    coinsCredited = liveBalance - (balance || 0);
                                    isPendingWebhook = false;
                                    syncErrorDetail = null;
                                    break;
                                }
                            }
                        } catch (_) { }
                    }
                }

                // Force update UI and storage
                setBalance(liveBalance || 0);

                // Update stored user object as well
                const storedUser = await AsyncStorage.getItem('user');
                if (storedUser) {
                    const parsed = JSON.parse(storedUser);
                    parsed.balance = liveBalance;
                    parsed.hearts = liveBalance;
                    await AsyncStorage.setItem('user', JSON.stringify(parsed));
                }

                try {
                    const storeUser = useAppStore.getState().user;
                    useAppStore.getState().setBalance?.(liveBalance || 0);
                    if (storeUser) {
                        useAppStore.getState().setUser({ ...storeUser, balance: liveBalance, hearts: liveBalance });
                    }
                } catch (e) { }

                if (syncErrorDetail && !coinsCredited) {
                    setAlertConfig({
                        visible: true,
                        title: 'Senkronizasyon Bekleniyor',
                        message: `Google Play ödemesi alındı ancak sunucu şu an yanıt vermedi (${syncErrorDetail}). Bakiyeniz kısa süre içinde güncellenmezse uygulamayı yenileyin.`,
                        type: 'warning'
                    });
                } else {
                    setAlertConfig({
                        visible: true,
                        title: 'Tebrikler!',
                        message: isPendingWebhook && !coinsCredited
                            ? `Satın alım onaylandı. Bakiyeniz birkaç saniye içinde otomatik güncellenecektir.\nMevcut Bakiye: ${liveBalance}`
                            : `Satın alım başarılı.\n${coinsCredited ? `+${coinsCredited} Coin hesabınıza tanımlandı.\n` : ''}Yeni Bakiye: ${liveBalance}`,
                        type: 'success'
                    });
                }
            }
        } catch (error) {
            console.error('Purchase Error:', error);
            const details = error.response?.data?.details || error.response?.data?.error || error.message;
            alert('Beklenmedik bir hata oluştu: ' + details);
        }
    };

    const handleRestorePurchases = async () => {
        try {
            const customerInfo = await PurchaseService.restorePurchases();
            const activeEntitlements = customerInfo?.entitlements?.active || {};
            const isRestored = Object.keys(activeEntitlements).length > 0;
            if (isRestored) {
                setAlertConfig({
                    visible: true,
                    title: 'Başarılı! 🎉',
                    message: 'Satın alımlarınız başarıyla geri yüklendi.',
                    type: 'success'
                });
            } else {
                setAlertConfig({
                    visible: true,
                    title: 'Bilgi',
                    message: 'Bu Google Play hesabına ait geri yüklenebilir aktif bir ürün bulunamadı.',
                    type: 'info'
                });
            }
        } catch (error) {
            setAlertConfig({
                visible: true,
                title: 'Hata',
                message: 'Geri yükleme işlemi sırasında bir hata oluştu: ' + (error.message || 'Lütfen tekrar deneyiniz.'),
                type: 'error'
            });
        }
    };

    const FALLBACK_PACKAGES = [
        { coins: 100, price: '54,99 ₺', numPrice: 54.99, name: 'Küçük Paket' },
        { coins: 250, price: '120,99 ₺', numPrice: 120.99, name: 'Gümüş Paket' },
        { coins: 500, price: '219,99 ₺', numPrice: 219.99, name: 'Altın Paket' },
        { coins: 1200, price: '449,99 ₺', numPrice: 449.99, name: 'VIP Paket' },
        { coins: 2500, price: '1299,99 ₺', numPrice: 1299.99, name: 'Platin Paket' },
        { coins: 5000, price: '2399,99 ₺', numPrice: 2399.99, name: 'Efsane Paket' }
    ].map((p, i) => ({
        isLocal: true,
        product: {
            identifier: `fallback_${i}`,
            title: `${p.coins} Coin`,
            description: p.name,
            priceString: p.price,
            price: p.numPrice,
            coins: p.coins
        }
    }));

    const activeOfferings = offerings.length > 0 ? offerings : FALLBACK_PACKAGES;

    let cheapestPackId = null;
    let minRate = Infinity;
    let dynamicBaseRate = 0.4399;

    if (activeOfferings.length > 0) {
        const firstPack = activeOfferings[0];
        const firstCoins = getCoinAmount(firstPack) || 100;
        const firstPrice = firstPack.product.price || 0;
        if (firstCoins > 0 && firstPrice > 0) {
            dynamicBaseRate = firstPrice / firstCoins;
        }
    }

    activeOfferings.forEach(pack => {
        const coinAmount = getCoinAmount(pack);
        const price = pack.product.price;
        if (coinAmount > 0 && price > 0) {
            const rate = price / coinAmount;
            if (rate < minRate) {
                minRate = rate;
                cheapestPackId = pack.product.identifier;
            }
        }
    });

    // Pick featured popular pack (prefer 1200, else 1000, else middle package)
    const popularPack = activeOfferings.find(p => getCoinAmount(p) === 1200)
        || activeOfferings.find(p => getCoinAmount(p) === 1000)
        || (activeOfferings.length > 2 ? activeOfferings[Math.floor(activeOfferings.length / 2)] : null);

    const popularIndex = popularPack
        ? activeOfferings.findIndex(p => p.product.identifier === popularPack.product.identifier)
        : -1;

    const preHeroOfferings = popularIndex > -1
        ? activeOfferings.slice(0, popularIndex)
        : activeOfferings;
    const postHeroOfferings = popularIndex > -1
        ? activeOfferings.slice(popularIndex + 1)
        : [];

    return (
        <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
            <StatusBar barStyle={themeMode === 'dark' ? "light-content" : "dark-content"} />
            <LinearGradient
                colors={themeMode === 'dark' ? ['#2D0B16', '#1A050B', '#140307'] : ['#fdf2f8', '#fae8ff', '#f3e8ff']}
                style={StyleSheet.absoluteFill}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
            />

            <SafeAreaView style={styles.safeArea}>
                <View style={styles.header}>
                    <TouchableOpacity onPress={() => navigation.goBack()} style={[styles.backBtn, { backgroundColor: theme.colors.glass }]}>
                        <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
                    </TouchableOpacity>
                    <Text style={[styles.headerTitle, { color: theme.colors.text }]}>Coin Mağazası</Text>
                    <View style={{ width: 44 }} />
                </View>

                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
                    {/* Modern Animated Balance Card */}
                    <View style={[styles.balanceCard, { backgroundColor: 'rgba(255, 197, 61, 0.08)', borderColor: STORE_THEME.colors.accentGold, borderWidth: 1 }]}>
                        <Animated.View style={[
                            styles.shimmerLayer,
                            { transform: [{ translateX: shimmerAnim }, { rotate: '25deg' }] }
                        ]}>
                            <LinearGradient
                                colors={['transparent', 'rgba(255,255,255,0.45)', 'transparent']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={StyleSheet.absoluteFill}
                            />
                        </Animated.View>

                        <View style={styles.balanceInfo}>
                            <Text style={styles.balanceLabel}>Mevcut Bakiyen</Text>
                            <Animated.Text style={[
                                styles.balanceValue,
                                { color: STORE_THEME.colors.accentGold },
                                {
                                    transform: [
                                        { scale: balanceScaleAnim },
                                        {
                                            scale: continuousPulse.interpolate({
                                                inputRange: [0, 1],
                                                outputRange: balance >= 20000 ? [1, 1.08] : balance >= 10000 ? [1, 1.03] : [1, 1]
                                            })
                                        }
                                    ]
                                }
                            ]}>
                                {Number(balance).toLocaleString('tr-TR')}
                            </Animated.Text>
                        </View>

                        <Animated.View style={[
                            styles.balanceIconWrapper,
                            { transform: [{ translateY: floatAnim }] }
                        ]}>
                            <Image
                                source={COIN_IMAGE}
                                style={{ width: 62, height: 62 }}
                                resizeMode="contain"
                            />
                        </Animated.View>
                    </View>

                    {/* Dealer Promotion */}
                    <Motion.SlideUp delay={40}>
                        <TactilePressCard
                            onPress={handleDealerPress}
                            style={styles.dealerPromoContainer}
                            pressScale={0.97}
                        >
                            <View style={[styles.dealerPromo, { backgroundColor: STORE_THEME.colors.surfaceDark, borderColor: STORE_THEME.colors.surfaceDarkBorder, borderWidth: 1 }]}>
                                <View style={styles.dealerPromoIcon}>
                                    <Ionicons name="diamond" size={20} color={STORE_THEME.colors.primaryGradient[0]} />
                                </View>
                                <View style={styles.dealerPromoInfo}>
                                    <Text style={[styles.dealerPromoTitle, { color: STORE_THEME.colors.textWhite }]}>Resmi Bayi</Text>
                                    <Text style={[styles.dealerPromoDesc, { color: STORE_THEME.colors.textMuted }]}>Alternatif ödeme yöntemleriyle bayi üzerinden coin alabilirsiniz.</Text>
                                </View>
                                <Ionicons name="chevron-forward" size={18} color={STORE_THEME.colors.textMuted} />
                            </View>
                        </TactilePressCard>
                    </Motion.SlideUp>

                    <Text style={[styles.sectionTitle, { color: STORE_THEME.colors.textWhite }]}>Coin Paketleri</Text>
                    <Text style={[styles.sectionSub, { color: STORE_THEME.colors.textMuted }]}>Coin ile mesaj gönder, hediye yolla, profilini öne çıkar.</Text>

                    {loading ? (
                        <View style={{ paddingVertical: 40, alignItems: 'center', width: '100%' }}>
                            <Text style={{ color: STORE_THEME.colors.textMuted }}>Paketler yükleniyor...</Text>
                        </View>
                    ) : (
                        <>
                            {/* Upper 2-Column Packages (100, 200, 400, 700) */}
                            <View style={styles.packagesGrid}>
                                {preHeroOfferings.map((pack, index) => (
                                    <CoinPackageCard
                                        key={pack.product.identifier}
                                        pack={pack}
                                        index={index}
                                        handlePurchaseIntent={handlePurchaseIntent}
                                        isCheapest={pack.product.identifier === cheapestPackId}
                                        baseRate={dynamicBaseRate}
                                    />
                                ))}
                            </View>

                            {/* Featured Hero Card placed below 400 & 700 */}
                            {popularPack && (
                                <HeroPackageCard
                                    pack={popularPack}
                                    handlePurchaseIntent={handlePurchaseIntent}
                                    baseRate={dynamicBaseRate}
                                    shimmerAnim={PERFORMANCE.enableExtendedIdleAnimations ? shimmerAnim : null}
                                    borderBeamAnim={shouldAnimate ? borderBeamAnim : null}
                                />
                            )}

                            {/* Remaining 2-Column Packages (2.500+) */}
                            {postHeroOfferings.length > 0 && (
                                <View style={styles.packagesGrid}>
                                    {postHeroOfferings.map((pack, index) => (
                                        <CoinPackageCard
                                            key={pack.product.identifier}
                                            pack={pack}
                                            index={index + preHeroOfferings.length + 1}
                                            handlePurchaseIntent={handlePurchaseIntent}
                                            isCheapest={pack.product.identifier === cheapestPackId}
                                            baseRate={dynamicBaseRate}
                                            isFullWidth={postHeroOfferings.length % 2 === 1 && index === postHeroOfferings.length - 1}
                                        />
                                    ))}
                                </View>
                            )}
                        </>
                    )}


                    {/* Restore Purchases Button */}
                    <View style={{ alignItems: 'center', marginTop: 15, marginBottom: 25 }}>
                        <TouchableOpacity
                            style={{
                                paddingVertical: 10,
                                paddingHorizontal: 20,
                                borderRadius: 20,
                                borderWidth: 1,
                                borderColor: 'rgba(255, 255, 255, 0.2)',
                                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                            }}
                            onPress={handleRestorePurchases}
                            activeOpacity={0.7}
                        >
                            <Text style={{ color: '#E0E0E0', fontSize: 13, fontWeight: '500' }}>
                                Satın Alımları Geri Yükle
                            </Text>
                        </TouchableOpacity>
                    </View>
                </ScrollView>
                <ModernAlert
                    visible={alertConfig.visible}
                    title={alertConfig.title}
                    message={alertConfig.message}
                    type={alertConfig.type}
                    onClose={() => setAlertConfig({ ...alertConfig, visible: false })}
                />
            </SafeAreaView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    safeArea: { flex: 1 },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        height: 58,
        marginTop: Platform.OS === 'ios' ? 0 : 25, // Extra margin for Android status bar
    },
    backBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: {
        fontSize: 16.5,
        fontWeight: '800',
    },
    scroll: {
        paddingHorizontal: 14,
        paddingTop: 10,
        paddingBottom: 32,
    },
    balanceCard: {
        minHeight: 102,
        borderRadius: 22,
        paddingHorizontal: 20,
        paddingVertical: 16,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 14,
        overflow: 'hidden',
    },
    balanceInfo: {
        zIndex: 2,
        flex: 1,
    },
    balanceLabel: {
        color: 'rgba(255,255,255,0.8)',
        fontSize: 13,
        fontWeight: '600',
        marginBottom: 3,
    },
    balanceValue: {
        fontSize: 34,
        fontWeight: '900',
    },
    shimmerLayer: {
        position: 'absolute',
        top: -150,
        left: -150,
        height: 500,
        width: 140,
        zIndex: 1,
    },
    balanceIconWrapper: {
        width: 64,
        height: 64,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '800',
        marginBottom: 2,
    },
    sectionSub: {
        fontSize: 11,
        marginBottom: 10,
    },
    heroCardOuter: {
        marginTop: 16,
        marginBottom: 12,
        borderRadius: 16,
    },
    heroBorderFrame: {
        borderRadius: 16,
        padding: 1.5,
        backgroundColor: 'rgba(255, 197, 61, 0.25)',
        overflow: 'hidden',
    },
    heroBeamClip: {
        ...StyleSheet.absoluteFillObject,
        alignItems: 'center',
        justifyContent: 'center',
    },
    heroBeamRotator: {
        width: width * 1.25,
        height: width * 1.25,
    },
    heroFloatingBadgeWrap: {
        position: 'absolute',
        top: -9,
        left: 14,
        zIndex: 10,
    },
    heroCard: {
        borderRadius: 14.5,
        paddingVertical: 11,
        paddingHorizontal: 13,
        overflow: 'hidden',
    },
    heroSurfaceSheen: {
        position: 'absolute',
        top: -40,
        bottom: -40,
        width: 70,
    },
    heroAccentStripe: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        width: 4,
    },
    heroPopularBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        paddingHorizontal: 9,
        paddingVertical: 2.5,
        borderRadius: 99,
        borderWidth: 1,
        borderColor: '#FFF3C4',
    },
    heroPopularText: {
        color: '#1A0A00',
        fontSize: 8.5,
        fontWeight: '900',
        letterSpacing: 0.5,
    },
    heroBody: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingTop: 3,
    },
    heroLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        gap: 8,
    },
    heroInfo: {
        flex: 1,
        justifyContent: 'center',
    },
    heroCoinRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 5,
    },
    heroCoinCount: {
        color: '#FFD451',
        fontSize: 21,
        fontWeight: '900',
        letterSpacing: -0.4,
    },
    heroCoinUnit: {
        color: '#FDE68A',
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.6,
    },
    heroAdvantageWrap: {
        flexDirection: 'row',
        marginTop: 3,
    },
    heroCtaBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingLeft: 11,
        paddingRight: 8,
        paddingVertical: 7.5,
        borderRadius: 99,
        overflow: 'hidden',
    },
    ctaShimmer: {
        position: 'absolute',
        top: -30,
        bottom: -30,
        width: 44,
    },
    heroCtaPrice: {
        color: '#1A0A00',
        fontSize: 13,
        fontWeight: '900',
    },
    heroCtaArrow: {
        width: 18,
        height: 18,
        borderRadius: 9,
        backgroundColor: '#1A0A00',
        alignItems: 'center',
        justifyContent: 'center',
    },
    packagesGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        rowGap: 8,
    },
    cardContainer: {
        width: (width - 38) / 2,
        marginTop: 3,
    },
    cardContainerFull: {
        width: width - 28,
        marginTop: 12,
    },
    card: {
        alignItems: 'center',
        paddingTop: 10,
        paddingBottom: 9,
        paddingHorizontal: 8,
        borderRadius: 14,
        borderWidth: 1,
        minHeight: 118,
        justifyContent: 'space-between',
    },
    cardFull: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 16,
        borderWidth: 1.2,
        overflow: 'hidden',
    },
    cardFullLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 3,
    },
    packageInfoFull: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 5,
    },
    cardFullCoinCount: {
        color: '#FFFFFF',
        fontSize: 20,
        fontWeight: '900',
        letterSpacing: -0.4,
    },
    cardFullCoinUnit: {
        color: '#F5B8C8',
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.6,
    },
    priceButtonFull: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingLeft: 13,
        paddingRight: 8,
        paddingVertical: 8,
        borderRadius: 99,
    },
    priceButtonFullArrow: {
        width: 18,
        height: 18,
        borderRadius: 9,
        backgroundColor: 'rgba(0, 0, 0, 0.25)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    badgeRowLeft: {
        position: 'absolute',
        top: -9,
        left: 14,
        zIndex: 10,
    },
    royalRibbon: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 9,
        paddingVertical: 2.5,
        borderRadius: 99,
        borderWidth: 1,
        borderColor: 'rgba(255, 212, 81, 0.5)',
    },
    royalRibbonText: {
        color: '#FFF5D6',
        fontSize: 8.5,
        fontWeight: '900',
        letterSpacing: 0.5,
    },
    stackWrapper: {
        width: 44,
        height: 34,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stackCluster: {
        width: 44,
        height: 34,
        justifyContent: 'center',
        alignItems: 'center',
    },
    stackCoin: {
        position: 'absolute',
    },
    ribbon: {
        flexDirection: 'row',
        gap: 3,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 99,
        alignItems: 'center',
    },
    ribbonText: {
        color: '#fff',
        fontSize: 7.5,
        fontWeight: '900',
        letterSpacing: 0.3,
    },
    coinImageContainer: {
        height: 32,
        justifyContent: 'center',
        alignItems: 'center',
        marginTop: 2,
    },
    packageInfo: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 3,
        marginTop: 2,
    },
    coinCount: {
        fontSize: 16,
        fontWeight: '900',
    },
    coinLabel: {
        fontSize: 9,
        fontWeight: '800',
        opacity: 0.7,
        letterSpacing: 0.6,
        color: '#C5B3B8',
    },
    advantagePill: {
        backgroundColor: 'rgba(16, 185, 129, 0.14)',
        borderWidth: 0.8,
        borderColor: 'rgba(52, 211, 153, 0.4)',
        borderRadius: 99,
        paddingHorizontal: 5.5,
        paddingVertical: 1,
    },
    advantagePillText: {
        color: '#34D399',
        fontSize: 7.5,
        fontWeight: '800',
        letterSpacing: 0.2,
    },
    starterPill: {
        backgroundColor: 'rgba(255, 255, 255, 0.06)',
        borderRadius: 99,
        paddingHorizontal: 5.5,
        paddingVertical: 1,
    },
    starterPillText: {
        color: '#B8A5AC',
        fontSize: 7.5,
        fontWeight: '600',
    },
    priceButton: {
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 10,
        width: '100%',
        alignItems: 'center',
        marginTop: 2,
    },
    priceButtonText: {
        color: 'white',
        fontSize: 11.5,
        fontWeight: '900',
    },
    dealerPromoContainer: {
        marginTop: 0,
        marginBottom: 12,
    },
    dealerPromo: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 10,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: 'rgba(139, 92, 246, 0.3)',
    },
    dealerPromoIcon: {
        width: 32,
        height: 32,
        borderRadius: 9,
        backgroundColor: 'rgba(139, 92, 246, 0.1)',
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 10,
    },
    dealerPromoInfo: {
        flex: 1,
    },
    dealerPromoTitle: {
        fontSize: 13,
        fontWeight: '800',
        marginBottom: 1,
    },
    dealerPromoDesc: {
        fontSize: 10.5,
        opacity: 0.75,
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'flex-end',
    },
    modalContent: {
        backgroundColor: '#1A050B',
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        padding: 24,
        paddingBottom: 40,
        borderColor: 'rgba(255, 255, 255, 0.1)',
        borderWidth: 1,
        borderBottomWidth: 0,
    },
    modalTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 8,
    },
    modalMessage: {
        fontSize: 16,
        color: '#C5B3B8',
        marginBottom: 24,
    },
    modalButtons: {
        flexDirection: 'row',
        gap: 12,
    },
    modalCancelBtn: {
        flex: 1,
        paddingVertical: 14,
        borderRadius: 12,
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
    },
    modalCancelText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
    },
    modalConfirmBtn: {
        flex: 1,
        paddingVertical: 14,
        borderRadius: 12,
        backgroundColor: '#FF3D6E',
        alignItems: 'center',
    },
    modalConfirmText: {
        color: '#fff',
        fontSize: 16,
        fontWeight: 'bold',
    },
    badgeRow: {
        left: 0,
        right: 0,
        alignItems: 'center',
        position: 'absolute',
        top: -8,
        zIndex: 10,
    },
    bonusBadgeContainer: {
        alignItems: 'center',
        gap: 2,
        marginVertical: 2,
        minHeight: 14,
    }
});
