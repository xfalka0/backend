import React, { useCallback, useEffect, useRef } from 'react';
import { View, Image, Pressable, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
    Easing,
    cancelAnimation,
    interpolate,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { DARK_THEME } from '../../theme';

const MINE_IMAGE = require('../../../assets/mine.png');

const DIAMOND_GRADIENT = ['rgba(168, 85, 247, 0.30)', 'rgba(34, 211, 238, 0.26)'];
const EXPLODED_GRADIENT = ['rgba(244, 63, 94, 0.42)', 'rgba(136, 19, 55, 0.48)'];

/**
 * Fast, memoized 5x5 Mines tile.
 * Uses lightweight solid Views for covered & ghost tiles so mass-reveal on bust
 * renders with zero GPU shader spikes, reserving LinearGradient + flip for revealed tiles.
 */
const MinesTile = React.memo(({
    index,
    size,
    stateKind, // 'covered' | 'diamond' | 'exploded' | 'ghost_diamond' | 'ghost_mine'
    canTap,
    isActiveRound,
    allowMotion,
    onSelect,
}) => {
    const isCovered = stateKind === 'covered';
    const isInteractiveRevealKind = stateKind === 'diamond' || stateKind === 'exploded';
    const prevStateRef = useRef(stateKind);

    const pressScale = useSharedValue(1);
    const flipProgress = useSharedValue(isCovered ? 0 : 1);

    const handlePress = useCallback(() => {
        onSelect?.(index);
    }, [onSelect, index]);

    useEffect(() => {
        const prev = prevStateRef.current;
        prevStateRef.current = stateKind;

        const isInteractiveReveal = prev === 'covered' && isInteractiveRevealKind;

        if (isCovered) {
            cancelAnimation(flipProgress);
            flipProgress.value = 0;
            return;
        }

        if (allowMotion && isInteractiveReveal) {
            flipProgress.value = withTiming(1, {
                duration: 240,
                easing: Easing.out(Easing.cubic),
            });
        } else {
            cancelAnimation(flipProgress);
            flipProgress.value = 1;
        }
    }, [stateKind, isCovered, isInteractiveRevealKind, allowMotion, flipProgress]);

    useEffect(() => {
        return () => {
            cancelAnimation(pressScale);
            cancelAnimation(flipProgress);
        };
    }, [pressScale, flipProgress]);

    const handlePressIn = () => {
        if (!canTap) return;
        pressScale.value = allowMotion ? withTiming(0.95, { duration: 50 }) : 0.95;
    };

    const handlePressOut = () => {
        if (pressScale.value === 1) return;
        pressScale.value = allowMotion ? withTiming(1, { duration: 80 }) : 1;
    };

    const wrapperStyle = useAnimatedStyle(() => ({
        transform: [{ scale: pressScale.value }],
    }));

    const frontFaceStyle = useAnimatedStyle(() => {
        const rotateY = interpolate(flipProgress.value, [0, 1], [0, 180]);
        return {
            opacity: flipProgress.value < 0.5 ? 1 : 0,
            transform: [{ perspective: 700 }, { rotateY: `${rotateY}deg` }],
        };
    });

    const backFaceStyle = useAnimatedStyle(() => {
        const rotateY = interpolate(flipProgress.value, [0, 1], [180, 360]);
        return {
            opacity: flipProgress.value >= 0.5 ? 1 : 0,
            transform: [{ perspective: 700 }, { rotateY: `${rotateY}deg` }],
        };
    });

    const iconSize = Math.floor(size * 0.44);

    const coveredContent = (
        <View style={[styles.tileBevel, isActiveRound && styles.tileBevelActive]}>
            <View style={styles.topGloss} />
            <View style={[styles.pipDiamond, isActiveRound && styles.pipDiamondActive]} />
        </View>
    );

    const revealedContent = (() => {
        if (stateKind === 'diamond') {
            return (
                <LinearGradient
                    colors={DIAMOND_GRADIENT}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[styles.tileRevealed, styles.diamondCard]}
                >
                    <Ionicons name="diamond" size={iconSize} color="#67E8F9" />
                </LinearGradient>
            );
        }
        if (stateKind === 'exploded') {
            return (
                <LinearGradient
                    colors={EXPLODED_GRADIENT}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[styles.tileRevealed, styles.explodedCard]}
                >
                    <View style={styles.mineHalo}>
                        <Image
                            source={MINE_IMAGE}
                            fadeDuration={0}
                            style={{ width: iconSize + 6, height: iconSize + 6 }}
                            resizeMode="contain"
                        />
                    </View>
                </LinearGradient>
            );
        }
        if (stateKind === 'ghost_mine') {
            return (
                <View style={[styles.tileGhost, styles.ghostMineCard]}>
                    <View style={styles.ghostMineHalo}>
                        <Image
                            source={MINE_IMAGE}
                            fadeDuration={0}
                            style={{ width: iconSize, height: iconSize, opacity: 0.8 }}
                            resizeMode="contain"
                        />
                    </View>
                </View>
            );
        }
        return (
            <View style={[styles.tileGhost, styles.ghostDiamondCard]}>
                <Ionicons
                    name="diamond-outline"
                    size={Math.floor(size * 0.34)}
                    color="rgba(103, 232, 249, 0.42)"
                />
            </View>
        );
    })();

    // Use dual-face flip only during interactive diamond/mine reveal when motion is enabled
    const useFlipWrapper = allowMotion && (isCovered || isInteractiveRevealKind);

    return (
        <Pressable
            disabled={!canTap}
            onPress={handlePress}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            style={{ width: size, height: size }}
        >
            {isCovered ? (
                <Animated.View style={[styles.tileHost, wrapperStyle]}>
                    {useFlipWrapper ? (
                        <Animated.View style={[styles.faceAbsolute, frontFaceStyle]}>
                            {coveredContent}
                        </Animated.View>
                    ) : (
                        coveredContent
                    )}
                </Animated.View>
            ) : useFlipWrapper ? (
                <View style={styles.tileHost}>
                    <Animated.View style={[styles.faceAbsolute, frontFaceStyle]}>
                        {coveredContent}
                    </Animated.View>
                    <Animated.View style={[styles.faceAbsolute, backFaceStyle]}>
                        {revealedContent}
                    </Animated.View>
                </View>
            ) : (
                revealedContent
            )}
        </Pressable>
    );
});

