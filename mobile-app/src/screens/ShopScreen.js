import React from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image, SafeAreaView, Dimensions, StatusBar, Platform, Animated, Easing, InteractionManager } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import { API_URL, MINES_GAME_ENABLED } from '../config';
import { useTheme } from '../contexts/ThemeContext';
import { PurchaseService } from '../services/purchaseService';
import { useEffect, useState, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ModernAlert from '../components/ui/ModernAlert';
import { STORE_THEME } from '../constants/storeTheme';
import { Modal } from 'react-native';
import { useScreenActive } from '../utils/useScreenActive';
import { useAppStore } from '../store/useAppStore';

const isCoinDealerProfile = (op) => {
    if (!op || !op.id) return false;
    if (op.gender === 'coin_bayisi') return true;
    const label = String(op.display_name || op.name || op.username || '').toLowerCase();
    return label.includes('coin bayi');
};

const findActiveCoinDealer = async (authHeader = {}) => {
    try {
        const directRes = await axios.get(`${API_URL}/operators/coin-dealer`, { headers: authHeader, timeout: 6000 });
        if (isCoinDealerProfile(directRes.data)) {
            return directRes.data;
        }
    } catch (_) {}

    try {
        const pageCalls = [1, 2, 3, 4, 5].map(page =>
            axios.get(`${API_URL}/operators?page=${page}&limit=30`, { headers: authHeader, timeout: 6000 })
                .then(r => (Array.isArray(r.data) ? r.data : []))
                .catch(() => [])
        );
        const pages = await Promise.all(pageCalls);
        for (const list of pages) {
            const found = list.find(isCoinDealerProfile);
            if (found) return found;
        }
    } catch (_) {}

    try {
        const discRes = await axios.get(`${API_URL}/discovery?page=1&limit=30`, { headers: authHeader, timeout: 6000 });
        const list = Array.isArray(discRes.data) ? discRes.data : [];
        const found = list.find(isCoinDealerProfile);
        if (found) return found;
    } catch (_) {}

    return null;
};

const { width } = Dimensions.get('window');

// Session memory cache so re-opening the store renders packages immediately with zero stutter
let cachedOfferingsMemory = null;
let cachedDealerMemory = null;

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
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 22, height: 22, left: 2, top: 8, transform: [{ rotate: '-18deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 22, height: 22, right: 2, top: 8, transform: [{ rotate: '18deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 26, height: 26, top: 0, alignSelf: 'center' }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 28, height: 28, bottom: 0, alignSelf: 'center' }]} resizeMode="contain" />
                </View>
            ) : coinAmount >= 1200 ? (
                <View style={styles.stackCluster}>
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 24, height: 24, left: 4, bottom: 2, transform: [{ rotate: '-14deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 24, height: 24, right: 4, bottom: 2, transform: [{ rotate: '14deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 28, height: 28, top: 1, alignSelf: 'center' }]} resizeMode="contain" />
                </View>
            ) : coinAmount >= 400 ? (
                <View style={styles.stackCluster}>
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 25, height: 25, left: 7, top: 6, transform: [{ rotate: '-12deg' }] }]} resizeMode="contain" />
                    <Image source={COIN_IMAGE} fadeDuration={0} style={[styles.stackCoin, { width: 27, height: 27, right: 7, top: 4, transform: [{ rotate: '10deg' }] }]} resizeMode="contain" />
                </View>
            ) : (
                <Image source={COIN_IMAGE} fadeDuration={0} style={{ width: 32, height: 32 }} resizeMode="contain" />
            )}
        </View>
    );
});

