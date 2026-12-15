import React, { useEffect, useRef } from 'react';
import { StyleSheet, View, Animated, Easing, TouchableOpacity } from 'react-native';
import GlassCard from '../ui/GlassCard';
import VipFrame from '../ui/VipFrame';
import { useScreenActive } from '../../utils/useScreenActive';

const Dot = ({ index, shouldAnimate }) => {
    const translateY = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (!shouldAnimate) {
            translateY.stopAnimation();
            translateY.setValue(0);
            return;
        }
        const anim = Animated.loop(
            Animated.sequence([
                Animated.timing(translateY, {
                    toValue: -5,
                    duration: 380,
                    useNativeDriver: true,
                    easing: Easing.ease,
                    delay: index * 180,
                }),
                Animated.timing(translateY, {
                    toValue: 0,
                    duration: 380,
                    useNativeDriver: true,
                    easing: Easing.ease,
                }),
            ])
        );
        anim.start();
        return () => {
            anim.stop();
        };
    }, [index, shouldAnimate, translateY]);

    return (
        <Animated.View style={[styles.dot, { transform: [{ translateY }] }]} />
    );
};

const TypingIndicator = ({ avatar, avatarGender, vipLevel = 0, onAvatarPress }) => {
    const { shouldAnimate } = useScreenActive();
    return (
        <View style={styles.row}>
            <TouchableOpacity
                style={styles.avatarWrapper}
                onPress={onAvatarPress}
                activeOpacity={onAvatarPress ? 0.7 : 1}
                disabled={!onAvatarPress}
            >
                <VipFrame
                    level={vipLevel}
                    avatar={avatar}
                    gender={avatarGender}
                    size={35}
                    isStatic={true}
                />
            </TouchableOpacity>
            <GlassCard intensity={30} tint="dark" style={styles.container}>
                <Dot index={0} shouldAnimate={shouldAnimate} />
                <Dot index={1} shouldAnimate={shouldAnimate} />
                <Dot index={2} shouldAnimate={shouldAnimate} />
            </GlassCard>
        </View>
    );
};

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        paddingHorizontal: 12,
        marginBottom: 8,
        alignSelf: 'flex-start',
    },
    avatarWrapper: {
        marginBottom: 2,
        marginRight: 8,
    },
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 11,
        paddingHorizontal: 14,
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        borderBottomRightRadius: 20,
        borderBottomLeftRadius: 4,
        gap: 5,
    },
    dot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: '#fff',
        opacity: 0.7,
        marginHorizontal: 1,
    },
});

export default TypingIndicator;
