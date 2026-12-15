import React, { useEffect } from 'react';
import { View, StyleSheet, Image, Dimensions } from 'react-native';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withRepeat,
    withTiming,
    cancelAnimation,
    Easing,
    ReduceMotion,
} from 'react-native-reanimated';
import { PERFORMANCE } from '../../config';
import { useScreenActive } from '../../utils/useScreenActive';

const { width, height } = Dimensions.get('window');

const PROFILES = [
    require('../../../assets/fake_profiles/p1.png'),
    require('../../../assets/fake_profiles/p2.png'),
    require('../../../assets/fake_profiles/p3.png'),
    require('../../../assets/fake_profiles/p4.png'),
    require('../../../assets/fake_profiles/p5.png'),
    require('../../../assets/fake_profiles/p6.png'),
    require('../../../assets/fake_profiles/p7.png'),
    require('../../../assets/fake_profiles/p8.png'),
];

const CARD_WIDTH = Math.round(width * 0.34);
const CARD_HEIGHT = Math.round(CARD_WIDTH * 1.26);
const GAP = 0;

const CARD_STEP = CARD_HEIGHT + GAP - 1;

const Column = React.memo(({ images, speed, reverse = true, shouldAnimate = true }) => {
    const SET_HEIGHT = images.length * CARD_STEP;
    const startY = reverse ? -SET_HEIGHT : 0;
    const endY = reverse ? 0 : -SET_HEIGHT;
    const translateY = useSharedValue(startY);

    useEffect(() => {
        if (!shouldAnimate) {
            cancelAnimation(translateY);
            return;
        }
        cancelAnimation(translateY);
        translateY.value = startY;
        translateY.value = withRepeat(
            withTiming(endY, {
                duration: speed,
                easing: Easing.linear,
                reduceMotion: ReduceMotion.Never,
            }),
            -1,
            false,
            undefined,
            ReduceMotion.Never
        );
        return () => {
            cancelAnimation(translateY);
        };
    }, [shouldAnimate, startY, endY, speed]);

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: translateY.value }],
    }));

    // Duplicate images so tilted top/bottom edges stay covered cleanly at 60fps
    const displayImages = [...images, ...images, ...images];

    return (
        <Animated.View style={[styles.column, animatedStyle]}>
            {displayImages.map((img, index) => (
                <View key={index} style={styles.cardContainer}>
                    <Image source={img} style={styles.card} resizeMode="cover" />
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(255,255,255,0.05)' }]} />
                </View>
            ))}
        </Animated.View>
    );
});

export default function FloatingProfiles() {
    const { isActive } = useScreenActive();
    const shouldAnimate = Boolean(isActive && !PERFORMANCE.reduceMotion);
    // Split profiles into three distinct sets for variety
    const col1 = [PROFILES[0], PROFILES[1], PROFILES[2]];
    const col2 = [PROFILES[3], PROFILES[4], PROFILES[5]];
    const col3 = [PROFILES[6], PROFILES[7], PROFILES[0]];
    const col4 = [PROFILES[2], PROFILES[5], PROFILES[7]];

    return (
        <View style={styles.container} pointerEvents="none">
            <View style={styles.columnsWrapper}>
                <Column images={col1} speed={32000} reverse={true} shouldAnimate={shouldAnimate} />
                <Column images={col2} speed={26000} reverse={true} shouldAnimate={shouldAnimate} />
                <Column images={col3} speed={36000} reverse={true} shouldAnimate={shouldAnimate} />
                <Column images={col4} speed={29000} reverse={true} shouldAnimate={shouldAnimate} />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'transparent',
        overflow: 'hidden',
    },
    columnsWrapper: {
        position: 'absolute',
        top: -80,
        bottom: -80,
        left: -width * 0.25,
        width: width * 1.5,
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'flex-start',
        gap: 0,
        transform: [{ rotate: '-8deg' }, { scale: 1.16 }],
    },
    column: {
        gap: 0,
        marginRight: -1,
    },
    cardContainer: {
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        marginBottom: -1,
        borderRadius: 0,
        overflow: 'hidden',
        backgroundColor: '#000',
    },
    card: {
        width: '100%',
        height: '100%',
    },
});