const HeroPackageCard = React.memo(({ pack, handlePurchaseIntent, baseRate, borderBeamAnim }) => {
    const product = pack.product;
    const coinAmount = getCoinAmount(pack);
    const realAdvantage = computeAdvantage(coinAmount, product.price, baseRate);
    const pressScale = useRef(new Animated.Value(1)).current;

    const handlePressIn = () => {
        Animated.spring(pressScale, {
            toValue: 0.965,
            tension: 260,
            friction: 18,
            useNativeDriver: true,
        }).start();
    };

    const handlePressOut = () => {
        Animated.spring(pressScale, {
            toValue: 1,
            tension: 220,
            friction: 14,
            useNativeDriver: true,
        }).start();
    };

    const beamSweepX = borderBeamAnim
        ? borderBeamAnim.interpolate({ inputRange: [0, 0.58, 1], outputRange: [-140, width, width] })
        : -140;

    return (
        <Animated.View style={{ transform: [{ scale: pressScale }] }}>
        <TouchableOpacity
            style={styles.heroCardOuter}
            onPress={() => handlePurchaseIntent(pack)}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            activeOpacity={0.92}
            accessibilityLabel={`En Popüler, ${coinAmount} coin, ${product.priceString}`}
        >
                {/* Lightweight Horizontal Border Light Beam Frame */}
                <View style={styles.heroBorderFrame}>
                    {borderBeamAnim && (
                        <Animated.View
                            pointerEvents="none"
                            style={[
                                styles.heroBeamSweeper,
                                { transform: [{ translateX: beamSweepX }, { skewX: '-22deg' }] }
                            ]}
                        >
                            <LinearGradient
                                colors={['transparent', 'rgba(255, 224, 125, 0.5)', '#FFFBE6', 'rgba(255, 212, 81, 0.5)', 'transparent']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={StyleSheet.absoluteFill}
                            />
                        </Animated.View>
                    )}

                    <LinearGradient
                        colors={['#3A1F0B', '#241013', '#42230E']}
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
                                    { transform: [{ translateX: beamSweepX }, { rotate: '22deg' }] }
                                ]}
                            >
                                <LinearGradient
                                    colors={['transparent', 'rgba(255, 232, 150, 0.24)', 'rgba(255, 250, 220, 0.14)', 'transparent']}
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
                                colors={['#F7CE68', '#E09F1F']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={styles.heroCtaBtn}
                            >
                                <Text style={styles.heroCtaPrice}>{product.priceString}</Text>
                                <View style={styles.heroCtaArrow}>
                                    <Ionicons name="chevron-forward" size={13} color="#F7CE68" />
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
            </TouchableOpacity>
        </Animated.View>
    );
});

const lerpByte = (a, b, t) => Math.round(a + (b - a) * t);
const lerpHex = (fromRgb, toRgb, t) =>
    `rgb(${lerpByte(fromRgb[0], toRgb[0], t)}, ${lerpByte(fromRgb[1], toRgb[1], t)}, ${lerpByte(fromRgb[2], toRgb[2], t)})`;

// Gently lifts card brightness & rose-wine warmth step-by-step from smallest pack to largest pack
const getProgressivePackagePalette = (index = 0, totalCount = 9) => {
    const denom = Math.max(1, totalCount - 1);
    const t = Math.min(1, Math.max(0, index / denom));
    const startColor = lerpHex([40, 16, 26], [76, 28, 49], t);   // #28101A -> #4C1C31
    const endColor = lerpHex([27, 10, 18], [52, 18, 34], t);     // #1B0A12 -> #341222
    const borderAlpha = (0.24 + t * 0.24).toFixed(2);
    const accentAlpha = (0.30 + t * 0.34).toFixed(2);
    return {
        colors: [startColor, endColor],
        borderColor: `rgba(255, 136, 168, ${borderAlpha})`,
        topAccentColor: `rgba(255, 150, 180, ${accentAlpha})`,
    };
};

