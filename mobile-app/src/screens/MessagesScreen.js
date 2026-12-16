import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, FlatList, Image, TouchableOpacity, TextInput, Alert, InteractionManager, Platform } from 'react-native';
import FioraLoader from '../components/ui/FioraLoader';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../contexts/ThemeContext';
import { API_URL, AGENCY_SYSTEM_ENABLED } from '../config';
import VipFrame from '../components/ui/VipFrame';
import VipBadge from '../components/ui/VipBadge';
import AgencyBadge from '../components/ui/AgencyBadge';
import GlassCard from '../components/ui/GlassCard';
import SkeletonCard from '../components/ui/SkeletonCard';
import AnimatedEmptyState from '../components/ui/AnimatedEmptyState';
import PremiumCoinCard from '../components/hero/PremiumCoinCard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getStreakAppearance } from '../utils/streakTheme';
import { scheduleAfterTabTransition } from '../utils/useScreenActive';

const MONTH_SHORT_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

const formatChatTimeLabel = (isoString) => {
    if (!isoString) return '';
    try {
        const date = new Date(isoString);
        if (Number.isNaN(date.getTime())) return '';
        const now = new Date();
        const isToday =
            date.getFullYear() === now.getFullYear() &&
            date.getMonth() === now.getMonth() &&
            date.getDate() === now.getDate();
        if (isToday) {
            const hr = String(date.getHours()).padStart(2, '0');
            const min = String(date.getMinutes()).padStart(2, '0');
            return `${hr}:${min}`;
        }
        const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const isYesterday =
            date.getFullYear() === yesterday.getFullYear() &&
            date.getMonth() === yesterday.getMonth() &&
            date.getDate() === yesterday.getDate();
        if (isYesterday) return 'Dün';
        return `${date.getDate()} ${MONTH_SHORT_TR[date.getMonth()] || ''}`.trim();
    } catch (e) {
        return '';
    }
};

const OnlinePulse = ({ themeMode, theme }) => {
    return (
        <View style={[
            styles.onlineBadge,
            { borderColor: themeMode === 'dark' ? '#0f172a' : theme.colors.background }
        ]} />
    );
};

import { useChat } from '../contexts/ChatContext';

