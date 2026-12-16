import React, { useEffect, useMemo } from 'react';
import { View, Image, StyleSheet, Animated, Dimensions, Easing, Platform } from 'react-native';
import { DARK_THEME } from '../../theme';
import { STORE_THEME } from '../../constants/storeTheme';

const { width, height } = Dimensions.get('window');
const COIN_IMAGE = require('../../../assets/gold_coin_3f.png');

const COIN_COUNT = 8;
const CONFETTI_COUNT = 12; // 8 coins + 12 ribbons = 20 max pieces
const PIECE_COLORS = [
    STORE_THEME.colors.accentGold,
    DARK_THEME.colors.success,
    '#D946EF',
    '#8B5CF6',
    '#22D3EE',
];

const FlyingCoin = ({ cfg }) => {
    const anim = useMemo(() => new Animated.Value(0), []);

    useEffect(() => {
        const running = Animated.timing(anim, {
            toValue: 1,
            duration: cfg.duration,
            delay: cfg.delay,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
        });
        running.start();
        return () => running.stop();
    }, [anim, cfg.duration, cfg.delay]);

    const targetY = Platform.OS === 'ios' ? 62 : 44;
    const targetX = width - 86;

    const translateY = anim.interpolate({
        inputRange: [0, 0.35, 1],
        outputRange: [height * 0.64, height * cfg.arcPeak, targetY],
    });
    const translateX = anim.interpolate({
        inputRange: [0, 0.42, 1],
        outputRange: [width * 0.5 + cfg.startSpreadX, width * 0.52 + cfg.midSpreadX, targetX],
    });
    const scale = anim.interpolate({
        inputRange: [0, 0.22, 0.85, 1],
        outputRange: [0.4, 1.12, 0.85, 0.42],
    });
    const rotate = anim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', `${cfg.spin}deg`],
    });
    const opacity = anim.interpolate({
        inputRange: [0, 0.1, 0.86, 1],
        outputRange: [0, 1, 1, 0],
    });

    return (
        <Animated.View
            style={[
                styles.coinWrap,
                {
                    opacity,
                    transform: [{ translateX }, { translateY }, { scale }, { rotate }],
                },
            ]}
        >
            <Image source={COIN_IMAGE} fadeDuration={0} style={styles.coinImg} resizeMode="contain" />
        </Animated.View>
    );
};

const ConfettiBit = ({ cfg }) => {
    const anim = useMemo(() => new Animated.Value(0), []);

    useEffect(() => {
        const running = Animated.timing(anim, {
            toValue: 1,
            duration: cfg.duration,
            delay: cfg.delay,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
        });
        running.start();
        return () => running.stop();
    }, [anim, cfg.duration, cfg.delay]);

    const translateY = anim.interpolate({
        inputRange: [0, 1],
        outputRange: [height * 0.36, height * 0.72],
    });
    const translateX = anim.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [cfg.startX, cfg.startX + cfg.sway, cfg.startX + cfg.sway * 1.4],
    });
    const rotate = anim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', `${cfg.spin}deg`],
    });
    const opacity = anim.interpolate({
        inputRange: [0, 0.15, 0.75, 1],
        outputRange: [0, 1, 1, 0],
    });

    return (
        <Animated.View
            style={[
                styles.piece,
                {
                    width: cfg.size,
                    height: cfg.size * 0.65,
                    backgroundColor: cfg.color,
                    opacity,
                    transform: [{ translateX }, { translateY }, { rotate }],
                },
            ]}
        />
    );
};

/**
 * Satisfying one-shot cashout celebration: gold coins curving up toward the top-right
 * wallet alongside an expanding gold halo and 12 lightweight confetti strips.
 */
const MinesConfetti = React.memo(({ visible, allowMotion, onFinish }) => {
    const haloAnim = useMemo(() => new Animated.Value(0), []);

    const coins = useMemo(() => (
        Array.from({ length: COIN_COUNT }, (_, idx) => ({
            id: idx,
            startSpreadX: (idx - 3.5) * 18,
            midSpreadX: (idx % 2 === 0 ? -1 : 1) * (24 + (idx % 4) * 16),
            arcPeak: 0.24 + (idx % 3) * 0.05,
            spin: (idx % 2 === 0 ? 1 : -1) * (180 + idx * 35),
            duration: 920 + idx * 55,
            delay: idx * 45,
        }))
    ), []);

    const pieces = useMemo(() => (
        Array.from({ length: CONFETTI_COUNT }, (_, idx) => ({
            id: idx,
            startX: width * 0.14 + (idx / (CONFETTI_COUNT - 1)) * width * 0.72,
            color: PIECE_COLORS[idx % PIECE_COLORS.length],
            size: 7 + (idx % 3) * 2,
            sway: (idx % 2 === 0 ? 1 : -1) * (18 + (idx % 4) * 10),
            spin: 240 + (idx % 5) * 65,
            duration: 1050 + (idx % 4) * 140,
            delay: (idx % 4) * 50,
        }))
    ), []);

    useEffect(() => {
        if (!visible || !allowMotion) return undefined;
        haloAnim.setValue(0);
        const haloRunning = Animated.timing(haloAnim, {
            toValue: 1,
            duration: 650,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
        });
        haloRunning.start();

        const timer = setTimeout(() => {
            onFinish?.();
        }, 1650);

        return () => {
            haloRunning.stop();
            clearTimeout(timer);
        };
    }, [visible, allowMotion, haloAnim, onFinish]);

    if (!visible || !allowMotion) return null;

    const haloScale = haloAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.35, 2.2],
    });
    const haloOpacity = haloAnim.interpolate({
        inputRange: [0, 0.25, 1],
        outputRange: [0.85, 0.5, 0],
    });

    return (
        <View style={styles.container} pointerEvents="none">
            <Animated.View
                style={[
                    styles.haloRing,
                    {
                        opacity: haloOpacity,
                        transform: [{ scale: haloScale }],
                    },
                ]}
            />
            {pieces.map((p) => (
                <ConfettiBit key={`r-${p.id}`} cfg={p} />
            ))}
            {coins.map((c) => (
                <FlyingCoin key={`c-${c.id}`} cfg={c} />
            ))}
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 95,
        overflow: 'hidden',
    },
    haloRing: {
        position: 'absolute',
        top: height * 0.42 - 60,
        left: width * 0.5 - 60,
        width: 120,
        height: 120,
        borderRadius: 60,
        borderWidth: 3,
        borderColor: STORE_THEME.colors.accentGold,
        backgroundColor: 'rgba(255, 197, 61, 0.14)',
    },
    coinWrap: {
        position: 'absolute',
        top: 0,
        left: -13,
        width: 26,
        height: 26,
        shadowColor: STORE_THEME.colors.accentGold,
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.7,
        shadowRadius: 6,
    },
    coinImg: {
        width: 26,
        height: 26,
    },
    piece: {
        position: 'absolute',
        top: 0,
        borderRadius: 2,
    },
});

export default MinesConfetti;
