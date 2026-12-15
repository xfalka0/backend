import React, { useCallback, useEffect, useMemo, useRef } from 'react';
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
import GlassCard from '../ui/GlassCard';
import * as Haptics from 'expo-haptics';
import { useMotionPreferences } from '../../utils/useScreenActive';
import { useTheme } from '../../contexts/ThemeContext';
import { useChat } from '../../contexts/ChatContext';

const { width } = Dimensions.get('window');

const DARK_BAR_GRADIENT = ['rgba(86, 30, 52, 0.94)', 'rgba(54, 19, 35, 0.96)', 'rgba(104, 32, 62, 0.92)'];
const LIGHT_BAR_GRADIENT = ['rgba(255, 255, 255, 0.97)', 'rgba(250, 244, 255, 0.96)', 'rgba(243, 232, 255, 0.95)'];
const DARK_PILL_GRADIENT = ['rgba(255, 138, 160, 0.44)', 'rgba(232, 62, 80, 0.34)', 'rgba(181, 18, 62, 0.28)'];
const LIGHT_PILL_GRADIENT = ['rgba(167, 139, 250, 0.28)', 'rgba(217, 70, 239, 0.22)', 'rgba(139, 92, 246, 0.28)'];
const DARK_DOT_GRADIENT = ['#FFD1DC', '#FF6B81', '#E83E50'];
const LIGHT_DOT_GRADIENT = ['#C084FC', '#D946EF'];
const PILL_START = { x: 0, y: 0 };
const PILL_END = { x: 1, y: 1 };
const DOT_END = { x: 1, y: 0 };

const SNAP_SPRING = {
    damping: 24,
    stiffness: 340,
    mass: 0.55,
};

