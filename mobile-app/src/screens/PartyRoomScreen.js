import React, {
    useState, useEffect, useRef, useCallback, useMemo
} from 'react';
import {
    View, Text, StyleSheet, FlatList, TouchableOpacity, Image,
    Dimensions, Animated, Alert, StatusBar, Modal,
    PermissionsAndroid, Platform
} from 'react-native';
import FioraLoader from '../components/ui/FioraLoader';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAlert } from '../contexts/AlertContext';
import { useAppStore } from '../store/useAppStore';
import { useRoomStore } from '../store/useRoomStore';
import { useGiftStore } from '../store/useGiftStore';
import { API_URL } from '../config';

// Import New Modular Components
import RoomTopHeader from '../components/party-room/RoomTopHeader';
import RoomGiftBanner from '../components/party-room/RoomGiftBanner';
import RoomSeatLayout from '../components/party-room/RoomSeatLayout';
import RoomSystemMessages from '../components/party-room/RoomSystemMessages';
import RoomRightMenu from '../components/party-room/RoomRightMenu';
import RoomBottomBar from '../components/party-room/RoomBottomBar';
import GiftAnimationOverlay from '../components/party-room/GiftAnimationOverlay';

import RoomMembersPanel from '../components/party-room/RoomMembersPanel';
import MessagesBottomSheet from '../components/party-room/MessagesBottomSheet';

// Existing Sheets
import GiftPickerModal from '../components/GiftPickerModal';
import UserProfileBottomSheet from '../components/room/UserProfileBottomSheet';
import RoomSettingsBottomSheet from '../components/room/RoomSettingsBottomSheet';

const { width, height } = Dimensions.get('window');

// ─── Agora RTC Integration (Crash-safe Dynamic Require) ───────────────────
let AgoraRTC = null;
try {
    AgoraRTC = require('react-native-agora');
} catch (e) {
    console.warn('[Agora] Native module not linked. Rebuild with npx expo run:android to enable voice.');
}

const cleanUsername = (name) => {
    if (!name) return '';
    let cleaned = name.replace(/^op_/i, '');
    cleaned = cleaned.replace(/_\d+(-\d+)?$/g, '');
    if (name.toLowerCase().startsWith('op_') && cleaned.length > 0) {
        cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
    return cleaned;
};

// ─── Chat Message Row Component ───────────────────────────────────────────
const ChatMessageRow = React.memo(({ item, currentUserId }) => {
    if (item.isSystem) {
        const isGift = item.messageType === 'gift';
        
        let namePart = '';
        let actionPart = item.content;
        
        if (item.content.includes(' odaya girdi.')) {
            const parts = item.content.split(' odaya girdi.');
            namePart = '@' + cleanUsername(parts[0]);
            actionPart = ' odaya girdi.';
        } else if (item.content.includes(' koltuğa oturdu.')) {
            const parts = item.content.split(' koltuğa oturdu.');
            namePart = '@' + cleanUsername(parts[0]);
            actionPart = ' koltuğa oturdu.';
        }

        return (
            <View style={[styles.systemMsg, isGift && styles.systemMsgGift]}>
                {isGift && <Text style={styles.systemMsgIcon}>🎁 </Text>}
                {namePart ? (
                    <Text numberOfLines={3} style={styles.systemMsgText}>
                        <Text style={styles.systemMsgName}>{namePart}</Text>
                        <Text style={styles.systemMsgAction}>{actionPart}</Text>
                    </Text>
                ) : (
                    <Text style={[styles.systemMsgText, isGift && { color: '#fbbf24' }]} numberOfLines={3}>
                        {item.content}
                    </Text>
                )}
            </View>
        );
    }

    const isMe = currentUserId && item.sender?.id?.toString() === currentUserId?.toString();
    const senderNobilityKey = item.sender?.nobility_key || item.sender?.nobilityKey;
    const senderNobilityName = item.sender?.nobility_name || item.sender?.nobilityName;
    const senderNobilityNameColor = item.sender?.nobility_name_color || item.sender?.nobilityNameColor;

    return (
        <View style={styles.chatMsgRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginBottom: 2 }}>
                {senderNobilityKey && (
                    <View style={{
                        backgroundColor: `${senderNobilityNameColor || '#FFD166'}20`,
                        borderColor: senderNobilityNameColor || '#FFD166',
                        borderWidth: 1,
                        paddingHorizontal: 4,
                        paddingVertical: 1,
                        borderRadius: 6,
                        flexDirection: 'row',
                        alignItems: 'center',
                    }}>
                        <Ionicons name="shield-checkmark" size={8} color={senderNobilityNameColor || '#FFD166'} />
                        <Text style={{ color: senderNobilityNameColor || '#FFD166', fontSize: 7, fontWeight: '900', marginLeft: 1 }}>
                            {senderNobilityName}
                        </Text>
                    </View>
                )}
                <Text style={[
                    styles.chatSender, 
                    isMe && styles.chatSenderMe,
                    senderNobilityNameColor && { color: senderNobilityNameColor }
                ]}>
                    {cleanUsername(item.sender?.display_name || item.sender?.username) || 'Katılımcı'}
                </Text>
            </View>
            <Text style={styles.chatMsgText}>{item.content}</Text>
        </View>
    );
});

