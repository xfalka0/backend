import React, { useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, Animated, Easing, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const LEVEL_STYLES = {
    1: {
        heartColor: '#ff4d8d',
        glowColor: 'rgba(255, 77, 141, 0.32)',
        textColor: '#fbcfe8',
        shadowColor: '#ff4d8d',
    },
    2: {
        heartColor: '#ec4899',
        glowColor: 'rgba(236, 72, 153, 0.36)',
        textColor: '#f9a8d4',
        shadowColor: '#ec4899',
    },
    3: {
        heartColor: '#c084fc',
        glowColor: 'rgba(192, 132, 252, 0.38)',
        textColor: '#e9d5ff',
        shadowColor: '#a855f7',
    },
    4: {
        heartColor: '#fbbf24',
        glowColor: 'rgba(251, 191, 36, 0.4)',
        textColor: '#fde68a',
        shadowColor: '#f59e0b',
    },
};

export default function IntimacyHeartBadge({ level = 1, score = 0, onPress }) {
    const safeLevel = Math.min(4, Math.max(1, Number(level || 1)));
    const palette = LEVEL_STYLES[safeLevel] || LEVEL_STYLES[1];
    const formattedScore = Number(score || 0).toFixed(2);

    const heartScale = useRef(new Animated.Value(1)).current;
    const haloScale = useRef(new Animated.Value(0.9)).current;
    const haloOpacity = useRef(new Animated.Value(0.35)).current;
    const prevScoreRef = useRef(score);

    useEffect(() => {
        const beatLoop = Animated.loop(
            Animated.sequence([
                // Lub
                Animated.parallel([
                    Animated.timing(heartScale, {
                        toValue: 1.18,
                        duration: 180,
                        easing: Easing.out(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.timing(haloScale, {
                        toValue: 1.35,
                        duration: 240,
                        easing: Easing.out(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.timing(haloOpacity, {
                        toValue: 0.65,
                        duration: 180,
                        useNativeDriver: true,
                    }),
                ]),
                Animated.timing(heartScale, {
                    toValue: 1.02,
                    duration: 130,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
                // Dub
                Animated.parallel([
                    Animated.timing(heartScale, {
                        toValue: 1.13,
                        duration: 160,
                        easing: Easing.out(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.timing(haloScale, {
                        toValue: 1.45,
                        duration: 260,
                        easing: Easing.out(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.timing(haloOpacity, {
                        toValue: 0.12,
                        duration: 320,
                        useNativeDriver: true,
                    }),
                ]),
                // Rest
                Animated.parallel([
                    Animated.timing(heartScale, {
                        toValue: 1,
                        duration: 220,
                        easing: Easing.inOut(Easing.ease),
                        useNativeDriver: true,
                    }),
                    Animated.timing(haloScale, {
                        toValue: 0.9,
                        duration: 220,
                        useNativeDriver: true,
                    }),
                    Animated.timing(haloOpacity, {
                        toValue: 0.3,
                        duration: 220,
                        useNativeDriver: true,
                    }),
                ]),
                Animated.delay(950),
            ])
        );

        beatLoop.start();
        return () => beatLoop.stop();
    }, [heartScale, haloScale, haloOpacity]);

    // Extra celebratory pop when score increases
    useEffect(() => {
        if (Number(score || 0) > Number(prevScoreRef.current || 0)) {
            Animated.sequence([
                Animated.timing(heartScale, { toValue: 1.32, duration: 150, useNativeDriver: true }),
                Animated.spring(heartScale, { toValue: 1, friction: 4, useNativeDriver: true }),
            ]).start();
        }
        prevScoreRef.current = score;
    }, [score, heartScale]);

    return (
        <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.78}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            style={styles.container}
        >
            <View style={styles.heartSlot}>
                <Animated.View
                    pointerEvents="none"
                    style={[
                        styles.halo,
                        {
                            backgroundColor: palette.glowColor,
                            opacity: haloOpacity,
                            transform: [{ scale: haloScale }],
                        },
                    ]}
                />
                <Animated.View style={[styles.heartWrap, { transform: [{ scale: heartScale }] }]}>
                    <Ionicons
                        name="heart"
                        size={20}
                        color={palette.heartColor}
                    />
                    <View style={styles.shineDot} />
                    {safeLevel >= 3 && (
                        <Ionicons
                            name="sparkles"
                            size={8}
                            color="#fef08a"
                            style={styles.sparkleBadge}
                        />
                    )}
                </Animated.View>
            </View>
            <Text style={[styles.scoreText, { color: palette.textColor }]} numberOfLines={1}>
                {formattedScore}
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
    heartSlot: {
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
    heartWrap: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    shineDot: {
        position: 'absolute',
        top: 4.5,
        left: 4.5,
        width: 3.5,
        height: 3.5,
        borderRadius: 2,
        backgroundColor: 'rgba(255, 255, 255, 0.78)',
    },
    sparkleBadge: {
        position: 'absolute',
        top: -2,
        right: -4,
    },
    scoreText: {
        fontSize: 9.5,
        fontWeight: '900',
        fontVariant: ['tabular-nums'],
        letterSpacing: 0.2,
        marginTop: -2,
        textShadowColor: 'rgba(0, 0, 0, 0.6)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
    },
});
