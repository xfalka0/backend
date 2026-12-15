import React, { useEffect } from 'react';
import { StyleSheet, View, TouchableOpacity } from 'react-native';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withRepeat,
    withTiming,
    cancelAnimation,
    Easing,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useScreenActive } from '../../utils/useScreenActive';

const StoryRing = ({ children, onPress, hasNewStory = true, size = 76, isStatic = false }) => {
    const rotation = useSharedValue(0);
    const { shouldAnimate } = useScreenActive();

    useEffect(() => {
        if (hasNewStory && shouldAnimate && !isStatic) {
            rotation.value = 0;
            rotation.value = withRepeat(
                withTiming(360, { duration: 3200, easing: Easing.linear }),
                -1,
                false
            );
        } else {
            cancelAnimation(rotation);
            rotation.value = 0;
        }
        return () => {
            cancelAnimation(rotation);
        };
    }, [hasNewStory, shouldAnimate, isStatic, rotation]);

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [{ rotate: `${rotation.value}deg` }],
    }));

    const ringSize = size;
    const ringThickness = Math.max(3, Math.round(size * 0.055));
    const gapSize = 2;
    const separatorSize = ringSize - ringThickness * 2;
    const innerSize = ringSize - (ringThickness + gapSize) * 2;

    const Wrapper = onPress ? TouchableOpacity : View;
    const wrapperProps = onPress
        ? { onPress, activeOpacity: 0.78 }
        : { pointerEvents: 'box-none' };

    return (
        <Wrapper
            {...wrapperProps}
            style={[styles.container, { width: size, height: size }]}
        >
            {hasNewStory ? (
                <>
                    {/* Gradient Ring (static View when feed optimization requested) */}
                    {isStatic ? (
                        <View
                            pointerEvents="none"
                            style={[
                                styles.gradientContainer,
                                {
                                    position: 'absolute',
                                    width: ringSize,
                                    height: ringSize,
                                    borderRadius: ringSize / 2
                                }
                            ]}
                        >
                            <LinearGradient
                                colors={['#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={{ width: ringSize, height: ringSize, borderRadius: ringSize / 2 }}
                            />
                        </View>
                    ) : (
                        <Animated.View
                            pointerEvents="none"
                            style={[
                                styles.gradientContainer,
                                animatedStyle,
                                {
                                    position: 'absolute',
                                    width: ringSize,
                                    height: ringSize,
                                    borderRadius: ringSize / 2
                                }
                            ]}
                        >
                            <LinearGradient
                                colors={['#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={{ width: ringSize, height: ringSize, borderRadius: ringSize / 2 }}
                            />
                        </Animated.View>
                    )}

                    {/* Dark Ring Gap */}
                    <View
                        pointerEvents="none"
                        style={{
                            position: 'absolute',
                            width: separatorSize,
                            height: separatorSize,
                            borderRadius: separatorSize / 2,
                            backgroundColor: '#0F080A',
                        }}
                    />

                    {/* Static Content (Profile Picture) */}
                    <View
                        style={[
                            styles.innerCircle,
                            {
                                width: innerSize,
                                height: innerSize,
                                borderRadius: innerSize / 2,
                                position: 'absolute',
                            }
                        ]}
                    >
                        {children}
                    </View>
                </>
            ) : (
                <View style={[styles.staticContainer, { width: ringSize, height: ringSize, borderRadius: ringSize / 2 }]}>
                    {children}
                </View>
            )}
        </Wrapper>
    );
};

const styles = StyleSheet.create({
    container: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    gradientContainer: {
        justifyContent: 'center',
        alignItems: 'center',
    },
    gradient: {
        justifyContent: 'center',
        alignItems: 'center',
    },
    innerCircle: {
        backgroundColor: '#0F172A',
        justifyContent: 'center',
        alignItems: 'center',
        overflow: 'hidden',
    },
    staticContainer: {
        justifyContent: 'center',
        alignItems: 'center',
    },
});

export default StoryRing;
