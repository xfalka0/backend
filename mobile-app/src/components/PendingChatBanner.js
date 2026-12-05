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

const ALLOWED_ROUTES = ['Ana Sayfa', 'Keşfet'];
const POLL_INTERVAL_MS = 5 * 60 * 1000;
const MIN_FETCH_GAP_MS = 2 * 60 * 1000;
const AUTO_HIDE_MS = 7000;
const SHOWN_COOLDOWN_MS = 15 * 60 * 1000;
const DISMISS_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const STORAGE_DISMISSED_KEYS = 'pending_chat_banner_dismissed_keys';
const STORAGE_COOLDOWN_UNTIL = 'pending_chat_banner_cooldown_until';

function getMessageKey(item) {
    if (!item?.chat_id) return null;
    return item.message_id ? `msg_${item.message_id}` : `chat_${item.chat_id}_${item.last_message_at || ''}`;
}

export default function PendingChatBanner({ activeUser, currentRouteName }) {
    const insets = useSafeAreaInsets();
    const [pending, setPending] = useState(null);
    const [dismissedKey, setDismissedKey] = useState(null);
    const slideAnim = useRef(new Animated.Value(-110)).current;
    const lastFetchAtRef = useRef(0);
    const autoHideTimerRef = useRef(null);

    const isEligibleUser = Boolean(
        activeUser?.id &&
        ['user', 'customer'].includes(String(activeUser.role || 'user').toLowerCase())
    );

    const isAllowedRoute = ALLOWED_ROUTES.includes(currentRouteName);

    const markDismissed = useCallback(async (item, cooldownMs = DISMISS_COOLDOWN_MS) => {
        if (autoHideTimerRef.current) {
            clearTimeout(autoHideTimerRef.current);
            autoHideTimerRef.current = null;
        }
        const key = getMessageKey(item);
        if (key) setDismissedKey(key);
        setPending(null);
        try {
            const until = Date.now() + cooldownMs;
            await AsyncStorage.setItem(STORAGE_COOLDOWN_UNTIL, String(until));
            if (key) {
                const raw = await AsyncStorage.getItem(STORAGE_DISMISSED_KEYS);
                const parsed = raw ? JSON.parse(raw) : [];
                const list = Array.isArray(parsed) ? parsed : [];
                if (!list.includes(key)) {
                    const next = [key, ...list].slice(0, 30);
                    await AsyncStorage.setItem(STORAGE_DISMISSED_KEYS, JSON.stringify(next));
                }
            }
        } catch (_) {}
    }, []);

    const fetchPendingReply = useCallback(async (force = false) => {
        if (!isEligibleUser || !isAllowedRoute) return;
        const now = Date.now();
        if (!force && now - lastFetchAtRef.current < MIN_FETCH_GAP_MS) return;
        lastFetchAtRef.current = now;

        try {
            const cooldownRaw = await AsyncStorage.getItem(STORAGE_COOLDOWN_UNTIL);
            const cooldownUntil = cooldownRaw ? Number(cooldownRaw) : 0;
            if (cooldownUntil > Date.now()) {
                setPending(null);
                return;
            }

            const token = await AsyncStorage.getItem('token');
            if (!token) return;
            const res = await axios.get(`${API_URL}/chats/pending-reply`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const item = res.data?.pending || null;
            if (!item) {
                setPending(null);
                return;
            }

            const key = getMessageKey(item);
            const rawDismissed = await AsyncStorage.getItem(STORAGE_DISMISSED_KEYS);
            const dismissedList = rawDismissed ? JSON.parse(rawDismissed) : [];
            if (key && Array.isArray(dismissedList) && dismissedList.includes(key)) {
                setPending(null);
                return;
            }

            setPending(item);
        } catch (_) {
            // Silent fail so UI is never disrupted
        }
    }, [isEligibleUser, isAllowedRoute]);

    useEffect(() => {
        if (!isEligibleUser) {
            setPending(null);
            return;
        }
        if (!isAllowedRoute) {
            setPending(null);
            return;
        }

        const initialTimer = setTimeout(() => {
            fetchPendingReply(false);
        }, 3500);
        const interval = setInterval(() => fetchPendingReply(false), POLL_INTERVAL_MS);

        return () => {
            clearTimeout(initialTimer);
            clearInterval(interval);
        };
    }, [isEligibleUser, isAllowedRoute, fetchPendingReply]);

    const currentKey = getMessageKey(pending);
    const visible = Boolean(
        pending &&
        pending.chat_id &&
        currentKey !== dismissedKey &&
        isAllowedRoute
    );

    useEffect(() => {
        Animated.spring(slideAnim, {
            toValue: visible ? 0 : -110,
            friction: 8,
            tension: 65,
            useNativeDriver: true,
        }).start();

        if (autoHideTimerRef.current) {
            clearTimeout(autoHideTimerRef.current);
            autoHideTimerRef.current = null;
        }

        if (visible && pending) {
            AsyncStorage.setItem(STORAGE_COOLDOWN_UNTIL, String(Date.now() + SHOWN_COOLDOWN_MS)).catch(() => {});
            autoHideTimerRef.current = setTimeout(() => {
                markDismissed(pending, SHOWN_COOLDOWN_MS);
            }, AUTO_HIDE_MS);
        }

        return () => {
            if (autoHideTimerRef.current) {
                clearTimeout(autoHideTimerRef.current);
                autoHideTimerRef.current = null;
            }
        };
    }, [visible, pending, slideAnim, markDismissed]);

    if (!visible) return null;

    const handleOpenChat = () => {
        const target = pending;
        markDismissed(target, SHOWN_COOLDOWN_MS);
        RootNavigation.navigate('Chat', {
            chatType: 'direct',
            chatId: target.chat_id,
            operatorId: target.operator_id,
            name: target.operator_name,
            avatar_url: target.operator_avatar,
            is_online: Boolean(target.is_online),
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
                        {pending.is_online && <View style={styles.onlineDot} />}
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
                            markDismissed(pending, DISMISS_COOLDOWN_MS);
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
