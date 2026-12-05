import React, { useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, Image, Animated, Easing, Platform, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Video, ResizeMode } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';

function getBlurredVideoThumb(uri) {
    if (!uri || typeof uri !== 'string') return null;
    if (!uri.includes('/video/upload/')) return null;
    return uri
        .replace('/video/upload/', '/video/upload/so_0,e_blur:1600,w_280,q_35/')
        .replace(/\.(mp4|mov|webm|m4v)(\?.*)?$/i, '.jpg$2');
}

/**
 * Sleek animated card for locked photos and locked videos in chat.
 * Uses native-driver animations (shimmer sweep + pulsing lock/play orb)
 * so scrolling stays 60fps without heavy video decoder overhead.
 */
export default function LockedMediaCard({
    imageUri,
    cost = 200,
    isVideo = false,
    onPress,
}) {
    const pulseAnim = useRef(new Animated.Value(0)).current;
    const shimmerAnim = useRef(new Animated.Value(0)).current;
    const dotAnim = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        const pulseLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, {
                    toValue: 1,
                    duration: 1400,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
                Animated.timing(pulseAnim, {
                    toValue: 0,
                    duration: 1400,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
            ])
        );

        const shimmerLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(shimmerAnim, {
                    toValue: 1,
                    duration: 2100,
                    easing: Easing.inOut(Easing.quad),
                    useNativeDriver: true,
                }),
                Animated.delay(900),
                Animated.timing(shimmerAnim, {
                    toValue: 0,
                    duration: 0,
                    useNativeDriver: true,
                }),
            ])
        );

        const dotLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(dotAnim, {
                    toValue: 1,
                    duration: 800,
                    useNativeDriver: true,
                }),
                Animated.timing(dotAnim, {
                    toValue: 0.3,
                    duration: 800,
                    useNativeDriver: true,
                }),
            ])
        );

        pulseLoop.start();
        shimmerLoop.start();
        dotLoop.start();

        return () => {
            pulseLoop.stop();
            shimmerLoop.stop();
            dotLoop.stop();
        };
    }, [pulseAnim, shimmerAnim, dotAnim]);

    const orbScale = pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 1.09],
    });
    const ringScale = pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 1.32],
    });
    const ringOpacity = pulseAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.55, 0],
    });
    const shimmerTranslateX = shimmerAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [-260, 260],
    });

    return (
        <TouchableOpacity activeOpacity={0.9} onPress={onPress}>
            <View
                style={{
                    position: 'relative',
                    width: 232,
                    height: 256,
                    borderRadius: 18,
                    overflow: 'hidden',
                    backgroundColor: isVideo ? '#140926' : '#0f172a',
                    borderWidth: 1.5,
                    borderColor: isVideo ? 'rgba(244, 114, 182, 0.7)' : 'rgba(236, 72, 153, 0.55)',
                }}
            >
                {isVideo ? (
                    (() => {
                        const blurredThumb = getBlurredVideoThumb(imageUri);
                        if (blurredThumb) {
                            return (
                                <Image
                                    source={{ uri: blurredThumb }}
                                    style={{ width: '100%', height: '100%', opacity: 0.65 }}
                                    resizeMode="cover"
                                    blurRadius={Platform.OS === 'android' ? 22 : 32}
                                />
                            );
                        }
                        if (imageUri) {
                            return (
                                <View style={{ width: '100%', height: '100%', backgroundColor: '#140926' }}>
                                    <Video
                                        source={{ uri: imageUri }}
                                        style={{ width: '100%', height: '100%', opacity: 0.45 }}
                                        resizeMode={ResizeMode.COVER}
                                        shouldPlay={false}
                                        isMuted={true}
                                        useNativeControls={false}
                                    />
                                    <BlurView
                                        intensity={95}
                                        tint="dark"
                                        experimentalBlurMethod="dimezisBlurView"
                                        style={StyleSheet.absoluteFillObject}
                                    />
                                </View>
                            );
                        }
                        return (
                            <LinearGradient
                                colors={['#2a0a3d', '#160a2c', '#3b0764']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={{ width: '100%', height: '100%', justifyContent: 'center', alignItems: 'center' }}
                            >
                                <Ionicons name="film-outline" size={88} color="rgba(244, 114, 182, 0.14)" />
                            </LinearGradient>
                        );
                    })()
                ) : (
                    <Image
                        source={{ uri: imageUri }}
                        style={{ width: '100%', height: '100%', opacity: 0.92 }}
                        resizeMode="cover"
                        blurRadius={Platform.OS === 'android' ? 18 : 26}
                    />
                )}

                {/* Animated Shimmer Sweep */}
                <Animated.View
                    pointerEvents="none"
                    style={{
                        position: 'absolute',
                        top: -40,
                        bottom: -40,
                        width: 90,
                        transform: [{ translateX: shimmerTranslateX }, { rotate: '22deg' }],
                    }}
                >
                    <LinearGradient
                        colors={['transparent', 'rgba(255, 255, 255, 0.16)', 'transparent']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={{ flex: 1 }}
                    />
                </Animated.View>

                <LinearGradient
                    pointerEvents="none"
                    colors={['rgba(12, 8, 24, 0.18)', 'rgba(15, 10, 28, 0.42)', 'rgba(14, 6, 26, 0.9)']}
                    locations={[0, 0.55, 1]}
                    style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        justifyContent: 'space-between',
                        padding: 10,
                        borderRadius: 18,
                    }}
                >
                    {/* Top Badge */}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                backgroundColor: 'rgba(15, 10, 28, 0.74)',
                                borderWidth: 1,
                                borderColor: 'rgba(244, 114, 182, 0.48)',
                                paddingHorizontal: 8,
                                paddingVertical: 4,
                                borderRadius: 999,
                                gap: 5,
                            }}
                        >
                            {isVideo ? (
                                <Animated.View
                                    style={{
                                        width: 6,
                                        height: 6,
                                        borderRadius: 3,
                                        backgroundColor: '#f43f5e',
                                        opacity: dotAnim,
                                    }}
                                />
                            ) : (
                                <Ionicons name="flame" size={11} color="#f472b6" />
                            )}
                            <Text style={{ color: '#fce7f3', fontSize: 9.5, fontWeight: '800', letterSpacing: 0.4 }}>
                                {isVideo ? 'ÖZEL VİDEO' : 'ÖZEL FOTOĞRAF'}
                            </Text>
                        </View>

                        {isVideo && (
                            <View
                                style={{
                                    backgroundColor: 'rgba(236, 72, 153, 0.22)',
                                    borderWidth: 1,
                                    borderColor: 'rgba(244, 114, 182, 0.4)',
                                    paddingHorizontal: 6,
                                    paddingVertical: 3,
                                    borderRadius: 999,
                                }}
                            >
                                <Text style={{ color: '#fbcfe8', fontSize: 9, fontWeight: '800' }}>HD</Text>
                            </View>
                        )}
                    </View>

                    {/* Center Pulsing Lock / Play Orb */}
                    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                        <Animated.View
                            style={{
                                position: 'absolute',
                                width: 64,
                                height: 64,
                                borderRadius: 32,
                                borderWidth: 2,
                                borderColor: '#ec4899',
                                opacity: ringOpacity,
                                transform: [{ scale: ringScale }],
                            }}
                        />
                        <Animated.View
                            style={{
                                width: 58,
                                height: 58,
                                borderRadius: 29,
                                backgroundColor: 'rgba(15, 10, 28, 0.64)',
                                borderWidth: 1.5,
                                borderColor: 'rgba(244, 114, 182, 0.72)',
                                alignItems: 'center',
                                justifyContent: 'center',
                                shadowColor: '#ec4899',
                                shadowOffset: { width: 0, height: 0 },
                                shadowOpacity: 0.6,
                                shadowRadius: 14,
                                elevation: 7,
                                transform: [{ scale: orbScale }],
                            }}
                        >
                            <Ionicons
                                name={isVideo ? 'play' : 'lock-closed'}
                                size={isVideo ? 24 : 22}
                                color="#f9a8d4"
                                style={isVideo ? { marginLeft: 3 } : undefined}
                            />
                            {isVideo && (
                                <View
                                    style={{
                                        position: 'absolute',
                                        bottom: -3,
                                        right: -3,
                                        width: 22,
                                        height: 22,
                                        borderRadius: 11,
                                        backgroundColor: '#ec4899',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        borderWidth: 1.5,
                                        borderColor: '#140926',
                                    }}
                                >
                                    <Ionicons name="lock-closed" size={11} color="#fff" />
                                </View>
                            )}
                        </Animated.View>
                    </View>

                    {/* Bottom CTA Bar */}
                    <LinearGradient
                        colors={['#ec4899', '#8b5cf6']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            paddingHorizontal: 12,
                            paddingVertical: 9,
                            borderRadius: 13,
                            shadowColor: '#ec4899',
                            shadowOffset: { width: 0, height: 4 },
                            shadowOpacity: 0.45,
                            shadowRadius: 8,
                            elevation: 5,
                        }}
                    >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                            <Ionicons name={isVideo ? 'play-circle' : 'eye'} size={15} color="#fff" />
                            <Text style={{ color: '#fff', fontWeight: '900', fontSize: 12, letterSpacing: 0.2 }}>
                                {isVideo ? 'Videoyu Aç' : 'Fotoğrafı Aç'}
                            </Text>
                        </View>
                        <View
                            style={{
                                backgroundColor: 'rgba(15, 10, 28, 0.35)',
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 999,
                                borderWidth: 1,
                                borderColor: 'rgba(255,255,255,0.25)',
                            }}
                        >
                            <Text style={{ color: '#fef08a', fontWeight: '900', fontSize: 11 }}>
                                {cost || 200} Coin
                            </Text>
                        </View>
                    </LinearGradient>
                </LinearGradient>
            </View>
        </TouchableOpacity>
    );
}