const styles = StyleSheet.create({
    tileHost: {
        flex: 1,
        position: 'relative',
    },
    faceAbsolute: {
        ...StyleSheet.absoluteFillObject,
    },
    tileBevel: {
        flex: 1,
        borderRadius: 12,
        backgroundColor: '#251741',
        borderWidth: 1,
        borderColor: 'rgba(196, 181, 253, 0.14)',
        borderTopWidth: 1.5,
        borderTopColor: 'rgba(233, 213, 255, 0.24)',
        borderBottomWidth: 3.5,
        borderBottomColor: 'rgba(7, 4, 16, 0.88)',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    tileBevelActive: {
        borderColor: 'rgba(255, 197, 61, 0.24)',
    },
    topGloss: {
        position: 'absolute',
        top: 0,
        left: 7,
        right: 7,
        height: 1,
        backgroundColor: 'rgba(233, 213, 255, 0.18)',
    },
    pipDiamond: {
        width: 6,
        height: 6,
        borderRadius: 1.5,
        transform: [{ rotate: '45deg' }],
        backgroundColor: 'rgba(216, 180, 254, 0.18)',
    },
    pipDiamondActive: {
        backgroundColor: 'rgba(255, 197, 61, 0.36)',
    },
    tileRevealed: {
        flex: 1,
        borderRadius: 12,
        borderWidth: 1,
        borderTopWidth: 1.2,
        borderBottomWidth: 2.5,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    diamondCard: {
        borderColor: 'rgba(103, 232, 249, 0.55)',
        borderTopColor: 'rgba(244, 114, 182, 0.55)',
        borderBottomColor: 'rgba(14, 116, 144, 0.85)',
    },
    explodedCard: {
        borderColor: 'rgba(244, 63, 94, 0.78)',
        borderTopColor: 'rgba(255, 184, 204, 0.4)',
        borderBottomColor: DARK_THEME.colors.secondary,
    },
    tileGhost: {
        flex: 1,
        borderRadius: 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: 0.68,
    },
    ghostMineCard: {
        backgroundColor: 'rgba(54, 18, 44, 0.78)',
        borderColor: 'rgba(244, 63, 94, 0.22)',
    },
    ghostDiamondCard: {
        backgroundColor: 'rgba(22, 16, 44, 0.72)',
        borderColor: 'rgba(103, 232, 249, 0.16)',
    },
    mineHalo: {
        width: '78%',
        height: '78%',
        borderRadius: 99,
        backgroundColor: 'rgba(255, 255, 255, 0.10)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    ghostMineHalo: {
        width: '72%',
        height: '72%',
        borderRadius: 99,
        backgroundColor: 'rgba(255, 255, 255, 0.07)',
        alignItems: 'center',
        justifyContent: 'center',
    },
});

export default MinesTile;
