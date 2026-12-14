import React, { useEffect } from 'react';
import { StyleSheet, View, Pressable, Dimensions, Text, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withSpring,
    withTiming,
    cancelAnimation,
    Easing,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import MaskedView from '@react-native-masked-view/masked-view';
import GlassCard from '../ui/GlassCard';
import * as Haptics from 'expo-haptics';
import { useMotionPreferences } from '../../utils/useScreenActive';
import { useTheme } from '../../contexts/ThemeContext';

const { width } = Dimensions.get('window');

const GradientIcon = React.memo(({ name, size = 26, colors = ['#FFFFFF', '#FFB3C1', '#FF4D6D'] }) => {
    const boxSize = size + 4;
    return (
        <MaskedView
            style={{ width: boxSize, height: boxSize }}
            maskElement={
                <View style={{ backgroundColor: 'transparent', flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                    <Ionicons name={name} size={size} color="#FFFFFF" />
                </View>
            }
        >
            <LinearGradient
                colors={colors}
                start={{ x: 0.1, y: 0 }}
                end={{ x: 0.9, y: 1 }}
                style={{ width: boxSize, height: boxSize }}
            />
        </MaskedView>
    );
});

const AnimatedTab = ({ state, descriptors, navigation }) => {
    const insets = useSafeAreaInsets();
    const { themeMode } = useTheme();
    const isLight = themeMode === 'light';
    const { isLowPerf, reducedMotion } = useMotionPreferences();
    const disableMotion = isLowPerf || reducedMotion;
    // Equal-width slots keep tabs aligned cleanly inside the 28px outer margin + 20px inner padding.
    const tabWidth = (width - 48) / state.routes.length;

    const barGradientColors = isLight
        ? ['rgba(255, 255, 255, 0.97)', 'rgba(250, 244, 255, 0.96)', 'rgba(243, 232, 255, 0.95)']
        : ['rgba(86, 30, 52, 0.94)', 'rgba(54, 19, 35, 0.96)', 'rgba(104, 32, 62, 0.92)'];

    const activePillColors = isLight
        ? ['rgba(167, 139, 250, 0.28)', 'rgba(217, 70, 239, 0.22)', 'rgba(139, 92, 246, 0.28)']
        : ['rgba(255, 138, 160, 0.44)', 'rgba(232, 62, 80, 0.34)', 'rgba(181, 18, 62, 0.28)'];

    const activeDotColors = isLight
        ? ['#C084FC', '#D946EF']
        : ['#FFD1DC', '#FF6B81', '#E83E50'];

    const indicatorPos = useSharedValue(state.index * tabWidth);
    const indicatorOpacity = useSharedValue(1);

    useEffect(() => {
        const centerIndex = state.routes.findIndex(
            route => descriptors[route.key].options.tabBarCenterButton === true
        );
        const targetOpacity = state.index === centerIndex ? 0 : 1;
        const targetPos = state.index * tabWidth;

        if (disableMotion) {
            cancelAnimation(indicatorPos);
            cancelAnimation(indicatorOpacity);
            indicatorPos.value = targetPos;
            indicatorOpacity.value = targetOpacity;
            return;
        }

        indicatorPos.value = withSpring(targetPos, {
            damping: 20,
            stiffness: 240,
            mass: 0.7,
        });
        indicatorOpacity.value = withTiming(targetOpacity, { duration: 150 });
    }, [state.index, tabWidth, disableMotion]);

    const indicatorStyle = useAnimatedStyle(() => ({
        transform: [
            { translateX: indicatorPos.value },
        ],
        opacity: indicatorOpacity.value,
    }));

    return (
        <View style={[styles.container, { bottom: Math.max(16, insets.bottom + 8) }]} pointerEvents="box-none">
            <GlassCard
                style={[styles.tabBar, isLight && styles.tabBarLight]}
                colors={barGradientColors}
                intensity={80}
                tint={isLight ? 'light' : 'dark'}
                pointerEvents="auto"
            >
                {/* Sliding Active Tab Gradient Pill */}
                <Animated.View style={[styles.indicatorWrapper, { width: tabWidth }, indicatorStyle]} pointerEvents="none">
                    <LinearGradient
                        colors={activePillColors}
                        style={[
                            styles.activePill,
                            {
                                width: Math.max(46, tabWidth - 8),
                                borderColor: isLight ? 'rgba(139, 92, 246, 0.35)' : 'rgba(255, 165, 184, 0.42)',
                            }
                        ]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                    >
                        <LinearGradient
                            colors={activeDotColors}
                            style={styles.slidingIndicator}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                        />
                    </LinearGradient>
                </Animated.View>

                {state.routes.map((route, index) => {
                    const { options } = descriptors[route.key];
                    const isFocused = state.index === index;

                    const onPress = () => {
                        const event = navigation.emit({
                            type: 'tabPress',
                            target: route.key,
                            canPreventDefault: true,
                        });

                        if (!isFocused && !event.defaultPrevented) {
                            if (!disableMotion) {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                            }
                            navigation.navigate(route.name);
                        }
                    };

                    return (
                        <TabItem
                            key={route.key}
                            isFocused={isFocused}
                            onPress={onPress}
                            icon={options.tabBarIconName || 'home'}
                            isCenter={options.tabBarCenterButton === true}
                            disableMotion={disableMotion}
                            isLight={isLight}
                        />
                    );
                })}
            </GlassCard>
        </View>
    );
};

import { useChat } from '../../contexts/ChatContext';

const ChatUnreadBadge = React.memo(() => {
    const { unreadCount } = useChat();
    if (!unreadCount || unreadCount <= 0) return null;
    return (
        <View style={styles.badge}>
            <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
        </View>
    );
});

const TabItem = React.memo(({ isFocused, onPress, icon, isCenter = false, disableMotion = false, isLight = false }) => {
    const scale = useSharedValue(isFocused ? 1.12 : 1);
    const translateY = useSharedValue(isFocused ? -2 : 0);

    useEffect(() => {
        const targetScale = isFocused ? 1.12 : 1;
        const targetY = isFocused ? -2 : 0;

        if (disableMotion) {
            cancelAnimation(scale);
            cancelAnimation(translateY);
            scale.value = targetScale;
            translateY.value = targetY;
            return;
        }

        scale.value = withSpring(targetScale, { damping: 20, stiffness: 260, mass: 0.7 });
        translateY.value = withTiming(targetY, { duration: 140, easing: Easing.out(Easing.ease) });
    }, [isFocused, disableMotion]);

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [
            { scale: scale.value },
            { translateY: translateY.value + (isCenter ? -9 : 0) }
        ],
    }));

    const inactiveIconColor = isLight ? '#64748B' : '#D4B6C2';
    const activeIconGradient = isLight
        ? ['#A78BFA', '#EC4899', '#8B5CF6']
        : ['#FFFFFF', '#FFB3C1', '#FF4D6D'];

    return (
        <Pressable onPress={onPress} style={[styles.tabItem, isCenter && styles.centerTabItem]}>
            <Animated.View style={[animatedStyle, styles.tabAnimatedWrap]}>
                {isCenter ? (
                    <LinearGradient
                        colors={isFocused ? ['#E83E50', '#991B4D'] : ['rgba(255, 255, 255, 0.15)', 'rgba(255, 255, 255, 0.05)']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={[styles.centerButton, isFocused && styles.centerButtonFocused]}
                    >
                        <View style={styles.centerButtonInner}>
                            {isFocused ? (
                                <GradientIcon name="mic" size={27} colors={activeIconGradient} />
                            ) : (
                                <Ionicons name="mic" size={27} color={inactiveIconColor} />
                            )}
                        </View>
                    </LinearGradient>
                ) : (
                    <View style={styles.iconSlot}>
                        {isFocused ? (
                            <GradientIcon name={icon} size={27} colors={activeIconGradient} />
                        ) : (
                            <Ionicons
                                name={icon}
                                size={26}
                                color={inactiveIconColor}
                            />
                        )}
                        {icon === 'chatbubbles' && <ChatUnreadBadge />}
                    </View>
                )}
            </Animated.View>
        </Pressable>
    );
});

const styles = StyleSheet.create({
    container: {
        position: 'absolute',
        bottom: 25,
        left: 20,
        right: 20,
        alignItems: 'center',
        paddingBottom: 5, // For shadow visibility
    },
    tabBar: {
        flexDirection: 'row',
        overflow: 'visible',
        paddingVertical: 11,
        paddingHorizontal: 10,
        borderRadius: 40,
        width: width - 28,
        justifyContent: 'flex-start',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: 'rgba(244, 114, 142, 0.30)',
        shadowColor: '#E83E50',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.24,
        shadowRadius: 20,
        elevation: 15,
    },
    tabBarLight: {
        borderColor: 'rgba(139, 92, 246, 0.25)',
        shadowColor: '#8B5CF6',
        shadowOpacity: 0.16,
    },
    indicatorWrapper: {
        position: 'absolute',
        left: 10,
        top: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    activePill: {
        height: 48,
        borderRadius: 24,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingBottom: 5,
    },
    slidingIndicator: {
        width: 18,
        height: 3,
        borderRadius: 1.5,
    },
    tabItem: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        height: 44,
        overflow: 'visible',
    },
    tabAnimatedWrap: {
        overflow: 'visible',
        alignItems: 'center',
        justifyContent: 'center',
    },
    iconSlot: {
        position: 'relative',
        width: 34,
        height: 34,
        overflow: 'visible',
        justifyContent: 'center',
        alignItems: 'center',
    },
    centerTabItem: {
        zIndex: 20,
    },
    centerButton: {
        width: 54,
        height: 54,
        borderRadius: 27,
        padding: 2.5, // Outer gradient border width
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#D92F4F',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.3,
        shadowRadius: 12,
        elevation: 10,
    },
    centerButtonInner: {
        flex: 1,
        width: '100%',
        height: '100%',
        borderRadius: 24,
        backgroundColor: '#160A0F', // Warm dark matching tab bar
        alignItems: 'center',
        justifyContent: 'center',
    },
    centerButtonFocused: {
        shadowOpacity: 0.45,
        shadowRadius: 15,
    },
    badge: {
        position: 'absolute',
        right: -6,
        top: -4,
        backgroundColor: '#ef4444',
        borderRadius: 10,
        minWidth: 18,
        height: 18,
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1.5,
        borderColor: '#361322',
        paddingHorizontal: 2,
        zIndex: 10,
    },
    badgeText: {
        color: 'white',
        fontSize: 9,
        fontWeight: '900',
    },
});

export default AnimatedTab;
