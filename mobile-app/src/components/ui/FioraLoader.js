import React, { useEffect } from 'react';
import { View, Image, StyleSheet } from 'react-native';
import Animated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';

const FIORA_LOGO = require('../../../assets/fioralogo.png');
const LOGO_ASPECT = 3; // fioralogo.png (2170x725) ~3:1

const resolveDimensions = (size) => {
    if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
        const height = Math.max(12, Math.round(size));
        return { width: Math.round(height * LOGO_ASPECT), height, isLarge: height >= 26 };
    }
    if (size === 'large') {
        return { width: 114, height: 38, isLarge: true };
    }
    return { width: 48, height: 16, isLarge: false };
};

/**
 * Branded loading indicator rendering the Fiora wordmark logo with gentle pulse animation.
 * Drop-in replacement for React Native ActivityIndicator across screens, modals, and buttons.
 */
const FioraLoader = React.memo(({ size = 'small', style, animating = true }) => {
    const { width, height, isLarge } = resolveDimensions(size);
    const scale = useSharedValue(0.95);
    const opacity = useSharedValue(0.84);
    const floatY = useSharedValue(0);

    useEffect(() => {
        if (!animating) {
            cancelAnimation(scale);
            cancelAnimation(opacity);
            cancelAnimation(floatY);
            scale.value = 1;
            opacity.value = 1;
            floatY.value = 0;
            return undefined;
        }

        scale.value = withRepeat(
            withSequence(
                withTiming(1.06, { duration: 750, easing: Easing.inOut(Easing.sin) }),
                withTiming(0.94, { duration: 750, easing: Easing.inOut(Easing.sin) })
            ),
            -1,
            false
        );

        opacity.value = withRepeat(
            withSequence(
                withTiming(1, { duration: 750, easing: Easing.inOut(Easing.sin) }),
                withTiming(0.76, { duration: 750, easing: Easing.inOut(Easing.sin) })
            ),
            -1,
            false
        );

        if (isLarge) {
            floatY.value = withRepeat(
                withSequence(
                    withTiming(-3, { duration: 900, easing: Easing.inOut(Easing.sin) }),
                    withTiming(3, { duration: 900, easing: Easing.inOut(Easing.sin) })
                ),
                -1,
                true
            );
        } else {
            floatY.value = 0;
        }

        return () => {
            cancelAnimation(scale);
            cancelAnimation(opacity);
            cancelAnimation(floatY);
        };
    }, [animating, isLarge, scale, opacity, floatY]);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
        transform: [
            { translateY: floatY.value },
            { scale: scale.value },
        ],
    }));

    if (!animating) return null;

    return (
        <View style={[styles.wrapper, style]} pointerEvents="none">
            <Animated.View style={[styles.logoHost, { width, height }, animatedStyle]}>
                {isLarge && (
                    <Image
                        source={FIORA_LOGO}
                        style={[styles.shadowLayer, { width, height }]}
                        blurRadius={3}
                        resizeMode="contain"
                    />
                )}
                <Image
                    source={FIORA_LOGO}
                    style={[styles.logoImage, { width, height }]}
                    resizeMode="contain"
                />
            </Animated.View>
        </View>
    );
});

const styles = StyleSheet.create({
    wrapper: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    logoHost: {
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    shadowLayer: {
        position: 'absolute',
        tintColor: '#070210',
        opacity: 0.6,
        transform: [{ translateY: 3 }, { scale: 1.02 }],
    },
    logoImage: {
        shadowColor: '#070210',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.55,
        shadowRadius: 6,
    },
});

export default FioraLoader;