const CoinPackageCard = React.memo(({ pack, index = 0, totalCount = 9, handlePurchaseIntent, isCheapest, baseRate, isFullWidth, borderBeamAnim }) => {
    const product = pack.product;
    const coinAmount = getCoinAmount(pack);
    const realAdvantage = computeAdvantage(coinAmount, product.price, baseRate);
    const isGoldPopular = false;
    const stepPalette = getProgressivePackagePalette(index, totalCount);

    const pressScale = useRef(new Animated.Value(1)).current;
    const handlePressIn = () => {
        Animated.spring(pressScale, {
            toValue: 0.96,
            tension: 260,
            friction: 18,
            useNativeDriver: true,
        }).start();
    };
    const handlePressOut = () => {
        Animated.spring(pressScale, {
            toValue: 1,
            tension: 220,
            friction: 14,
            useNativeDriver: true,
        }).start();
    };

    const beamSweepX = borderBeamAnim
        ? borderBeamAnim.interpolate({ inputRange: [0, 0.58, 1], outputRange: [-140, width, width] })
        : -140;

    const cardColors = isGoldPopular
        ? ['#3A1F0B', '#241013', '#42230E']
        : isCheapest
        ? ['#4D1C33', '#331122']
        : stepPalette.colors;

    const borderColor = isGoldPopular
        ? 'rgba(255, 212, 81, 0.62)'
        : isCheapest
        ? 'rgba(255, 105, 145, 0.58)'
        : stepPalette.borderColor;

    if (isFullWidth) {
        return (
            <Animated.View style={{ transform: [{ scale: pressScale }] }}>
            <TouchableOpacity
                style={styles.cardContainerFull}
                onPress={() => handlePurchaseIntent(pack)}
                onPressIn={handlePressIn}
                onPressOut={handlePressOut}
                activeOpacity={0.92}
                accessibilityLabel={`${coinAmount} coin, ${product.priceString}`}
            >
                    <LinearGradient
                        colors={cardColors}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={[
                            styles.cardFull,
                            { borderColor }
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
                            colors={['#E83E50', '#AD1443']}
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
                </TouchableOpacity>
            </Animated.View>
        );
    }

    return (
        <Animated.View style={[styles.cardContainer, { transform: [{ scale: pressScale }] }]}>
        <TouchableOpacity
            onPress={() => handlePurchaseIntent(pack)}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            activeOpacity={0.92}
            accessibilityLabel={`${coinAmount} coin, ${product.priceString}`}
        >
                <LinearGradient
                    colors={cardColors}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[styles.card, { borderColor }]}
                >
                    {/* Subtle golden light sweep for 700 Coin En Populer card */}
                    {isGoldPopular && borderBeamAnim && (
                        <Animated.View
                            pointerEvents="none"
                            style={[
                                styles.heroSurfaceSheen,
                                { transform: [{ translateX: beamSweepX }, { rotate: '22deg' }] }
                            ]}
                        >
                            <LinearGradient
                                colors={['transparent', 'rgba(255, 224, 125, 0.16)', 'transparent']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={StyleSheet.absoluteFill}
                            />
                        </Animated.View>
                    )}

                    {/* Subtle Top Satin Accent Line */}
                    <LinearGradient
                        colors={
                            isGoldPopular
                                ? ['transparent', 'rgba(255, 212, 81, 0.72)', 'transparent']
                                : ['transparent', stepPalette.topAccentColor, 'transparent']
                        }
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.cardTopAccentLine}
                    />

                    {/* Tiered Coin Visual */}
                    <View style={styles.coinImageContainer}>
                        <CoinStackVisual coinAmount={coinAmount} />
                    </View>

                    {/* Coin Count */}
                    <View style={styles.packageInfo}>
                        <Text style={[styles.coinCount, { color: isGoldPopular ? '#FFD451' : STORE_THEME.colors.textWhite }]}>
                            {coinAmount.toLocaleString('tr-TR')}
                        </Text>
                        <Text style={[styles.coinLabel, isGoldPopular && { color: '#FDE68A', opacity: 0.95 }]}>COIN</Text>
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

                    {/* Sleek Satin Price Pill */}
                    <LinearGradient
                        colors={isGoldPopular ? ['#F7CE68', '#E09F1F'] : ['#E83E50', '#AD1443']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={[
                            styles.priceButton,
                            isGoldPopular ? styles.priceButtonGoldBorder : styles.priceButtonRoseBorder,
                        ]}
                    >
                        <Text style={[styles.priceButtonText, isGoldPopular && { color: '#211004' }]}>
                            {product.priceString}
                        </Text>
                        <Ionicons
                            name="chevron-forward"
                            size={12}
                            color={isGoldPopular ? 'rgba(33, 16, 4, 0.75)' : 'rgba(255, 255, 255, 0.8)'}
                        />
                    </LinearGradient>
                </LinearGradient>

                {isGoldPopular && (
                    <View style={styles.cardTopRibbonWrap} pointerEvents="none">
                        <LinearGradient
                            colors={['#FFE07D', '#F59E0B']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={styles.heroPopularBadge}
                        >
                            <Ionicons name="flame" size={10} color="#1A0A00" />
                            <Text style={styles.heroPopularText}>EN POPÜLER</Text>
                        </LinearGradient>
                    </View>
                )}

                {!isGoldPopular && isCheapest && (
                    <View style={styles.cardTopRibbonWrap} pointerEvents="none">
                        <View style={[styles.ribbon, { backgroundColor: '#FF3D6E' }]}>
                            <Ionicons name="trophy" size={9} color="#FFF" />
                            <Text style={styles.ribbonText}>KRAL PAKET</Text>
                        </View>
                    </View>
                )}
            </TouchableOpacity>
        </Animated.View>
    );
});

/**
 * Smooth count-up balance display isolated in its own memoized component
 * so counting ticks never re-render the rest of ShopScreen.
 */
const AnimatedBalanceNumber = React.memo(({ value, style }) => {
    const target = Math.max(0, Number(value) || 0);
    const [displayVal, setDisplayVal] = useState(0);
    const currentRef = useRef(0);

    useEffect(() => {
        const startVal = currentRef.current;
        if (startVal === target) return;

        let rafId = null;
        let cancelled = false;
        const duration = 1000;

        const task = InteractionManager.runAfterInteractions(() => {
            if (cancelled) return;
            const startTime = Date.now();

            const step = () => {
                if (cancelled) return;
                const elapsed = Date.now() - startTime;
                const progress = Math.min(1, elapsed / duration);
                const eased = 1 - Math.pow(1 - progress, 3);
                const next = Math.round(startVal + (target - startVal) * eased);

                if (next !== currentRef.current) {
                    currentRef.current = next;
                    setDisplayVal(next);
                }

                if (progress < 1) {
                    rafId = requestAnimationFrame(step);
                } else if (currentRef.current !== target) {
                    currentRef.current = target;
                    setDisplayVal(target);
                }
            };

            rafId = requestAnimationFrame(step);
        });

        return () => {
            cancelled = true;
            task.cancel?.();
            if (rafId !== null) cancelAnimationFrame(rafId);
        };
    }, [target]);

    return <Text style={style}>{displayVal.toLocaleString('tr-TR')}</Text>;
});

export default function ShopScreen({ navigation, route }) {
    const { theme, themeMode } = useTheme();
    const { user, initialTab } = route.params || {};
    const [currentUserId, setCurrentUserId] = useState(user?.id);
    const [balance, setBalance] = useState(user?.balance || 0);
    const [offerings, setOfferings] = useState(() => cachedOfferingsMemory || []);
    const [loading, setLoading] = useState(() => !cachedOfferingsMemory);
    const [dealer, setDealer] = useState(() => cachedDealerMemory || null);
    const [minesGameEnabled, setMinesGameEnabled] = useState(false);
    const [alertConfig, setAlertConfig] = useState({ visible: false, title: '', message: '', type: 'info' });

    const handlePurchaseIntent = (pack) => {
        handlePurchase(pack);
    };

    // Load userId from AsyncStorage if missing, deferred after navigation transition
    useEffect(() => {
        const task = InteractionManager.runAfterInteractions(() => {
            if (!currentUserId) {
                AsyncStorage.getItem('user').then(storedUser => {
                    if (storedUser) {
                        const parsed = JSON.parse(storedUser);
                        setCurrentUserId(parsed.id);
                        if (parsed.balance !== undefined) setBalance(parsed.balance);
                        PurchaseService.identifyUser(parsed.id);
                    }
                });
            } else {
                PurchaseService.identifyUser(currentUserId);
            }
        });
        return () => task.cancel?.();
    }, [currentUserId]);

    // Lightweight Hero border light beam animation started after navigation transition settles
    const { isActive, reducedMotion } = useScreenActive();
    const allowBeamAnim = isActive && !reducedMotion;
    const borderBeamAnim = useRef(new Animated.Value(0)).current;
    const balanceBorderSpinAnim = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (!allowBeamAnim) {
            borderBeamAnim.stopAnimation();
            borderBeamAnim.setValue(0);
            balanceBorderSpinAnim.stopAnimation();
            balanceBorderSpinAnim.setValue(0);
            return;
        }

        let beamLoop = null;
        let spinLoop = null;
        const task = InteractionManager.runAfterInteractions(() => {
            beamLoop = Animated.loop(
                Animated.sequence([
                    Animated.timing(borderBeamAnim, {
                        toValue: 1,
                        duration: 2400,
                        easing: Easing.inOut(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.delay(1400),
                ])
            );
            beamLoop.start();

            spinLoop = Animated.loop(
                Animated.timing(balanceBorderSpinAnim, {
                    toValue: 1,
                    duration: 4200,
                    easing: Easing.linear,
                    useNativeDriver: true,
                })
            );
            spinLoop.start();
        });

        return () => {
            task.cancel?.();
            beamLoop?.stop();
            spinLoop?.stop();
        };
    }, [allowBeamAnim, borderBeamAnim, balanceBorderSpinAnim]);

    const balanceBorderRotate = balanceBorderSpinAnim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', '360deg'],
    });

    useFocusEffect(
        React.useCallback(() => {
            if (!currentUserId) return;
            const task = InteractionManager.runAfterInteractions(() => {
                AsyncStorage.getItem('token').then(token => {
                    if (!token) return;
                    axios.get(`${API_URL}/users/${currentUserId}`, {
                        headers: { Authorization: `Bearer ${token}` }
                    })
                        .then(res => {
                            const nextBalance = res.data?.balance;
                            if (nextBalance !== undefined) {
                                setBalance(prev => (prev === nextBalance ? prev : nextBalance));
                                AsyncStorage.getItem('user').then(storedUser => {
                                    if (storedUser) {
                                        const parsed = JSON.parse(storedUser);
                                        if (parsed.balance !== nextBalance) {
                                            parsed.balance = nextBalance;
                                            AsyncStorage.setItem('user', JSON.stringify(parsed));
                                        }
                                    }
                                });
                            }
                        })
                        .catch(err => console.log('[Shop] Balance sync error:', err.message));
                });
            });
            return () => task.cancel?.();
        }, [currentUserId])
    );


    useEffect(() => {
        let mounted = true;
        const task = InteractionManager.runAfterInteractions(async () => {
            if (!cachedOfferingsMemory) setLoading(true);
            try {
                const token = await AsyncStorage.getItem('token');
                const authHeader = token ? { Authorization: `Bearer ${token}` } : {};

                // Fetch backend offerings & RevenueCat offerings in parallel (never wait for /operators)
                const [backendRes, rcRes] = await Promise.allSettled([
                    axios.get(`${API_URL}/offerings`, { headers: authHeader, timeout: 8000 }),
                    PurchaseService.getOfferings(),
                ]);

                const backendPackages = backendRes.status === 'fulfilled' && Array.isArray(backendRes.value?.data)
                    ? backendRes.value.data
                    : [];
                const availablePackages = rcRes.status === 'fulfilled' && Array.isArray(rcRes.value)
                    ? rcRes.value
                    : [];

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

                cachedOfferingsMemory = mergedList;
                if (mounted) {
                    setOfferings(mergedList);
                    setLoading(false);
                }

                // Fetch Dealer Profile & Gem Game status in background without blocking package display
                findActiveCoinDealer(authHeader)
                    .then(coinDealer => {
                        if (coinDealer) {
                            cachedDealerMemory = coinDealer;
                            if (mounted) setDealer(coinDealer);
                        }
                    })
                    .catch(() => {});

                if (MINES_GAME_ENABLED) {
                    axios.get(`${API_URL}/games/mines/config`, { timeout: 5000 })
                        .then(cfgRes => {
                            if (mounted && typeof cfgRes.data?.enabled === 'boolean') {
                                setMinesGameEnabled(cfgRes.data.enabled);
                            }
                        })
                        .catch(() => {});
                }
            } catch (err) {
                console.error('[Shop] Fetch error:', err);
                if (mounted) setLoading(false);
            }
        });
        return () => {
            mounted = false;
            task.cancel?.();
        };
    }, []);

    const openingDealerRef = useRef(false);

    const openDealerChat = async (targetDealer) => {
        const storeUser = useAppStore.getState().user;
        let resolvedUser = storeUser || (currentUserId ? { id: currentUserId } : null);
        if (!resolvedUser) {
            try {
                const raw = await AsyncStorage.getItem('user');
                if (raw) resolvedUser = JSON.parse(raw);
            } catch (_) {}
        }
        navigation.navigate('Chat', {
            operatorId: targetDealer.id,
            name: targetDealer.name || targetDealer.display_name || targetDealer.username || 'FS Coin Bayi',
            job: targetDealer.job || 'Coin Bayisi',
            avatar_url: targetDealer.avatar_url,
            is_online: targetDealer.is_online,
            vip_level: targetDealer.vip_level || 0,
            gender: targetDealer.gender || 'coin_bayisi',
            user: resolvedUser || { id: currentUserId },
        });
    };

    const handleDealerPress = async () => {
        if (openingDealerRef.current) return;
        const knownDealer = dealer || cachedDealerMemory;
        if (knownDealer) {
            await openDealerChat(knownDealer);
            return;
        }
        openingDealerRef.current = true;
        try {
            const token = await AsyncStorage.getItem('token');
            const authHeader = token ? { Authorization: `Bearer ${token}` } : {};
            const fetchedDealer = await findActiveCoinDealer(authHeader);
            if (fetchedDealer) {
                cachedDealerMemory = fetchedDealer;
                setDealer(fetchedDealer);
                await openDealerChat(fetchedDealer);
                return;
            }
        } catch (_) {} finally {
            openingDealerRef.current = false;
        }
        setAlertConfig({
            visible: true,
            title: 'Coin Bayisi',
            message: 'Şu an aktif coin bayisi bulunamadı. Paket satın almak için uygulama içi coin paketlerini kullanabilirsiniz.',
            type: 'info'
        });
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
        <View style={[styles.container, { backgroundColor: '#1C0B13' }]}>
            <StatusBar barStyle={themeMode === 'dark' ? "light-content" : "dark-content"} />
            {/* Seamless Full-Screen Fiora Velvet Wine Gradient */}
            <LinearGradient
                colors={themeMode === 'dark'
                    ? ['#3A1527', '#260F1B', '#1C0B13', '#301221']
                    : ['#fdf2f8', '#fae8ff', '#f3e8ff']}
                locations={themeMode === 'dark' ? [0, 0.32, 0.68, 1] : undefined}
                style={StyleSheet.absoluteFill}
                start={{ x: 0.15, y: 0 }}
                end={{ x: 0.85, y: 1 }}
            />
            {/* Seamless Top & Bottom Silk Glow Overlay (Full-screen to prevent any box seam) */}
            {themeMode === 'dark' && (
                <LinearGradient
                    colors={[
                        'rgba(232, 62, 80, 0.16)',
                        'rgba(255, 176, 32, 0.04)',
                        'transparent',
                        'rgba(181, 18, 62, 0.14)',
                    ]}
                    locations={[0, 0.22, 0.58, 1]}
                    start={{ x: 0.5, y: 0 }}
                    end={{ x: 0.5, y: 1 }}
                    style={StyleSheet.absoluteFill}
                    pointerEvents="none"
                />
            )}

            <SafeAreaView style={styles.safeArea}>
                <View style={styles.header}>
                    <TouchableOpacity
                        onPress={() => navigation.goBack()}
                        style={[
                            styles.backBtn,
                            {
                                backgroundColor: themeMode === 'dark' ? 'rgba(255, 255, 255, 0.08)' : theme.colors.glass,
                                borderWidth: 1,
                                borderColor: themeMode === 'dark' ? 'rgba(255, 184, 204, 0.18)' : 'transparent',
                            }
                        ]}
                    >
                        <Ionicons name="chevron-back" size={22} color={theme.colors.text} />
                    </TouchableOpacity>
                    <Text style={[styles.headerTitle, { color: theme.colors.text }]}>Coin Mağazası</Text>
                    <View style={{ width: 44 }} />
                </View>

                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
                    {/* Balance Card */}
                    <View style={styles.balanceFrameOuter}>
                        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.balanceBorderSpinnerHost]}>
                            <Animated.View
                                style={{
                                    width: width * 1.4,
                                    height: width * 1.4,
                                    transform: allowBeamAnim ? [{ rotate: balanceBorderRotate }] : undefined,
                                }}
                            >
                                <LinearGradient
                                    colors={['#FFFBEF', '#FFE169', '#D97706', '#FDE047', '#FFFBEF']}
                                    locations={[0, 0.25, 0.5, 0.78, 1]}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 1 }}
                                    style={StyleSheet.absoluteFill}
                                />
                            </Animated.View>
                        </View>
                        <LinearGradient
                            colors={['#3D1E11', '#271018', '#1D0B13']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={styles.balanceCard}
                        >
                            <View style={styles.balanceInfo}>
                                <Text style={styles.balanceLabel}>Mevcut Bakiye</Text>
                                <View style={styles.balanceValueRow}>
                                    <AnimatedBalanceNumber
                                        value={balance}
                                        style={[styles.balanceValue, { color: '#FFE35C' }]}
                                    />
                                    <LinearGradient
                                        colors={['rgba(255, 216, 56, 0.22)', 'rgba(255, 196, 36, 0.10)']}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 1 }}
                                        style={styles.balanceCoinBadge}
                                    >
                                        <Text style={styles.balanceCoinBadgeText}>COIN</Text>
                                    </LinearGradient>
                                </View>
                            </View>

                            <LinearGradient
                                colors={['rgba(255, 216, 56, 0.18)', 'rgba(255, 185, 28, 0.08)']}
                                style={styles.balanceMedallionOuter}
                            >
                                <Image
                                    source={COIN_IMAGE}
                                    fadeDuration={0}
                                    style={styles.balanceCoinLogo}
                                    resizeMode="contain"
                                />
                            </LinearGradient>
                        </LinearGradient>
                    </View>

                    {/* Dealer Promotion */}
                    <TouchableOpacity
                        onPress={handleDealerPress}
                        style={styles.dealerPromoContainer}
                        activeOpacity={0.8}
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
                    </TouchableOpacity>

                    {MINES_GAME_ENABLED && minesGameEnabled && (
                        <TouchableOpacity
                            onPress={() => navigation.navigate('MinesGame', { user: useAppStore.getState().user || { id: currentUserId, balance } })}
                            style={[styles.dealerPromoContainer, { marginTop: 10 }]}
                            activeOpacity={0.84}
                        >
                            <View style={[styles.dealerPromo, { backgroundColor: 'rgba(16, 185, 129, 0.08)', borderColor: 'rgba(52, 211, 153, 0.30)', borderWidth: 1 }]}>
                                <View style={[styles.dealerPromoIcon, { backgroundColor: 'rgba(16, 185, 129, 0.16)' }]}>
                                    <Ionicons name="diamond" size={20} color="#34D399" />
                                </View>
                                <View style={styles.dealerPromoInfo}>
                                    <Text style={[styles.dealerPromoTitle, { color: '#6EE7B7' }]}>Mayın Tarlası Oyunu</Text>
                                    <Text style={[styles.dealerPromoDesc, { color: STORE_THEME.colors.textMuted }]}>Elmasları bul, çarpanını katla, istediğin an bozdur!</Text>
                                </View>
                                <Ionicons name="chevron-forward" size={18} color="#34D399" />
                            </View>
                        </TouchableOpacity>
                    )}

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
                                        totalCount={activeOfferings.length}
                                        handlePurchaseIntent={handlePurchaseIntent}
                                        isCheapest={pack.product.identifier === cheapestPackId}
                                        baseRate={dynamicBaseRate}
                                        borderBeamAnim={allowBeamAnim ? borderBeamAnim : null}
                                    />
                                ))}
                            </View>

                            {/* Featured Hero Card placed below 400 & 700 */}
                            {popularPack && (
                                <HeroPackageCard
                                    pack={popularPack}
                                    handlePurchaseIntent={handlePurchaseIntent}
                                    baseRate={dynamicBaseRate}
                                    borderBeamAnim={allowBeamAnim ? borderBeamAnim : null}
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
                                            totalCount={activeOfferings.length}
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
    balanceFrameOuter: {
        position: 'relative',
        borderRadius: 20,
        padding: 1.8,
        marginBottom: 14,
        backgroundColor: 'rgba(255, 224, 96, 0.78)',
        overflow: 'hidden',
        shadowColor: '#FDE047',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.18,
        shadowRadius: 10,
        elevation: 5,
    },
    balanceBorderSpinnerHost: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    balanceCard: {
        zIndex: 2,
        minHeight: 102,
        borderRadius: 18.2,
        paddingHorizontal: 20,
        paddingVertical: 15,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        overflow: 'hidden',
    },
    balanceInfo: {
        zIndex: 2,
        flex: 1,
    },
    balanceLabel: {
        color: 'rgba(255, 232, 160, 0.9)',
        fontSize: 13,
        fontWeight: '600',
        marginBottom: 4,
    },
    balanceValueRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    balanceValue: {
        fontSize: 36,
        lineHeight: 40,
        fontWeight: '900',
        fontVariant: ['tabular-nums'],
        letterSpacing: -0.5,
        includeFontPadding: false,
    },
    balanceCoinBadge: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: 'rgba(255, 220, 64, 0.55)',
        marginTop: 2,
    },
    balanceCoinBadgeText: {
        color: '#FFE670',
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 1,
    },
    shimmerLayer: {
        position: 'absolute',
        top: -150,
        left: -150,
        height: 500,
        width: 140,
        zIndex: 1,
    },
    balanceMedallionOuter: {
        width: 60,
        height: 60,
        borderRadius: 30,
        borderWidth: 1.5,
        borderColor: 'rgba(255, 220, 64, 0.52)',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2,
    },
    balanceCoinLogo: {
        width: 46,
        height: 46,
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
    heroBeamSweeper: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        width: 110,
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
        paddingLeft: 12,
        paddingRight: 8,
        paddingVertical: 8,
        borderRadius: 99,
        borderWidth: 1,
        borderColor: 'rgba(255, 240, 190, 0.45)',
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
        paddingTop: 12,
        paddingBottom: 9,
        paddingHorizontal: 8,
        borderRadius: 15,
        borderWidth: 1,
        minHeight: 124,
        justifyContent: 'space-between',
        overflow: 'hidden',
    },
    cardTopAccentLine: {
        position: 'absolute',
        top: 0,
        left: 16,
        right: 16,
        height: 1.5,
    },
    cardTopRibbonWrap: {
        position: 'absolute',
        top: -8,
        left: 10,
        zIndex: 10,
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
        borderWidth: 1,
        borderColor: 'rgba(255, 165, 190, 0.36)',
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
        flexDirection: 'row',
        paddingVertical: 7,
        paddingHorizontal: 10,
        borderRadius: 11,
        width: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        marginTop: 3,
        borderWidth: 1,
    },
    priceButtonRoseBorder: {
        borderColor: 'rgba(255, 165, 190, 0.34)',
    },
    priceButtonGoldBorder: {
        borderColor: 'rgba(255, 240, 185, 0.48)',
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
