import React, { useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, Animated, Easing, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const TIER_PALETTES = {
    spark: {
        icon: 'flame',
        iconColor: '#fb7185',
        innerColor: '#fde047',
        glowColor: 'rgba(244, 63, 94, 0.30)',
        textColor: '#fecdd3',
    },
    fire: {
        icon: 'flame',
        iconColor: '#f97316',
        innerColor: '#fef08a',
        glowColor: 'rgba(249, 115, 22, 0.36)',
        textColor: '#fed7aa',
    },
    gold: {
        icon: 'flame',
        iconColor: '#fbbf24',
        innerColor: '#fffbeb',
        glowColor: 'rgba(251, 191, 36, 0.38)',
        textColor: '#fde68a',
    },
    diamond: {
        icon: 'diamond',
        iconColor: '#38bdf8',
        innerColor: '#e0f2fe',
        glowColor: 'rgba(56, 189, 248, 0.38)',
        textColor: '#bae6fd',
    },
};

export default function StreakFlameBadge({ streak = 0, tier = null, atRisk = false, onPress }) {
    const count = Number(streak || 0);
    const swayAnim = useRef(new Animated.Value(0)).current;
    const glowAnim = useRef(new Animated.Value(0.32)).current;

    useEffect(() => {
        if (count < 1) return undefined;
        const loop = Animated.loop(
            Animated.sequence([
                Animated.parallel([
                    Animated.timing(swayAnim, {
                        toValue: 1,
                        duration: 750,
                        easing: Easing.inOut(Easing.sin),
                        useNativeDriver: true,
                    }),
                    Animated.timing(glowAnim, {
                        toValue: 0.62,
                        duration: 750,
                        useNativeDriver: true,
                    }),
                ]),
                Animated.parallel([
                    Animated.timing(swayAnim, {
                        toValue: -1,
                        duration: 750,
                        easing: Easing.inOut(Easing.sin),
                        useNativeDriver: true,
                    }),
                    Animated.timing(glowAnim, {
                        toValue: 0.25,
                        duration: 750,
                        useNativeDriver: true,
                    }),
                ]),
                Animated.timing(swayAnim, {
                    toValue: 0,
                    duration: 500,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
            ])
        );
        loop.start();
        return () => loop.stop();
    }, [count, swayAnim, glowAnim]);

    if (count < 1) {
        return <View style={styles.container} />;
    }

    const resolvedTier = tier || (
        count >= 14 ? 'diamond'
        : count >= 7 ? 'gold'
        : count >= 3 ? 'fire'
        : 'spark'
    );
    const palette = TIER_PALETTES[resolvedTier] || TIER_PALETTES.spark;

    const rotate = swayAnim.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: ['-6deg', '0deg', '6deg'],
    });
    const scale = swayAnim.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: [1.02, 0.96, 1.08],
    });

    return (
        <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.78}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            style={styles.container}
        >
            <View style={styles.iconSlot}>
                <Animated.View
                    pointerEvents="none"
                    style={[
                        styles.halo,
                        {
                            backgroundColor: palette.glowColor,
                            opacity: glowAnim,
                        },
                    ]}
                />
                <Animated.View style={[styles.iconWrap, { transform: [{ rotate }, { scale }] }]}>
                    <Ionicons name={palette.icon} size={20} color={palette.iconColor} />
                    {resolvedTier !== 'diamond' && (
                        <Ionicons
                            name="flame"
                            size={10}
                            color={palette.innerColor}
                            style={styles.innerFlame}
                        />
                    )}
                    {atRisk && <View style={styles.riskDot} />}
                </Animated.View>
            </View>
            <Text style={[styles.labelText, { color: palette.textColor }]} numberOfLines={1}>
                {count} Gün
            </Text>
        </TouchableOpacity>
    );
}

const styles = StyleSheet.create({
    container: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 46,
    },
    iconSlot: {
        width: 34,
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
    },
    halo: {
        position: 'absolute',
        width: 22,
        height: 22,
        borderRadius: 11,
    },
    iconWrap: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    innerFlame: {
        position: 'absolute',
        bottom: 2.5,
    },
    riskDot: {
        position: 'absolute',
        top: 0,
        right: -3,
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: '#fbbf24',
        borderWidth: 1,
        borderColor: '#0f172a',
    },
    labelText: {
        fontSize: 9.5,
        fontWeight: '900',
        fontVariant: ['tabular-nums'],
        letterSpacing: 0.1,
        marginTop: -2,
        textShadowColor: 'rgba(0, 0, 0, 0.6)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
    },
});