export default function PartyRoomScreen({ route, navigation }) {
    console.log("RENDER PartyRoomScreen");
    const { room: routeRoom } = route.params;
    const insets = useSafeAreaInsets();
    const { showAlert } = useAlert();
    const { user: currentUser, balance, setBalance, syncBalanceWithServer, unreadCount, performanceMode } = useAppStore();

    // ── Store selectors (Zustand) ─────────────────────────────────────────────
    const room          = useRoomStore(s => s.room);
    const seats         = useRoomStore(s => s.seats);
    const members       = useRoomStore(s => s.members);
    const messages      = useRoomStore(s => s.messages);
    const onlineCount   = useRoomStore(s => s.onlineCount);
    const isLoading     = useRoomStore(s => s.isLoading);
    const error         = useRoomStore(s => s.error);
    const currentGiftBanner = useRoomStore(s => s.currentGiftBanner);
    const isMicEnabled  = useRoomStore(s => s.isMicEnabled);
    const isSpeakerEnabled = useRoomStore(s => s.isSpeakerEnabled);
    const lastModerationEvent = useRoomStore(s => s.lastModerationEvent);
    
    const { joinRoom, leaveRoom, takeSeat, leaveSeat,
            toggleSeatMute, lockSeat, sendMessage,
            toggleMic, toggleSpeaker, setSpeakingUsers } = useRoomStore();
    const { openGiftPicker, isVisible: isGiftVisible, closeGiftPicker } = useGiftStore();

    // ── Local UI state ────────────────────────────────────────────────────────
    const [inputText, setInputText] = useState('');
    const [chatExpanded, setChatExpanded] = useState(false);
    const [settingsVisible, setSettingsVisible] = useState(false);
    const [membersVisible, setMembersVisible] = useState(false);
    const [inboxVisible, setInboxVisible] = useState(false);
    const [inboxActiveChatUser, setInboxActiveChatUser] = useState(null);
    const [profileSheet, setProfileSheet] = useState({ visible: false, user: null, seat: null });
    const [emojiPickerVisible, setEmojiPickerVisible] = useState(false);
    const [isAgoraInitialized, setIsAgoraInitialized] = useState(false);

    const handleSendReaction = (emoji) => {
        const SocketService = require('../services/SocketService').default;
        SocketService.sendReaction(currentRoom.id, emoji);
        setEmojiPickerVisible(false);
    };

    const handleOpenInboxWithUser = (targetUser) => {
        setInboxActiveChatUser(targetUser);
        setInboxVisible(true);
    };

    const chatRef = useRef(null);
    const agoraRef = useRef(null);
    const lastSpeakingRef = useRef('');

    // ── Derived ───────────────────────────────────────────────────────────────
    const currentRoom = room || routeRoom;
    const isHost = useMemo(
        () => currentUser?.id && currentRoom?.host_id?.toString() === currentUser.id?.toString(),
        [currentUser, currentRoom]
    );
    const mySeat = useMemo(
        () => seats.find(s => s.user_id?.toString() === currentUser?.id?.toString()),
        [seats, currentUser]
    );

    const listeners = useMemo(() => {
        const seatedUserIds = new Set(
            seats
                .filter(s => s.user_id)
                .map(s => s.user_id.toString())
        );
        return members.filter(m => m.is_online && !seatedUserIds.has(m.user_id?.toString()));
    }, [members, seats]);

    const roomUsers = useMemo(() => {
        const list = [];
        if (seats && Array.isArray(seats)) {
            seats.forEach(s => {
                if (s.user_id && s.user_id?.toString() !== currentUser?.id?.toString()) {
                    list.push({
                        id: s.user_id,
                        display_name: s.display_name || s.username || 'Kullanıcı',
                        username: s.username,
                        avatar_url: s.avatar_url,
                        seat_number: s.seat_number,
                        is_seated: true,
                    });
                }
            });
        }
        if (listeners && Array.isArray(listeners)) {
            listeners.forEach(m => {
                const uid = m.user_id || m.id;
                if (uid && uid?.toString() !== currentUser?.id?.toString() && !list.some(u => u.id?.toString() === uid?.toString())) {
                    list.push({
                        id: uid,
                        display_name: m.display_name || m.username || 'Dinleyici',
                        username: m.username,
                        avatar_url: m.avatar_url,
                        is_seated: false,
                    });
                }
            });
        }
        return list;
    }, [seats, listeners, currentUser?.id]);

    // Star animation dots layout
    const stars = useMemo(() => {
        return [...Array(22)].map((_, i) => ({
            id: i,
            top: `${Math.random() * 55}%`,
            left: `${Math.random() * 100}%`,
            width: i % 3 === 0 ? 2 : 1.2,
            height: i % 3 === 0 ? 2 : 1.2,
            opacity: 0.25 + Math.random() * 0.45,
        }));
    }, []);

    // ── Initialize ────────────────────────────────────────────────────────────
    useEffect(() => {
        if (!currentUser) return;

        joinRoom(routeRoom.id);
        _initAgora(routeRoom.id);
        syncBalanceWithServer(); // Sync balance from server on entry

        return () => {
            console.log('[PartyRoomScreen] useEffect cleanup running');
            leaveRoom();
            _releaseAgora();
        };
    }, [currentUser?.id]);

    useEffect(() => {
        if (!navigation) return;

        const unsubscribe = navigation.addListener('beforeRemove', () => {
            console.log('[PartyRoomScreen] navigation beforeRemove triggered - leaving room');
            leaveRoom();
            _releaseAgora();
        });

        return unsubscribe;
    }, [navigation]);

    // ── Agora Engine State Synchronizer ────────────────────────────────────────
    const requestMicPermission = async () => {
        if (Platform.OS === 'android') {
            try {
                const granted = await PermissionsAndroid.request(
                    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
                    {
                        title: 'Mikrofon İzni',
                        message: 'Sesli sohbette konuşabilmeniz için mikrofon izni vermeniz gerekmektedir.',
                        buttonNeutral: 'Sonra Sor',
                        buttonNegative: 'İptal',
                        buttonPositive: 'İzin Ver',
                    }
                );
                return granted === PermissionsAndroid.RESULTS.GRANTED;
            } catch (err) {
                console.warn('[Permission] request error:', err);
                return false;
            }
        }
        return true;
    };

    useEffect(() => {
        if (!isAgoraInitialized || !agoraRef.current || !AgoraRTC) return;

        const syncAgora = async () => {
            try {
                if (mySeat) {
                    // Check and prompt for microphone permission first
                    const hasPermission = await requestMicPermission();
                    if (!hasPermission) {
                        console.log('[Agora] Mic permission denied!');
                        showAlert({
                            title: 'İzin Gerekli',
                            message: 'Mikrofon izni verilmediği için sesiniz gönderilemeyecektir.',
                            type: 'warning'
                        });
                        if (agoraRef.current) {
                            await agoraRef.current.muteLocalAudioStream(true);
                        }
                        return;
                    }

                    // Request a fresh publisher token from the server
                    const token = await AsyncStorage.getItem('token');
                    const res = await axios.post(`${API_URL}/rooms/${routeRoom.id}/rtc-token`, {}, {
                        headers: { Authorization: `Bearer ${token}` }
                    });

                    if (agoraRef.current) {
                        console.log('[Agora] Syncing Broadcaster role. Mic enabled:', isMicEnabled);
                        await agoraRef.current.renewToken(res.data.token);
                        console.log('[Agora] Token renewed on engine');

                        console.log("SET_ROLE_BROADCASTER_CALLED");
                        await agoraRef.current.updateChannelMediaOptions({
                            channelProfile: AgoraRTC.ChannelProfileType.ChannelProfileLiveBroadcasting,
                            clientRoleType: AgoraRTC.ClientRoleType.ClientRoleBroadcaster,
                            publishMicrophoneTrack: isMicEnabled,
                            autoSubscribeAudio: true,
                        });
                        console.log('[Agora] Client role updated via media options to Broadcaster');

                        if (isMicEnabled) {
                            console.log("ENABLE_LOCAL_AUDIO_TRUE_CALLED");
                        }
                        await agoraRef.current.enableLocalAudio(isMicEnabled);

                        if (isMicEnabled) {
                            console.log("MUTE_LOCAL_AUDIO_FALSE_CALLED");
                        }
                        await agoraRef.current.muteLocalAudioStream(!isMicEnabled);
                        console.log('[Agora] Local audio stream state set to:', isMicEnabled ? 'OPEN (Transmitting Audio)' : 'MUTED (Silent)');
                        
                        console.log("AUDIO_STATE", {
                            isSeated: !!mySeat,
                            isMicEnabled: isMicEnabled,
                            role: 'Broadcaster',
                            publishMicrophoneTrack: isMicEnabled,
                            localMuted: !isMicEnabled,
                            speakerphoneEnabled: true
                        });
                    }
                } else {
                    // Request a fresh listener token from the server
                    const token = await AsyncStorage.getItem('token');
                    const res = await axios.post(`${API_URL}/rooms/${routeRoom.id}/rtc-token`, {}, {
                        headers: { Authorization: `Bearer ${token}` }
                    });

                    if (agoraRef.current) {
                        console.log('[Agora] Syncing Audience role');
                        await agoraRef.current.renewToken(res.data.token);
                        console.log('[Agora] Token renewed on engine');
                        
                        await agoraRef.current.updateChannelMediaOptions({
                            channelProfile: AgoraRTC.ChannelProfileType.ChannelProfileLiveBroadcasting,
                            clientRoleType: AgoraRTC.ClientRoleType.ClientRoleAudience,
                            publishMicrophoneTrack: false,
                            autoSubscribeAudio: true,
                        });
                        console.log('[Agora] Client role updated via media options to Audience');
                        await agoraRef.current.enableLocalAudio(false);
                        await agoraRef.current.muteLocalAudioStream(true);
                        console.log('[Agora] Local audio stream muted for Audience');

                        console.log("AUDIO_STATE", {
                            isSeated: !!mySeat,
                            isMicEnabled: isMicEnabled,
                            role: 'Audience',
                            publishMicrophoneTrack: false,
                            localMuted: true,
                            speakerphoneEnabled: true
                        });
                    }
                }
            } catch (err) {
                console.warn('[Agora] Sync error:', err);
            }
        };

        syncAgora();
    }, [!!mySeat, isMicEnabled, isAgoraInitialized]);

    // ── Handle speaker mute (Deafen) state ────────────────────────────────────
    useEffect(() => {
        if (agoraRef.current && isAgoraInitialized) {
            console.log('[Agora] Setting mute all remote audio streams to:', !isSpeakerEnabled);
            agoraRef.current.muteAllRemoteAudioStreams(!isSpeakerEnabled);
        }
    }, [isSpeakerEnabled, isAgoraInitialized]);

    // ── User friendly connection error handling ──────────────────────────────
    useEffect(() => {
        if (error) {
            console.warn('[RoomStore ERROR logged on screen]:', error);
            showAlert({
                title: 'Bağlantı Hatası',
                message: 'Odaya bağlanılamadı. Tekrar deneniyor...',
                type: 'error'
            });
        }
    }, [error]);

    // ── Handle moderation events ──────────────────────────────────────────────
    useEffect(() => {
        if (!lastModerationEvent) return;
        const ev = lastModerationEvent;

        if (ev.type === 'kicked' && ev.targetUserId?.toString() === currentUser?.id?.toString()) {
            showAlert({
                title: 'Odadan Atıldınız',
                message: ev.reason || 'Moderatör tarafından odadan çıkarıldınız.',
                type: 'warning',
                onConfirm: () => navigation.goBack(),
            });
        }
        if (ev.type === 'room_closed') {
            showAlert({
                title: 'Oda Kapatıldı',
                message: 'Bu oda yönetici tarafından kapatıldı.',
                type: 'info',
                onConfirm: () => navigation.goBack(),
            });
        }
    }, [lastModerationEvent]);

    // ── Auto-scroll chat ──────────────────────────────────────────────────────
    useEffect(() => {
        if (messages.length > 0) {
            setTimeout(() => chatRef.current?.scrollToEnd({ animated: true }), 100);
        }
    }, [messages]);

    // ─── Agora ────────────────────────────────────────────────────────────────
    const _initAgora = async (roomId) => {
        if (!AgoraRTC) {
            console.log('[Agora] Init warning: AgoraRTC native module is null!');
            return;
        }
        try {
            console.log('[Agora] _initAgora started for room:', roomId);
            console.log("ROOM_JOIN", { roomId, userId: currentUser?.id });
            
            // Check and prompt for microphone permission first on entry
            const hasPermission = await requestMicPermission();
            console.log("MIC_PERMISSION_RESULT", hasPermission);
            if (!hasPermission) {
                console.log('[Agora] Mic permission denied on room entry!');
            }

            const token = await AsyncStorage.getItem('token');
            const res = await axios.post(`${API_URL}/rooms/${roomId}/rtc-token`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });
            console.log('[Agora] Token response received:', res.data);
            const { token: rtcToken, channelName } = res.data;
            const myAgoraUid = Number(currentUser?.id) || 0;
            
            console.log("AGORA_TOKEN", { tokenExists: !!rtcToken, channelName, uid: myAgoraUid });

            console.log('[Agora] Creating Agora engine instance...');
            const engine = await AgoraRTC.createAgoraRtcEngine();
            agoraRef.current = engine;

            console.log('[Agora] Initializing Agora engine...');
            const appId = res.data.appId;
            if (!appId) throw new Error('Agora App ID eksik.');
            console.log("AGORA_INIT", { appIdExists: !!appId });
            await engine.initialize({ appId });

            // Configure audio profile and scenario (Optimize for speech chatroom with active echo cancellation/noise suppression)
            console.log('[Agora] Configuring audio profile and scenario...');
            await engine.setAudioProfile(
                AgoraRTC.AudioProfileType.AudioProfileSpeechStandard,
                AgoraRTC.AudioScenarioType.AudioScenarioChatroom
            );

            const logVolume = (connection, speakers, speakerNumber, totalVolume) => {
                const speakingMap = {};
                if (speakers && Array.isArray(speakers)) {
                    speakers.forEach(sp => {
                        if (sp.volume > 8) {
                            const speakerUid = sp.uid === 0 ? Number(currentUser?.id) : Number(sp.uid);
                            speakingMap[speakerUid] = true;
                        }
                    });
                }
                const currentKey = Object.keys(speakingMap).sort().join(',');
                if (currentKey !== lastSpeakingRef.current) {
                    lastSpeakingRef.current = currentKey;
                    setSpeakingUsers(speakingMap);
                }
            };

            const logConnection = (connection, state, reason) => {
                console.log('[Agora Debug] Connection state changed. State:', state, 'Reason:', reason);
            };

            const logJoinSuccess = (connection, elapsed) => {
                console.log("AGORA_JOIN_SUCCESS", {
                    channel: connection.channelId,
                    callbackUid: connection.localUid,
                    expectedUid: myAgoraUid,
                    same: connection.localUid === myAgoraUid
                });
                console.log('[Agora Debug] onJoinChannelSuccess! Connection:', connection, 'Elapsed:', elapsed);
            };

            const logError = (err, msg) => {
                console.warn('[Agora Debug] onError. Error:', err, 'Message:', msg);
            };

            const logRemoteUserJoined = (connection, uid, elapsed) => {
                console.log("REMOTE_USER_JOINED", uid);
                console.log('[Agora Debug] onUserJoined:', uid);
            };

            const logRemoteAudioStateChanged = (connection, uid, state, reason, elapsed) => {
                console.log("REMOTE_AUDIO_STATE_CHANGED", { uid, state, reason });
                console.log('[Agora Debug] onRemoteAudioStateChanged:', { uid, state, reason });
            };

            const logUserOffline = (connection, uid, reason) => {
                console.log('[Agora Debug] onUserOffline:', uid, 'Reason:', reason);
            };

            const logUserMuteAudio = (connection, uid, muted) => {
                console.log('[Agora Debug] onUserMuteAudio:', uid, 'Muted:', muted);
            };

            try {
                // Method 1: registerEventHandler
                engine.registerEventHandler({
                    onJoinChannelSuccess: logJoinSuccess,
                    onError: logError,
                    onConnectionStateChanged: logConnection,
                    onAudioVolumeIndication: logVolume,
                    onUserJoined: logRemoteUserJoined,
                    onUserOffline: logUserOffline,
                    onUserMuteAudio: logUserMuteAudio,
                    onRemoteAudioStateChanged: logRemoteAudioStateChanged
                });
            } catch (regErr) {
                console.log('[Agora] registerEventHandler warning:', regErr.message);
            }

            try {
                // Method 2: addListener (EventEmitter pattern)
                engine.addListener('onJoinChannelSuccess', logJoinSuccess);
                engine.addListener('onError', logError);
                engine.addListener('onConnectionStateChanged', logConnection);
                engine.addListener('onAudioVolumeIndication', logVolume);
                engine.addListener('onUserJoined', logRemoteUserJoined);
                engine.addListener('onUserOffline', logUserOffline);
                engine.addListener('onUserMuteAudio', logUserMuteAudio);
                engine.addListener('onRemoteAudioStateChanged', logRemoteAudioStateChanged);
                console.log('[Agora] Event listeners registered via addListener successfully.');
            } catch (addErr) {
                console.log('[Agora] addListener warning:', addErr.message);
            }

            console.log('[Agora] Setting channel profile...');
            await engine.setChannelProfile(AgoraRTC.ChannelProfileType.ChannelProfileLiveBroadcasting);
            console.log('[Agora] Setting default role to Audience...');
            await engine.setClientRole(AgoraRTC.ClientRoleType.ClientRoleAudience);
            console.log('[Agora] Enabling audio stream...');
            await engine.enableAudio();
            
            console.log("ENABLE_AUDIO_CALLED");
            await engine.setEnableSpeakerphone(true);
            console.log('[Agora] Speakerphone enabled.');

            console.log("JOIN_CHANNEL_CALLED", { channelName, uid: myAgoraUid });
            console.log('[Agora] Joining channel:', channelName, 'with uid:', myAgoraUid);
            await engine.joinChannel(
                rtcToken,
                channelName,
                myAgoraUid,
                {
                    channelProfile: AgoraRTC.ChannelProfileType.ChannelProfileLiveBroadcasting,
                    clientRoleType: AgoraRTC.ClientRoleType.ClientRoleAudience,
                    publishMicrophoneTrack: false,
                    autoSubscribeAudio: true,
                }
            );
            console.log('[Agora] Joined channel successfully.');

            // Enable volume indicator: check every 400ms (Must be done after join on some devices)
            await engine.enableAudioVolumeIndication(400, 3, true);
            console.log('[Agora] Volume indication enabled after join.');
            setIsAgoraInitialized(true);
        } catch (e) {
            console.log('[Agora] Init warning:', e.message);
        }
    };

    const _releaseAgora = async () => {
        try {
            setIsAgoraInitialized(false);
            if (agoraRef.current) {
                await agoraRef.current.leaveChannel();
                try {
                    agoraRef.current.removeAllListeners();
                } catch (err) {
                    console.log('[Agora] removeAllListeners error:', err.message);
                }
                await agoraRef.current.release();
                agoraRef.current = null;
            }
        } catch {}
    };

    // ─── Seat press handler ───────────────────────────────────────────────────
    const handleSeatPress = useCallback((seat) => {
        if (seat.isMock) {
            showAlert({
                title: 'Koltuk Durumu',
                message: seat.user_id ? `${seat.display_name} bu koltukta oturuyor.` : 'Bu koltuk şu an boş.',
                type: 'info'
            });
            return;
        }

        if (!currentUser) return;
        const isMe = seat.user_id?.toString() === currentUser.id?.toString();

        if (seat.user_id) {
            const userObj = {
                id: seat.user_id,
                display_name: seat.display_name,
                username: seat.username,
                avatar_url: seat.avatar_url,
                vip_level: seat.vip_level,
            };
            setProfileSheet({ visible: true, user: userObj, seat });
            return;
        }

        // Empty seat
        if (seat.is_locked) {
            if (isHost) {
                Alert.alert('Koltuk Kilitli', 'Kilidi açmak ister misiniz?', [
                    { text: 'Kilidi Aç', onPress: () => lockSeat(seat.seat_number, false) },
                    { text: 'Vazgeç', style: 'cancel' },
                ]);
            } else {
                showAlert({ title: 'Kilitli', message: 'Bu koltuk yönetici tarafından kilitlenmiştir.', type: 'info' });
            }
            return;
        }

        // Switch seat directly if already sitting, otherwise take seat directly
        console.log('[PartyRoomScreen] handleSeatPress clicked seat:', seat.seat_number);
        takeSeat(seat.seat_number);
    }, [currentUser, mySeat, isHost, seats]);

    const handleMicToggle = () => {
        if (!mySeat) {
            showAlert({ title: 'Mikrofon', message: 'Mikrofonu kullanmak için bir koltuğa oturmalısınız.', type: 'info' });
            return;
        }
        const nextMicState = !isMicEnabled;
        toggleMic();
        toggleSeatMute(mySeat.seat_number, !nextMicState);
    };

    const handleSendMessage = () => {
        if (!inputText.trim()) return;
        sendMessage(inputText);
        setInputText('');
    };

    const handleCloseRoom = async () => {
        try {
            const token = await AsyncStorage.getItem('token');
            await axios.delete(`${API_URL}/party-rooms/${currentRoom.id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            navigation.goBack();
        } catch {
            showAlert({ title: 'Hata', message: 'Oda kapatılamadı.', type: 'error' });
        }
    };

    const renderChatMessage = React.useCallback(({ item }) => (
        <ChatMessageRow item={item} currentUserId={currentUser?.id} />
    ), [currentUser?.id]);

    const chatKeyExtractor = React.useCallback((item) => item.id?.toString() || item.createdAt || Math.random().toString(), []);

    return (
        <View style={styles.root}>
            <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

            {/* ══ LAYER 1: Background Image ════════════════════════════════════ */}
            <Image
                source={require('../../assets/roombackground.jpg')}
                style={[styles.bgImage, { opacity: 0.8 }]}
                resizeMode="cover"
            />
            {/* Dark Overlay for content readability */}
            <View style={styles.darkOverlay} pointerEvents="none" />

            {/* Sparkle Points */}
            {performanceMode !== 'low' && (
                <View style={styles.starsOverlay} pointerEvents="none">
                    {stars.map((star) => (
                        <View
                            key={star.id}
                            style={[styles.star, {
                                top: star.top,
                                left: star.left,
                                width: star.width,
                                height: star.height,
                                opacity: star.opacity,
                            }]}
                        />
                    ))}
                </View>
            )}

            {/* Main Flex layout container to fill screen and push elements properly */}
            <View style={styles.mainContainer} pointerEvents="box-none">
                {/* TOP AREA: Header, Gift Announcement, and Seats */}
                <View style={styles.topArea} pointerEvents="box-none">
                    {/* ══ LAYER 2: Top Room Header ═════════════════════════════════════ */}
                    <RoomTopHeader
                        room={currentRoom}
                        onlineCount={onlineCount}
                        listeners={listeners}
                        onBack={() => navigation.goBack()}
                        onOpenSettings={() => setSettingsVisible(true)}
                        onOpenMembers={() => setMembersVisible(true)}
                        insets={insets}
                    />


                    {/* ══ LAYER 4: Seat Layout (16 Fixed Positions) ════════════════════ */}
                    {isLoading ? (
                        <View style={styles.loaderContainer}>
                            <FioraLoader size="large" color="#00f3ff" />
                            <Text style={styles.loadingText}>Oda yükleniyor...</Text>
                        </View>
                    ) : (
                        <RoomSeatLayout
                            seats={seats}
                            currentUserId={currentUser?.id}
                            onSeatPress={handleSeatPress}
                            isHost={isHost}
                            listeners={listeners}
                        />
                    )}
                </View>

                {/* MIDDLE AREA: Chat List + System messages (flex: 1) and Right floated menu */}
                <View style={styles.middleArea} pointerEvents="box-none">
                    {/* Chat Messages Overlay (Scroll Area) */}
                    <View style={[styles.chatOverlay, chatExpanded && styles.chatOverlayExpanded]}
                        pointerEvents="box-none"
                    >
                        <TouchableOpacity
                            style={styles.chatToggle}
                            onPress={() => setChatExpanded(e => !e)}
                            activeOpacity={0.7}
                        >
                            <Ionicons
                                name={chatExpanded ? 'chevron-down' : 'chevron-up'}
                                size={12}
                                color="rgba(255,255,255,0.4)"
                            />
                        </TouchableOpacity>

                        <FlatList
                            ref={chatRef}
                            data={messages}
                            keyExtractor={chatKeyExtractor}
                            renderItem={renderChatMessage}
                            showsVerticalScrollIndicator={false}
                            contentContainerStyle={styles.chatList}
                            onContentSizeChange={() => chatRef.current?.scrollToEnd({ animated: false })}
                        />
                    </View>

                    {/* Right Floating Menu inside the flex area */}
                    <RoomRightMenu
                        onToggleFavorite={() => showAlert({ title: 'Favoriler', message: 'Oda favorilerinize eklendi.', type: 'success' })}
                        onOpenTasks={() => showAlert({ title: 'Görevler', message: 'Günlük görev listeniz yakında burada!', type: 'info' })}
                        onOpenRankings={() => showAlert({ title: 'Sıralama', message: 'Haftalık liderlik tablosu yüklendi.', type: 'info' })}
                        onOpenBonus={() => showAlert({ title: 'Etkinlikler', message: 'Yeni bonus çarkı yakında aktif!', type: 'info' })}
                    />
                </View>

                {/* BOTTOM AREA: Control Bar */}
                {/* ══ LAYER 8: Bottom Control Bar ══════════════════════════════════ */}
                <RoomBottomBar
                    message={inputText}
                    setMessage={setInputText}
                    onSendMessage={handleSendMessage}
                    micMuted={mySeat ? !isMicEnabled : true}
                    onToggleMic={handleMicToggle}
                    speakerMuted={!isSpeakerEnabled}
                    onToggleSpeaker={toggleSpeaker}
                    onOpenGift={() => openGiftPicker(null)}
                    onOpenMenu={() => setSettingsVisible(true)}
                    onOpenInbox={() => setInboxVisible(true)}
                    unreadCount={unreadCount}
                    insets={insets}
                    onOpenEmojiPicker={() => setEmojiPickerVisible(true)}
                />
            </View>

            {/* ══ LAYER 9: Gift Animation Overlay ══════════════════════════════ */}
            <GiftAnimationOverlay giftEvent={currentGiftBanner} />

            {/* ══ Bottom Sheets ════════════════════════════════════════════════ */}
            <GiftPickerModal
                visible={isGiftVisible}
                onClose={closeGiftPicker}
                onSelectGift={async (gift, quantity, recipient) => {
                    const sendGift = useGiftStore.getState().sendGift;
                    const SocketService = require('../services/SocketService').default;
                    const adaptedGift = { ...gift, cost: gift.price };
                    await sendGift(adaptedGift, balance, setBalance, SocketService, currentRoom, recipient);
                }}
                userBalance={balance}
                roomUsers={roomUsers}
                targetSeat={useGiftStore.getState().targetSeat}
            />

            <UserProfileBottomSheet
                visible={profileSheet.visible}
                user={profileSheet.user}
                seat={profileSheet.seat}
                currentUser={currentUser}
                isHost={isHost}
                navigation={navigation}
                onClose={() => setProfileSheet({ visible: false, user: null, seat: null })}
                onMute={() => profileSheet.seat && toggleSeatMute(profileSheet.seat.seat_number)}
                onKick={() => {
                    if (!profileSheet.seat) return;
                    const isMe = profileSheet.seat.user_id?.toString() === currentUser?.id?.toString();
                    if (isMe) {
                        leaveSeat(profileSheet.seat.seat_number);
                    } else {
                        lockSeat(profileSheet.seat.seat_number, true);
                    }
                }}
                onGift={() => {
                    openGiftPicker(profileSheet.seat);
                }}
                onMessage={handleOpenInboxWithUser}
            />

            {/* ══ Emoji Picker Modal ══════════════════════════════════════ */}
            <Modal
                transparent
                visible={emojiPickerVisible}
                animationType="fade"
                onRequestClose={() => setEmojiPickerVisible(false)}
            >
                <TouchableOpacity 
                    style={styles.emojiModalBackdrop} 
                    activeOpacity={1} 
                    onPress={() => setEmojiPickerVisible(false)}
                >
                    <View style={styles.emojiPickerContainer}>
                        <Text style={styles.emojiPickerTitle}>Tepki Gönder</Text>
                        <View style={styles.emojiGrid}>
                            {['❤️', '😘', '😘_right', '💋', '😂', '👍'].map(emoji => (
                                <TouchableOpacity 
                                    key={emoji} 
                                    style={styles.emojiBtn}
                                    onPress={() => handleSendReaction(emoji)}
                                >
                                    <Text style={[styles.emojiText, emoji === '😘_right' && { transform: [{ scaleX: -1 }] }]}>
                                        {emoji === '😘_right' ? '😘' : emoji}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </View>
                </TouchableOpacity>
            </Modal>

            <RoomSettingsBottomSheet
                visible={settingsVisible}
                room={currentRoom}
                isHost={isHost}
                navigation={navigation}
                onClose={() => setSettingsVisible(false)}
                onCloseRoom={handleCloseRoom}
            />

            <RoomMembersPanel
                visible={membersVisible}
                roomId={currentRoom.id}
                currentUser={currentUser}
                onClose={() => setMembersVisible(false)}
                navigation={navigation}
                onSendMessage={handleOpenInboxWithUser}
            />

            <MessagesBottomSheet
                visible={inboxVisible}
                currentUser={currentUser}
                onClose={() => setInboxVisible(false)}
                navigation={navigation}
                initialActiveChatUser={inboxActiveChatUser}
                clearInitialActiveChatUser={() => setInboxActiveChatUser(null)}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
        width: '100%',
        height: '100%',
        backgroundColor: '#070B24',
    },
    bgImage: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
    },
    mainContainer: {
        flex: 1,
        width: '100%',
        height: '100%',
        justifyContent: 'space-between',
        alignSelf: 'stretch',
    },
    topArea: {
        width: '100%',
        alignSelf: 'stretch',
    },
    middleArea: {
        flex: 1,
        width: '100%',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        alignSelf: 'stretch',
        paddingHorizontal: 10,
        paddingBottom: 8,
    },
    darkOverlay: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.18)',
    },
    starsOverlay: {
        ...StyleSheet.absoluteFillObject,
    },
    star: {
        position: 'absolute',
        backgroundColor: '#ffffff',
        borderRadius: 99,
    },
    loaderContainer: {
        height: 310,
        alignItems: 'center',
        justifyContent: 'center',
    },
    loadingText: {
        color: '#00f3ff',
        fontSize: 12,
        fontWeight: '600',
        marginTop: 10,
    },
    leftSystemSection: {
        position: 'absolute',
        left: 0,
        bottom: 220,
        zIndex: 98,
    },
    chatOverlay: {
        width: width * 0.68,
        maxHeight: 120,
    },
    chatOverlayExpanded: {
        maxHeight: 240,
    },
    chatToggle: {
        alignSelf: 'flex-start',
        paddingHorizontal: 8,
        paddingVertical: 2,
        marginBottom: 2,
    },
    chatList: {
        paddingBottom: 4,
    },
    chatMsgRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        backgroundColor: 'rgba(7, 11, 36, 0.55)',
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 10,
        marginBottom: 4,
        alignSelf: 'flex-start',
        maxWidth: '100%',
        borderWidth: 0.5,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    chatSender: {
        fontWeight: '700',
        color: '#00f3ff',
        fontSize: 11,
        marginRight: 4,
    },
    chatSenderMe: {
        color: '#ff007f',
    },
    chatMsgText: {
        color: '#fff',
        fontSize: 11,
        flexShrink: 1,
    },
    systemMsg: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(7, 11, 36, 0.55)',
        paddingHorizontal: 9,
        paddingVertical: 3,
        borderRadius: 10,
        marginBottom: 4,
        alignSelf: 'flex-start',
        borderWidth: 0.5,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    systemMsgGift: {
        backgroundColor: 'rgba(251,191,36,0.12)',
        borderColor: 'rgba(251,191,36,0.3)',
    },
    systemMsgIcon: {
        fontSize: 11,
    },
    systemMsgText: {
        color: '#00f3ff',
        fontSize: 10,
        fontWeight: '700',
        flexShrink: 1,
    },
    systemMsgName: {
        color: '#ffb900',
        fontWeight: 'bold',
    },
    systemMsgAction: {
        color: '#00f3ff',
    },
    emojiModalBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        justifyContent: 'flex-end',
        alignItems: 'center',
    },
    emojiPickerContainer: {
        width: '90%',
        backgroundColor: 'rgba(16, 7, 32, 0.95)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
        borderRadius: 24,
        padding: 20,
        marginBottom: 80,
        alignItems: 'center',
    },
    emojiPickerTitle: {
        color: '#fff',
        fontSize: 13,
        fontWeight: 'bold',
        marginBottom: 16,
        opacity: 0.8,
    },
    emojiGrid: {
        flexDirection: 'row',
        justifyContent: 'space-around',
        width: '100%',
    },
    emojiBtn: {
        width: 46,
        height: 46,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderRadius: 23,
    },
    emojiText: {
        fontSize: 26,
    },
});