export default function MessagesScreen({ navigation, route }) {
    const { fetchUnreadCount, balance, fetchBalance, user: contextUser, socket, ensureSocketConnected } = useChat();
    const user = contextUser || route.params?.user || {};

    const insets = useSafeAreaInsets();
    const { theme, themeMode } = useTheme();
    const [searchText, setSearchText] = useState('');
    const [showSearch, setShowSearch] = useState(false);
    const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'unread'
    const [chats, setChats] = useState([]);
    const [loading, setLoading] = useState(true);
    const [page, setPage] = useState(0);
    const [loadingMore, setLoadingMore] = useState(false);
    const [hasMore, setHasMore] = useState(true);
    const [pendingInvitations, setPendingInvitations] = useState([]);
    const [familyChat, setFamilyChat] = useState(null);
    const isFocusedRef = useRef(false);
    const realtimeRefreshTimerRef = useRef(null);
    const lastChatsSyncRef = useRef(0);
    const lastAuxSyncRef = useRef(0);

    useFocusEffect(
        React.useCallback(() => {
            isFocusedRef.current = true;
            const task = scheduleAfterTabTransition(() => {
                if (!isFocusedRef.current) return;
                ensureSocketConnected?.();
                if (user?.id) {
                    const now = Date.now();
                    if (now - lastChatsSyncRef.current > 4000) {
                        lastChatsSyncRef.current = now;
                        fetchChats(0, true);
                        fetchUnreadCount(user.id);
                    }
                    if (now - lastAuxSyncRef.current > 20000) {
                        lastAuxSyncRef.current = now;
                        fetchBalance(user.id);
                        fetchInvitations();
                        fetchFamilyChat();
                    }
                } else {
                    setLoading(false);
                }
            });
            return () => {
                isFocusedRef.current = false;
                task?.cancel?.();
                if (realtimeRefreshTimerRef.current) {
                    clearTimeout(realtimeRefreshTimerRef.current);
                    realtimeRefreshTimerRef.current = null;
                }
            };
        }, [user?.id, ensureSocketConnected])
    );

    // Instant real-time socket listener for incoming/outgoing messages
    useEffect(() => {
        if (!socket || !user?.id) return;

        const handleRealtimeUpdate = (data) => {
            // Skip redundant list reloads while MessagesScreen is blurred behind ChatScreen;
            // useFocusEffect refreshes when returning. Coalesce bursts while focused.
            if (!isFocusedRef.current) return;
            if (realtimeRefreshTimerRef.current) {
                clearTimeout(realtimeRefreshTimerRef.current);
            }
            realtimeRefreshTimerRef.current = setTimeout(() => {
                realtimeRefreshTimerRef.current = null;
                if (!isFocusedRef.current) return;
                console.log('[MessagesScreen] Realtime socket update:', data);
                fetchChats(0, true);
                fetchUnreadCount(user.id);
                fetchFamilyChat();
            }, 250);
        };

        const handleStreakUpdated = (payload) => {
            if (!payload?.chatId) return;
            setChats(prev => prev.map(c => {
                if (String(c.id) !== String(payload.chatId)) return c;
                return {
                    ...c,
                    streak_count: payload.streak ?? c.streak_count,
                    streak_longest: payload.longestStreak ?? c.streak_longest,
                    streak_completed_today: payload.completedToday ?? c.streak_completed_today,
                    streak_user_sent_today: payload.userSentToday ?? c.streak_user_sent_today,
                    streak_operator_sent_today: payload.operatorSentToday ?? c.streak_operator_sent_today,
                    streak_at_risk: payload.atRisk ?? c.streak_at_risk,
                    streak_tier: payload.tier ?? c.streak_tier,
                    streak_badge_label: payload.badgeLabel ?? c.streak_badge_label,
                };
            }));
        };

        socket.on('new_message', handleRealtimeUpdate);
        socket.on('receive_message', handleRealtimeUpdate);
        socket.on('chat_updated', handleRealtimeUpdate);
        socket.on('message_sent', handleRealtimeUpdate);
        socket.on('chat_streak_updated', handleStreakUpdated);
        socket.on('panel_presence_changed', handleRealtimeUpdate);
        socket.on('user_presence_changed', handleRealtimeUpdate);

        return () => {
            if (realtimeRefreshTimerRef.current) {
                clearTimeout(realtimeRefreshTimerRef.current);
                realtimeRefreshTimerRef.current = null;
            }
            socket.off('new_message', handleRealtimeUpdate);
            socket.off('receive_message', handleRealtimeUpdate);
            socket.off('chat_updated', handleRealtimeUpdate);
            socket.off('message_sent', handleRealtimeUpdate);
            socket.off('chat_streak_updated', handleStreakUpdated);
            socket.off('panel_presence_changed', handleRealtimeUpdate);
            socket.off('user_presence_changed', handleRealtimeUpdate);
        };
    }, [socket, user?.id]);

    const fetchInvitations = async () => {
        if (!AGENCY_SYSTEM_ENABLED) return;
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;
            const inviteRes = await axios.get(`${API_URL}/agency/my-invitations`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (inviteRes.data) {
                setPendingInvitations(inviteRes.data);
            }
        } catch (error) {
            console.log('Error fetching pending invitations in MessagesScreen:', error.message);
        }
    };

    const fetchFamilyChat = async () => {
        // Aile sistemi deaktif edildi
        setFamilyChat(null);
    };

    const handleAcceptInvitation = async (inviteId) => {
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;

            const res = await axios.post(`${API_URL}/agency/invitations/${inviteId}/accept`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (res.data && res.data.success) {
                Alert.alert('Başarılı', res.data.message || 'Ajans davetini başarıyla kabul ettiniz!');
                setPendingInvitations(prev => prev.filter(inv => inv.id !== inviteId));
                fetchChats(0, true);
            } else {
                Alert.alert('Hata', res.data?.error || 'Davet kabul edilemedi.');
            }
        } catch (error) {
            console.error('[MessagesScreen] Accept invite error:', error);
            const errMsg = error.response?.data?.error || 'Davet kabul edilirken bir hata oluştu.';
            Alert.alert('Hata', errMsg);
        }
    };

    const handleRejectInvitation = async (inviteId) => {
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;

            const res = await axios.post(`${API_URL}/agency/invitations/${inviteId}/reject`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (res.data && res.data.success) {
                Alert.alert('Başarılı', 'Ajans davetini reddettiniz.');
                setPendingInvitations(prev => prev.filter(inv => inv.id !== inviteId));
            } else {
                Alert.alert('Hata', res.data?.error || 'Davet reddedilemedi.');
            }
        } catch (error) {
            console.error('[MessagesScreen] Reject invite error:', error);
            const errMsg = error.response?.data?.error || 'Davet reddedilirken bir hata oluştu.';
            Alert.alert('Hata', errMsg);
        }
    };

    const fetchChats = async (pageNum = 0, isRefresh = false) => {
        if (!isRefresh && !hasMore) return;

        try {
            if (isRefresh) {
                // Keep current chats but show loading if desired
            } else if (pageNum > 0) {
                setLoadingMore(true);
            }
            
            const limit = 10;
            const res = await axios.get(`${API_URL}/users/${user.id}/chats?limit=${limit}&offset=${pageNum * limit}`);
            
            if (res.data.length < limit) {
                setHasMore(false);
            } else {
                setHasMore(true);
            }

            if (isRefresh || pageNum === 0) {
                setChats(res.data);
            } else {
                setChats(prev => {
                    const newItems = res.data.filter(newItem => !prev.some(existing => existing.id === newItem.id));
                    return [...prev, ...newItems];
                });
            }
            setPage(pageNum);
        } catch (error) {
            console.error('Fetch Chats Error:', error);
        } finally {
            setLoading(false);
            setLoadingMore(false);
        }
    };

    const { filteredChats, filterCounts } = React.useMemo(() => {
        // Create a copy of existing chats and merge pending invitations into them
        let mergedChats = chats.map(chat => {
            if (!pendingInvitations || pendingInvitations.length === 0) return chat;
            
            // Find if there is a pending invitation from this operator
            const invite = pendingInvitations.find(inv => inv.owner_id?.toString() === chat.operator_id?.toString());
            if (invite) {
                const inviteTime = invite.created_at ? new Date(invite.created_at).getTime() : 0;
                const lastMsgTime = chat.last_message_at ? new Date(chat.last_message_at).getTime() : 0;
                
                return {
                    ...chat,
                    is_agency_invite: true,
                    agency_invite_id: invite.id,
                    agency_name: invite.agency_name,
                    // If invitation is newer or no messages exist, show invitation text
                    last_message: `${invite.agency_name} ajansına katılmanız için davet gönderdi.`,
                    last_message_at: inviteTime > lastMsgTime ? invite.created_at : chat.last_message_at
                };
            }
            return chat;
        });

        // Add virtual chat items for invitations that don't match any existing chat
        if (pendingInvitations && pendingInvitations.length > 0) {
            pendingInvitations.forEach(invite => {
                const exists = chats.some(chat => chat.operator_id?.toString() === invite.owner_id?.toString());
                if (!exists) {
                    mergedChats.push({
                        id: `virtual-invite-${invite.id}`,
                        operator_id: invite.owner_id,
                        user_id: user.id,
                        last_message_at: invite.created_at,
                        last_message: `${invite.agency_name} ajansına katılmanız için davet gönderdi.`,
                        unread_count: 0,
                        name: invite.owner_name || invite.owner_username || 'Ajans Sahibi',
                        avatar_url: invite.owner_avatar,
                        vip_level: 0,
                        is_verified: true,
                        gender: 'kadin',
                        is_online: true,
                        is_agency_invite: true,
                        agency_invite_id: invite.id,
                        agency_name: invite.agency_name
                    });
                }
            });
        }

        if (familyChat) {
            mergedChats = [
                familyChat,
                ...mergedChats.filter(chat => chat.id?.toString() !== familyChat.id.toString())
            ];
        }

        const unreadCount = mergedChats.filter(c => (c.unread_count || 0) > 0 || c.is_agency_invite).length;

        let result = searchText
            ? mergedChats.filter(chat => chat.name?.toLowerCase().includes(searchText.toLowerCase()))
            : [...mergedChats];

        if (activeFilter === 'unread') {
            result = result.filter(chat => (chat.unread_count || 0) > 0 || chat.is_agency_invite);
        }

        // Sort: Strictly by date (Newest First) - with NaN protection
        const sorted = [...result].sort((a, b) => {
            if (a.is_family_chat) return -1;
            if (b.is_family_chat) return 1;

            const timeA = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
            const timeB = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
            
            // Handle invalid dates
            const finalA = isNaN(timeA) ? 0 : timeA;
            const finalB = isNaN(timeB) ? 0 : timeB;
            
            return finalB - finalA;
        });

        return {
            filteredChats: sorted,
            filterCounts: {
                all: mergedChats.length,
                unread: unreadCount,
            },
        };
    }, [chats, pendingInvitations, familyChat, searchText, activeFilter, user?.id]);

    const renderChatItem = React.useCallback(({ item, index }) => {
        const hasUnread = item.unread_count > 0;
        const isFamilyChat = item.is_family_chat;
        const streakLook = !isFamilyChat ? getStreakAppearance(item.streak_count, item.streak_tier) : null;
        const formatLastMessage = (msg, type) => {
            if (!msg) return 'Sohbet Başladı 💬';
            
            if (msg.includes('{"latitude"')) return '📍 Konum Gönderildi';
            if (msg.includes('{"assetId"')) return '📷 Fotoğraf';
            if (msg.includes('{"duration"') && !msg.includes('"callType"')) return '🎤 Ses Mesajı';
            if (msg.includes('{"type":"video"')) return '🎥 Video';
            if (msg.includes('"callType"') || msg.includes('"status"') || type === 'call_audio' || type === 'call_video' || type === 'call_stub') {
                try {
                    const parsed = typeof msg === 'string' && msg.startsWith('{') ? JSON.parse(msg) : {};
                    const isVideo = parsed.callType === 'video' || type === 'call_video';
                    const icon = isVideo ? '📹' : '📞';
                    if (parsed.status === 'rejected') return `${icon} Reddedilen Arama`;
                    if (parsed.status === 'missed') return `${icon} Cevapsız Arama`;
                    if (parsed.status === 'busy') return `${icon} Arama Meşgul`;
                    if (parsed.status === 'cancelled') return `${icon} İptal Edilen Arama`;
                    return `${icon} ${isVideo ? 'Görüntülü Arama' : 'Sesli Arama'}`;
                } catch (e) {
                    return type === 'call_video' ? '📹 Görüntülü Arama' : '📞 Sesli Arama';
                }
            }

            if (type === 'locked_video') return '🔒 Kilitli Video';
            if (type === 'video') return '🎥 Video';
            if (type === 'locked_image') return '🔒 Kilitli Fotoğraf';
            if (type === 'image') return '📷 Fotoğraf';
            if (type === 'audio') return '🎤 Ses Mesajı';
            if (type === 'gift') return '🎁 Hediye';

            // If it's a URL (Video, Audio, or Image)
            if (msg.startsWith('http')) {
                if (msg.includes('/video/') || msg.match(/\.(mp4|mov|webm|m4v|avi)(\?.*)?$/i)) {
                    return '🎥 Video';
                }
                if (msg.includes('/audio/') || msg.includes('audio') || msg.match(/\.(m4a|mp3|wav|ogg)(\?.*)?$/i)) {
                    return '🎤 Ses Mesajı';
                }
                if (msg.includes('/image/') || msg.includes('cloudinary') || msg.match(/\.(jpg|jpeg|png|webp|gif)(\?.*)?$/i)) {
                    return '📷 Fotoğraf';
                }
            }
            
            return msg;
        };

        return (
            <View>
                <TouchableOpacity
                    onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        navigation.navigate('Chat', {
                            chatType: isFamilyChat ? 'family' : 'direct',
                            familyId: item.family_id,
                            operatorId: isFamilyChat ? null : (item.operator_id === user.id ? item.user_id : item.operator_id),
                            chatId: isFamilyChat || item.id.toString().startsWith('virtual-invite-') ? null : item.id,
                            name: item.name,
                            gender: item.gender,
                            avatar_url: item.avatar_url,
                            is_online: Boolean(item.is_online),
                            vip_level: item.vip_level || 0,
                            user,
                            initialStreak: streakLook ? {
                                streak: Number(item.streak_count || 0),
                                longestStreak: Number(item.streak_longest || 0),
                                completedToday: Boolean(item.streak_completed_today),
                                userSentToday: Boolean(item.streak_user_sent_today),
                                operatorSentToday: Boolean(item.streak_operator_sent_today),
                                atRisk: Boolean(item.streak_at_risk),
                                tier: item.streak_tier || streakLook.tier,
                                badgeLabel: item.streak_badge_label || streakLook.title,
                            } : null
                        });
                    }}
                    style={{ marginBottom: 0 }} // Removed margin entirely to eliminate the gap line
                    activeOpacity={0.7}
                >
                    <View
                        style={[
                            styles.chatItem,
                            (hasUnread || item.is_agency_invite || isFamilyChat)
                                ? { borderLeftColor: '#ec4899', borderLeftWidth: 4, backgroundColor: 'rgba(255, 255, 255, 0.03)' } // Slight highlight for unread
                                : (streakLook && Number(item.streak_count || 0) >= 3
                                    ? { borderLeftColor: streakLook.colors[0], borderLeftWidth: 3, backgroundColor: streakLook.glowBg }
                                    : {})
                        ]}
                    >
                        <View style={styles.avatarContainer}>
                            {isFamilyChat ? (
                                <Image
                                    source={{ uri: item.avatar_url || 'https://ui-avatars.com/api/?name=Aile&background=ec4899&color=fff' }}
                                    style={styles.familyChatAvatar}
                                />
                            ) : (
                                <VipFrame
                                    level={item.gender === 'coin_bayisi' ? 'dealer' : (item.vip_level || 0)}
                                    avatar={item.avatar_url}
                                    gender={item.gender}
                                    size={56}
                                    isStatic={true}
                                />
                            )}
                            {isFamilyChat ? (
                                <View style={[styles.onlineBadge, { backgroundColor: '#ec4899', width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', borderColor: themeMode === 'dark' ? '#0f172a' : theme.colors.background }]}>
                                    <Ionicons name="people" size={10} color="white" />
                                </View>
                            ) : item.is_agency_invite ? (
                                <View style={[styles.onlineBadge, { backgroundColor: '#ec4899', width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center', borderColor: themeMode === 'dark' ? '#0f172a' : theme.colors.background }]}>
                                    <Ionicons name="flash" size={8} color="white" />
                                </View>
                            ) : item.is_online ? (
                                <OnlinePulse themeMode={themeMode} theme={theme} />
                            ) : null}
                        </View>
 
                        <View style={styles.content}>
                            <View style={styles.mainContent}>
                                <View style={styles.textContainer}>
                                    <View style={styles.nameRow}>
                                        <Text style={[styles.name, { color: theme.colors.text }]} numberOfLines={1}>
                                            {item.name}
                                        </Text>
 
                                        {isFamilyChat ? (
                                            <LinearGradient
                                                colors={['#ec4899', '#8b5cf6']}
                                                start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                                                style={[styles.vipBadge, { marginLeft: 6 }]}
                                            >
                                                <Text style={styles.vipText}>AİLE</Text>
                                            </LinearGradient>
                                        ) : item.is_agency_invite ? (
                                            <LinearGradient
                                                colors={['#ec4899', '#8b5cf6']}
                                                start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                                                style={[styles.vipBadge, { marginLeft: 6 }]}
                                            >
                                                <Text style={styles.vipText}>AJANS DAVETİ</Text>
                                            </LinearGradient>
                                        ) : (
                                            <>
                                                <VipBadge level={item.vip_level} style={{ marginLeft: 2 }} />
                                                {(item.agency_name || item.agencyName) && (
                                                    <AgencyBadge agencyName={item.agency_name || item.agencyName} size={16} style={{ marginLeft: 4 }} />
                                                )}
                                            </>
                                        )}
                                        <Ionicons name="checkmark-circle" size={14} color="#3b82f6" style={{ marginLeft: 4 }} />
                                        {streakLook && (
                                            <View
                                                style={[
                                                    styles.streakPill,
                                                    {
                                                        backgroundColor: streakLook.glowBg,
                                                        borderColor: streakLook.borderColor,
                                                    },
                                                ]}
                                            >
                                                <Ionicons name={streakLook.icon} size={9.5} color={streakLook.colors[0]} />
                                                <Text style={[styles.streakPillText, { color: streakLook.textColor }]}>
                                                    {streakLook.label}
                                                </Text>
                                                {item.streak_at_risk && (
                                                    <View style={styles.streakRiskDot} />
                                                )}
                                            </View>
                                        )}
                                    </View>
                                    {item.is_agency_invite ? (
                                        <Text
                                            style={[
                                                styles.lastMsg,
                                                {
                                                    color: themeMode === 'dark' ? '#f472b6' : '#db2777',
                                                    fontWeight: '600',
                                                }
                                            ]}
                                            numberOfLines={1}
                                        >
                                            {item.last_message}
                                        </Text>
                                    ) : (
                                        <Text
                                            style={[
                                                styles.lastMsg,
                                                {
                                                    color: hasUnread ? theme.colors.text : theme.colors.textSecondary,
                                                    fontWeight: hasUnread ? '700' : '400',
                                                }
                                            ]}
                                            numberOfLines={1}
                                        >
                                            {formatLastMessage(item.last_message, item.last_message_type)}
                                        </Text>
                                    )}
                                </View>
 
                                <View style={styles.metaContainer}>
                                    <Text style={[
                                        styles.time,
                                        {
                                            color: hasUnread ? theme.colors.primary : theme.colors.textSecondary,
                                            opacity: hasUnread ? 1 : 0.6
                                        }
                                    ]}>
                                        {formatChatTimeLabel(item.last_message_at)}
                                    </Text>
                                    {hasUnread && (
                                        <LinearGradient
                                            colors={['#ec4899', '#8b5cf6']}
                                            start={{ x: 0, y: 0 }}
                                            end={{ x: 1, y: 1 }}
                                            style={styles.unreadBadge}
                                        >
                                            <Text style={styles.unreadText}>{item.unread_count}</Text>
                                        </LinearGradient>
                                    )}
                                </View>
                            </View>
                        </View>
                    </View>
                </TouchableOpacity>
            </View>
        );
    }, [user, navigation, themeMode, theme]);

    const handleCoinPress = React.useCallback(() => navigation.navigate('Shop'), [navigation]);
    const handleExplorePress = React.useCallback(() => navigation.navigate('Keşfet'), [navigation]);
    const handleResellerPress = React.useCallback(() => {
        navigation.navigate('OperatorProfile', {
            operator: { id: 66, user_id: 66, name: 'FS Coin Bayi', display_name: 'FS Coin Bayi' },
            user
        });
    }, [navigation, user]);

    const coinBannerElement = React.useMemo(() => (
        <PremiumCoinCard
            onCoinPress={handleCoinPress}
            onExplorePress={handleExplorePress}
            onResellerPress={handleResellerPress}
        />
    ), [handleCoinPress, handleExplorePress, handleResellerPress]);

    const listHeaderComponent = React.useMemo(() => {
        const isDark = themeMode === 'dark';
        const filterTabs = [
            { key: 'all', label: 'Tümü', count: 0 },
            { key: 'unread', label: 'Okunmamış', count: filterCounts.unread },
        ];

        return (
            <>
                <View style={{ height: insets.top + 10 }} />
                {coinBannerElement}

                <View style={[styles.headerContainer, { zIndex: 100 }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                        <Text style={[styles.title, { color: theme.colors.text }]} numberOfLines={1}>Sohbetler</Text>
                    </View>
                    <TouchableOpacity
                        onPress={() => setShowSearch(prev => !prev)}
                        style={{
                            padding: 8,
                            borderRadius: 20,
                            backgroundColor: showSearch ? 'rgba(139, 92, 246, 0.2)' : 'transparent'
                        }}
                    >
                        <Ionicons name="search-outline" size={24} color={showSearch ? '#8b5cf6' : theme.colors.text} />
                    </TouchableOpacity>
                </View>

                {/* Filter Pills */}
                <View style={styles.filterPillsRow}>
                    {filterTabs.map(tab => {
                        const isActive = activeFilter === tab.key;
                        return (
                            <TouchableOpacity
                                key={tab.key}
                                activeOpacity={0.8}
                                onPress={() => setActiveFilter(tab.key)}
                                style={styles.filterPillTouch}
                            >
                                {isActive ? (
                                    <LinearGradient
                                        colors={['#ec4899', '#8b5cf6']}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 0 }}
                                        style={styles.filterPillActive}
                                    >
                                        <Text style={styles.filterPillTextActive}>{tab.label}</Text>
                                        {tab.count > 0 && (
                                            <View style={styles.filterCountChipActive}>
                                                <Text style={styles.filterCountTextActive}>{tab.count}</Text>
                                            </View>
                                        )}
                                    </LinearGradient>
                                ) : (
                                    <View
                                        style={[
                                            styles.filterPillInactive,
                                            {
                                                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
                                                borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.08)',
                                            }
                                        ]}
                                    >
                                        <Text style={[styles.filterPillTextInactive, { color: theme.colors.textSecondary }]}>
                                            {tab.label}
                                        </Text>
                                        {tab.count > 0 && (
                                            <View style={[
                                                styles.filterCountChipInactive,
                                                { backgroundColor: isDark ? 'rgba(236, 72, 153, 0.22)' : 'rgba(236, 72, 153, 0.14)' }
                                            ]}>
                                                <Text style={[styles.filterCountTextInactive, { color: isDark ? '#F9A8D4' : '#DB2777' }]}>
                                                    {tab.count}
                                                </Text>
                                            </View>
                                        )}
                                    </View>
                                )}
                            </TouchableOpacity>
                        );
                    })}
                </View>

                {/* Search Bar */}
                {showSearch && (
                    <View style={{ paddingHorizontal: 20, marginBottom: 12 }}>
                        <View style={{
                            flexDirection: 'row', alignItems: 'center',
                            backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)',
                            borderRadius: 12, paddingHorizontal: 12, height: 46
                        }}>
                            <Ionicons name="search" size={20} color={theme.colors.textSecondary} style={{ marginRight: 10 }} />
                            <TextInput
                                placeholder="Sohbetlerde ara..."
                                placeholderTextColor={theme.colors.textSecondary}
                                style={{ flex: 1, color: theme.colors.text, fontSize: 14 }}
                                value={searchText}
                                onChangeText={setSearchText}
                            />
                            {searchText.length > 0 && (
                                <TouchableOpacity onPress={() => setSearchText('')}>
                                    <Ionicons name="close-circle" size={18} color={theme.colors.textSecondary} />
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                )}
            </>
        );
    }, [insets.top, coinBannerElement, themeMode, theme, showSearch, searchText, activeFilter, filterCounts]);

    const chatKeyExtractor = React.useCallback((item) => item.id.toString(), []);

    return (
        <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
            {themeMode === 'dark' && (
                <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    <LinearGradient
                        colors={theme.gradients.dark}
                        style={StyleSheet.absoluteFill}
                    />
                </View>
            )}

            {loading ? (
                <View style={{ paddingTop: 40 }}>
                    {[...Array(5)].map((_, i) => <SkeletonCard key={i} />)}
                </View>
            ) : (
                <FlatList
                    data={filteredChats}
                    keyExtractor={chatKeyExtractor}
                    renderItem={renderChatItem}
                    initialNumToRender={10}
                    maxToRenderPerBatch={8}
                    updateCellsBatchingPeriod={40}
                    windowSize={11}
                    removeClippedSubviews={Platform.OS === 'android'}
                    contentContainerStyle={styles.list}
                    showsVerticalScrollIndicator={false}
                    onEndReached={() => {
                        if (!loadingMore && hasMore && !searchText && activeFilter === 'all') {
                            fetchChats(page + 1);
                        }
                    }}
                    onEndReachedThreshold={0.5}
                    ListFooterComponent={
                        loadingMore ? (
                            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                                <FioraLoader size="small" color={theme.colors.primary} />
                            </View>
                        ) : (!hasMore && filteredChats.length > 5) ? (
                            <View style={{ paddingVertical: 30, alignItems: 'center', opacity: 0.5 }}>
                                <Ionicons name="checkmark-done-circle-outline" size={24} color={theme.colors.textSecondary} />
                                <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 4 }}>Tüm mesajları görüntülediniz</Text>
                            </View>
                        ) : <View style={{ height: 20 }} />
                    }
                    ListHeaderComponent={listHeaderComponent}
                    ListEmptyComponent={!loading && (
                        <AnimatedEmptyState
                            icon={activeFilter === 'unread' ? 'mail-open-outline' : 'chatbubble-ellipses-outline'}
                            title={
                                activeFilter === 'unread'
                                    ? 'Okunmamış Mesaj Yok'
                                    : 'Sohbet Kutusu Boş'
                            }
                            description="Henüz kimseyle mesajlaşmadın. Keşfet sekmesinden yeni insanlarla tanışmaya başla!"
                            colors={['#ec4899', '#8b5cf6']}
                        />
                    )}
                />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    headerContainer: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 20,
        marginTop: 10,
        marginBottom: 10,
    },
    filterPillsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 20,
        marginBottom: 12,
        gap: 8,
    },
    filterPillTouch: {
        borderRadius: 16,
    },
    filterPillActive: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 13,
        paddingVertical: 6.5,
        borderRadius: 16,
        gap: 6,
    },
    filterPillInactive: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        borderWidth: 1,
        gap: 6,
    },
    filterPillTextActive: {
        color: '#FFFFFF',
        fontSize: 12.5,
        fontWeight: '700',
    },
    filterPillTextInactive: {
        fontSize: 12.5,
        fontWeight: '600',
    },
    filterCountChipActive: {
        backgroundColor: 'rgba(255, 255, 255, 0.24)',
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 9,
    },
    filterCountTextActive: {
        color: '#FFFFFF',
        fontSize: 10.5,
        fontWeight: '800',
    },
    filterCountChipInactive: {
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 9,
    },
    filterCountTextInactive: {
        fontSize: 10.5,
        fontWeight: '800',
    },
    title: {
        fontSize: 28,
        fontWeight: '700', // One step thinner
        letterSpacing: -0.5,
        textShadowColor: 'rgba(0, 0, 0, 0.2)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
    },
    list: {
        paddingBottom: 130,
        paddingTop: 10,
    },
    chatItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 14,
        paddingLeft: 12,
        paddingRight: 20,
        borderRadius: 0, 
        backgroundColor: 'transparent', // Fully transparent to match the screen background
        overflow: 'hidden',
    },
    avatarContainer: {
        position: 'relative',
        marginRight: 16,
    },
    familyChatAvatar: {
        width: 56,
        height: 56,
        borderRadius: 16,
        borderWidth: 2,
        borderColor: '#ec4899',
        backgroundColor: '#1f1232',
    },
    onlineBadge: {
        position: 'absolute',
        right: -2,
        bottom: -2,
        width: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: '#10b981',
        borderWidth: 2,
        zIndex: 999,
        elevation: 999,
    },
    unreadBadge: {
        borderRadius: 12,
        minWidth: 24,
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 6,
        marginTop: 6,
        shadowColor: '#ec4899',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.5,
        shadowRadius: 4,
        elevation: 4,
    },
    unreadText: {
        color: 'white',
        fontSize: 12,
        fontWeight: '900',
    },
    streakPill: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
        gap: 2.5,
        paddingHorizontal: 5.5,
        paddingVertical: 1.5,
        borderRadius: 7,
        borderWidth: 1,
        marginLeft: 5,
    },
    streakPillText: {
        fontSize: 9.5,
        fontWeight: '800',
        letterSpacing: 0.1,
    },
    streakRiskDot: {
        width: 4,
        height: 4,
        borderRadius: 2,
        backgroundColor: '#fbbf24',
        marginLeft: 1,
    },
    content: {
        flex: 1,
    },
    mainContent: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start', // Align to top
    },
    textContainer: {
        flex: 1,
        marginRight: 10,
    },
    metaContainer: {
        alignItems: 'flex-end', // Right align time and badge
        justifyContent: 'flex-start',
    },
    name: {
        fontSize: 15, // Reduced from 17
        fontWeight: 'bold',
        marginRight: 4,
        flexShrink: 1,
    },
    nameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
    },
    vipBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        marginRight: 6,
    },
    vipText: {
        color: 'white',
        fontSize: 10,
        fontWeight: '900',
        marginLeft: 2,
    },
    verifiedBadgeIcon: {
        marginLeft: 2,
    },
    lastMsg: {
        fontSize: 12, // Reduced from 14
    },
    time: {
        fontSize: 10, // Reduced from 12
        marginBottom: 6, // Space between time and badge
        fontWeight: '600',
    },
    coinBadge: {
        marginLeft: 12,
        borderRadius: 20,
        overflow: 'hidden',
        elevation: 4,
        shadowColor: '#fbbf24',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
    },
    coinGradient: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    coinText: {
        color: 'white',
        fontSize: 14,
        fontWeight: '900',
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    }
});