const AnimatedTab = ({ state, descriptors, navigation }) => {
    const insets = useSafeAreaInsets();
    const { themeMode } = useTheme();
    const isLight = themeMode === 'light';
    const { isLowPerf, reducedMotion } = useMotionPreferences();
    const disableMotion = isLowPerf || reducedMotion;
    const tabWidth = (width - 48) / state.routes.length;

    const barGradientColors = isLight ? LIGHT_BAR_GRADIENT : DARK_BAR_GRADIENT;
    const activePillColors = isLight ? LIGHT_PILL_GRADIENT : DARK_PILL_GRADIENT;
    const activeDotColors = isLight ? LIGHT_DOT_GRADIENT : DARK_DOT_GRADIENT;
    const pillBorderColor = isLight ? 'rgba(139, 92, 246, 0.35)' : 'rgba(255, 165, 184, 0.42)';

    const centerIndex = useMemo(
        () => state.routes.findIndex(route => descriptors[route.key]?.options?.tabBarCenterButton === true),
        [state.routes, descriptors]
    );

    const indicatorPos = useSharedValue(state.index * tabWidth);
    const indicatorOpacity = useSharedValue(state.index === centerIndex ? 0 : 1);
    const lastAnimatedTargetRef = useRef({ index: state.index, tabWidth, disableMotion });

    const animateIndicatorToIndex = useCallback((targetIndex, force = false) => {
        const prev = lastAnimatedTargetRef.current;
        if (!force && prev.index === targetIndex && prev.tabWidth === tabWidth && prev.disableMotion === disableMotion) {
            return;
        }
        lastAnimatedTargetRef.current = { index: targetIndex, tabWidth, disableMotion };

        const targetOpacity = targetIndex === centerIndex ? 0 : 1;
        const targetPos = targetIndex * tabWidth;

        if (disableMotion) {
            cancelAnimation(indicatorPos);
            cancelAnimation(indicatorOpacity);
            indicatorPos.value = targetPos;
            indicatorOpacity.value = targetOpacity;
            return;
        }

        indicatorPos.value = withSpring(targetPos, SNAP_SPRING);
        indicatorOpacity.value = withTiming(targetOpacity, { duration: 120 });
    }, [centerIndex, tabWidth, disableMotion]);

    useEffect(() => {
        animateIndicatorToIndex(state.index);
    }, [state.index, animateIndicatorToIndex]);

    const indicatorStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: indicatorPos.value }],
        opacity: indicatorOpacity.value,
    }));

    const handleTabPress = useCallback((routeKey, routeName, index, isFocused) => {
        const event = navigation.emit({
            type: 'tabPress',
            target: routeKey,
            canPreventDefault: true,
        });

        if (!isFocused && !event.defaultPrevented) {
            // Start Reanimated pill animation on frame 0 before JS screen mount/focus runs
            animateIndicatorToIndex(index);
            if (!disableMotion) {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
            requestAnimationFrame(() => {
                navigation.navigate(routeName);
            });
        }
    }, [navigation, animateIndicatorToIndex, disableMotion]);

    const containerBottomStyle = useMemo(
        () => [styles.container, { bottom: Math.max(16, insets.bottom + 8) }],
        [insets.bottom]
    );

    const pillDynamicStyle = useMemo(
        () => [
            styles.activePill,
            {
                width: Math.max(46, tabWidth - 8),
                borderColor: pillBorderColor,
            },
        ],
        [tabWidth, pillBorderColor]
    );

    return (
        <View style={containerBottomStyle} pointerEvents="box-none">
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
                        style={pillDynamicStyle}
                        start={PILL_START}
                        end={PILL_END}
                    >
                        <LinearGradient
                            colors={activeDotColors}
                            style={styles.slidingIndicator}
                            start={PILL_START}
                            end={DOT_END}
                        />
                    </LinearGradient>
                </Animated.View>

                {state.routes.map((route, index) => {
                    const { options } = descriptors[route.key];
                    const isFocused = state.index === index;

                    return (
                        <TabItem
                            key={route.key}
                            routeKey={route.key}
                            routeName={route.name}
                            index={index}
                            isFocused={isFocused}
                            onTabPress={handleTabPress}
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

const ChatUnreadBadge = React.memo(() => {
    const { unreadCount } = useChat();
    if (!unreadCount || unreadCount <= 0) return null;
    return (
        <View style={styles.badge}>
            <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
        </View>
    );
});

const TabItem = React.memo(({
    routeKey,
    routeName,
    index,
    isFocused,
    onTabPress,
    icon,
    isCenter = false,
    disableMotion = false,
    isLight = false,
}) => {
    const scale = useSharedValue(isFocused ? 1.1 : 1);
    const translateY = useSharedValue(isFocused ? -2 : 0);

    useEffect(() => {
        const targetScale = isFocused ? 1.1 : 1;
        const targetY = isFocused ? -2 : 0;

        if (disableMotion) {
            cancelAnimation(scale);
            cancelAnimation(translateY);
            scale.value = targetScale;
            translateY.value = targetY;
            return;
        }

        scale.value = withSpring(targetScale, SNAP_SPRING);
        translateY.value = withTiming(targetY, { duration: 120, easing: Easing.out(Easing.ease) });
    }, [isFocused, disableMotion]);

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [
            { scale: scale.value },
            { translateY: translateY.value + (isCenter ? -9 : 0) },
        ],
    }));

    const handlePress = useCallback(() => {
        onTabPress(routeKey, routeName, index, isFocused);
    }, [onTabPress, routeKey, routeName, index, isFocused]);

    const inactiveIconColor = isLight ? '#64748B' : '#D4B6C2';
    const activeIconColor = isLight ? '#DB2777' : '#FF8FA3';
    const iconColor = isFocused ? activeIconColor : inactiveIconColor;

    return (
        <Pressable onPress={handlePress} style={[styles.tabItem, isCenter && styles.centerTabItem]}>
            <Animated.View style={[animatedStyle, styles.tabAnimatedWrap]}>
                {isCenter ? (
                    <LinearGradient
                        colors={isFocused ? ['#E83E50', '#991B4D'] : ['rgba(255, 255, 255, 0.15)', 'rgba(255, 255, 255, 0.05)']}
                        start={PILL_START}
                        end={PILL_END}
                        style={[styles.centerButton, isFocused && styles.centerButtonFocused]}
                    >
                        <View style={styles.centerButtonInner}>
                            <Ionicons name="mic" size={27} color={isFocused ? '#FFFFFF' : inactiveIconColor} />
                        </View>
                    </LinearGradient>
                ) : (
                    <View style={styles.iconSlot}>
                        <Ionicons
                            name={icon}
                            size={26}
                            color={iconColor}
                        />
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
        paddingBottom: 5,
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
        shadowRadius: 16,
        elevation: Platform.OS === 'android' ? 10 : 15,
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
        padding: 2.5,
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
        backgroundColor: '#160A0F',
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
