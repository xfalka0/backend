import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, TouchableOpacity, Image, Animated, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { API_URL } from '../config';
import { useAppStore } from '../store/useAppStore';
import { resolveImageUrl } from '../utils/imageUtils';
import * as RootNavigation from '../services/navigationRef';

export default function PendingChatBanner({ activeUser, currentRouteName }) {
    const insets = useSafeAreaInsets();
    const [pending, setPending] = useState(null);
    const [dismissedChatId, setDismissedChatId] = useState(null);
    const slideAnim = useRef(new Animated.Value(-80)).current;

    const isEligibleUser = Boolean(
        activeUser?.id &&
        ['user', 'customer'].includes(String(activeUser.role || 'user').toLowerCase())
    );

    const isHiddenRoute = [
        'Chat', 'Sohbet', 'Call', 'VoiceCall', 'VideoCall',
        'PartyRoom', 'Splash', 'Auth', 'Welcome', 'Onboarding'
    ].includes(currentRouteName);

    const fetchPendingReply = useCallback(async () => {
        if (!isEligibleUser) return;
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;
            const res = await axios.get(`${API_URL}/chats/pending-reply`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            setPending(res.data?.pending || null);
        } catch (_) {
            // Silent fail so UI is never disrupted
        }
    }, [isEligibleUser]);

    useEffect(() => {
        if (!isEligibleUser) {
            setPending(null);
            return;
        }
        fetchPendingReply();
        const interval = setInterval(fetchPendingReply, 45000);
        return () => clearInterval(interval);
    }, [isEligibleUser, fetchPendingReply]);

    useEffect(() => {
        if (isEligibleUser && currentRouteName && !isHiddenRoute) {
            fetchPendingReply();
        }
    }, [currentRouteName, isEligibleUser, isHiddenRoute, fetchPendingReply]);

    const visible = Boolean(
        pending &&
        pending.chat_id &&
        dismissedChatId !== pending.chat_id &&
        !isHiddenRoute
    );

    useEffect(() => {
        Animated.spring(slideAnim, {
            toValue: visible ? 0 : -110,
            friction: 8,
            tension: 65,
            useNativeDriver: true,
        }).start();
    }, [visible, slideAnim]);

    if (!visible) return null;

    const handleOpenChat = () => {
        setDismissedChatId(pending.chat_id);
        RootNavigation.navigate('Chat', {
            chatType: 'direct',
            chatId: pending.chat_id,
            operatorId: pending.operator_id,
            operatorName: pending.operator_name,
            operatorAvatar: pending.operator_avatar,
        });
    };

    const avatarUri = resolveImageUrl(pending.operator_avatar);

    return (
        <Animated.View
            pointerEvents="box-none"
            style={[
                styles.container,
                {
                    top: Math.max(insets.top, 8) + 6,
                    transform: [{ translateY: slideAnim }],
                },
            ]}
        >
            <TouchableOpacity activeOpacity={0.92} onPress={handleOpenChat} style={styles.touchable}>
                <LinearGradient
                    colors={['rgba(36, 12, 56, 0.96)', 'rgba(20, 8, 34, 0.97)']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.banner}
                >
                    <View style={styles.avatarWrap}>
                        {avatarUri ? (
                            <Image source={{ uri: avatarUri }} style={styles.avatar} />
                        ) : (
                            <View style={[styles.avatar, styles.avatarFallback]}>
                                <Text style={styles.avatarInitial}>
                                    {(pending.operator_name || 'F')[0].toUpperCase()}
                                </Text>
                            </View>
                        )}
                        <View style={styles.onlineDot} />
                    </View>

                    <View style={styles.textWrap}>
                        <Text style={styles.title} numberOfLines={1}>
                            {pending.operator_name} cevabını bekliyor
                        </Text>
                        <Text style={styles.preview} numberOfLines={1}>
                            {pending.last_message_preview}
                        </Text>
                    </View>

                    <LinearGradient
                        colors={['#ec4899', '#8b5cf6']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.ctaPill}
                    >
                        <Text style={styles.ctaText}>Sohbete Dön</Text>
                        <Ionicons name="arrow-forward" size={12} color="#fff" />
                    </LinearGradient>

                    <TouchableOpacity
                        onPress={(e) => {
                            e.stopPropagation?.();
                            setDismissedChatId(pending.chat_id);
                        }}
                        hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                        style={styles.closeBtn}
                    >
                        <Ionicons name="close" size={15} color="#94a3b8" />
                    </TouchableOpacity>
                </LinearGradient>
            </TouchableOpacity>
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    container: {
        position: 'absolute',
        left: 12,
        right: 12,
        zIndex: 90,
    },
    touchable: {
        borderRadius: 18,
        shadowColor: '#ec4899',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.28,
        shadowRadius: 12,
        elevation: 10,
    },
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 9,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: 'rgba(236, 72, 153, 0.45)',
        gap: 9,
    },
    avatarWrap: {
        position: 'relative',
    },
    avatar: {
        width: 36,
        height: 36,
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: '#f472b6',
    },
    avatarFallback: {
        backgroundColor: '#7c3aed',
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarInitial: {
        color: '#fff',
        fontWeight: '900',
        fontSize: 14,
    },
    onlineDot: {
        position: 'absolute',
        bottom: 0,
        right: 0,
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#10b981',
        borderWidth: 1.5,
        borderColor: '#140822',
    },
    textWrap: {
        flex: 1,
        minWidth: 0,
    },
    title: {
        color: '#fff',
        fontSize: 12.5,
        fontWeight: '900',
    },
    preview: {
        color: '#cbd5e1',
        fontSize: 11,
        marginTop: 1,
    },
    ctaPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 999,
    },
    ctaText: {
        color: '#fff',
        fontSize: 11,
        fontWeight: '900',
    },
    closeBtn: {
        padding: 3,
    },
});
