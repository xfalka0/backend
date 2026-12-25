import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import axios from 'axios';
import io from 'socket.io-client';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isPhoneDevice, useIsPhone } from '../utils/mobile';
import TopBuyersPanel from '../components/TopBuyersPanel';
import ComposeChatModal from '../components/ComposeChatModal';
import CustomerCrmDrawer from '../components/CustomerCrmDrawer';
import HeartLoader from '../components/HeartLoader';

const API_URL = '';
const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

const formatGender = (gender) => {
    if (!gender || gender === 'not_set') return 'Belirtilmedi';
    if (gender === 'erkek') return 'Erkek';
    if (gender === 'kadin' || gender === 'kadın') return 'Kadın';
    return gender;
};

const TR_SHORT_MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

const toTurkeyLocalDate = (dateStr) => {
    if (!dateStr) return null;
    try {
        let str = dateStr.toString().trim();
        // Normalize PostgreSQL timestamp strings (space separator, no timezone = UTC)
        // e.g. "2026-09-16 20:18:00.123" -> "2026-09-16T20:18:00.123Z"
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(str)) {
            str = str.replace(' ', 'T') + 'Z';
        }
        const d = new Date(str);
        if (isNaN(d.getTime())) return null;
        return new Date(d.getTime() + (3 * 60 * 60 * 1000));
    } catch (e) {
        return null;
    }
};

const formatTime = (dateStr) => {
    const local = toTurkeyLocalDate(dateStr);
    if (!local) return '';
    const hh = local.getUTCHours().toString().padStart(2, '0');
    const mm = local.getUTCMinutes().toString().padStart(2, '0');
    return `${hh}:${mm}`;
};

const formatMessageDateTime = (dateStr) => {
    const local = toTurkeyLocalDate(dateStr);
    if (!local) return '';
    const day = local.getUTCDate();
    const month = TR_SHORT_MONTHS[local.getUTCMonth()] || '';
    const hh = local.getUTCHours().toString().padStart(2, '0');
    const mm = local.getUTCMinutes().toString().padStart(2, '0');
    return `${day} ${month} ${hh}:${mm}`;
};

const formatPlainStaffName = (msg) => {
    const raw = msg?.staff_username || msg?.staff_name || msg?.staff_email || '';
    const trimmed = String(raw).trim();
    if (!trimmed) return 'Personel';
    return trimmed.includes('@') ? trimmed.split('@')[0] : trimmed;
};
const formatMessagePreview = (msg) => {
    if (!msg) return 'Sohbeti başlattı ✨';
    if (msg.includes('{"latitude"')) return '📍 Konum gönderildi';
    if (msg.includes('{"assetId"')) return '📷 Fotoğraf gönderildi';
    if (msg.includes('{"duration"')) return '🎤 Ses kaydı gönderildi';
    if (msg.includes('{"type":"video"')) return '🎥 Video gönderildi';
    return msg;
};

const isChatUnanswered = (chat) => {
    if (!chat || !chat.last_message_sender_id || !chat.user_id) return false;
    return chat.last_message_sender_id.toString() === chat.user_id.toString();
};

const getChatSortTimeMs = (chat) => {
    const raw = chat?.last_message_time || chat?.last_message_at;
    const ts = raw ? new Date(raw).getTime() : 0;
    return Number.isNaN(ts) ? 0 : ts;
};

const sortAdminChatsPriority = (list) => {
    if (!Array.isArray(list)) return [];
    return [...list].sort((a, b) => getChatSortTimeMs(b) - getChatSortTimeMs(a));
};

const getWaitingTime = (chat) => {
    if (!chat) return null;
    const msgTime = chat.last_message_time || chat.last_message_at;
    if (!msgTime) return null;

    if (!isChatUnanswered(chat)) {
        return null;
    }

    const diffMs = Date.now() - new Date(msgTime).getTime();
    if (isNaN(diffMs) || diffMs < 0) return null;
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'Az önce mesaj attı';
    if (minutes < 60) return `${minutes} dk'dır yanıt bekliyor`;
    const hours = Math.floor(minutes / 60);
    const remMinutes = minutes % 60;
    if (hours < 24) return `${hours}sa ${remMinutes}dk'dır bekliyor`;
    const days = Math.floor(hours / 24);
    return `${days} gündür bekliyor`;
};

const getSmartHints = (chat) => {
    if (!chat) return [];
    const hints = [];

    if (chat.job) {
        hints.push(`mesleğin ${chat.job} yoğunluğu nasıl gidiyor bu aralar`);
    }
    if (chat.age) {
        hints.push(`${chat.age} yaş enerjisi harika görünüyor günün nasıl geçti`);
    }

    const interestsStr = (chat.user_interests || chat.interests || '').toString().toLowerCase();
    if (interestsStr.includes('spor') || interestsStr.includes('fitness')) {
        hints.push(`düzenli spor yapıyor musun en çok hangi sporu seversin`);
    }
    if (interestsStr.includes('müzik') || interestsStr.includes('konser')) {
        hints.push(`en son hangi konsere gittin ya da ne tarz müzikler dinlersin`);
    }
    if (interestsStr.includes('seyahat') || interestsStr.includes('gezi')) {
        hints.push(`gezmeyi seviyorsun sanırım en beğendiğin şehir neresi oldu`);
    }

    const notesStr = (chat.user_notes || '').toLowerCase();
    if (notesStr.includes('ankara')) {
        hints.push(`ankaranın havası nasıl oralarda`);
    } else if (notesStr.includes('istanbul')) {
        hints.push(`istanbul trafiğine takılmadan günü bitirebildin mi`);
    } else if (notesStr.includes('izmir')) {
        hints.push(`izmir havası yine harikadır şimdi`);
    }

    if (hints.length < 3) {
        hints.push(`bugün seni en çok gülümseten şey ne oldu`);
        hints.push(`hafta sonu için eğlenceli bir planın var mı`);
        hints.push(`seni yakından tanımak isterim kendinden biraz bahsetmek ister misin`);
    }

    return hints.slice(0, 3);
};

const normalizeMediaUrl = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let url = rawUrl.trim();
    if (url.startsWith('/')) {
        return `${API_URL}${url}`;
    }
    if (typeof window !== 'undefined' && window.location?.protocol === 'https:' && url.startsWith('http://')) {
        url = url.replace(/^http:\/\//i, 'https://');
    }
    return url;
};

const getPlayableVideoUrl = (rawUrl) => {
    const url = normalizeMediaUrl(rawUrl);
    if (!url) return '';
    if (url.includes('res.cloudinary.com') && url.includes('/video/upload/') && !url.includes('vc_h264')) {
        const transformed = url.replace('/video/upload/', '/video/upload/f_mp4,vc_h264,ac_aac/');
        return transformed.replace(/\.(mov|mkv|avi|m4v|3gp)(\?.*)?$/i, '.mp4$2');
    }
    return url;
};

const getVideoPosterUrl = (rawUrl) => {
    const url = normalizeMediaUrl(rawUrl);
    if (!url) return undefined;
    if (url.includes('res.cloudinary.com') && url.includes('/video/upload/')) {
        const withPoster = url.replace('/video/upload/', '/video/upload/so_0,f_jpg,q_auto/');
        return withPoster.replace(/\.(mp4|mov|webm|mkv|avi|m4v|3gp)(\?.*)?$/i, '.jpg$2');
    }
    return undefined;
};

const Chats = () => {
    const { token, user, logout } = useAuth();
    const [searchParams] = useSearchParams();
    const targetChatIdParam = searchParams.get('chatId');
    const isPhone = useIsPhone();
    const canSeeTopBuyers = ['admin', 'super_admin', 'moderator'].includes(String(user?.role || '').toLowerCase());
    const canOpenCrm = ['admin', 'super_admin'].includes(String(user?.role || '').toLowerCase());
    const isAdminOnly = canOpenCrm;
    const [crmDrawerUserId, setCrmDrawerUserId] = useState(null);
    const [sidebarTab, setSidebarTab] = useState('chats');
    const [chats, setChats] = useState([]);
    const [regularChats, setRegularChats] = useState([]);
    const [regularsLoading, setRegularsLoading] = useState(false);
    const [regularSearch, setRegularSearch] = useState('');
    const [unansweredChats, setUnansweredChats] = useState([]);
    const [unansweredLoading, setUnansweredLoading] = useState(false);
    const [unansweredError, setUnansweredError] = useState('');
    const [unansweredSearch, setUnansweredSearch] = useState('');
    const [regularMenu, setRegularMenu] = useState(null);
    const [regularActionLoading, setRegularActionLoading] = useState(false);
    const [composeOpen, setComposeOpen] = useState(false);
    const [composeInitialUser, setComposeInitialUser] = useState(null);
    const [selectedChat, setSelectedChat] = useState(null);
    const [showMobileDetails, setShowMobileDetails] = useState(false);
    const [messageSearchOpen, setMessageSearchOpen] = useState(false);
    const [messageSearchQuery, setMessageSearchQuery] = useState('');
    const [messages, setMessages] = useState([]);
    const [isTyping, setIsTyping] = useState(false);
    const [input, setInput] = useState('');
    const [quickReplies, setQuickReplies] = useState([]);
    const [showQuickMessages, setShowQuickMessages] = useState(false);
    const [voiceMessages, setVoiceMessages] = useState([]);
    const [showVoiceMessages, setShowVoiceMessages] = useState(false);
    const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [isLockedImage, setIsLockedImage] = useState(false);
    const [lockedImageCost, setLockedImageCost] = useState(200);
    const CHATS_PER_PAGE = 10;
    const [chatPage, setChatPage] = useState(0);
    const [chatSearch, setChatSearch] = useState('');
    const [chatSearchResults, setChatSearchResults] = useState([]);
    const [chatSearchLoading, setChatSearchLoading] = useState(false);
    const [hasMoreServerChats, setHasMoreServerChats] = useState(true);
    const [initialChatsLoading, setInitialChatsLoading] = useState(true);
    const [loadingMoreChats, setLoadingMoreChats] = useState(false);
    const [userNotes, setUserNotes] = useState('');
    const [savingNotes, setSavingNotes] = useState(false);
    const [notesSavedStatus, setNotesSavedStatus] = useState('');
    const [operatorNotes, setOperatorNotes] = useState('');
    const [savingOperatorNotes, setSavingOperatorNotes] = useState(false);
    const [operatorNotesSavedStatus, setOperatorNotesSavedStatus] = useState('');
    const [coinAdjustInput, setCoinAdjustInput] = useState('10');
    const [coinAdjustLoading, setCoinAdjustLoading] = useState(false);
    const [showPresetMediaModal, setShowPresetMediaModal] = useState(false);
    const [presetMediaLoading, setPresetMediaLoading] = useState(false);
    const [presetMediaList, setPresetMediaList] = useState([]);
    const [presetMediaLocked, setPresetMediaLocked] = useState(true);
    const [deletingMessageId, setDeletingMessageId] = useState(null);
    const [showNudgeModal, setShowNudgeModal] = useState(false);
    const [nudgePool, setNudgePool] = useState([
        'selam naberr',
        'konuşalım mı',
        'canım evim boş geleceksen beklerim',
        'nerelerdesin ya unuttun beni',
        'uyumadın di mi bi yazsana',
        'canım sıkıldı gel biraz konuşalım',
    ]);
    const [nudgeLoadingPool, setNudgeLoadingPool] = useState(false);
    const [nudgeSavingPool, setNudgeSavingPool] = useState(false);
    const [nudgeMode, setNudgeMode] = useState('random');
    const [nudgeSelectedText, setNudgeSelectedText] = useState('selam naberr');
    const [nudgeNewMessage, setNudgeNewMessage] = useState('');
    const [nudgeMinWaitMinutes, setNudgeMinWaitMinutes] = useState(0);
    const [sendingNudge, setSendingNudge] = useState(false);
    const [nudgeStatusMsg, setNudgeStatusMsg] = useState(null);
    const socketRef = useRef(null);
    const messagesEndRef = useRef(null);
    const typingTimeoutRef = useRef(null);
    const fileInputRef = useRef(null);
    const selectedChatIdRef = useRef(null);
    const messagesFetchSeqRef = useRef(0);
    const messagesFetchAbortRef = useRef(null);
    const chatListRef = useRef(null);
    const chatsRef = useRef([]);
    const unansweredChatsRef = useRef([]);
    const sidebarTabRef = useRef('chats');
    const recentlyRepliedMapRef = useRef(new Map());
    const chatMessagesCacheRef = useRef(new Map());
    const prefetchingChatIdsRef = useRef(new Set());
    const pendingChatListScrollRef = useRef(null);
    const messagesContainerRef = useRef(null);
    const messagesContentRef = useRef(null);
    const stickToBottomRef = useRef(true);
    const skipNextAutoScrollRef = useRef(false);
    const popupsContainerRef = useRef(null);
    const isSendingTypingRef = useRef(false);
    const isFetchingChatsRef = useRef(false);
    const saveUserNotesTimeoutRef = useRef(null);
    const saveOpNotesTimeoutRef = useRef(null);
    const notesOwnerChatIdRef = useRef(null);
    const userNotesDirtyRef = useRef(false);
    const operatorNotesDirtyRef = useRef(false);
    const pendingUserNoteSaveRef = useRef(null);
    const pendingOpNoteSaveRef = useRef(null);
    const userNotesInputRef = useRef(null);
    const operatorNotesInputRef = useRef(null);
    const showMobileDetailsRef = useRef(false);

    useEffect(() => {
        showMobileDetailsRef.current = showMobileDetails;
    }, [showMobileDetails]);

    const closeMobileChat = React.useCallback(() => {
        setShowMobileDetails(false);
        setSelectedChat(null);
        selectedChatIdRef.current = null;
        setMessages([]);
        setIsTyping(false);
        localStorage.removeItem('fiva_admin_last_chat_id');
    }, []);

    const handleMobileBackToList = () => {
        if (window.history.state?.mobileDetailsOpen) {
            setShowMobileDetails(false);
            window.history.back();
            return;
        }
        if (window.history.state?.mobileChatOpen) {
            window.history.back();
        } else {
            closeMobileChat();
        }
    };

    const handleOpenMobileDetails = () => {
        setShowMobileDetails(true);
        if (isPhoneDevice() && !window.history.state?.mobileDetailsOpen) {
            window.history.pushState({ mobileChatOpen: true, mobileDetailsOpen: true }, '');
        }
    };

    const handleCloseMobileDetails = () => {
        if (window.history.state?.mobileDetailsOpen) {
            window.history.back();
        } else {
            setShowMobileDetails(false);
        }
    };

    useEffect(() => {
        const onPopState = (event) => {
            if (!isPhoneDevice()) return;
            const st = event.state || {};
            if (showMobileDetailsRef.current && !st.mobileDetailsOpen) {
                setShowMobileDetails(false);
                if (!st.mobileChatOpen && selectedChatIdRef.current) {
                    closeMobileChat();
                }
                return;
            }
            if (!st.mobileChatOpen && selectedChatIdRef.current) {
                closeMobileChat();
            }
        };

        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, [closeMobileChat]);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (popupsContainerRef.current && !popupsContainerRef.current.contains(event.target)) {
                setShowQuickMessages(false);
                setShowVoiceMessages(false);
                setShowAttachmentMenu(false);
            }
        };

        if (showQuickMessages || showVoiceMessages || showAttachmentMenu) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [showQuickMessages, showVoiceMessages, showAttachmentMenu]);

    const handleTyping = (e) => {
        const text = e.target.value;
        setInput(text);

        if (!socketRef.current || !selectedChatIdRef.current) {
            return;
        }

        const roomStr = selectedChatIdRef.current.toString();

        if (text.length > 0) {
            // Only emit typing_start ONCE when starting to type
            if (!isSendingTypingRef.current) {
                isSendingTypingRef.current = true;
                socketRef.current.emit('typing_start', { chatId: roomStr });
            }

            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

            typingTimeoutRef.current = setTimeout(() => {
                socketRef.current.emit('typing_end', { chatId: roomStr });
                isSendingTypingRef.current = false;
            }, 2000);
        } else {
            socketRef.current.emit('typing_end', { chatId: roomStr });
            isSendingTypingRef.current = false;
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        }
    };

    const fetchVoiceMessages = async () => {
        try {
            const localToken = localStorage.getItem('token') || token;
            const res = await axios.get(`${API_URL}/api/admin/voice-messages`, {
                headers: { Authorization: `Bearer ${localToken}` }
            });
            setVoiceMessages(res.data);
        } catch (err) {
            console.error('Error fetching voice messages:', err);
        }
    };

    useEffect(() => {
        selectedChatIdRef.current = selectedChat?.id;
    }, [selectedChat]);

    useEffect(() => {
        chatsRef.current = chats;
    }, [chats]);

    useEffect(() => {
        unansweredChatsRef.current = unansweredChats;
    }, [unansweredChats]);

    useEffect(() => {
        sidebarTabRef.current = sidebarTab;
    }, [sidebarTab]);

    useLayoutEffect(() => {
        if (pendingChatListScrollRef.current !== null && chatListRef.current) {
            chatListRef.current.scrollTop = pendingChatListScrollRef.current;
            pendingChatListScrollRef.current = null;
        }
    }, [chats]);

    useEffect(() => {
        if (!token) return;

        fetchChats();
        fetchRegularChats();
        fetchUnansweredChats();
        fetchQuickReplies();
        fetchVoiceMessages();

        console.log('[SOCKET] Connecting to:', API_URL);

        socketRef.current = io(SOCKET_URL, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            auth: { token: token, client: 'web-admin' },
            query: { token: token, client: 'web-admin' },
            extraHeaders: { Authorization: `Bearer ${token}` }
        });

        socketRef.current.on('connect', () => {
            console.log('[SOCKET] Connected with ID:', socketRef.current.id);
            if (selectedChatIdRef.current) {
                const roomStr = selectedChatIdRef.current.toString();
                socketRef.current.emit('join_room', roomStr);
            }
        });

        socketRef.current.on('disconnect', (reason) => {
            console.warn('[SOCKET] Disconnected! Reason:', reason);
        });

        socketRef.current.on('connect_error', (err) => {
            console.error('[SOCKET] Connection Error:', err);
        });

        socketRef.current.on('receive_message', (msg) => {
            if (msg?.chat_id != null) {
                const cid = String(msg.chat_id);
                const cached = chatMessagesCacheRef.current.get(cid);
                if (cached && Array.isArray(cached.messages) && !cached.messages.some(m => String(m.id) === String(msg.id))) {
                    chatMessagesCacheRef.current.set(cid, {
                        messages: [...cached.messages, msg].slice(-60),
                        fetchedAt: Date.now(),
                    });
                }
            }
            if (selectedChatIdRef.current != null && msg?.chat_id != null && String(selectedChatIdRef.current) === String(msg.chat_id)) {
                setMessages((prev) => {
                    if (prev.some(m => m.id === msg.id)) return prev;

                    if (msg.tempId) {
                        const optimisticIndex = prev.findIndex(m => m.id === msg.tempId || m._clientKey === msg.tempId);
                        if (optimisticIndex !== -1) {
                            const prevMsg = prev[optimisticIndex];
                            const newMessages = [...prev];
                            newMessages[optimisticIndex] = {
                                ...msg,
                                _clientKey: prevMsg._clientKey || prevMsg.tempId || prevMsg.id,
                                _justSent: true
                            };
                            return newMessages;
                        }
                    }

                    const optimisticMatchIndex = prev.findIndex(m =>
                        m.is_optimistic && m.content === msg.content && m.sender_id === msg.sender_id && Date.now() - new Date(m.created_at).getTime() < 10000
                    );

                    if (optimisticMatchIndex !== -1) {
                        const prevMsg = prev[optimisticMatchIndex];
                        const newMessages = [...prev];
                        newMessages[optimisticMatchIndex] = {
                            ...msg,
                            _clientKey: prevMsg._clientKey || prevMsg.tempId || prevMsg.id,
                            _justSent: true
                        };
                        return newMessages;
                    }
                    return [...prev, { ...msg, _justReceived: true }];
                });
            }
        });

        socketRef.current.on('admin_notification', (msg) => {
            const msgChatIdStr = msg?.chat_id != null ? String(msg.chat_id) : null;
            const existingChat = msgChatIdStr
                ? (chatsRef.current.find(c => String(c.id) === msgChatIdStr) || unansweredChatsRef.current.find(c => String(c.id) === msgChatIdStr))
                : null;
            const isOperatorReply = Boolean(
                (existingChat && msg?.sender_id != null && String(existingChat.operator_id) === String(msg.sender_id)) ||
                msg?.sender_source === 'ai' ||
                msg?.sent_by_staff_id != null
            );

            if (isOperatorReply) {
                if (msgChatIdStr) {
                    recentlyRepliedMapRef.current.set(msgChatIdStr, {
                        repliedAt: Date.now(),
                        senderId: msg.sender_id ?? existingChat?.operator_id,
                        previewText: msg.content,
                        createdAt: msg.created_at || new Date().toISOString(),
                    });
                }
                if (chatListRef.current && chatListRef.current.scrollTop > 0) {
                    pendingChatListScrollRef.current = chatListRef.current.scrollTop;
                }
                setUnansweredChats((prev) => {
                    const next = prev.filter((c) => String(c.id) !== msgChatIdStr);
                    unansweredChatsRef.current = next;
                    return next;
                });
                setChats(prev => {
                    const next = sortAdminChatsPriority(prev.map(c => {
                        if (String(c.id) !== msgChatIdStr) return c;
                        const nextAiCount = msg.sender_source === 'ai'
                            ? Math.min(5, Number(c.user_ai_messages_count || 0) + 1)
                            : c.user_ai_messages_count;
                        return {
                            ...c,
                            last_message: msg.content ?? c.last_message,
                            last_message_sender_id: msg.sender_id,
                            last_message_at: msg.created_at || c.last_message_at,
                            last_message_time: msg.created_at || c.last_message_time,
                            user_ai_messages_count: nextAiCount,
                            unread_count: 0
                        };
                    }));
                    chatsRef.current = next;
                    return next;
                });
                if (msg.sender_source === 'ai') {
                    setSelectedChat(prev => (prev && String(prev.id) === msgChatIdStr)
                        ? { ...prev, user_ai_messages_count: Math.min(5, Number(prev.user_ai_messages_count || 0) + 1) }
                        : prev
                    );
                }
                return;
            }
            if (msgChatIdStr) {
                recentlyRepliedMapRef.current.delete(msgChatIdStr);
                chatMessagesCacheRef.current.delete(msgChatIdStr);
            }
            fetchChats();
            fetchRegularChats();
            fetchUnansweredChats();
        });

        socketRef.current.on('admin_message_deleted', ({ messageId, chatId, lastMessage, lastMessageAt, lastMessageSenderId }) => {
            if (!messageId) return;
            if (selectedChatIdRef.current != null && chatId != null && String(selectedChatIdRef.current) === String(chatId)) {
                setMessages((prev) => prev.filter((m) => String(m.id) !== String(messageId)));
            }
            if (chatId) {
                setChats((prev) => prev.map((c) => {
                    if (String(c.id) !== String(chatId)) return c;
                    return {
                        ...c,
                        last_message: lastMessage ?? c.last_message,
                        last_message_sender_id: lastMessageSenderId ?? c.last_message_sender_id,
                        last_message_at: lastMessageAt ?? c.last_message_at,
                        last_message_time: lastMessageAt ?? c.last_message_time,
                    };
                }));
            }
        });

        socketRef.current.on('regular_customers_updated', () => {
            fetchRegularChats();
            fetchChats();
        });

        socketRef.current.on('message_unlocked', (data) => {
            if (data && data.messageId) {
                setMessages((prev) =>
                    prev.map((m) =>
                        (m.id == data.messageId || (data.message && m.id == data.message.id))
                            ? { ...m, is_unlocked: true }
                            : m
                    )
                );
            }
        });

        socketRef.current.on('message_updated', (data) => {
            if (data && (data.messageId || data.id)) {
                const targetId = data.messageId || data.id;
                setMessages((prev) =>
                    prev.map((m) =>
                        m.id == targetId
                            ? { ...m, ...data, is_unlocked: data.is_unlocked !== undefined ? data.is_unlocked : m.is_unlocked }
                            : m
                    )
                );
            }
        });

        socketRef.current.on('display_typing', (data) => {
            if (selectedChatIdRef.current != null && data?.chatId != null && String(selectedChatIdRef.current) === String(data.chatId)) {
                setIsTyping(true);
                if (window.adminTypingTimeout) clearTimeout(window.adminTypingTimeout);
                window.adminTypingTimeout = setTimeout(() => setIsTyping(false), 5000);
            }
        });

        socketRef.current.on('hide_typing', (data) => {
            if (selectedChatIdRef.current != null && data?.chatId != null && String(selectedChatIdRef.current) === String(data.chatId)) {
                setIsTyping(false);
                if (window.adminTypingTimeout) clearTimeout(window.adminTypingTimeout);
            }
        });

        socketRef.current.on('message_error', (err) => {
            alert(`Mesaj gönderilemedi: ${err.message}`);
        });

        return () => {
            if (socketRef.current) socketRef.current.disconnect();
        };
    }, []);

    useEffect(() => {
        setMessageSearchQuery('');
        setMessageSearchOpen(false);
    }, [selectedChat?.id]);

    const scrollToBottom = (smooth = false) => {
        const container = messagesContainerRef.current;
        if (!container) {
            messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
            return;
        }
        if (smooth) {
            requestAnimationFrame(() => {
                if (messagesContainerRef.current) {
                    messagesContainerRef.current.scrollTo({
                        top: messagesContainerRef.current.scrollHeight,
                        behavior: 'smooth'
                    });
                }
            });
            return;
        }
        // Instant snap to the latest message + post-paint confirmation for layout/media reflows
        container.scrollTop = container.scrollHeight;
        requestAnimationFrame(() => {
            if (messagesContainerRef.current && stickToBottomRef.current) {
                messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
                requestAnimationFrame(() => {
                    if (messagesContainerRef.current && stickToBottomRef.current) {
                        messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
                    }
                });
            }
        });
    };

    useLayoutEffect(() => {
        if (skipNextAutoScrollRef.current) {
            skipNextAutoScrollRef.current = false;
            return;
        }
        if (!messages.length && !isTyping) return;
        const lastMsg = messages[messages.length - 1];
        const isLiveMessage = Boolean(lastMsg && (lastMsg.is_optimistic || lastMsg._justSent || lastMsg._justReceived));
        if (isLiveMessage) {
            stickToBottomRef.current = true;
            scrollToBottom(true);
        } else if (stickToBottomRef.current) {
            scrollToBottom(false);
        }
    }, [messages, isTyping, selectedChat?.id]);

    useEffect(() => {
        const contentEl = messagesContentRef.current;
        const containerEl = messagesContainerRef.current;
        if (!contentEl || !containerEl || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            if (stickToBottomRef.current && !skipNextAutoScrollRef.current && messagesContainerRef.current) {
                messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
            }
        });
        observer.observe(contentEl);
        return () => observer.disconnect();
    }, [selectedChat?.id]);

    const handleMessagesScroll = (e) => {
        const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
        stickToBottomRef.current = (scrollHeight - scrollTop - clientHeight) <= 80;
    };

    const handleChatListScroll = (e) => {
        const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
        if (scrollHeight - scrollTop - clientHeight < 100) {
            if (chats.length >= 50 && !isFetchingChatsRef.current) {
                fetchChats(chats.length, true);
            }
        }
    };

    const fetchQuickReplies = async () => {
        try {
            const res = await axios.get(`${API_URL}/api/admin/quick-replies`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setQuickReplies(res.data);
        } catch (err) {
            console.error('Error fetching quick replies:', err);
        }
    };

    const fetchRegularChats = async () => {
        if (!token) return;
        setRegularsLoading(true);
        try {
            const res = await axios.get(`${API_URL}/api/chats/admin/regulars`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setRegularChats(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error fetching regular customers:', err);
        } finally {
            setRegularsLoading(false);
        }
    };

    const applyRecentlyRepliedToChats = (list) => {
        if (!Array.isArray(list) || recentlyRepliedMapRef.current.size === 0) return list;
        const now = Date.now();
        return list.map((c) => {
            const cid = String(c.id);
            const rec = recentlyRepliedMapRef.current.get(cid);
            if (!rec) return c;
            if (now - rec.repliedAt > 20000) {
                recentlyRepliedMapRef.current.delete(cid);
                return c;
            }
            const serverTs = new Date(c.last_message_time || c.last_message_at || 0).getTime();
            const isServerFromUser = c.last_message_sender_id != null && c.user_id != null && String(c.last_message_sender_id) === String(c.user_id);
            // If customer genuinely sent a newer message AFTER our reply, clear guard
            if (isServerFromUser && serverTs > rec.repliedAt + 500) {
                recentlyRepliedMapRef.current.delete(cid);
                return c;
            }
            // Otherwise preserve our local reply so stale server polling never resurrects it as awaiting reply
            if (isServerFromUser || Number(c.unread_count) > 0) {
                return {
                    ...c,
                    last_message: rec.previewText ?? c.last_message,
                    last_message_sender_id: rec.senderId ?? c.operator_id ?? c.last_message_sender_id,
                    last_message_at: rec.createdAt || c.last_message_at,
                    last_message_time: rec.createdAt || c.last_message_time,
                    unread_count: 0,
                };
            }
            return c;
        });
    };

    const fetchUnansweredChats = async () => {
        if (!token) return;
        setUnansweredLoading(true);
        setUnansweredError('');
        try {
            const res = await axios.get(`${API_URL}/api/chats/admin/unanswered`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            const now = Date.now();
            const raw = Array.isArray(res.data) ? res.data : [];
            const filtered = raw.filter((c) => {
                const rec = recentlyRepliedMapRef.current.get(String(c.id));
                if (!rec) return true;
                if (now - rec.repliedAt > 20000) {
                    recentlyRepliedMapRef.current.delete(String(c.id));
                    return true;
                }
                const serverTs = new Date(c.last_message_time || c.last_message_at || 0).getTime();
                if (serverTs > rec.repliedAt + 500) {
                    recentlyRepliedMapRef.current.delete(String(c.id));
                    return true;
                }
                return false;
            });
            unansweredChatsRef.current = filtered;
            setUnansweredChats(filtered);
        } catch (err) {
            console.error('Error fetching unanswered chats:', err);
            setUnansweredError(err?.response?.data?.error || 'Cevapsız sohbetler yüklenemedi.');
        } finally {
            setUnansweredLoading(false);
        }
    };

    const openNudgeModal = async () => {
        if (!isAdminOnly) return;
        setNudgeStatusMsg(null);
        setShowNudgeModal(true);
        setNudgeLoadingPool(true);
        try {
            const res = await axios.get(`${API_URL}/api/chats/admin/unanswered/nudge-pool`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const list = Array.isArray(res.data?.pool) ? res.data.pool : [];
            if (list.length > 0) {
                setNudgePool(list);
                setNudgeSelectedText((prev) => (list.includes(prev) ? prev : list[0]));
            }
        } catch (err) {
            console.error('Nudge pool load error:', err);
        } finally {
            setNudgeLoadingPool(false);
        }
    };

    const saveNudgePoolToServer = async (nextPool) => {
        setNudgeSavingPool(true);
        try {
            const res = await axios.put(
                `${API_URL}/api/chats/admin/unanswered/nudge-pool`,
                { pool: nextPool },
                { headers: { Authorization: `Bearer ${token}` } }
            );
            if (Array.isArray(res.data?.pool)) {
                setNudgePool(res.data.pool);
                if (!res.data.pool.includes(nudgeSelectedText)) {
                    setNudgeSelectedText(res.data.pool[0] || '');
                }
            }
        } catch (err) {
            setNudgeStatusMsg({ ok: false, text: err?.response?.data?.error || 'Mesaj havuzu kaydedilemedi.' });
        } finally {
            setNudgeSavingPool(false);
        }
    };

    const handleAddNudgeMessage = async (e) => {
        if (e) e.preventDefault();
        const trimmed = nudgeNewMessage.trim();
        if (!trimmed || nudgeSavingPool) return;
        if (nudgePool.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
            setNudgeSelectedText(trimmed);
            setNudgeNewMessage('');
            return;
        }
        const nextPool = [...nudgePool, trimmed];
        setNudgePool(nextPool);
        setNudgeSelectedText(trimmed);
        setNudgeNewMessage('');
        await saveNudgePoolToServer(nextPool);
    };

    const handleRemoveNudgeMessage = async (textToRemove) => {
        if (nudgePool.length <= 1 || nudgeSavingPool) return;
        const nextPool = nudgePool.filter((p) => p !== textToRemove);
        setNudgePool(nextPool);
        if (nudgeSelectedText === textToRemove) {
            setNudgeSelectedText(nextPool[0] || '');
        }
        await saveNudgePoolToServer(nextPool);
    };

    const handleSendUnansweredNudge = async () => {
        if (!isAdminOnly || sendingNudge) return;
        if (nudgeMode === 'single' && !nudgeSelectedText.trim()) {
            setNudgeStatusMsg({ ok: false, text: 'Lütfen havuzdan bir mesaj seçin.' });
            return;
        }
        const targetCount = unansweredTargetCount;
        if (targetCount === 0) {
            setNudgeStatusMsg({ ok: false, text: 'Seçilen bekleme süresine uyan cevapsız sohbet yok.' });
            return;
        }
        const modeDesc = nudgeMode === 'single' ? `"${nudgeSelectedText}" mesajı` : 'havuzdan rastgele mesaj';
        if (!window.confirm(`${targetCount} cevapsız sohbete ${modeDesc} gönderilsin mi?`)) return;

        setSendingNudge(true);
        setNudgeStatusMsg(null);
        try {
            const res = await axios.post(
                `${API_URL}/api/chats/admin/unanswered/nudge`,
                {
                    mode: nudgeMode,
                    messageText: nudgeSelectedText,
                    minWaitMinutes: nudgeMinWaitMinutes,
                },
                { headers: { Authorization: `Bearer ${token}` } }
            );
            setNudgeStatusMsg({
                ok: true,
                text: res.data?.message || `${res.data?.sentCount || 0} sohbete dürtme mesajı gönderildi.`,
            });
            await Promise.all([fetchUnansweredChats(), fetchChats()]);
        } catch (err) {
            setNudgeStatusMsg({
                ok: false,
                text: err?.response?.data?.error || 'Dürtme mesajları gönderilemedi.',
            });
        } finally {
            setSendingNudge(false);
        }
    };

    const markChatRepliedLocally = React.useCallback((chatId, previewText, senderId, createdAt = new Date().toISOString()) => {
        if (!chatId) return;
        const cid = String(chatId);
        recentlyRepliedMapRef.current.set(cid, {
            repliedAt: Date.now(),
            senderId,
            previewText,
            createdAt,
        });
        const nextUnanswered = unansweredChatsRef.current.filter((c) => String(c.id) !== cid);
        unansweredChatsRef.current = nextUnanswered;
        setUnansweredChats(nextUnanswered);

        const patchChat = (c) => (
            String(c.id) === cid
                ? {
                    ...c,
                    last_message: previewText ?? c.last_message,
                    last_message_sender_id: senderId ?? c.operator_id ?? c.last_message_sender_id,
                    last_message_at: createdAt,
                    last_message_time: createdAt,
                    unread_count: 0,
                }
                : c
        );
        const nextChats = sortAdminChatsPriority(chatsRef.current.map(patchChat));
        chatsRef.current = nextChats;
        setChats((prev) => sortAdminChatsPriority(prev.map(patchChat)));
    }, []);

    useEffect(() => {
        if (!regularMenu) return;
        const closeMenu = () => setRegularMenu(null);
        const handleKey = (e) => {
            if (e.key === 'Escape') setRegularMenu(null);
        };
        window.addEventListener('click', closeMenu);
        window.addEventListener('keydown', handleKey);
        window.addEventListener('scroll', closeMenu, true);
        return () => {
            window.removeEventListener('click', closeMenu);
            window.removeEventListener('keydown', handleKey);
            window.removeEventListener('scroll', closeMenu, true);
        };
    }, [regularMenu]);

    const regularChatIdSet = React.useMemo(
        () => new Set(regularChats.map((c) => String(c.id))),
        [regularChats]
    );

    const handleChatContextMenu = React.useCallback((e, chat) => {
        e.preventDefault();
        e.stopPropagation();
        const menuW = 248;
        const menuH = 165;
        const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 12));
        const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 12));
        setRegularMenu({ x, y, chat });
    }, []);

    const handleToggleRegularCustomer = async (targetChat, forceRemove = null) => {
        if (!targetChat || regularActionLoading) return;
        const chatIdStr = String(targetChat.id);
        const currentlyRegular = regularChatIdSet.has(chatIdStr) || Boolean(targetChat.is_regular_customer);
        const shouldRemove = forceRemove !== null ? forceRemove : currentlyRegular;

        setRegularActionLoading(true);
        try {
            if (shouldRemove) {
                await axios.delete(`${API_URL}/api/chats/admin/${chatIdStr}/regular`, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                setRegularChats((prev) => prev.filter((c) => String(c.id) !== chatIdStr));
                setChats((prev) => prev.map((c) => (String(c.id) === chatIdStr ? { ...c, is_regular_customer: false } : c)));
            } else {
                const res = await axios.post(`${API_URL}/api/chats/admin/${chatIdStr}/regular`, {}, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                const addedChat = res.data?.chat || { ...targetChat, is_regular_customer: true };
                setRegularChats((prev) => {
                    const filtered = prev.filter((c) => String(c.id) !== chatIdStr);
                    return [addedChat, ...filtered];
                });
                setChats((prev) => prev.map((c) => (String(c.id) === chatIdStr ? { ...c, is_regular_customer: true } : c)));
            }
        } catch (err) {
            alert(err.response?.data?.error || 'İşlem gerçekleştirilemedi.');
        } finally {
            setRegularActionLoading(false);
            setRegularMenu(null);
        }
    };

    const fetchChats = async (offsetVal = 0, isLoadMore = false) => {
        if (isFetchingChatsRef.current) return;
        isFetchingChatsRef.current = true;
        if (isLoadMore) setLoadingMoreChats(true);
        try {
            const list = chatListRef.current;
            const currentScroll = list ? list.scrollTop : 0;

            const limit = isLoadMore ? 50 : Math.max(50, chatsRef.current.length || 50);
            const res = await axios.get(`${API_URL}/api/chats/admin?limit=${limit}&offset=${offsetVal}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setHasMoreServerChats(Array.isArray(res.data) && res.data.length >= limit);

            const guardedData = applyRecentlyRepliedToChats(Array.isArray(res.data) ? res.data : []);
            if (isLoadMore) {
                if (list && currentScroll > 0) {
                    pendingChatListScrollRef.current = currentScroll;
                }
                setChats(prev => {
                    const existingIds = new Set(prev.map(c => String(c.id)));
                    const newChats = guardedData.filter(c => !existingIds.has(String(c.id)));
                    const merged = sortAdminChatsPriority([...prev, ...newChats]);
                    chatsRef.current = merged;
                    return merged;
                });
            } else {
                if (list && currentScroll > 0) {
                    pendingChatListScrollRef.current = currentScroll;
                }
                const sorted = sortAdminChatsPriority(guardedData);
                chatsRef.current = sorted;
                setChats(sorted);
                // Auto-restore last selected chat on desktop reload only; on phones start on the Sohbetler list
                const isDesktop = !isPhoneDevice();
                const lastChatId = localStorage.getItem('fiva_admin_last_chat_id');
                if (isDesktop && lastChatId && !selectedChatIdRef.current && !targetChatIdParam) {
                    const matched = sorted.find(c => c.id.toString() === lastChatId.toString());
                    if (matched) {
                        fetchMessages(matched);
                    }
                }
            }
        } catch (err) {
            console.error('Error fetching chats:', err);
        } finally {
            isFetchingChatsRef.current = false;
            setLoadingMoreChats(false);
            if (!isLoadMore) setInitialChatsLoading(false);
        }
    };

    const fetchMessages = async (chat, isLoadMore = false) => {
        if (!chat?.id) return;
        const targetChatId = String(chat.id);
        const reqSeq = isLoadMore ? messagesFetchSeqRef.current : ++messagesFetchSeqRef.current;

        if (!isLoadMore) {
            console.log('[Admin] Switching to chat:', chat.id);
            const prevChatId = selectedChatIdRef.current;
            const wasChatOpen = Boolean(prevChatId);
            if (prevChatId && String(prevChatId) !== targetChatId) {
                flushPendingNotes();
            }
            if (messagesFetchAbortRef.current) {
                try { messagesFetchAbortRef.current.abort(); } catch (_) {}
                messagesFetchAbortRef.current = null;
            }
            setSelectedChat(chat);
            setShowMobileDetails(false);
            selectedChatIdRef.current = chat.id;
            notesOwnerChatIdRef.current = targetChatId;
            userNotesDirtyRef.current = false;
            operatorNotesDirtyRef.current = false;
            localStorage.setItem('fiva_admin_last_chat_id', chat.id);

            if (isPhoneDevice()) {
                if (!wasChatOpen && !window.history.state?.mobileChatOpen) {
                    window.history.pushState({ mobileChatOpen: true, chatId: chat.id }, '');
                } else {
                    window.history.replaceState({ mobileChatOpen: true, chatId: chat.id }, '');
                }
            }

            const initialUserNote = typeof chat.user_notes === 'string'
                ? chat.user_notes
                : (typeof chat.notes === 'string' ? chat.notes : '');
            const initialOpNote = typeof chat.operator_notes === 'string' ? chat.operator_notes : '';
            setUserNotes(initialUserNote);
            setOperatorNotes(initialOpNote);
            setNotesSavedStatus('');
            setOperatorNotesSavedStatus('');
            setSavingNotes(false);
            setSavingOperatorNotes(false);
            skipNextAutoScrollRef.current = false;
            stickToBottomRef.current = true;
            const cachedEntry = chatMessagesCacheRef.current.get(targetChatId);
            if (cachedEntry && Array.isArray(cachedEntry.messages) && cachedEntry.messages.length > 0) {
                setMessages(cachedEntry.messages);
            } else {
                setMessages([]); // Clear previous messages
            }
            setIsTyping(false); // Reset typing status on switch

            // Fetch live isolated single chat notes from server
            const localToken = localStorage.getItem('token') || token;
            axios.get(`${API_URL}/api/chats/${chat.id}/notes`, {
                headers: { Authorization: `Bearer ${localToken}` }
            }).then(notesRes => {
                if (
                    notesRes.data &&
                    String(selectedChatIdRef.current) === targetChatId &&
                    String(notesOwnerChatIdRef.current) === targetChatId &&
                    messagesFetchSeqRef.current === reqSeq
                ) {
                    const dbUserNote = typeof notesRes.data.user_notes === 'string' ? notesRes.data.user_notes : '';
                    const dbOpNote = typeof notesRes.data.operator_notes === 'string' ? notesRes.data.operator_notes : '';
                    const patch = {};
                    if (!userNotesDirtyRef.current) {
                        setUserNotes(dbUserNote);
                        patch.user_notes = dbUserNote;
                        patch.notes = dbUserNote;
                    }
                    if (!operatorNotesDirtyRef.current) {
                        setOperatorNotes(dbOpNote);
                        patch.operator_notes = dbOpNote;
                    }
                    if (Object.keys(patch).length > 0) {
                        setSelectedChat(prev => (prev && String(prev.id) === targetChatId) ? { ...prev, ...patch } : prev);
                        syncChatNotesAcrossLists(targetChatId, patch);
                    }
                }
            }).catch(err => {
                console.warn('Single chat notes fetch err:', err.message);
            });

            if (socketRef.current) {
                if (prevChatId && String(prevChatId) !== targetChatId) {
                    socketRef.current.emit('leave_room', String(prevChatId));
                }
                console.log('[Admin] Joining room:', chat.id);
                socketRef.current.emit('join_room', targetChatId);
            }
        }

        const abortController = !isLoadMore && typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (abortController) {
            messagesFetchAbortRef.current = abortController;
        }

        try {
            const limit = 50;
            const offset = isLoadMore ? messages.length : 0;

            const res = await axios.get(`${API_URL}/api/messages/${chat.id}?limit=${limit}&offset=${offset}`, {
                headers: { Authorization: `Bearer ${token}` },
                signal: abortController?.signal,
            });

            // Drop stale responses if user switched to another chat while request was in flight
            if (String(selectedChatIdRef.current) !== targetChatId) return;
            if (!isLoadMore && messagesFetchSeqRef.current !== reqSeq) return;

            if (isLoadMore) {
                const container = messagesContainerRef.current;
                const prevScrollHeight = container ? container.scrollHeight : 0;
                const prevScrollTop = container ? container.scrollTop : 0;
                skipNextAutoScrollRef.current = true;
                setMessages(prev => {
                    const existingIds = new Set(prev.map(m => String(m.id)));
                    const fresh = (res.data || []).filter(m => !existingIds.has(String(m.id)));
                    return [...fresh, ...prev];
                });
                requestAnimationFrame(() => {
                    if (messagesContainerRef.current && String(selectedChatIdRef.current) === targetChatId) {
                        const heightDiff = messagesContainerRef.current.scrollHeight - prevScrollHeight;
                        messagesContainerRef.current.scrollTop = prevScrollTop + heightDiff;
                    }
                });
            } else {
                const fetchedMsgs = Array.isArray(res.data) ? res.data : [];
                cacheChatMessages(targetChatId, fetchedMsgs);
                stickToBottomRef.current = true;
                skipNextAutoScrollRef.current = false;
                setMessages(fetchedMsgs);
                if (chatListRef.current && chatListRef.current.scrollTop > 0) {
                    pendingChatListScrollRef.current = chatListRef.current.scrollTop;
                }
                setChats(prev => {
                    const next = sortAdminChatsPriority(prev.map(c => String(c.id) === targetChatId ? { ...c, unread_count: 0 } : c));
                    chatsRef.current = next;
                    return next;
                });
                setUnansweredChats(prev => {
                    const next = prev.map(c => String(c.id) === targetChatId ? { ...c, unread_count: 0 } : c);
                    unansweredChatsRef.current = next;
                    return next;
                });
                axios.put(`${API_URL}/api/chats/${chat.id}/read`, {
                    userId: chat.operator_id
                }, {
                    headers: { Authorization: `Bearer ${token}` }
                }).catch(() => {});
                prefetchNextUnreadChat(targetChatId);
            }
        } catch (err) {
            if (err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError') return;
            console.error('Error fetching messages:', err);
        } finally {
            if (abortController && messagesFetchAbortRef.current === abortController) {
                messagesFetchAbortRef.current = null;
            }
        }
    };

    const handleOpenChatById = async (chatId) => {
        if (!chatId) return;
        const existing = chatsRef.current.find((c) => String(c.id) === String(chatId));
        if (existing) {
            fetchMessages(existing);
            return;
        }
        try {
            const res = await axios.get(`${API_URL}/api/chats/admin/by-id/${chatId}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (res.data) {
                setChats((prev) => {
                    if (prev.some((c) => String(c.id) === String(res.data.id))) return prev;
                    return [res.data, ...prev];
                });
                fetchMessages(res.data);
            }
        } catch (err) {
            console.error('Error opening chat by ID:', err);
        }
    };

    useEffect(() => {
        if (targetChatIdParam) {
            handleOpenChatById(targetChatIdParam);
        }
    }, [targetChatIdParam]);

    const syncChatNotesAcrossLists = (chatId, patch) => {
        const targetId = String(chatId);
        const applyPatch = (list) => list.map(c => String(c.id) === targetId ? { ...c, ...patch } : c);
        setChats(applyPatch);
        setUnansweredChats(applyPatch);
        setRegularChats(applyPatch);
        setChatSearchResults(applyPatch);
    };

    const handleSaveNotes = async (chatId, notesText, type = 'user') => {
        if (!chatId) return;
        const targetId = String(chatId);
        const safeText = typeof notesText === 'string' ? notesText : '';
        const isStillSelected = () => String(selectedChatIdRef.current) === targetId;

        if (type === 'user') {
            if (pendingUserNoteSaveRef.current?.chatId === targetId) {
                pendingUserNoteSaveRef.current = null;
            }
            if (isStillSelected()) {
                userNotesDirtyRef.current = false;
                setSavingNotes(true);
                setNotesSavedStatus('');
            }
        } else {
            if (pendingOpNoteSaveRef.current?.chatId === targetId) {
                pendingOpNoteSaveRef.current = null;
            }
            if (isStillSelected()) {
                operatorNotesDirtyRef.current = false;
                setSavingOperatorNotes(true);
                setOperatorNotesSavedStatus('');
            }
        }

        try {
            const localToken = localStorage.getItem('token') || token;
            await axios.post(`${API_URL}/api/chats/${targetId}/notes`, {
                notes: safeText,
                type: type
            }, {
                headers: { Authorization: `Bearer ${localToken}` }
            });

            if (type === 'user') {
                const patch = { user_notes: safeText, notes: safeText };
                setSelectedChat(prev => (prev && String(prev.id) === targetId) ? { ...prev, ...patch } : prev);
                syncChatNotesAcrossLists(targetId, patch);
                if (isStillSelected()) {
                    setNotesSavedStatus('Kaydedildi ✓');
                    setTimeout(() => {
                        if (String(selectedChatIdRef.current) === targetId) setNotesSavedStatus('');
                    }, 3000);
                }
            } else {
                const patch = { operator_notes: safeText };
                setSelectedChat(prev => (prev && String(prev.id) === targetId) ? { ...prev, ...patch } : prev);
                syncChatNotesAcrossLists(targetId, patch);
                if (isStillSelected()) {
                    setOperatorNotesSavedStatus('Kaydedildi ✓');
                    setTimeout(() => {
                        if (String(selectedChatIdRef.current) === targetId) setOperatorNotesSavedStatus('');
                    }, 3000);
                }
            }
        } catch (err) {
            console.error('Error saving notes:', err);
            if (isStillSelected()) {
                if (type === 'user') setNotesSavedStatus('Hata ❌');
                else setOperatorNotesSavedStatus('Hata ❌');
            }
        } finally {
            if (isStillSelected()) {
                if (type === 'user') setSavingNotes(false);
                else setSavingOperatorNotes(false);
            }
        }
    };

    const flushPendingNotes = () => {
        if (saveUserNotesTimeoutRef.current) {
            clearTimeout(saveUserNotesTimeoutRef.current);
            saveUserNotesTimeoutRef.current = null;
        }
        if (pendingUserNoteSaveRef.current) {
            const { chatId, text } = pendingUserNoteSaveRef.current;
            pendingUserNoteSaveRef.current = null;
            handleSaveNotes(chatId, text, 'user');
        }
        if (saveOpNotesTimeoutRef.current) {
            clearTimeout(saveOpNotesTimeoutRef.current);
            saveOpNotesTimeoutRef.current = null;
        }
        if (pendingOpNoteSaveRef.current) {
            const { chatId, text } = pendingOpNoteSaveRef.current;
            pendingOpNoteSaveRef.current = null;
            handleSaveNotes(chatId, text, 'operator');
        }
    };

    useEffect(() => {
        return () => {
            flushPendingNotes();
        };
    }, []);

    const handleLoadMore = () => {
        if (selectedChat) {
            fetchMessages(selectedChat, true);
        }
    };

    const cacheChatMessages = (chatId, msgList) => {
        if (!chatId || !Array.isArray(msgList)) return;
        const key = String(chatId);
        const cache = chatMessagesCacheRef.current;
        if (cache.has(key)) cache.delete(key);
        cache.set(key, { messages: msgList, fetchedAt: Date.now() });
        if (cache.size > 25) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey !== undefined) cache.delete(oldestKey);
        }
    };

    const isChatAwaitingReply = (c, excludeChatId) => {
        if (!c || c.id == null) return false;
        const cid = String(c.id);
        if (excludeChatId != null && cid === String(excludeChatId)) return false;

        const rec = recentlyRepliedMapRef.current.get(cid);
        if (rec) {
            if (Date.now() - rec.repliedAt <= 20000) {
                const serverTs = new Date(c.last_message_time || c.last_message_at || 0).getTime();
                const isServerFromUser = c.last_message_sender_id != null && c.user_id != null && String(c.last_message_sender_id) === String(c.user_id);
                if (!isServerFromUser || serverTs <= rec.repliedAt + 500) {
                    return false;
                }
            } else {
                recentlyRepliedMapRef.current.delete(cid);
            }
        }

        // Strict rule: if last_message_sender_id is known, only awaiting reply when the last message was sent by the customer
        if (c.last_message_sender_id != null && c.user_id != null) {
            return String(c.last_message_sender_id) === String(c.user_id);
        }
        return Number(c.unread_count) > 0;
    };

    const findNextUnreadChat = (currentChatId) => {
        const primaryList = sidebarTabRef.current === 'unanswered' ? unansweredChatsRef.current : chatsRef.current;
        const secondaryList = sidebarTabRef.current === 'unanswered' ? chatsRef.current : unansweredChatsRef.current;

        const fromPrimary = primaryList.find((c) => isChatAwaitingReply(c, currentChatId));
        if (fromPrimary) return fromPrimary;
        return secondaryList.find((c) => isChatAwaitingReply(c, currentChatId)) || null;
    };

    const prefetchNextUnreadChat = (currentChatId) => {
        const nextChat = findNextUnreadChat(currentChatId);
        if (!nextChat?.id) return;
        const cid = String(nextChat.id);
        const existing = chatMessagesCacheRef.current.get(cid);
        if (existing && (Date.now() - existing.fetchedAt) < 15000) return;
        if (prefetchingChatIdsRef.current.has(cid)) return;

        prefetchingChatIdsRef.current.add(cid);
        axios.get(`${API_URL}/api/messages/${cid}?limit=50&offset=0`, {
            headers: { Authorization: `Bearer ${token}` }
        }).then((res) => {
            if (Array.isArray(res.data)) {
                cacheChatMessages(cid, res.data);
            }
        }).catch(() => {}).finally(() => {
            prefetchingChatIdsRef.current.delete(cid);
        });
    };

    const navigateToNextUnreadChat = (currentChatId) => {
        const nextChat = findNextUnreadChat(currentChatId);
        if (nextChat) {
            fetchMessages(nextChat);
        }
    };

    const sendTextMessage = (content, autoJump = false) => {
        const trimmed = content.trim();
        if (!trimmed || !selectedChat) {
            return;
        }

        const currentChatId = selectedChat.id;

        // Stop typing immediately
        socketRef.current.emit('typing_end', { chatId: selectedChat.id });
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

        const tempId = Date.now().toString();

        const msgData = {
            chatId: selectedChat.id,
            senderId: selectedChat.operator_id,
            content: content.trim(),
            type: 'text',
            tempId: tempId
        };

        socketRef.current.emit('send_message', msgData);

        const optimisticMsg = {
            id: tempId,
            sender_id: selectedChat.operator_id,
            content: content.trim(),
            chat_id: selectedChat.id,
            created_at: new Date().toISOString(),
            is_optimistic: true,
            tempId: tempId
        };

        const currentChatIdStr = String(currentChatId);
        const cached = chatMessagesCacheRef.current.get(currentChatIdStr);
        if (cached && Array.isArray(cached.messages)) {
            cacheChatMessages(currentChatIdStr, [...cached.messages, optimisticMsg].slice(-60));
        }

        setMessages((prev) => [...prev, optimisticMsg]);
        markChatRepliedLocally(currentChatId, trimmed, selectedChat.operator_id, optimisticMsg.created_at);
        setInput('');

        if (autoJump) {
            navigateToNextUnreadChat(currentChatId);
        }
    };

    const sendMessage = (e, autoJump = true) => {
        if (e) e.preventDefault();
        sendTextMessage(input, autoJump);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            if (e.shiftKey) {
                // Shift + Enter: Send message and directly switch to next unread chat
                sendTextMessage(input, true);
            } else {
                // Enter: Send message without switching chat
                sendTextMessage(input, false);
            }
        }
    };

    const sendLocationMessage = () => {
        if (!selectedChat) return;
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition((position) => {
                const { latitude, longitude } = position.coords;
                const content = `${latitude},${longitude}`;
                const tempId = Date.now().toString();
                const msgData = {
                    chatId: selectedChat.id,
                    senderId: selectedChat.operator_id,
                    content: content,
                    type: 'location',
                    tempId: tempId
                };
                socketRef.current.emit('send_message', msgData);

                const optimisticMsg = {
                    id: tempId,
                    sender_id: selectedChat.operator_id,
                    content: content,
                    content_type: 'location',
                    chat_id: selectedChat.id,
                    created_at: new Date().toISOString(),
                    is_optimistic: true,
                    tempId: tempId
                };
                setMessages((prev) => [...prev, optimisticMsg]);
                markChatRepliedLocally(selectedChat.id, '📍 Konum', selectedChat.operator_id, optimisticMsg.created_at);
            }, (err) => {
                alert('Konum alınamadı: ' + err.message);
            });
        } else {
            alert('Tarayıcınız konum servisini desteklemiyor.');
        }
    };

    const sendVoiceCallMessage = () => {
        if (!selectedChat) return;
        const tempId = Date.now().toString();
        const content = '📞 Sesli Arama';
        const msgData = {
            chatId: selectedChat.id,
            senderId: selectedChat.operator_id,
            content: content,
            type: 'call_audio',
            tempId: tempId
        };
        socketRef.current.emit('send_message', msgData);

        const optimisticMsg = {
            id: tempId,
            sender_id: selectedChat.operator_id,
            content: content,
            content_type: 'call_audio',
            chat_id: selectedChat.id,
            created_at: new Date().toISOString(),
            is_optimistic: true,
            tempId: tempId
        };
        setMessages((prev) => [...prev, optimisticMsg]);
        markChatRepliedLocally(selectedChat.id, content, selectedChat.operator_id, optimisticMsg.created_at);
    };

    const sendVideoCallMessage = () => {
        if (!selectedChat) return;
        const tempId = Date.now().toString();
        const content = '📹 Görüntülü Arama';
        const msgData = {
            chatId: selectedChat.id,
            senderId: selectedChat.operator_id,
            content: content,
            type: 'call_video',
            tempId: tempId
        };
        socketRef.current.emit('send_message', msgData);

        const optimisticMsg = {
            id: tempId,
            sender_id: selectedChat.operator_id,
            content: content,
            content_type: 'call_video',
            chat_id: selectedChat.id,
            created_at: new Date().toISOString(),
            is_optimistic: true,
            tempId: tempId
        };
        setMessages((prev) => [...prev, optimisticMsg]);
        markChatRepliedLocally(selectedChat.id, content, selectedChat.operator_id, optimisticMsg.created_at);
    };

    const sendQuickMessage = (message) => {
        sendTextMessage(message);
        setShowQuickMessages(false);
    };

    const sendVoiceMessage = (audioUrl, rawSecs = 0) => {
        if (!selectedChat) return;
        const tempId = Date.now().toString();

        let formattedDuration = '0:00';
        if (typeof rawSecs === 'number' && !isNaN(rawSecs) && rawSecs > 0) {
            const m = Math.floor(rawSecs / 60);
            const s = Math.floor(rawSecs % 60).toString().padStart(2, '0');
            formattedDuration = `${m}:${s}`;
        } else if (typeof rawSecs === 'string' && rawSecs) {
            formattedDuration = rawSecs;
        }

        const msgData = {
            chatId: selectedChat.id,
            senderId: selectedChat.operator_id,
            content: audioUrl,
            type: 'audio',
            tempId: tempId,
            duration: formattedDuration
        };

        socketRef.current.emit('send_message', msgData);

        const optimisticMsg = {
            id: tempId,
            sender_id: selectedChat.operator_id,
            content: audioUrl,
            content_type: 'audio',
            duration: formattedDuration,
            chat_id: selectedChat.id,
            created_at: new Date().toISOString(),
            is_optimistic: true,
            tempId: tempId
        };

        setMessages((prev) => [...prev, optimisticMsg]);
        markChatRepliedLocally(selectedChat.id, '🎤 Ses Kaydı', selectedChat.operator_id, optimisticMsg.created_at);
        setShowVoiceMessages(false);
    };

    const handleImageUpload = async (e) => {
        const file = e.target.files[0];
        if (!file || !selectedChat) return;

        if (file.size > 100 * 1024 * 1024) {
            alert('Dosya boyutu 100MB sınırını aşıyor.');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }

        setUploading(true);
        const formData = new FormData();
        formData.append('scope', 'chat');
        formData.append('file', file);

        try {
            const res = await axios.post(`${API_URL}/api/media-upload`, formData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                    Authorization: `Bearer ${token}`
                },
                timeout: 120000
            });

            const fileUrl = res.data.url;
            const storedContent = res.data.storedRef || fileUrl;
            const tempId = Date.now().toString();

            const isVideo = Boolean(
                file.type?.startsWith('video/') ||
                /\.(mp4|mov|webm|mkv|avi|m4v|3gp)$/i.test(file.name || '')
            );
            const msgType = isVideo
                ? (isLockedImage ? 'locked_video' : 'video')
                : (isLockedImage ? 'locked_image' : 'image');

            const msgData = {
                chatId: selectedChat.id,
                senderId: selectedChat.operator_id,
                content: storedContent,
                type: msgType,
                unlockCost: isLockedImage ? Number(lockedImageCost) : 0,
                tempId: tempId
            };

            socketRef.current.emit('send_message', msgData);

            // Optimistic update
            const optimisticMsg = {
                id: tempId,
                sender_id: selectedChat.operator_id,
                content: fileUrl,
                content_type: msgType,
                unlock_cost: isLockedImage ? Number(lockedImageCost) : 0,
                is_unlocked: !isLockedImage,
                chat_id: selectedChat.id,
                created_at: new Date().toISOString(),
                is_optimistic: true,
                tempId: tempId
            };

            setMessages((prev) => [...prev, optimisticMsg]);
            markChatRepliedLocally(selectedChat.id, isVideo ? '📹 Video' : (isLockedImage ? '🔒 Kilitli Resim' : '📷 Resim'), selectedChat.operator_id, optimisticMsg.created_at);
        } catch (err) {
            console.error('Upload Error:', err);
            const serverErr = err.response?.data?.error || err.response?.data?.message;
            alert(serverErr || 'Dosya yüklenemedi.');
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
            setIsLockedImage(false);
        }
    };

    // Debounced server-side search for older chats not in initial loaded slice
    useEffect(() => {
        const q = chatSearch.trim();
        if (q.length < 2) {
            setChatSearchResults([]);
            setChatSearchLoading(false);
            return;
        }
        let cancelled = false;
        setChatSearchLoading(true);
        const timer = setTimeout(async () => {
            try {
                const res = await axios.get(`${API_URL}/api/chats/admin`, {
                    params: { search: q, limit: 40, offset: 0 },
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (!cancelled && Array.isArray(res.data)) {
                    setChatSearchResults(res.data);
                }
            } catch (_) {
                if (!cancelled) setChatSearchResults([]);
            } finally {
                if (!cancelled) setChatSearchLoading(false);
            }
        }, 280);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [chatSearch, token]);

    const visibleChats = React.useMemo(() => {
        const q = chatSearch.trim().toLowerCase();
        if (!q) return chats;
        const localMatches = chats.filter((c) =>
            String(c.user_name || '').toLowerCase().includes(q) ||
            String(c.user_email || '').toLowerCase().includes(q) ||
            String(c.operator_name || '').toLowerCase().includes(q) ||
            String(c.last_message || '').toLowerCase().includes(q)
        );
        if (chatSearchResults.length === 0) return localMatches;
        const seen = new Set(localMatches.map((c) => String(c.id)));
        const merged = [...localMatches];
        for (const r of chatSearchResults) {
            if (!seen.has(String(r.id))) {
                seen.add(String(r.id));
                merged.push(r);
            }
        }
        return merged;
    }, [chats, chatSearch, chatSearchResults]);

    const maxChatPage = Math.max(0, Math.ceil(visibleChats.length / CHATS_PER_PAGE) - 1);
    const safeChatPage = Math.min(chatPage, maxChatPage);
    const paginatedChats = React.useMemo(() => {
        return visibleChats.slice(safeChatPage * CHATS_PER_PAGE, (safeChatPage + 1) * CHATS_PER_PAGE);
    }, [visibleChats, safeChatPage]);

    // Performance Optimization: Memoize the chat list to prevent re-rendering on every keystroke
    const memoizedChatList = React.useMemo(() => {
        return paginatedChats.map((chat) => {
            const isRegular = regularChatIdSet.has(String(chat.id)) || Boolean(chat.is_regular_customer);
            return (
            <button
                key={chat.id}
                onClick={() => fetchMessages(chat)}
                onContextMenu={(e) => handleChatContextMenu(e, chat)}
                className={`w-full shrink-0 md:grow overflow-hidden px-3.5 py-3 md:px-4 md:py-3 flex items-center gap-3.5 hover:bg-white/[0.06] active:bg-white/[0.09] transition-all text-left border-b border-white/[0.06] relative group ${selectedChat?.id === chat.id ? 'bg-gradient-to-r from-violet-500/[0.24] via-indigo-500/[0.12] to-transparent border-r-[3px] border-r-violet-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]' : ''} ${chat.unread_count > 0 ? 'bg-rose-500/[0.11] shadow-[inset_0_0_24px_rgba(244,63,94,0.16)] border-l-[3px] border-l-rose-400' : ''}`}
            >
                <div className="relative shrink-0">
                    <div key={`main-av-${chat.id}-${chat.user_avatar || 'none'}`} className={`w-14 h-14 md:w-[56px] md:h-[56px] rounded-2xl overflow-hidden border shadow-lg transition-all ${chat.unread_count > 0 ? 'border-rose-400/70 shadow-rose-500/20' : selectedChat?.id === chat.id ? 'border-violet-300/50 shadow-violet-500/20' : 'border-white/15'}`}>
                        {chat.user_avatar ? (
                            <img
                                src={chat.user_avatar}
                                alt={chat.user_name}
                                className="w-full h-full object-cover transform group-hover:scale-110 transition-transform duration-500"
                                onError={(e) => {
                                    e.target.style.display = 'none';
                                    e.target.nextSibling.style.display = 'flex';
                                }}
                            />
                        ) : null}
                        <div
                            className="w-full h-full bg-gradient-to-br from-rose-500 to-fuchsia-600 flex items-center justify-center"
                            style={{ display: chat.user_avatar ? 'none' : 'flex' }}
                        >
                            <span className="text-white font-black text-lg">
                                {chat.user_name?.charAt(0)?.toUpperCase() || '?'}
                            </span>
                        </div>
                    </div>
                    <div className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-green-500 rounded-full border-2 border-[#060813] shadow"></div>
                </div>

                <div className="flex-1 overflow-hidden">
                    <div className="flex justify-between items-start">
                        <div className="flex flex-col flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <h3 className={`font-black text-[15px] md:text-base leading-tight truncate transition-colors uppercase tracking-tight ${chat.unread_count > 0 ? 'text-rose-300' : 'text-white group-hover:text-rose-300'}`}>
                                    {chat.user_name}
                                </h3>
                                {chat.operator_name && (
                                    <span className="text-[10px] font-bold text-rose-300/90 bg-rose-500/10 border border-rose-400/20 px-1.5 py-[1px] rounded shrink-0 truncate max-w-[100px]">
                                        → {chat.operator_name}
                                    </span>
                                )}
                                {chat.user_is_premium && (
                                    <span className="px-1.5 py-[1px] rounded-full bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 text-pink-200 text-[9px] font-black tracking-wide shrink-0">
                                        PREMIUM
                                    </span>
                                )}
                                {isRegular && (
                                    <span className="px-1.5 py-[1px] rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[9px] font-black tracking-wide shrink-0">
                                        DAİMİ
                                    </span>
                                )}
                            </div>
                            {chat.user_email && (
                                <p className="text-[11px] text-slate-400 font-medium truncate opacity-75 normal-case tracking-tight leading-tight mt-0.5">
                                    {chat.user_email}
                                </p>
                            )}
                            <p className={`text-[13px] truncate font-medium mt-1 leading-snug ${chat.unread_count > 0 ? 'text-white opacity-95' : 'text-slate-300 opacity-75'}`}>
                                {formatMessagePreview(chat.last_message)}
                            </p>
                            {(getWaitingTime(chat) || !chat.user_has_real_payment) && (
                                <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                                    {getWaitingTime(chat) && (
                                        <span className="text-[10px] font-bold text-amber-300 bg-amber-500/15 px-2 py-[1px] rounded border border-amber-500/30 inline-block truncate max-w-full leading-tight">
                                            {getWaitingTime(chat)}
                                        </span>
                                    )}
                                    {!chat.user_has_real_payment && (
                                        Number(chat.user_ai_messages_count || 0) < 5 ? (
                                            <span
                                                className="text-[10px] font-bold text-cyan-300 bg-cyan-500/15 px-2 py-[1px] rounded border border-cyan-500/35 inline-block truncate max-w-full leading-tight"
                                                title={`Yeni üye — AI otomatik cevaplıyor (${Number(chat.user_ai_messages_count || 0)}/5)`}
                                            >
                                                AI Cevaplıyor ({Number(chat.user_ai_messages_count || 0)}/5)
                                            </span>
                                        ) : (
                                            <span
                                                className="text-[10px] font-bold text-amber-300 bg-amber-500/15 px-2 py-[1px] rounded border border-amber-500/35 inline-block truncate max-w-full leading-tight"
                                                title="AI 5/5 mesaj kotasını doldurdu — artık personel yazabilir"
                                            >
                                                AI Bitti (5/5)
                                            </span>
                                        )
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="flex flex-col items-end gap-1.5 ml-2 shrink-0">
                            <span className="text-[10px] text-slate-500 font-black shrink-0">
                                {formatTime(chat.last_message_at)}
                            </span>
                            {chat.unread_count > 0 && (
                                <div className="bg-rose-500 text-white text-[10px] font-black min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full shadow-lg shadow-rose-500/35">
                                    {chat.unread_count}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </button>
            );
        });
    }, [paginatedChats, selectedChat, regularChatIdSet, handleChatContextMenu]);

    const filteredRegularChats = React.useMemo(() => {
        const q = regularSearch.trim().toLowerCase();
        if (!q) return regularChats;
        return regularChats.filter((c) =>
            String(c.user_name || '').toLowerCase().includes(q) ||
            String(c.user_email || '').toLowerCase().includes(q) ||
            String(c.operator_name || '').toLowerCase().includes(q) ||
            String(c.last_message || '').toLowerCase().includes(q)
        );
    }, [regularChats, regularSearch]);

    const filteredUnansweredChats = React.useMemo(() => {
        const q = unansweredSearch.trim().toLowerCase();
        if (!q) return unansweredChats;
        return unansweredChats.filter((c) =>
            String(c.user_name || '').toLowerCase().includes(q) ||
            String(c.user_email || '').toLowerCase().includes(q) ||
            String(c.operator_name || '').toLowerCase().includes(q) ||
            String(c.last_message || '').toLowerCase().includes(q)
        );
    }, [unansweredChats, unansweredSearch]);

    const unansweredTargetCount = React.useMemo(() => {
        if (!nudgeMinWaitMinutes) return unansweredChats.length;
        const cutoffMs = Date.now() - nudgeMinWaitMinutes * 60 * 1000;
        return unansweredChats.filter((c) => {
            const ts = new Date(c.last_message_time || c.last_message_at || 0).getTime();
            return Number.isFinite(ts) && ts > 0 && ts <= cutoffMs;
        }).length;
    }, [unansweredChats, nudgeMinWaitMinutes]);

    const filteredMessages = React.useMemo(() => {
        const q = messageSearchQuery.trim().toLowerCase();
        if (!q) return messages;
        return messages.filter((m) =>
            String(m.content || '').toLowerCase().includes(q) ||
            String(m.gift_name || '').toLowerCase().includes(q)
        );
    }, [messages, messageSearchQuery]);

    // Performance Optimization: Memoize message elements to prevent re-rendering when typing
    const memoizedMessageList = React.useMemo(() => {
        if (!selectedChat) return null;
        if (filteredMessages.length === 0 && messageSearchQuery.trim()) {
            return (
                <div className="py-12 text-center text-xs font-semibold text-slate-500">
                    &ldquo;{messageSearchQuery.trim()}&rdquo; için mesaj bulunamadı.
                </div>
            );
        }
        return filteredMessages.map((msg, idx) => {
            const isOutgoing = msg.sender_id == selectedChat.operator_id || msg.sender_id == user?.id;
            const isGift = Boolean(msg.content_type === 'gift' || msg.type === 'gift' || msg.gift_id);
            const canDeleteMsg = Boolean(msg?.id && !msg.is_optimistic && !String(msg.id).startsWith('temp_'));
            const isDeletingThis = String(deletingMessageId || '') === String(msg?.id || '');
            const senderLabel = msg.sender_id == selectedChat.operator_id && msg.sender_source === 'ai'
                ? 'AI'
                : msg.sender_id == selectedChat.operator_id && msg.sender_source === 'auto_message'
                ? 'Oto'
                : msg.sender_id == selectedChat.operator_id && msg.sender_source === 'locked_promo'
                ? 'Promo'
                : msg.sender_id == selectedChat.operator_id && msg.sender_source === 'numara_hook'
                ? 'Hook'
                : msg.sender_id == selectedChat.operator_id && msg.sender_source === 'admin_nudge'
                ? 'Dürt'
                : (msg.sender_source === 'staff' || msg.staff_email || msg.staff_username || msg.staff_name)
                ? formatPlainStaffName(msg)
                : null;

            const msgAnimClass = (msg.is_optimistic || msg._justSent)
                ? 'msg-spring-out'
                : msg._justReceived
                    ? (isOutgoing ? 'msg-spring-out' : 'msg-spring-in')
                    : '';

            return (
            <div
                key={msg._clientKey || msg.id || idx}
                className={`group/msg flex items-end gap-1.5 ${isOutgoing ? 'flex-row-reverse' : 'flex-row'} ${msgAnimClass}`}
            >
                <div className={`max-w-[88%] md:max-w-[82%] space-y-1`}>
                    {/* Gift Message Styling */}
                    {isGift ? (
                        <div className="bg-gradient-to-r from-amber-200 via-yellow-300 to-amber-200 text-amber-900 p-0.5 rounded-2xl shadow-lg shadow-amber-500/20 transform hover:scale-[1.02] transition-transform duration-300 relative">
                            <div className="bg-gradient-to-br from-amber-50 to-white px-4 py-3 rounded-[14px] flex items-center gap-4 relative overflow-hidden">
                                <div className="absolute top-0 right-0 -mr-4 -mt-4 w-20 h-20 bg-yellow-400/20 blur-2xl rounded-full"></div>
                                <div className="text-4xl filter drop-shadow-md">
                                    {msg.gift_icon ? <img src={msg.gift_icon} className="w-12 h-12 object-contain" alt="Gift" /> : '🎁'}
                                </div>
                                <div>
                                    <p className="min-w-[100px] font-black text-amber-900 text-sm uppercase tracking-wider">{msg.gift_name || msg.content}</p>
                                    <div className="flex items-center gap-1 mt-1">
                                        <span className="bg-amber-100/80 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-200/50 shadow-sm">
                                            {msg.gift_cost ? `${msg.gift_cost} COINS` : 'HEDİYE'}
                                        </span>
                                    </div>
                                </div>
                            </div>
                            <div className="absolute -bottom-1 -right-1">
                                <span className="flex h-3 w-3">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-yellow-400 opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-3 w-3 bg-yellow-500"></span>
                                </span>
                            </div>
                        </div>
                    ) : (
                        <div
                            className={`px-4 py-3 md:px-5 md:py-3.5 text-[15px] font-medium leading-relaxed transition-colors backdrop-blur-md ${isOutgoing
                                ? 'rounded-[22px] rounded-br-[6px] text-[#f5f3ff] border border-violet-300/[0.24] shadow-[0_14px_32px_-12px_rgba(109,40,217,0.55),inset_0_1px_0_rgba(255,255,255,0.18)]'
                                : 'rounded-[22px] rounded-bl-[6px] text-[#eef2ff] border border-white/[0.12] shadow-[0_12px_28px_-12px_rgba(2,6,23,0.75),inset_0_1px_0_rgba(255,255,255,0.12)]'
                                }`}
                            style={{
                                background: isOutgoing
                                    ? 'linear-gradient(145deg, rgba(139, 92, 246, 0.36) 0%, rgba(99, 102, 241, 0.24) 52%, rgba(76, 29, 149, 0.38) 100%)'
                                    : 'linear-gradient(150deg, rgba(255, 255, 255, 0.09) 0%, rgba(26, 32, 62, 0.62) 55%, rgba(14, 18, 40, 0.78) 100%)',
                            }}
                        >
                            {msg.content_type === 'location' || msg.type === 'location' ? (
                                <div className="relative group/loc flex flex-col items-center p-2 bg-blue-500/10 rounded-lg border border-blue-500/30 cursor-pointer" onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${msg.content}`, '_blank')}>
                                    <span className="text-3xl mb-1 drop-shadow-md">📍</span>
                                    <span className="text-xs font-bold text-blue-400 underline">Konum Görüntüle</span>
                                </div>
                            ) : msg.content_type === 'audio' || msg.type === 'audio' ? (
                                <div className="flex items-center gap-3 p-1">
                                    <audio src={msg.content} controls className="h-10 max-w-[220px]" />
                                </div>
                            ) : msg.content_type === 'call_audio' || msg.type === 'call_audio' || msg.content?.includes('Sesli Arama') ? (
                                <div className="flex items-center gap-3 p-1 text-emerald-300">
                                    <div className="w-9 h-9 rounded-full bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                                        </svg>
                                    </div>
                                    <div>
                                        <p className="text-sm font-bold text-emerald-400">Sesli Arama</p>
                                        <p className="text-[11px] opacity-70">Arama başlatıldı</p>
                                    </div>
                                </div>
                            ) : msg.content_type === 'call_video' || msg.type === 'call_video' || msg.content?.includes('Görüntülü Arama') ? (
                                <div className="flex items-center gap-3 p-1 text-indigo-300">
                                    <div className="w-9 h-9 rounded-full bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                        </svg>
                                    </div>
                                    <div>
                                        <p className="text-sm font-bold text-indigo-400">Görüntülü Arama</p>
                                        <p className="text-[11px] opacity-70">Arama başlatıldı</p>
                                    </div>
                                </div>
                            ) : msg.content_type === 'image' || msg.content_type === 'locked_image' || msg.type === 'image' || msg.type === 'locked_image' ? (
                                <div className="relative">
                                    <div
                                        className="relative group/img overflow-hidden rounded-xl cursor-zoom-in border border-white/10 shadow-2xl bg-[#070a15]"
                                        onClick={() => window.open(msg.content, '_blank')}
                                    >
                                        <img
                                            src={msg.content}
                                            draggable={false}
                                            onContextMenu={(e) => e.preventDefault()}
                                            className="max-w-full rounded-xl opacity-35 blur-2xl scale-105 group-hover/img:opacity-100 group-hover/img:blur-none group-hover/img:scale-100 transition-all duration-200 select-none"
                                            alt="Resim"
                                        />
                                        <div className="absolute inset-0 bg-[#070a15]/55 backdrop-blur-md flex items-center justify-center pointer-events-none transition-opacity duration-200 group-hover/img:opacity-0">
                                            <span className="px-3.5 py-1.5 rounded-full bg-[#090b16]/85 border border-white/15 text-[10px] font-bold text-slate-200 shadow-lg backdrop-blur-md">
                                                Açmak için üstüne gel
                                            </span>
                                        </div>
                                        {(msg.content_type === 'locked_image' || msg.type === 'locked_image') && (
                                            <div className={`absolute top-2 right-2 text-white text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1 font-bold shadow-lg backdrop-blur-md border pointer-events-none ${msg.is_unlocked ? 'bg-emerald-600/85 border-emerald-400/50' : 'bg-rose-600/85 border-rose-400/50'}`}>
                                                <span>{msg.is_unlocked ? 'Açıldı' : 'Kilitli'}</span> ({msg.unlock_cost || 200} Coin)
                                            </div>
                                        )}
                                    </div>
                                    {(msg.content_type === 'locked_image' || msg.type === 'locked_image') && (
                                        <div className={`mt-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center justify-between gap-2 border ${msg.is_unlocked ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-rose-500/20 text-rose-300 border-rose-500/40'}`}>
                                            <span className="flex items-center gap-1.5">
                                                <span className={`w-2 h-2 rounded-full ${msg.is_unlocked ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}></span>
                                                {msg.is_unlocked ? 'Fotoğraf Açıldı' : 'Fotoğraf Açılmadı'}
                                            </span>
                                            <span className="text-[10px] opacity-80 font-normal">{msg.is_unlocked ? 'Kilit Açık' : `${msg.unlock_cost || 200} Coin`}</span>
                                        </div>
                                    )}
                                </div>
                            ) : msg.content_type === 'video' || msg.content_type === 'locked_video' || msg.type === 'video' || msg.type === 'locked_video' ? (
                                <div className="relative group/vid">
                                    <video
                                        src={getPlayableVideoUrl(msg.content)}
                                        poster={getVideoPosterUrl(msg.content)}
                                        controls
                                        controlsList="nodownload"
                                        disablePictureInPicture
                                        onContextMenu={(e) => e.preventDefault()}
                                        playsInline
                                        preload="metadata"
                                        onError={(e) => {
                                            const el = e.currentTarget;
                                            if (el.dataset.fallbackTried === '1') return;
                                            el.dataset.fallbackTried = '1';
                                            const raw = normalizeMediaUrl(msg.content);
                                            if (raw && el.src !== raw) {
                                                el.src = raw;
                                                el.load();
                                            }
                                        }}
                                        className={`w-full max-w-[280px] max-h-[340px] rounded-lg shadow-2xl border border-white/10 bg-black ${msg.content_type === 'locked_video' && !msg.is_unlocked && msg.sender_id != selectedChat.operator_id ? 'blur-md pointer-events-none' : ''}`}
                                    />
                                    {(msg.content_type === 'locked_video' || msg.type === 'locked_video') && (
                                        <div className={`absolute top-2 right-2 text-white text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1 font-bold shadow-lg backdrop-blur-md border pointer-events-none ${msg.is_unlocked ? 'bg-emerald-600/90 border-emerald-400/50' : 'bg-rose-600/90 border-rose-400/50'}`}>
                                            <span>{msg.is_unlocked ? '🔓' : '🔒'}</span> {msg.is_unlocked ? 'Açıldı' : 'Açılmadı'} ({msg.unlock_cost || 200} Coin)
                                        </div>
                                    )}
                                    {(msg.content_type === 'locked_video' || msg.type === 'locked_video') && (
                                        <div className={`mt-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center justify-between gap-2 border ${msg.is_unlocked ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-rose-500/20 text-rose-300 border-rose-500/40'}`}>
                                            <span className="flex items-center gap-1.5">
                                                <span className={`w-2 h-2 rounded-full ${msg.is_unlocked ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}></span>
                                                {msg.is_unlocked ? 'Video Açıldı' : 'Video Açılmadı'}
                                            </span>
                                            <span className="text-[10px] opacity-80 font-normal">{msg.is_unlocked ? 'Kilit Açık' : `${msg.unlock_cost || 200} Coin`}</span>
                                        </div>
                                    )}
                                    <div className="mt-1 flex justify-end">
                                        <a
                                            href={getPlayableVideoUrl(msg.content)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-[10px] text-white/70 hover:text-white underline"
                                        >
                                            Videoyu yeni sekmede aç ↗
                                        </a>
                                    </div>
                                </div>
                            ) : (
                                msg.content
                            )}
                            <div className="mt-1.5 flex items-center justify-end">
                                {isOutgoing ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.09] text-rose-100/90 text-[11px] font-semibold">
                                        {senderLabel && <span>{senderLabel} •</span>}
                                        <span>{formatMessageDateTime(msg.created_at)}</span>
                                        <span className="opacity-85">✓✓</span>
                                    </span>
                                ) : (
                                    <span className="text-[11px] text-slate-400/90 font-medium">
                                        {formatMessageDateTime(msg.created_at)}
                                    </span>
                                )}
                            </div>
                        </div>
                    )}
                    {isGift && (
                        <p className={`text-[10px] opacity-60 flex items-center gap-1.5 ${isOutgoing ? 'justify-end text-right' : 'justify-start text-left'}`}>
                            {senderLabel && (
                                <span className="px-1.5 py-0.5 rounded bg-white/10 text-rose-100 font-bold text-[9px]">{senderLabel}</span>
                            )}
                            <span>{formatMessageDateTime(msg.created_at)}</span>
                        </p>
                    )}
                </div>
                {canDeleteMsg && (
                    <button
                        type="button"
                        disabled={isDeletingThis}
                        onClick={() => handleDeleteMessage(msg)}
                        title="Mesajı Sil"
                        className="mb-1 p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/15 opacity-75 md:opacity-0 md:group-hover/msg:opacity-100 transition cursor-pointer disabled:opacity-40 shrink-0"
                    >
                        {isDeletingThis ? (
                            <span className="inline-block w-3.5 h-3.5 border-2 border-rose-400/70 border-t-transparent rounded-full animate-spin" />
                        ) : (
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                        )}
                    </button>
                )}
            </div>
            );
        });
    }, [filteredMessages, messageSearchQuery, selectedChat, user?.id, deletingMessageId]);

    const handleDeleteMessage = async (msg) => {
        if (!msg?.id || deletingMessageId) return;
        if (!window.confirm('Bu mesajı kalıcı olarak silmek istiyor musunuz?')) return;
        const msgIdStr = String(msg.id);
        setDeletingMessageId(msgIdStr);
        try {
            const res = await axios.delete(`${API_URL}/api/chats/admin/messages/${msgIdStr}`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const { chatId, lastMessage, lastMessageAt, lastMessageSenderId } = res.data || {};
            setMessages((prev) => prev.filter((m) => String(m.id) !== msgIdStr));
            if (chatId) {
                setChats((prev) => prev.map((c) => {
                    if (String(c.id) !== String(chatId)) return c;
                    return {
                        ...c,
                        last_message: lastMessage ?? c.last_message,
                        last_message_sender_id: lastMessageSenderId ?? c.last_message_sender_id,
                        last_message_at: lastMessageAt ?? c.last_message_at,
                        last_message_time: lastMessageAt ?? c.last_message_time,
                    };
                }));
            }
        } catch (err) {
            alert(err?.response?.data?.error || 'Mesaj silinemedi.');
        } finally {
            setDeletingMessageId(null);
        }
    };

    const openPresetMediaModal = async () => {
        if (!selectedChat?.user_id) return;
        setShowAttachmentMenu(false);
        setShowPresetMediaModal(true);
        setPresetMediaLoading(true);
        try {
            const res = await axios.get(`${API_URL}/api/admin/locked-photos/pool-for-user/${selectedChat.user_id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setPresetMediaList(Array.isArray(res.data?.photos) ? res.data.photos : []);
        } catch (err) {
            console.error('Preset media fetch error:', err);
            setPresetMediaList([]);
        } finally {
            setPresetMediaLoading(false);
        }
    };

    const handleSendPresetMedia = (photo) => {
        if (!selectedChat || !photo?.image_url || !socketRef.current) return;
        const url = photo.image_url;
        const storedContent = photo.stored_ref || url;
        const isVideoUrl = /\.(mp4|mov|webm|m4v|avi)(\?.*)?$/i.test(url) || url.includes('/video/');
        const msgType = isVideoUrl
            ? (presetMediaLocked ? 'locked_video' : 'video')
            : (presetMediaLocked ? 'locked_image' : 'image');
        const cost = presetMediaLocked ? Number(photo.unlock_cost || lockedImageCost || 100) : 0;
        const tempId = Date.now().toString();

        socketRef.current.emit('send_message', {
            chatId: selectedChat.id,
            senderId: selectedChat.operator_id,
            content: storedContent,
            type: msgType,
            unlockCost: cost,
            tempId
        });

        setMessages((prev) => [
            ...prev,
            {
                id: tempId,
                sender_id: selectedChat.operator_id,
                content: url,
                content_type: msgType,
                unlock_cost: cost,
                is_unlocked: !presetMediaLocked,
                sender_source: 'staff',
                staff_email: user?.email,
                staff_username: user?.username,
                chat_id: selectedChat.id,
                created_at: new Date().toISOString(),
                is_optimistic: true,
                tempId
            }
        ]);

        markChatRepliedLocally(
            selectedChat.id,
            presetMediaLocked ? (isVideoUrl ? '🔒 Kilitli Video' : '🔒 Kilitli Resim') : (isVideoUrl ? '📹 Video' : '📷 Resim'),
            selectedChat.operator_id
        );
        setPresetMediaList((prev) =>
            prev.map((p) => (p.id === photo.id ? { ...p, already_sent: true, sent_at: new Date().toISOString() } : p))
        );
        setShowPresetMediaModal(false);
    };

    const handleAdjustUserCoins = async (delta) => {
        const userId = selectedChat?.user_id;
        const amount = parseInt(delta, 10);
        if (!userId || !amount || coinAdjustLoading) return;
        setCoinAdjustLoading(true);
        try {
            const res = await fetch(`${API_URL}/api/admin/users/${userId}/balance`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    amount,
                    reason: amount > 0 ? 'Sohbet ekranından coin eklendi' : 'Sohbet ekranından coin eksiltildi',
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                alert(data?.error || 'Coin güncellenemedi.');
                return;
            }
            const nextBal = data.newBalance;
            setSelectedChat((prev) => (prev && prev.user_id == userId ? { ...prev, user_balance: nextBal } : prev));
            setChats((prev) => prev.map((c) => (c.user_id == userId ? { ...c, user_balance: nextBal } : c)));
        } catch (err) {
            alert('Coin güncellenirken hata oluştu.');
        } finally {
            setCoinAdjustLoading(false);
        }
    };

    const appendNoteChip = (type, prefix) => {
        if (!selectedChat?.id) return;
        const targetChatId = String(selectedChat.id);
        if (String(notesOwnerChatIdRef.current) !== targetChatId) return;
        const current = type === 'user' ? userNotes : operatorNotes;
        const nextVal = current.trim() ? `${current.replace(/\s+$/, '')}\n• ${prefix}: ` : `• ${prefix}: `;
        if (type === 'user') {
            userNotesDirtyRef.current = true;
            pendingUserNoteSaveRef.current = { chatId: targetChatId, text: nextVal };
            setUserNotes(nextVal);
            setSelectedChat(prev => (prev && String(prev.id) === targetChatId) ? { ...prev, user_notes: nextVal, notes: nextVal } : prev);
            syncChatNotesAcrossLists(targetChatId, { user_notes: nextVal, notes: nextVal });
            if (saveUserNotesTimeoutRef.current) clearTimeout(saveUserNotesTimeoutRef.current);
            saveUserNotesTimeoutRef.current = setTimeout(() => {
                saveUserNotesTimeoutRef.current = null;
                handleSaveNotes(targetChatId, nextVal, 'user');
            }, 800);
            requestAnimationFrame(() => {
                const el = userNotesInputRef.current;
                if (el) { el.focus(); el.setSelectionRange(nextVal.length, nextVal.length); }
            });
        } else {
            operatorNotesDirtyRef.current = true;
            pendingOpNoteSaveRef.current = { chatId: targetChatId, text: nextVal };
            setOperatorNotes(nextVal);
            setSelectedChat(prev => (prev && String(prev.id) === targetChatId) ? { ...prev, operator_notes: nextVal } : prev);
            syncChatNotesAcrossLists(targetChatId, { operator_notes: nextVal });
            if (saveOpNotesTimeoutRef.current) clearTimeout(saveOpNotesTimeoutRef.current);
            saveOpNotesTimeoutRef.current = setTimeout(() => {
                saveOpNotesTimeoutRef.current = null;
                handleSaveNotes(targetChatId, nextVal, 'operator');
            }, 800);
            requestAnimationFrame(() => {
                const el = operatorNotesInputRef.current;
                if (el) { el.focus(); el.setSelectionRange(nextVal.length, nextVal.length); }
            });
        }
    };

    const totalUnreadChats = React.useMemo(
        () => chats.reduce((acc, c) => acc + (Number(c.unread_count) > 0 ? 1 : 0), 0),
        [chats]
    );

    return (
        <div className={`${isPhone ? 'fixed inset-0 z-20 flex flex-col h-[100dvh] bg-[#080b1c]' : 'flex flex-col md:flex-row h-[100dvh] md:h-screen md:p-3 md:gap-3 bg-transparent'} w-full overflow-hidden`}>
            <div className={`${isPhone ? (selectedChat ? 'hidden' : 'flex w-full bg-[#080b1c]/95') : `${selectedChat ? 'hidden md:flex' : 'flex'} w-full md:w-[410px] lg:w-[440px] starloom-card md:rounded-[22px] overflow-hidden`} h-full flex-col`}>
                <div className="px-3 py-3 md:px-3.5 md:py-3.5 border-b border-white/[0.08] bg-white/[0.03] backdrop-blur-xl flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1 flex-nowrap">
                        <button
                            type="button"
                            onClick={() => {
                                setSidebarTab('chats');
                                setChatPage(0);
                            }}
                            className={`flex-1 min-w-0 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[10px] sm:text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center gap-1 transition cursor-pointer ${
                                sidebarTab === 'chats'
                                    ? 'bg-gradient-to-r from-violet-500/30 via-indigo-500/20 to-violet-500/10 border-violet-300/35 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_20px_-8px_rgba(124,58,237,0.65)]'
                                    : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:text-white hover:bg-white/[0.09]'
                            }`}
                        >
                            <span>SOHBET</span>
                            {totalUnreadChats > 0 && (
                                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[9px] font-black shadow-sm shadow-rose-500/40">
                                    {totalUnreadChats}
                                </span>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setSidebarTab('unanswered');
                                fetchUnansweredChats();
                            }}
                            className={`flex-1 min-w-0 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[10px] sm:text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center gap-1 transition cursor-pointer ${
                                sidebarTab === 'unanswered'
                                    ? 'bg-amber-500/25 border-amber-300/45 text-amber-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                                    : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:text-amber-200 hover:bg-white/[0.08] hover:border-amber-400/35'
                            }`}
                            title="Görüldü atılan dahil cevaplanmamış tüm mesajlar"
                        >
                            <span>CEVAPSIZ</span>
                            {unansweredChats.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/30 text-amber-100 text-[9px] font-black">
                                    {unansweredChats.length}
                                </span>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setSidebarTab('regulars');
                                fetchRegularChats();
                            }}
                            className={`flex-1 min-w-0 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[10px] sm:text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center gap-1 transition cursor-pointer ${
                                sidebarTab === 'regulars'
                                    ? 'bg-emerald-500/25 border-emerald-300/45 text-emerald-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                                    : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:text-emerald-200 hover:bg-white/[0.08] hover:border-emerald-400/35'
                            }`}
                        >
                            <span>DAİMİ</span>
                            {regularChats.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 text-[9px] font-black">
                                    {regularChats.length}
                                </span>
                            )}
                        </button>
                        {canSeeTopBuyers && (
                            <button
                                type="button"
                                onClick={() => setSidebarTab('top_buyers')}
                                className={`flex-1 min-w-0 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[10px] sm:text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center transition cursor-pointer ${
                                    sidebarTab === 'top_buyers'
                                        ? 'bg-gradient-to-r from-amber-500/30 to-orange-500/25 border-amber-300/45 text-amber-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                                        : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:text-amber-200 hover:bg-white/[0.08] hover:border-amber-400/35'
                                }`}
                            >
                                <span>TOP50</span>
                            </button>
                        )}
                        {canSeeTopBuyers && (
                            <button
                                type="button"
                                onClick={() => {
                                    setComposeInitialUser(null);
                                    setComposeOpen(true);
                                }}
                                title="İstediğin Profilden Mesaj At"
                                className="w-8 h-8 rounded-xl starloom-cta text-white font-black text-base flex items-center justify-center transition shrink-0 cursor-pointer"
                            >
                                +
                            </button>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={logout}
                        className={`${isPhone ? 'inline-flex' : 'md:hidden'} px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/15 border border-white/10 text-slate-300 hover:text-rose-300 text-[11px] font-bold transition shrink-0`}
                    >
                        Çıkış
                    </button>
                </div>
                {canSeeTopBuyers && sidebarTab === 'top_buyers' ? (
                    <TopBuyersPanel
                        token={token}
                        isActive={sidebarTab === 'top_buyers'}
                        onOpenChat={handleOpenChatById}
                    />
                ) : sidebarTab === 'unanswered' ? (
                    <div className="flex-1 flex flex-col min-h-0">
                        <div className="px-4 py-3 border-b border-white/5 flex items-center gap-2 shrink-0">
                            <input
                                type="text"
                                value={unansweredSearch}
                                onChange={(e) => setUnansweredSearch(e.target.value)}
                                placeholder="Kullanıcı, operatör veya mesaj ara..."
                                className="flex-1 bg-slate-950/80 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/50"
                            />
                            <button
                                type="button"
                                onClick={fetchUnansweredChats}
                                className="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold shrink-0 cursor-pointer"
                                title="Yenile"
                            >
                                ↻
                            </button>
                            {isAdminOnly && (
                                <button
                                    type="button"
                                    onClick={openNudgeModal}
                                    className="px-2.5 py-2 rounded-xl bg-gradient-to-r from-amber-500/25 to-rose-500/25 hover:from-amber-500/35 hover:to-rose-500/35 border border-amber-400/45 text-amber-200 text-[11px] font-black shrink-0 cursor-pointer flex items-center gap-1 transition"
                                    title="Cevapsız sohbetlere mesaj havuzundan dürtme gönder (Sadece Admin)"
                                >
                                    <span>⚡</span>
                                    <span>Dürt</span>
                                </button>
                            )}
                        </div>

                        <div className="flex-1 overflow-y-auto pb-4 md:pb-0">
                            {unansweredError ? (
                                <div className="p-6 text-center text-xs text-rose-300 space-y-2">
                                    <p>{unansweredError}</p>
                                    <button
                                        type="button"
                                        onClick={fetchUnansweredChats}
                                        className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/35 text-rose-200 font-bold cursor-pointer"
                                    >
                                        Tekrar Dene
                                    </button>
                                </div>
                            ) : unansweredLoading && unansweredChats.length === 0 ? (
                                <div className="p-8 text-center text-xs text-slate-500">Yükleniyor...</div>
                            ) : filteredUnansweredChats.length === 0 ? (
                                <div className="p-8 text-center text-xs text-slate-400 leading-relaxed">
                                    Cevaplanmamış mesaj yok.<br />
                                    <span className="text-slate-500">
                                        Görüldü atılıp cevap bekleyen tüm sohbetler burada listelenir ve cevaplanınca kaybolur.
                                    </span>
                                </div>
                            ) : (
                                filteredUnansweredChats.map((chat) => {
                                    const isRegular = regularChatIdSet.has(String(chat.id)) || Boolean(chat.is_regular_customer);
                                    return (
                                        <button
                                            key={`unans-${chat.id}`}
                                            type="button"
                                            onClick={() => fetchMessages(chat)}
                                            onContextMenu={(e) => handleChatContextMenu(e, chat)}
                                            className={`w-full px-4 py-3.5 flex items-center gap-3.5 hover:bg-white/[0.04] active:bg-white/[0.07] transition-all text-left border-b border-white/[0.05] relative group cursor-pointer ${
                                                selectedChat?.id === chat.id
                                                    ? 'bg-gradient-to-r from-amber-500/[0.14] via-rose-500/[0.06] to-transparent border-r-[3px] border-r-amber-400'
                                                    : 'border-l-[3px] border-l-amber-500/70 bg-amber-500/[0.03]'
                                            }`}
                                        >
                                            <div className="relative shrink-0">
                                                <div key={`unans-av-${chat.id}-${chat.user_avatar || 'none'}`} className={`w-13 h-13 md:w-14 md:h-14 rounded-2xl overflow-hidden border-2 shadow-lg ${chat.unread_count > 0 ? 'border-rose-500' : 'border-amber-400/40'}`}>
                                                    {chat.user_avatar ? (
                                                        <img
                                                            src={chat.user_avatar}
                                                            alt={chat.user_name}
                                                            className="w-full h-full object-cover"
                                                            onError={(e) => {
                                                                e.target.style.display = 'none';
                                                                e.target.nextSibling.style.display = 'flex';
                                                            }}
                                                        />
                                                    ) : null}
                                                    <div
                                                        className="w-full h-full bg-gradient-to-br from-amber-500 to-rose-600 flex items-center justify-center"
                                                        style={{ display: chat.user_avatar ? 'none' : 'flex' }}
                                                    >
                                                        <span className="text-white font-black text-lg">
                                                            {chat.user_name?.charAt(0)?.toUpperCase() || '?'}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="flex-1 overflow-hidden">
                                                <div className="flex justify-between items-start gap-2">
                                                    <div className="flex flex-col flex-1 min-w-0">
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <h3 className="font-black text-sm md:text-[15px] leading-tight truncate text-white group-hover:text-amber-200 uppercase tracking-tight">
                                                                {chat.user_name}
                                                            </h3>
                                                            {chat.operator_name && (
                                                                <span className="text-[10px] font-bold text-rose-300/90 bg-rose-500/10 border border-rose-400/20 px-1.5 py-[1px] rounded shrink-0 truncate max-w-[100px]">
                                                                    → {chat.operator_name}
                                                                </span>
                                                            )}
                                                            {chat.user_is_premium && (
                                                                <span className="px-1.5 py-[1px] rounded-full bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 text-pink-200 text-[9px] font-black shrink-0">
                                                                    PREMIUM
                                                                </span>
                                                            )}
                                                            {isRegular && (
                                                                <span className="px-1.5 py-[1px] rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[9px] font-black shrink-0">
                                                                    DAİMİ
                                                                </span>
                                                            )}
                                                        </div>
                                                        {chat.user_email && (
                                                            <p className="text-[11px] text-slate-400 font-medium truncate opacity-75 leading-tight mt-0.5">
                                                                {chat.user_email}
                                                            </p>
                                                        )}
                                                        <p className="text-[13px] truncate font-medium mt-1 leading-snug text-slate-100">
                                                            {formatMessagePreview(chat.last_message)}
                                                        </p>
                                                        <div className="flex items-center gap-1.5 flex-wrap mt-1">
                                                            {getWaitingTime(chat) && (
                                                                <span className="text-[10px] font-bold text-amber-300 bg-amber-500/15 px-2 py-[1px] rounded border border-amber-500/30 truncate max-w-full">
                                                                    {getWaitingTime(chat)}
                                                                </span>
                                                            )}
                                                            {Number(chat.unread_count || 0) === 0 && (
                                                                <span className="text-[10px] font-bold text-sky-300 bg-sky-500/15 px-2 py-[1px] rounded border border-sky-400/30">
                                                                    Görüldü • Yanıtsız
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="flex flex-col items-end gap-1.5 ml-1 shrink-0">
                                                        <span className="text-[10px] text-slate-500 font-black shrink-0">
                                                            {formatTime(chat.last_message_time || chat.last_message_at)}
                                                        </span>
                                                        {chat.unread_count > 0 && (
                                                            <div className="bg-rose-500 text-white text-[10px] font-black min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full shadow-lg shadow-rose-500/35">
                                                                {chat.unread_count}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>
                ) : sidebarTab === 'regulars' ? (
                    <div className="flex-1 flex flex-col min-h-0">
                        <div className="px-4 py-3 border-b border-white/5 flex items-center gap-2 shrink-0">
                            <input
                                type="text"
                                value={regularSearch}
                                onChange={(e) => setRegularSearch(e.target.value)}
                                placeholder="Kullanıcı veya operatör ara..."
                                className="flex-1 bg-slate-950/80 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
                            />
                            <button
                                type="button"
                                onClick={fetchRegularChats}
                                className="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold shrink-0"
                                title="Yenile"
                            >
                                ↻
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto pb-4 md:pb-0">
                            {regularsLoading && regularChats.length === 0 ? (
                                <div className="p-8 text-center text-xs text-slate-500">Yükleniyor...</div>
                            ) : filteredRegularChats.length === 0 ? (
                                <div className="p-8 text-center text-xs text-slate-400 leading-relaxed">
                                    Henüz daimi müşteri eklenmemiş.<br />
                                    <span className="text-slate-500">
                                        Sohbetler listesinde kullanıcıya sağ tıklayıp &ldquo;Daimi Müşterilere Ekle&rdquo; diyebilirsiniz.
                                    </span>
                                </div>
                            ) : (
                                filteredRegularChats.map((chat) => (
                                    <div
                                        key={`reg-${chat.id}`}
                                        onClick={() => fetchMessages(chat)}
                                        onContextMenu={(e) => handleChatContextMenu(e, chat)}
                                        className={`w-full px-4 py-3.5 flex items-center gap-3.5 hover:bg-white/5 active:bg-white/10 transition-all text-left border-b border-white/5 cursor-pointer relative group ${selectedChat?.id === chat.id ? 'bg-emerald-500/10 border-r-4 border-r-emerald-500' : ''} ${chat.unread_count > 0 ? 'bg-fuchsia-500/15 border-l-4 border-l-fuchsia-500' : ''}`}
                                    >
                                        <div className="relative shrink-0">
                                            <div key={`reg-av-${chat.id}-${chat.user_avatar || 'none'}`} className="w-14 h-14 rounded-2xl overflow-hidden border-2 border-emerald-500/35 shadow-lg">
                                                {chat.user_avatar ? (
                                                    <img
                                                        src={chat.user_avatar}
                                                        alt={chat.user_name}
                                                        className="w-full h-full object-cover"
                                                        onError={(e) => {
                                                            e.target.style.display = 'none';
                                                            if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                                        }}
                                                    />
                                                ) : null}
                                                <div
                                                    className="w-full h-full bg-gradient-to-br from-emerald-600 to-teal-700 flex items-center justify-center"
                                                    style={{ display: chat.user_avatar ? 'none' : 'flex' }}
                                                >
                                                    <span className="text-white font-black text-lg">
                                                        {chat.user_name?.charAt(0)?.toUpperCase() || '?'}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center justify-between gap-2">
                                                <h3 className="font-black text-sm text-white truncate uppercase tracking-tight">
                                                    {chat.user_name}
                                                </h3>
                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    <span className="text-[10px] text-slate-500 font-bold">
                                                        {formatTime(chat.last_message_at)}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleToggleRegularCustomer(chat, true);
                                                        }}
                                                        title="Daimi Müşterilerden Çıkar"
                                                        className="w-5 h-5 rounded-md bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 flex items-center justify-center text-[11px] font-bold transition"
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-1.5 mt-1">
                                                {chat.operator_avatar && (
                                                    <img
                                                        key={`reg-op-av-${chat.id}-${chat.operator_avatar}`}
                                                        src={chat.operator_avatar}
                                                        alt={chat.operator_name}
                                                        className="w-4 h-4 rounded-full object-cover border border-amber-400/40 shrink-0"
                                                    />
                                                )}
                                                <span className="text-[11px] font-bold text-amber-300 truncate">
                                                    Operatör: {chat.operator_name || 'Bilinmiyor'}
                                                </span>
                                            </div>

                                            <div className="flex items-center justify-between gap-2 mt-1">
                                                <p className="text-xs text-slate-400 truncate">
                                                    {formatMessagePreview(chat.last_message)}
                                                </p>
                                                {chat.unread_count > 0 && (
                                                    <span className="bg-fuchsia-600 text-white text-[10px] font-black min-w-[18px] h-4 px-1 flex items-center justify-center rounded-full shrink-0">
                                                        {chat.unread_count}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="px-3 py-2.5 border-b border-white/[0.06] bg-white/[0.02] flex items-center gap-2 shrink-0">
                            <div className="relative flex-1 flex items-center">
                                <svg className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-4.35-4.35M17 11A6 6 0 115 11a6 6 0 0112 0z" />
                                </svg>
                                <input
                                    type="text"
                                    value={chatSearch}
                                    onChange={(e) => {
                                        setChatSearch(e.target.value);
                                        setChatPage(0);
                                        if (chatListRef.current) chatListRef.current.scrollTop = 0;
                                    }}
                                    placeholder="Kullanıcı adı, e-posta veya operatör ara..."
                                    className="w-full bg-white/[0.05] hover:bg-white/[0.08] focus:bg-white/[0.1] border border-white/[0.1] focus:border-violet-400/50 rounded-xl pl-8 pr-8 py-1.5 text-xs text-white placeholder:text-slate-400 focus:outline-none transition"
                                />
                                {chatSearch && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setChatSearch('');
                                            setChatPage(0);
                                        }}
                                        title="Aramayı Temizle"
                                        className="absolute right-2 w-5 h-5 rounded-md bg-white/[0.08] hover:bg-white/[0.16] text-slate-300 hover:text-white flex items-center justify-center text-xs cursor-pointer"
                                    >
                                        ×
                                    </button>
                                )}
                            </div>
                        </div>
                        <div
                            ref={chatListRef}
                            className="flex-1 overflow-y-auto md:flex md:flex-col md:overflow-y-auto pb-2 md:pb-0"
                            style={{ overflowAnchor: 'none' }}
                        >
                            {initialChatsLoading && chats.length === 0 ? (
                                <div className="flex-1 min-h-[260px] flex flex-col items-center justify-center p-6">
                                    <HeartLoader size={46} label="Sohbetler yükleniyor..." />
                                </div>
                            ) : chatSearch.trim() && visibleChats.length === 0 ? (
                                <div className="p-8 text-center text-xs text-slate-400">
                                    {chatSearchLoading ? 'Aranıyor...' : `"${chatSearch.trim()}" için sohbet bulunamadı.`}
                                </div>
                            ) : (
                                memoizedChatList
                            )}
                            {loadingMoreChats && !chatSearch.trim() && (
                                <div className="p-3 text-center text-[11px] font-bold text-slate-500 animate-pulse uppercase tracking-widest">
                                    Daha fazla sohbet yükleniyor...
                                </div>
                            )}
                        </div>
                        {visibleChats.length > 0 && (
                            <div className="px-3 py-2.5 border-t border-white/[0.08] bg-white/[0.03] backdrop-blur-xl flex items-center justify-between gap-2 shrink-0">
                                <button
                                    type="button"
                                    disabled={safeChatPage === 0}
                                    onClick={() => {
                                        setChatPage((p) => Math.max(0, p - 1));
                                        if (chatListRef.current) chatListRef.current.scrollTop = 0;
                                    }}
                                    className="px-2.5 py-1 rounded-xl starloom-pill text-[11px] font-bold text-slate-200 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
                                >
                                    ‹ Önceki
                                </button>
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-bold text-slate-300/90 tabular-nums">
                                        Sayfa {safeChatPage + 1} · {safeChatPage * CHATS_PER_PAGE + 1}–{Math.min((safeChatPage + 1) * CHATS_PER_PAGE, visibleChats.length)}
                                    </span>
                                    {safeChatPage > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setChatPage(0);
                                                if (chatListRef.current) chatListRef.current.scrollTop = 0;
                                            }}
                                            className="px-1.5 py-0.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 border border-violet-300/30 text-[10px] font-black text-violet-100 transition cursor-pointer"
                                            title="En yeni cevaplanmamış mesajlara (1. sayfaya) dön"
                                        >
                                            1. Sayfa
                                        </button>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    disabled={safeChatPage >= maxChatPage && (Boolean(chatSearch.trim()) || !(chats.length >= 50 && hasMoreServerChats))}
                                    onClick={() => {
                                        const nextPage = safeChatPage + 1;
                                        const needMore = !chatSearch.trim() && (nextPage + 1) * CHATS_PER_PAGE > chats.length && chats.length >= 50 && hasMoreServerChats;
                                        if (needMore && !isFetchingChatsRef.current) {
                                            fetchChats(chats.length, true);
                                        }
                                        if (nextPage <= maxChatPage || needMore) {
                                            setChatPage(nextPage);
                                            if (chatListRef.current) chatListRef.current.scrollTop = 0;
                                        }
                                    }}
                                    className="px-2.5 py-1 rounded-xl starloom-pill text-[11px] font-bold text-slate-200 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition cursor-pointer"
                                >
                                    Sonraki ›
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>

            <div className={`${isPhone ? (selectedChat && !showMobileDetails ? 'flex' : 'hidden') : (selectedChat && !showMobileDetails ? 'flex' : 'hidden md:flex')} flex-1 min-w-0 w-full h-full flex-col md:starloom-card md:rounded-[22px] md:overflow-hidden`}>
                {selectedChat ? (
                    <>
                        {/* Mobile Chat Header */}
                        <div className={`${isPhone ? 'flex' : 'flex md:hidden'} sticky top-0 z-30 items-center justify-between gap-2.5 px-3 py-3 bg-[#060813]/95 backdrop-blur-xl border-b border-white/[0.06] shrink-0`}>
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                                <button
                                    type="button"
                                    onClick={handleMobileBackToList}
                                    className="h-10 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 flex items-center gap-1 text-white text-xs font-black active:scale-95 shrink-0 touch-manipulation"
                                    aria-label="Sohbetlere Dön"
                                >
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 19l-7-7 7-7" />
                                    </svg>
                                    <span>Geri</span>
                                </button>
                                <div key={`mob-av-${selectedChat.id}-${selectedChat.user_avatar || 'none'}`} className="w-11 h-11 rounded-xl overflow-hidden border border-purple-500/40 bg-slate-800 shrink-0 flex items-center justify-center">
                                    {selectedChat.user_avatar ? (
                                        <img src={selectedChat.user_avatar} alt={selectedChat.user_name} className="w-full h-full object-cover" />
                                    ) : (
                                        <span className="text-white font-black text-base">{selectedChat.user_name?.charAt(0)?.toUpperCase() || '?'}</span>
                                    )}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <h3 className="text-base font-black text-white truncate uppercase tracking-tight">{selectedChat.user_name}</h3>
                                        {selectedChat.user_is_premium && (
                                            <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 text-pink-200 text-[9px] font-black tracking-wide shrink-0">PREMIUM</span>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 text-[11px] font-bold">
                                        <span className="text-amber-400">{Number(selectedChat.user_balance || 0).toLocaleString()} Coin</span>
                                        {selectedChat.operator_name && (
                                            <span className="text-fuchsia-300/80 truncate">• {selectedChat.operator_name}</span>
                                        )}
                                        {!selectedChat.user_has_real_payment && (
                                            Number(selectedChat.user_ai_messages_count || 0) < 5 ? (
                                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[9px] font-black shrink-0">
                                                    AI {Number(selectedChat.user_ai_messages_count || 0)}/5
                                                </span>
                                            ) : (
                                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[9px] font-black shrink-0">
                                                    AI Bitti (5/5)
                                                </span>
                                            )
                                        )}
                                    </div>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleOpenMobileDetails}
                                className="px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-200 text-xs font-black shrink-0 active:scale-95"
                            >
                                Profil & Notlar
                            </button>
                        </div>

                        {/* Desktop Single-Line Chat Header */}
                        <div className={`${isPhone ? 'hidden' : 'hidden md:flex'} items-center justify-between gap-3 px-5 py-3 bg-white/[0.03] backdrop-blur-xl border-b border-white/[0.08] shrink-0`}>
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-black text-violet-300 uppercase tracking-tight truncate max-w-[140px]">
                                    {selectedChat.operator_name || 'Operatör'}
                                </span>
                                <span className="text-slate-400 text-xs shrink-0">⇄</span>
                                <span className="text-xs font-black text-white uppercase tracking-tight truncate max-w-[160px]">
                                    {selectedChat.user_name}
                                </span>
                                <span className="text-slate-500 text-xs shrink-0">•</span>
                                <span className="text-[11px] font-semibold text-slate-300/80 truncate max-w-[120px]">
                                    {selectedChat.user_city || selectedChat.city || 'Şehir yok'}
                                </span>
                                <span className="text-slate-500 text-xs shrink-0">•</span>
                                <span className="text-[11px] font-black text-amber-200 bg-amber-500/15 border border-amber-300/30 px-2.5 py-0.5 rounded-full shrink-0">
                                    {Number(selectedChat.user_balance || 0).toLocaleString()} Coin
                                </span>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                {messageSearchOpen ? (
                                    <div className="flex items-center gap-1.5 bg-white/[0.06] border border-violet-300/35 rounded-xl px-2.5 py-1 backdrop-blur-xl">
                                        <input
                                            type="text"
                                            value={messageSearchQuery}
                                            onChange={(e) => setMessageSearchQuery(e.target.value)}
                                            placeholder="Sohbette ara..."
                                            autoFocus
                                            className="w-36 bg-transparent text-xs text-white placeholder:text-slate-400 focus:outline-none"
                                        />
                                        {messageSearchQuery.trim() && (
                                            <span className="text-[10px] font-bold text-violet-200 tabular-nums">
                                                {filteredMessages.length}
                                            </span>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setMessageSearchQuery('');
                                                setMessageSearchOpen(false);
                                            }}
                                            className="text-slate-300 hover:text-white text-xs px-1 cursor-pointer"
                                            title="Aramayı Kapat"
                                        >
                                            ×
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setMessageSearchOpen(true)}
                                        className="px-3 py-1.5 rounded-xl starloom-pill text-slate-200 hover:text-white text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer"
                                        title="Sohbet İçi Mesaj Ara"
                                    >
                                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-4.35-4.35M17 11A6 6 0 115 11a6 6 0 0112 0z" />
                                        </svg>
                                        <span>Ara</span>
                                    </button>
                                )}

                                {(() => {
                                    const isCurrentRegular = regularChatIdSet.has(String(selectedChat.id)) || Boolean(selectedChat.is_regular_customer);
                                    return (
                                        <button
                                            type="button"
                                            disabled={regularActionLoading}
                                            onClick={() => handleToggleRegularCustomer(selectedChat)}
                                            className={`px-3 py-1.5 rounded-xl border text-[11px] font-black transition cursor-pointer disabled:opacity-50 ${
                                                isCurrentRegular
                                                    ? 'bg-emerald-500/20 border-emerald-300/40 text-emerald-200 hover:bg-emerald-500/30'
                                                    : 'starloom-pill text-slate-200 hover:text-white'
                                            }`}
                                            title={isCurrentRegular ? 'Daimi Müşterilerden Çıkar' : 'Daimi Müşterilere Ekle'}
                                        >
                                            {isCurrentRegular ? 'Daimi ✓' : 'Daimi Yap'}
                                        </button>
                                    );
                                })()}

                                {canOpenCrm && selectedChat.user_id && (
                                    <button
                                        type="button"
                                        onClick={() => setCrmDrawerUserId(selectedChat.user_id)}
                                        className="px-3 py-1.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-300/35 text-violet-100 text-[11px] font-black transition cursor-pointer"
                                    >
                                        CRM Aç
                                    </button>
                                )}
                            </div>
                        </div>

                        <div
                            ref={messagesContainerRef}
                            onScroll={handleMessagesScroll}
                            className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 md:p-6 relative scrollbar-thin scrollbar-thumb-white/15 scrollbar-track-transparent"
                            style={{ overflowAnchor: 'none' }}
                        >
                            <div ref={messagesContentRef} className="space-y-4 md:space-y-5">
                                {/* Load More Button */}
                                <div className="flex justify-center mb-4">
                                    <button
                                        onClick={handleLoadMore}
                                        className="text-xs font-bold text-slate-300 hover:text-white starloom-pill px-4 py-1.5 rounded-full transition-colors cursor-pointer"
                                    >
                                        Daha Eski Mesajları Yükle
                                    </button>
                                </div>

                                {memoizedMessageList}

                                {/* Typing Indicator Bubble */}
                                {isTyping && (
                                    <div className="flex justify-start">
                                        <div className="bg-slate-800 p-4 rounded-2xl rounded-bl-none border border-slate-700 flex items-center gap-1 w-16 h-10">
                                            <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce"></span>
                                            <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce delay-75"></span>
                                            <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce delay-150"></span>
                                        </div>
                                    </div>
                                )}

                                <div ref={messagesEndRef} />
                            </div>
                        </div>



                        <form ref={popupsContainerRef} onSubmit={(e) => { e.preventDefault(); }} className="p-3 md:p-4 bg-white/[0.03] backdrop-blur-2xl border-t border-white/[0.08] flex flex-col gap-2 md:gap-2.5 relative shrink-0">
                            {isLockedImage && (
                                <div className="flex items-center justify-between px-4 py-2 bg-gradient-to-r from-amber-500/20 via-amber-500/10 to-transparent border border-amber-500/40 rounded-2xl text-xs text-amber-300 font-bold shadow-lg shadow-amber-500/10">
                                    <div className="flex items-center gap-2">
                                        <span className="text-base">🔒</span>
                                        <span>Yüklenecek Medya Kilitli Olacak: <strong className="text-amber-400 font-black text-sm underline">{lockedImageCost} Coin</strong></span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setShowAttachmentMenu(true)}
                                            className="text-[11px] bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 px-2.5 py-1 rounded-lg border border-amber-500/30 transition cursor-pointer"
                                        >
                                            Fiyat Değiştir
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setIsLockedImage(false)}
                                            className="text-[11px] text-slate-400 hover:text-white transition cursor-pointer px-1.5 py-1"
                                        >
                                            ✕ İptal
                                        </button>
                                    </div>
                                </div>
                            )}
                            <div className="flex flex-wrap md:flex-nowrap items-center gap-2 md:gap-4 relative">
                                {/* Quick Messages */}
                                <div className="relative shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setShowQuickMessages((open) => !open)}
                                        disabled={uploading}
                                        title="Hazır Mesajlar"
                                        className={`p-3 md:p-3.5 rounded-xl md:rounded-2xl border transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center cursor-pointer ${
                                            showQuickMessages
                                                ? 'bg-violet-500/25 border-violet-300/45 text-violet-100'
                                                : 'starloom-pill text-violet-200 hover:text-white'
                                        }`}
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
                                        </svg>
                                    </button>
                                    {showQuickMessages && (
                                        <div className="absolute bottom-[calc(100%+12px)] left-0 z-30 w-[calc(100vw-24px)] max-w-[336px] md:w-80 rounded-2xl starloom-sidebar p-3 shadow-2xl shadow-black/70">
                                            <p className="px-3 py-2 text-xs font-black uppercase tracking-widest text-rose-300 border-b border-white/[0.06] mb-1">Hazır mesajlar</p>
                                            {quickReplies.length > 0 ? quickReplies.map((qr) => (
                                                <button key={qr.id} type="button" onClick={() => { setShowQuickMessages(false); sendQuickMessage(qr.content); }} className="block w-full rounded-xl px-4 py-3 text-left text-sm font-medium text-slate-200 transition hover:bg-rose-500/15 hover:text-white">
                                                    {qr.content}
                                                </button>
                                            )) : (
                                                <p className="px-3 py-2 text-xs text-slate-400">Henüz hazır mesaj yok.</p>
                                            )}

                                            {['admin', 'super_admin', 'moderator'].includes(user?.role) && (
                                                <div className="border-t border-white/[0.06] mt-1 pt-1">
                                                    <Link to="/quick-replies" onClick={() => setShowQuickMessages(false)} className="block w-full rounded-xl px-4 py-3 text-center text-sm font-bold text-rose-300 transition hover:bg-rose-500/10">
                                                        Mesajları Düzenle
                                                    </Link>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Voice Messages */}
                                <div className="relative shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!showVoiceMessages) {
                                                fetchVoiceMessages();
                                            }
                                            setShowVoiceMessages(!showVoiceMessages);
                                        }}
                                        disabled={uploading}
                                        title="Sesli Mesajlar"
                                        className={`p-3 md:p-3.5 rounded-xl md:rounded-2xl border transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center cursor-pointer ${
                                            showVoiceMessages
                                                ? 'bg-violet-500/25 border-violet-300/45 text-violet-100'
                                                : 'starloom-pill text-violet-200 hover:text-white'
                                        }`}
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                                        </svg>
                                    </button>
                                    {showVoiceMessages && (
                                        <div className="absolute bottom-[calc(100%+12px)] -left-10 md:left-0 z-30 w-[calc(100vw-24px)] max-w-[336px] md:w-80 rounded-2xl starloom-sidebar p-3 shadow-2xl shadow-black/70">
                                            <p className="px-3 py-2 text-xs font-black uppercase tracking-widest text-rose-300 border-b border-white/[0.06] mb-1">Sesli mesajlar</p>
                                            {voiceMessages.length > 0 ? voiceMessages.map((vm) => (
                                                <div key={vm.id} className="flex flex-col gap-2 rounded-xl p-3 border border-white/[0.06] mb-2 hover:bg-rose-500/10 transition">
                                                    <p className="text-sm font-medium text-slate-200">{vm.title}</p>
                                                    <div className="flex items-center gap-3">
                                                        <audio id={`voice-audio-${vm.id}`} src={vm.audio_url} controls className="h-8 max-w-[180px]" />
                                                        <button
                                                            onClick={() => {
                                                                const audioEl = document.getElementById(`voice-audio-${vm.id}`);
                                                                const sec = audioEl ? audioEl.duration : 0;
                                                                sendVoiceMessage(vm.audio_url, sec);
                                                            }}
                                                            className="flex-1 rounded-lg bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white py-1.5 text-xs font-bold transition"
                                                        >
                                                            Gönder
                                                        </button>
                                                    </div>
                                                </div>
                                            )) : (
                                                <p className="px-3 py-2 text-xs text-slate-400">Henüz sesli mesaj yok.</p>
                                            )}

                                            {['admin', 'super_admin', 'moderator'].includes(user?.role) && (
                                                <div className="border-t border-white/[0.06] mt-1 pt-1">
                                                    <Link to="/voice-messages" onClick={() => setShowVoiceMessages(false)} className="block w-full rounded-xl px-4 py-3 text-center text-sm font-bold text-rose-300 transition hover:bg-rose-500/10">
                                                        Sesleri Yönet
                                                    </Link>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Attachment Menu Button */}
                                <div className="relative shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setShowAttachmentMenu((open) => !open)}
                                        disabled={uploading}
                                        title="Eklentiler"
                                        className={`p-3 md:p-3.5 rounded-xl md:rounded-2xl border transition-all active:scale-95 flex items-center justify-center cursor-pointer ${showAttachmentMenu ? 'bg-violet-500/25 text-violet-100 border-violet-300/45' : 'starloom-pill text-violet-200 hover:text-white'} ${uploading ? 'animate-pulse opacity-50' : ''}`}
                                    >
                                        <svg className={`w-5 h-5 transition-transform ${showAttachmentMenu ? 'rotate-45' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                                        </svg>
                                    </button>

                                    {/* Hidden Image Input */}
                                    <input
                                        type="file"
                                        ref={fileInputRef}
                                        className="hidden"
                                        accept="image/*,video/*"
                                        onChange={handleImageUpload}
                                    />

                                    {showAttachmentMenu && (
                                        <div className="absolute bottom-[calc(100%+12px)] -left-20 md:left-0 z-30 w-[calc(100vw-32px)] max-w-[300px] md:w-72 rounded-2xl starloom-sidebar p-2 shadow-2xl shadow-black/80 flex flex-col gap-1">
                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); sendLocationMessage(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-slate-200 transition hover:bg-white/[0.05] cursor-pointer"
                                            >
                                                <span className="w-8 h-8 rounded-xl bg-white/[0.05] text-slate-300 flex items-center justify-center shrink-0">
                                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                                                    </svg>
                                                </span>
                                                <span>Konum Gönder</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); sendVoiceCallMessage(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-slate-200 transition hover:bg-emerald-500/10 hover:text-emerald-300 cursor-pointer"
                                            >
                                                <span className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
                                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                                                    </svg>
                                                </span>
                                                <span>Sesli Arama</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); sendVideoCallMessage(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-slate-200 transition hover:bg-rose-500/10 hover:text-rose-200 cursor-pointer"
                                            >
                                                <span className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-300 flex items-center justify-center shrink-0">
                                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                                    </svg>
                                                </span>
                                                <span>Görüntülü Arama</span>
                                            </button>

                                            <div className="h-px bg-white/[0.06] my-1"></div>

                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); fileInputRef.current?.click(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-slate-200 transition hover:bg-white/[0.05] cursor-pointer"
                                            >
                                                <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${isLockedImage ? 'bg-amber-500/15 text-amber-300' : 'bg-white/[0.05] text-slate-300'}`}>
                                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                                    </svg>
                                                </span>
                                                <span>{isLockedImage ? 'Kilitli Medya Seç & Gönder' : 'Medya Seç & Gönder'}</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={openPresetMediaModal}
                                                className="flex items-center gap-3 w-full rounded-xl px-2.5 py-2 text-left text-xs font-bold text-rose-200 bg-rose-500/[0.08] hover:bg-rose-500/[0.15] transition cursor-pointer"
                                            >
                                                <span className="w-8 h-8 rounded-xl bg-rose-500/20 text-rose-300 flex items-center justify-center shrink-0">
                                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                                                    </svg>
                                                </span>
                                                <span>Hazır Medya Seç (Havuz)</span>
                                            </button>

                                            <div className="p-2.5 rounded-xl bg-[#060813] border border-white/[0.06] space-y-2 mt-0.5">
                                                <div
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => setIsLockedImage(!isLockedImage)}
                                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setIsLockedImage(!isLockedImage); } }}
                                                    className="flex items-center justify-between gap-2 cursor-pointer select-none"
                                                >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <span className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${isLockedImage ? 'bg-amber-500/20 text-amber-300' : 'bg-white/[0.05] text-slate-400'}`}>
                                                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                                                            </svg>
                                                        </span>
                                                        <span className={`text-xs font-bold truncate ${isLockedImage ? 'text-amber-300' : 'text-slate-300'}`}>
                                                            Medyayı Ücretli Yap
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        {isLockedImage && (
                                                            <span className="text-[10px] font-black text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-md border border-amber-400/25">
                                                                {lockedImageCost} Coin
                                                            </span>
                                                        )}
                                                        <span className={`w-9 h-5 rounded-full transition-colors relative inline-flex items-center ${isLockedImage ? 'bg-amber-500' : 'bg-white/10'}`}>
                                                            <span className={`w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${isLockedImage ? 'translate-x-[18px]' : 'translate-x-[3px]'}`} />
                                                        </span>
                                                    </div>
                                                </div>

                                                {isLockedImage && (
                                                    <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Coin Seçimi</span>
                                                        <div className="grid grid-cols-3 gap-1.5">
                                                            {[100, 200, 500, 1000, 2000, 5000].map((cost) => (
                                                                <button
                                                                    key={cost}
                                                                    type="button"
                                                                    onClick={() => setLockedImageCost(cost)}
                                                                    className={`py-1.5 px-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                                                                        lockedImageCost === cost
                                                                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200 shadow-sm'
                                                                            : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white border border-white/[0.07]'
                                                                    }`}
                                                                >
                                                                    {cost} Coin
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Text Input */}
                                <input
                                    type="text"
                                    value={input}
                                    onChange={handleTyping}
                                    onKeyDown={handleKeyDown}
                                    placeholder={uploading ? "Resim yükleniyor..." : "Mesajınızı yazın..."}
                                    disabled={uploading}
                                    className="min-w-0 flex-1 bg-white/[0.06] border border-white/[0.14] rounded-xl md:rounded-2xl px-4 py-3 md:px-5 md:py-3.5 text-sm md:text-base text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-400/60 focus:bg-white/[0.09] focus:ring-2 focus:ring-violet-500/20 backdrop-blur-xl transition-all font-medium disabled:opacity-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                                />

                                {/* Buttons */}
                                <div className="w-full md:w-auto flex items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => sendTextMessage(input, false)}
                                        disabled={uploading || !input.trim()}
                                        className="flex-1 md:flex-none starloom-pill text-slate-200 hover:text-white px-4 md:px-5 py-3 md:py-3.5 rounded-xl md:rounded-2xl font-bold text-xs uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                                        title="Sadece Gönder (Enter)"
                                    >
                                        Gönder
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => sendTextMessage(input, true)}
                                        disabled={uploading || !input.trim()}
                                        className="flex-[1.5] md:flex-none justify-center starloom-cta text-white px-4 md:px-6 py-3 md:py-3.5 rounded-xl md:rounded-2xl font-black text-xs uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 flex items-center gap-2 shrink-0 cursor-pointer"
                                        title="Gönder & Sonraki Mesaja Geç (Shift + Enter)"
                                    >
                                        <span>Gönder & Sonraki</span>
                                        <span>➔</span>
                                    </button>
                                </div>
                            </div>

                            {/* Informative Note Below Input */}
                            <div className="flex items-center justify-end md:justify-between text-[11px] text-slate-300/80 font-medium px-1 md:px-2 pt-0.5">
                                <div className="hidden md:flex items-center gap-2.5">
                                    <span className="flex items-center gap-1.5 bg-white/[0.04] px-2.5 py-1 rounded-lg border border-white/[0.08] text-slate-300">
                                        <span className="text-violet-300 font-bold">⚡ Shift + Enter:</span> Gönder & Sonraki Mesaja Geç
                                    </span>
                                    <span className="flex items-center gap-1.5 bg-white/[0.04] px-2.5 py-1 rounded-lg border border-white/[0.08] text-slate-400">
                                        <span className="font-bold text-slate-200">↵ Enter:</span> Sadece Gönder
                                    </span>
                                </div>
                                <span className={`text-[10px] font-bold ${input.trim().length > 0 ? 'text-emerald-300' : 'text-slate-400'}`}>
                                    {input.trim().length} karakter
                                </span>
                            </div>
                        </form>
                    </>
                ) : initialChatsLoading && chats.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center bg-transparent">
                        <HeartLoader size={62} label="Sohbetler yükleniyor..." />
                    </div>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center text-slate-400 gap-4">
                        <div className="w-20 h-20 rounded-full starloom-pill flex items-center justify-center">
                            <svg className="w-10 h-10 opacity-40 text-violet-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                            </svg>
                        </div>
                        <p className="font-black uppercase tracking-widest text-xs text-slate-300">Sohbet seçilmedi</p>
                    </div>
                )}
            </div>

            {/* Right Sidebar - User & Operator Details */}
            {selectedChat && (
                <div className={`${isPhone ? (showMobileDetails ? 'flex fixed inset-0 z-40 w-full bg-[#080b1c]/95 backdrop-blur-2xl' : 'hidden') : `${showMobileDetails ? 'flex fixed inset-0 z-40 w-full bg-[#080b1c]/95' : 'hidden'} md:static md:z-auto md:flex md:w-[420px] xl:w-[450px] md:starloom-card md:rounded-[22px]`} flex-col shrink-0 h-full overflow-hidden`}>
                    {/* Mobile Details Back Bar */}
                    <div className={`${isPhone ? 'flex' : 'flex md:hidden'} items-center justify-between px-4 py-3 border-b border-white/[0.06] bg-[#060813] shrink-0`}>
                        <button
                            type="button"
                            onClick={handleCloseMobileDetails}
                            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-white text-xs font-black active:scale-95"
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 19l-7-7 7-7" />
                            </svg>
                            <span>Sohbete Dön</span>
                        </button>
                        <span className="text-xs font-black uppercase tracking-wider text-purple-300 truncate max-w-[180px]">
                            {selectedChat.user_name}
                        </span>
                    </div>

                    {/* Scrollable Content Container (Compact info, prominent notes) */}
                    <div className="flex-1 overflow-y-auto p-3.5 space-y-3 scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-transparent">

                        {/* Compact User Card */}
                        <div className="p-3.5 bg-white/[0.045] backdrop-blur-xl border border-white/[0.11] rounded-2xl space-y-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                            <div className="flex items-center gap-3">
                                <div className="relative shrink-0">
                                    <div className="w-11 h-11 rounded-xl overflow-hidden border border-violet-300/35 bg-white/[0.06]">
                                        {selectedChat.user_avatar ? (
                                            <img
                                                key={`sel-av-${selectedChat.id}-${selectedChat.user_avatar}`}
                                                src={selectedChat.user_avatar}
                                                alt={selectedChat.user_name}
                                                className="w-full h-full object-cover"
                                                onError={(e) => {
                                                    e.target.style.display = 'none';
                                                    if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                                }}
                                            />
                                        ) : null}
                                        <div
                                            key={`sel-fb-${selectedChat.id}-${selectedChat.user_avatar || 'none'}`}
                                            className="w-full h-full bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center"
                                            style={{ display: selectedChat.user_avatar ? 'none' : 'flex' }}
                                        >
                                            <span className="text-white font-black text-base">
                                                {selectedChat.user_name?.charAt(0)?.toUpperCase() || '?'}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-green-500 rounded-full border-2 border-slate-900"></div>
                                </div>

                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-1.5">
                                        <h3 className="text-sm font-black text-white truncate uppercase tracking-tight">
                                            {selectedChat.user_name}
                                        </h3>
                                        <div className="flex items-center gap-1 shrink-0">
                                            {selectedChat.user_is_premium && (
                                                <span className="text-[9px] font-black text-pink-200 bg-pink-500/20 border border-pink-400/40 px-1.5 py-0.5 rounded-full">
                                                    PREMIUM
                                                </span>
                                            )}
                                            {selectedChat.vip_level > 0 && (
                                                <span className="text-[9px] font-black text-amber-300 bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.5 rounded-full">
                                                    Lv.{selectedChat.vip_level}
                                                </span>
                                            )}
                                            {!selectedChat.user_has_real_payment && (
                                                <span className="text-[9px] font-black text-cyan-300 bg-cyan-500/15 border border-cyan-500/30 px-1.5 py-0.5 rounded-full">
                                                    AI {Number(selectedChat.user_ai_messages_count || 0)}/5
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    {selectedChat.user_email && (
                                        <p className="text-[11px] text-slate-400 truncate">
                                            {selectedChat.user_email}
                                        </p>
                                    )}
                                </div>
                            </div>

                            {/* Compact Meta + Coin Controls */}
                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/5 flex-wrap">
                                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-300 flex-wrap">
                                    <span>{selectedChat.user_city || selectedChat.city || 'Şehir yok'}</span>
                                    {selectedChat.age && <span className="text-slate-500">•</span>}
                                    {selectedChat.age && <span>{selectedChat.age} Yaş</span>}
                                    <span className="text-slate-500">•</span>
                                    <span>{formatGender(selectedChat.gender)}</span>
                                    {selectedChat.job && (
                                        <>
                                            <span className="text-slate-500">•</span>
                                            <span className="text-slate-400 truncate max-w-[110px]">{selectedChat.job}</span>
                                        </>
                                    )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500/15 border border-amber-500/35 rounded-full text-amber-300 font-black text-xs shadow-sm">
                                        <span>{selectedChat.user_balance !== undefined && selectedChat.user_balance !== null ? Number(selectedChat.user_balance).toLocaleString() : '0'}</span>
                                        <span className="text-[10px] text-amber-400/90 uppercase tracking-wide">Coin</span>
                                    </span>
                                    {['admin', 'super_admin'].includes(user?.role) && (
                                        <div className="inline-flex items-center gap-1.5 bg-white/[0.06] border border-white/[0.14] rounded-full px-1.5 py-1 backdrop-blur-md shadow-sm">
                                            <button
                                                type="button"
                                                disabled={coinAdjustLoading}
                                                onClick={() => handleAdjustUserCoins(-(Math.abs(parseInt(coinAdjustInput || '10', 10)) || 10))}
                                                className="w-6 h-6 rounded-full bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 text-sm font-black flex items-center justify-center transition disabled:opacity-40 cursor-pointer"
                                                title="Coin Eksilt"
                                            >
                                                −
                                            </button>
                                            <input
                                                type="number"
                                                min="1"
                                                value={coinAdjustInput}
                                                onChange={(e) => setCoinAdjustInput(e.target.value)}
                                                placeholder="10"
                                                aria-label="Coin miktarı"
                                                className="w-11 bg-transparent text-center text-xs font-black text-white outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                            />
                                            <button
                                                type="button"
                                                disabled={coinAdjustLoading}
                                                onClick={() => handleAdjustUserCoins(Math.abs(parseInt(coinAdjustInput || '10', 10)) || 10)}
                                                className="w-6 h-6 rounded-full bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 text-sm font-black flex items-center justify-center transition disabled:opacity-40 cursor-pointer"
                                                title="Coin Artır"
                                            >
                                                +
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {selectedChat.user_bio && (
                                <p className="text-[11px] text-rose-200/75 italic leading-snug line-clamp-2 pt-1 border-t border-white/5">
                                    &ldquo;{selectedChat.user_bio}&rdquo;
                                </p>
                            )}

                            {(userNotes.trim() || operatorNotes.trim()) && (
                                <button
                                    type="button"
                                    onClick={() => (userNotes.trim() ? userNotesInputRef : operatorNotesInputRef).current?.focus()}
                                    className="w-full text-left px-2.5 py-1.5 rounded-xl bg-amber-500/[0.07] hover:bg-amber-500/[0.12] border border-amber-400/20 flex items-center gap-2 transition cursor-pointer"
                                    title="Notu düzenlemek için tıkla"
                                >
                                    <span className="text-[9px] font-black uppercase tracking-wider text-amber-300 shrink-0">
                                        {userNotes.trim() ? 'Sabit Not:' : 'Op. Notu:'}
                                    </span>
                                    <span className="text-[11px] text-slate-200 truncate font-medium">
                                        {userNotes.trim() || operatorNotes.trim()}
                                    </span>
                                </button>
                            )}
                        </div>

                        {/* PROMINENT USER NOTES */}
                        <div className={`rounded-2xl overflow-hidden border border-l-2 backdrop-blur-xl transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] ${
                            !userNotes.trim()
                                ? 'bg-white/[0.045] border-amber-300/25 border-l-amber-400/75'
                                : 'bg-white/[0.04] border-white/[0.11] border-l-amber-400/65'
                        }`}>
                            <div className="px-3.5 py-2.5 bg-white/[0.03] border-b border-white/[0.08] flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <div className="w-6 h-6 rounded-lg bg-amber-400/10 border border-amber-400/20 flex items-center justify-center text-amber-300 shrink-0">
                                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                        </svg>
                                    </div>
                                    <span className="text-xs font-black uppercase tracking-wider text-amber-300/90 truncate">
                                        Kullanıcı Notu
                                    </span>
                                    {!userNotes.trim() ? (
                                        <button
                                            type="button"
                                            onClick={() => userNotesInputRef.current?.focus()}
                                            className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/25 text-amber-200 text-[9px] font-black uppercase tracking-wide shrink-0 cursor-pointer"
                                        >
                                            Not Eksik! Yaz
                                        </button>
                                    ) : null}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    {notesSavedStatus && (
                                        <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                                            {notesSavedStatus}
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!selectedChat?.id || String(notesOwnerChatIdRef.current) !== String(selectedChat.id)) return;
                                            if (saveUserNotesTimeoutRef.current) {
                                                clearTimeout(saveUserNotesTimeoutRef.current);
                                                saveUserNotesTimeoutRef.current = null;
                                            }
                                            handleSaveNotes(selectedChat.id, userNotes, 'user');
                                        }}
                                        disabled={savingNotes}
                                        className="px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/30 text-amber-200 font-black text-[10px] uppercase tracking-wide transition disabled:opacity-50 cursor-pointer"
                                    >
                                        {savingNotes ? '...' : 'Kaydet'}
                                    </button>
                                </div>
                            </div>

                            <textarea
                                key={`user-note-${selectedChat.id}`}
                                ref={userNotesInputRef}
                                value={userNotes}
                                onChange={(e) => {
                                    const activeChatId = selectedChat?.id ? String(selectedChat.id) : null;
                                    if (!activeChatId || String(notesOwnerChatIdRef.current) !== activeChatId) return;
                                    const val = e.target.value;
                                    userNotesDirtyRef.current = true;
                                    pendingUserNoteSaveRef.current = { chatId: activeChatId, text: val };
                                    setUserNotes(val);
                                    setSelectedChat(prev => (prev && String(prev.id) === activeChatId) ? { ...prev, user_notes: val, notes: val } : prev);
                                    syncChatNotesAcrossLists(activeChatId, { user_notes: val, notes: val });
                                    if (saveUserNotesTimeoutRef.current) clearTimeout(saveUserNotesTimeoutRef.current);
                                    saveUserNotesTimeoutRef.current = setTimeout(() => {
                                        saveUserNotesTimeoutRef.current = null;
                                        handleSaveNotes(activeChatId, val, 'user');
                                    }, 800);
                                }}
                                onBlur={(e) => {
                                    const activeChatId = selectedChat?.id ? String(selectedChat.id) : null;
                                    if (activeChatId && userNotesDirtyRef.current && String(notesOwnerChatIdRef.current) === activeChatId) {
                                        if (saveUserNotesTimeoutRef.current) {
                                            clearTimeout(saveUserNotesTimeoutRef.current);
                                            saveUserNotesTimeoutRef.current = null;
                                        }
                                        handleSaveNotes(activeChatId, e.currentTarget.value, 'user');
                                    }
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        const activeChatId = selectedChat?.id ? String(selectedChat.id) : null;
                                        if (!activeChatId || String(notesOwnerChatIdRef.current) !== activeChatId) return;
                                        if (saveUserNotesTimeoutRef.current) {
                                            clearTimeout(saveUserNotesTimeoutRef.current);
                                            saveUserNotesTimeoutRef.current = null;
                                        }
                                        handleSaveNotes(activeChatId, e.currentTarget.value, 'user');
                                    }
                                }}
                                placeholder="İşi, şehri, medeni durumu, maaş günü veya beklentisini buraya not al..."
                                className="w-full h-52 min-h-[210px] bg-transparent border-0 px-4 py-3.5 text-[14.5px] text-white placeholder:text-slate-500 focus:outline-none focus:ring-0 resize-y font-semibold leading-relaxed"
                            />

                            <div className="px-3 py-2 bg-white/[0.025] border-t border-white/[0.07] flex items-center gap-1.5 flex-wrap">
                                <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 mr-0.5">Hızlı Ekle:</span>
                                {['Şehir', 'Meslek', 'Medeni Durum', 'Vaat / Söz'].map((chip) => (
                                    <button
                                        key={chip}
                                        type="button"
                                        onClick={() => appendNoteChip('user', chip)}
                                        className="px-2 py-0.5 rounded-lg bg-amber-400/[0.1] hover:bg-amber-400/20 border border-amber-300/25 text-amber-200 text-[10px] font-bold transition cursor-pointer"
                                    >
                                        + {chip}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Compact Operator Strip */}
                        <div className="p-2.5 bg-white/[0.045] backdrop-blur-xl border border-violet-300/25 rounded-2xl flex items-center gap-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
                            <div className="relative shrink-0">
                                <div key={`op-wrap-${selectedChat.id}-${selectedChat.operator_avatar || 'none'}`} className="w-9 h-9 rounded-xl overflow-hidden border border-violet-300/40 bg-white/[0.06]">
                                    {selectedChat.operator_avatar ? (
                                        <img
                                            key={`op-av-${selectedChat.id}-${selectedChat.operator_avatar}`}
                                            src={selectedChat.operator_avatar}
                                            alt={selectedChat.operator_name}
                                            className="w-full h-full object-cover"
                                            onError={(e) => {
                                                e.target.style.display = 'none';
                                                if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                            }}
                                        />
                                    ) : null}
                                    <div
                                        key={`op-fb-${selectedChat.id}-${selectedChat.operator_avatar || 'none'}`}
                                        className="w-full h-full bg-gradient-to-br from-fuchsia-600 to-pink-600 flex items-center justify-center"
                                        style={{ display: selectedChat.operator_avatar ? 'none' : 'flex' }}
                                    >
                                        <span className="text-white font-black text-sm">
                                            {selectedChat.operator_name?.charAt(0)?.toUpperCase() || 'O'}
                                        </span>
                                    </div>
                                </div>
                                <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-fuchsia-500 rounded-full border-2 border-slate-900"></div>
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-black uppercase text-fuchsia-400">Operatör:</span>
                                    <h3 className="text-xs font-black text-white truncate uppercase">
                                        {selectedChat.operator_name}
                                    </h3>
                                </div>
                                <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                    {selectedChat.operator_city || 'İstanbul'} • {selectedChat.operator_age ? `${selectedChat.operator_age} Yaş` : '24 Yaş'} • {selectedChat.operator_job || 'Mimar / Tasarımcı'}
                                </p>
                            </div>
                        </div>

                        {/* PROMINENT OPERATOR NOTES */}
                        <div className={`rounded-2xl overflow-hidden border border-l-2 backdrop-blur-xl transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] ${
                            !operatorNotes.trim()
                                ? 'bg-white/[0.045] border-violet-300/25 border-l-violet-400/75'
                                : 'bg-white/[0.04] border-white/[0.11] border-l-violet-400/65'
                        }`}>
                            <div className="px-3.5 py-2.5 bg-white/[0.03] border-b border-white/[0.08] flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <div className="w-6 h-6 rounded-lg bg-violet-400/15 border border-violet-300/25 flex items-center justify-center text-violet-200 shrink-0">
                                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
                                        </svg>
                                    </div>
                                    <span className="text-xs font-black uppercase tracking-wider text-violet-200 truncate">
                                        Operatör Notu
                                    </span>
                                    {!operatorNotes.trim() ? (
                                        <button
                                            type="button"
                                            onClick={() => operatorNotesInputRef.current?.focus()}
                                            className="px-2 py-0.5 rounded-full bg-violet-400/15 border border-violet-300/30 text-violet-200 text-[9px] font-black uppercase tracking-wide shrink-0 cursor-pointer"
                                        >
                                            Not Ekle
                                        </button>
                                    ) : null}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    {operatorNotesSavedStatus && (
                                        <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                                            {operatorNotesSavedStatus}
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!selectedChat?.id || String(notesOwnerChatIdRef.current) !== String(selectedChat.id)) return;
                                            if (saveOpNotesTimeoutRef.current) {
                                                clearTimeout(saveOpNotesTimeoutRef.current);
                                                saveOpNotesTimeoutRef.current = null;
                                            }
                                            handleSaveNotes(selectedChat.id, operatorNotes, 'operator');
                                        }}
                                        disabled={savingOperatorNotes}
                                        className="px-2.5 py-1 rounded-lg bg-violet-500/25 hover:bg-violet-500/35 border border-violet-300/35 text-violet-100 font-black text-[10px] uppercase tracking-wide transition disabled:opacity-50 cursor-pointer"
                                    >
                                        {savingOperatorNotes ? '...' : 'Kaydet'}
                                    </button>
                                </div>
                            </div>

                            <textarea
                                key={`op-note-${selectedChat.id}`}
                                ref={operatorNotesInputRef}
                                value={operatorNotes}
                                onChange={(e) => {
                                    const activeChatId = selectedChat?.id ? String(selectedChat.id) : null;
                                    if (!activeChatId || String(notesOwnerChatIdRef.current) !== activeChatId) return;
                                    const val = e.target.value;
                                    operatorNotesDirtyRef.current = true;
                                    pendingOpNoteSaveRef.current = { chatId: activeChatId, text: val };
                                    setOperatorNotes(val);
                                    setSelectedChat(prev => (prev && String(prev.id) === activeChatId) ? { ...prev, operator_notes: val } : prev);
                                    syncChatNotesAcrossLists(activeChatId, { operator_notes: val });
                                    if (saveOpNotesTimeoutRef.current) clearTimeout(saveOpNotesTimeoutRef.current);
                                    saveOpNotesTimeoutRef.current = setTimeout(() => {
                                        saveOpNotesTimeoutRef.current = null;
                                        handleSaveNotes(activeChatId, val, 'operator');
                                    }, 800);
                                }}
                                onBlur={(e) => {
                                    const activeChatId = selectedChat?.id ? String(selectedChat.id) : null;
                                    if (activeChatId && operatorNotesDirtyRef.current && String(notesOwnerChatIdRef.current) === activeChatId) {
                                        if (saveOpNotesTimeoutRef.current) {
                                            clearTimeout(saveOpNotesTimeoutRef.current);
                                            saveOpNotesTimeoutRef.current = null;
                                        }
                                        handleSaveNotes(activeChatId, e.currentTarget.value, 'operator');
                                    }
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        const activeChatId = selectedChat?.id ? String(selectedChat.id) : null;
                                        if (!activeChatId || String(notesOwnerChatIdRef.current) !== activeChatId) return;
                                        if (saveOpNotesTimeoutRef.current) {
                                            clearTimeout(saveOpNotesTimeoutRef.current);
                                            saveOpNotesTimeoutRef.current = null;
                                        }
                                        handleSaveNotes(activeChatId, e.currentTarget.value, 'operator');
                                    }
                                }}
                                placeholder="Söylediği yalan/hikaye, verdiği buluşma sözü veya semt detayını yaz..."
                                className="w-full h-52 min-h-[210px] bg-transparent border-0 px-4 py-3.5 text-[14.5px] text-white placeholder:text-slate-500 focus:outline-none focus:ring-0 resize-y font-semibold leading-relaxed"
                            />

                            <div className="px-3 py-2 bg-white/[0.025] border-t border-white/[0.07] flex items-center gap-1.5 flex-wrap">
                                <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 mr-0.5">Hızlı Ekle:</span>
                                {['Yaşadığı Yer', 'Verdiği Vaat', 'Hikaye', 'Üslup'].map((chip) => (
                                    <button
                                        key={chip}
                                        type="button"
                                        onClick={() => appendNoteChip('operator', chip)}
                                        className="px-2 py-0.5 rounded-lg bg-violet-400/[0.12] hover:bg-violet-400/20 border border-violet-300/25 text-violet-200 text-[10px] font-bold transition cursor-pointer"
                                    >
                                        + {chip}
                                    </button>
                                ))}
                            </div>
                        </div>

                    </div>
                </div>
            )}

            {/* Hazır Medya Havuzu Seçici Modalı */}
            {showPresetMediaModal && (
                <div
                    className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setShowPresetMediaModal(false)}
                >
                    <div
                        className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-3xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="p-4 md:p-5 border-b border-white/10 flex items-center justify-between gap-3 flex-wrap">
                            <div>
                                <h3 className="text-lg font-black text-white flex items-center gap-2">
                                    <span>🖼️</span>
                                    <span>Hazır Medya Seç (Kilitli Havuz)</span>
                                </h3>
                                <p className="text-xs text-slate-400 mt-0.5">
                                    {selectedChat?.user_name} için havuzdaki medyalar • Daha önce gönderilenler <span className="text-amber-300 font-bold">Atıldı</span> olarak işaretlenir
                                </p>
                            </div>
                            <div className="flex items-center gap-3">
                                <label className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-800 border border-white/10 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={presetMediaLocked}
                                        onChange={(e) => setPresetMediaLocked(e.target.checked)}
                                        className="w-4 h-4 rounded text-amber-500"
                                    />
                                    <span className={`text-xs font-bold ${presetMediaLocked ? 'text-amber-300' : 'text-slate-300'}`}>
                                        🔒 Kilitli Gönder
                                    </span>
                                </label>
                                <button
                                    type="button"
                                    onClick={() => setShowPresetMediaModal(false)}
                                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-bold"
                                >
                                    Kapat
                                </button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 md:p-5">
                            {presetMediaLoading ? (
                                <div className="py-12 text-center text-slate-400 text-sm font-bold animate-pulse">
                                    Havuz yükleniyor...
                                </div>
                            ) : presetMediaList.length === 0 ? (
                                <div className="py-12 text-center text-slate-500 text-sm">
                                    Kilitli fotoğraf havuzunda henüz medya bulunmuyor.
                                </div>
                            ) : (
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                                    {presetMediaList.map((photo) => (
                                        <div
                                            key={photo.id}
                                            className={`rounded-2xl overflow-hidden border transition flex flex-col bg-slate-950/80 ${
                                                photo.already_sent
                                                    ? 'border-amber-500/40 opacity-85'
                                                    : 'border-white/10 hover:border-pink-500/50'
                                            }`}
                                        >
                                            <div className="relative aspect-square bg-slate-800 overflow-hidden">
                                                <img
                                                    src={photo.image_url}
                                                    alt={photo.title || 'Hazır medya'}
                                                    className="w-full h-full object-cover"
                                                />
                                                <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/70 border border-white/15 text-[10px] font-black text-amber-300">
                                                    🔒 {photo.unlock_cost || 100} Coin
                                                </div>
                                                {photo.already_sent && (
                                                    <div
                                                        className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black shadow"
                                                        title={photo.sent_at ? `Gönderildi: ${new Date(photo.sent_at).toLocaleString('tr-TR')}` : 'Bu kullanıcıya daha önce gönderildi'}
                                                    >
                                                        ✓ Atıldı
                                                    </div>
                                                )}
                                            </div>
                                            <div className="p-2.5 flex items-center justify-between gap-2">
                                                <span className="text-xs font-bold text-slate-200 truncate">
                                                    {photo.title || `Foto #${photo.id}`}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleSendPresetMedia(photo)}
                                                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black shrink-0 transition active:scale-95 ${
                                                        photo.already_sent
                                                            ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30'
                                                            : 'bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white'
                                                    }`}
                                                >
                                                    {photo.already_sent ? 'Tekrar At' : 'Gönder'}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
            {regularMenu && (
                <div
                    onClick={(e) => e.stopPropagation()}
                    style={{ left: regularMenu.x, top: regularMenu.y }}
                    className="fixed z-[120] w-60 rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl backdrop-blur-xl p-1.5 text-xs"
                >
                    <div className="px-3 py-2 border-b border-white/10 mb-1">
                        <p className="font-black text-white truncate">{regularMenu.chat.user_name}</p>
                        <p className="text-[11px] text-amber-300 truncate mt-0.5">
                            Operatör: {regularMenu.chat.operator_name || 'Bilinmiyor'}
                        </p>
                    </div>
                    {canSeeTopBuyers && (
                        <button
                            type="button"
                            onClick={() => {
                                const c = regularMenu.chat;
                                setComposeInitialUser({
                                    id: c.user_id,
                                    display_name: c.user_name,
                                    email: c.user_email,
                                    avatar_url: c.user_avatar,
                                    balance: c.user_balance,
                                    city: c.user_city,
                                });
                                setComposeOpen(true);
                                setRegularMenu(null);
                            }}
                            className="w-full text-left px-3 py-2.5 rounded-xl font-bold text-fuchsia-300 hover:bg-fuchsia-500/15 transition flex items-center justify-between mb-1"
                        >
                            <span>Başka Profilden Yaz</span>
                            <span>→</span>
                        </button>
                    )}
                    {regularChatIdSet.has(String(regularMenu.chat.id)) || regularMenu.chat.is_regular_customer ? (
                        <button
                            type="button"
                            disabled={regularActionLoading}
                            onClick={() => handleToggleRegularCustomer(regularMenu.chat, true)}
                            className="w-full text-left px-3 py-2.5 rounded-xl font-bold text-rose-300 hover:bg-rose-500/15 transition flex items-center justify-between"
                        >
                            <span>Daimi Müşterilerden Çıkar</span>
                            <span>✕</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            disabled={regularActionLoading}
                            onClick={() => handleToggleRegularCustomer(regularMenu.chat, false)}
                            className="w-full text-left px-3 py-2.5 rounded-xl font-bold text-emerald-300 hover:bg-emerald-500/15 transition flex items-center justify-between"
                        >
                            <span>Daimi Müşterilere Ekle</span>
                            <span>+</span>
                        </button>
                    )}
                </div>
            )}
            <ComposeChatModal
                isOpen={composeOpen}
                onClose={() => {
                    setComposeOpen(false);
                    setComposeInitialUser(null);
                }}
                token={token}
                initialUser={composeInitialUser}
                onSent={(chat) => {
                    if (!chat) return;
                    setChats((prev) => {
                        const filtered = prev.filter((c) => String(c.id) !== String(chat.id));
                        return sortAdminChatsPriority([chat, ...filtered]);
                    });
                    setUnansweredChats((prev) => prev.filter((c) => String(c.id) !== String(chat.id)));
                    setSidebarTab('chats');
                    setChatPage(0);
                    fetchMessages(chat);
                }}
            />
            <CustomerCrmDrawer
                userId={crmDrawerUserId}
                token={token}
                onClose={() => setCrmDrawerUserId(null)}
            />
            {isAdminOnly && showNudgeModal && (
                <div className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="w-full max-w-lg rounded-3xl bg-[#090d1b] border border-amber-400/30 shadow-2xl overflow-hidden">
                        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
                            <div>
                                <h3 className="text-base font-black text-white flex items-center gap-2">
                                    <span>⚡ Cevapsızlara Dürtme Gönder</span>
                                </h3>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    Sadece admin görür • Gönderilen mesajlar ilgili operatör profilinden gider
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => !sendingNudge && setShowNudgeModal(false)}
                                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center text-sm font-bold cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
                            {nudgeStatusMsg && (
                                <div className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold ${
                                    nudgeStatusMsg.ok
                                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                                        : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                                }`}>
                                    {nudgeStatusMsg.text}
                                </div>
                            )}

                            {/* Wait filter & target counter */}
                            <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-slate-300">Hedef Bekleme Süresi</span>
                                    <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-black">
                                        {unansweredTargetCount} sohbete gidecek
                                    </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    {[
                                        { label: 'Tüm Cevapsızlar', min: 0 },
                                        { label: '10+ dk', min: 10 },
                                        { label: '1+ saat', min: 60 },
                                        { label: '24+ saat', min: 1440 },
                                    ].map((opt) => (
                                        <button
                                            key={opt.min}
                                            type="button"
                                            onClick={() => setNudgeMinWaitMinutes(opt.min)}
                                            className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                                                nudgeMinWaitMinutes === opt.min
                                                    ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                                                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Mode selector */}
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={() => setNudgeMode('random')}
                                    className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                                        nudgeMode === 'random'
                                            ? 'bg-rose-500/15 border-rose-400/50 text-white'
                                            : 'bg-white/[0.02] border-white/10 text-slate-400 hover:text-white'
                                    }`}
                                >
                                    <p className="text-xs font-black">Havuzdan Rastgele Seç</p>
                                    <p className="text-[10px] opacity-75 mt-0.5">Her kullanıcıya karışık gider</p>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setNudgeMode('single')}
                                    className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                                        nudgeMode === 'single'
                                            ? 'bg-rose-500/15 border-rose-400/50 text-white'
                                            : 'bg-white/[0.02] border-white/10 text-slate-400 hover:text-white'
                                    }`}
                                >
                                    <p className="text-xs font-black">Tek Mesaj Seç</p>
                                    <p className="text-[10px] opacity-75 mt-0.5">Aşağıdan seçtiğin mesaj gider</p>
                                </button>
                            </div>

                            {/* Message Pool */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-black text-slate-200 uppercase tracking-wider">
                                        Mesaj Havuzu ({nudgePool.length})
                                    </span>
                                    {(nudgeLoadingPool || nudgeSavingPool) && (
                                        <span className="text-[10px] text-amber-300 font-bold">Kaydediliyor...</span>
                                    )}
                                </div>

                                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                                    {nudgePool.map((item) => {
                                        const isPicked = nudgeMode === 'single' && nudgeSelectedText === item;
                                        return (
                                            <div
                                                key={item}
                                                onClick={() => {
                                                    setNudgeSelectedText(item);
                                                    if (nudgeMode !== 'single') setNudgeMode('single');
                                                }}
                                                className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                                                    isPicked
                                                        ? 'bg-amber-500/15 border-amber-400/50 text-amber-100'
                                                        : 'bg-black/30 border-white/10 text-slate-200 hover:border-white/25'
                                                }`}
                                            >
                                                <span className="text-xs font-medium flex-1">{item}</span>
                                                {nudgePool.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleRemoveNudgeMessage(item);
                                                        }}
                                                        title="Havuzdan sil"
                                                        className="w-6 h-6 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 flex items-center justify-center text-[11px] font-bold shrink-0"
                                                    >
                                                        ✕
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>

                                <form onSubmit={handleAddNudgeMessage} className="flex items-center gap-2 pt-1">
                                    <input
                                        type="text"
                                        value={nudgeNewMessage}
                                        onChange={(e) => setNudgeNewMessage(e.target.value)}
                                        placeholder="Havuz'a yeni dürtme mesajı ekle..."
                                        maxLength={400}
                                        className="flex-1 bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/50"
                                    />
                                    <button
                                        type="submit"
                                        disabled={!nudgeNewMessage.trim() || nudgeSavingPool}
                                        className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-black text-white disabled:opacity-40 cursor-pointer shrink-0"
                                    >
                                        + Ekle
                                    </button>
                                </form>
                            </div>
                        </div>

                        <div className="px-5 py-3.5 border-t border-white/10 bg-black/25 flex items-center justify-end gap-2.5">
                            <button
                                type="button"
                                disabled={sendingNudge}
                                onClick={() => setShowNudgeModal(false)}
                                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300 cursor-pointer"
                            >
                                Kapat
                            </button>
                            <button
                                type="button"
                                disabled={sendingNudge || unansweredTargetCount === 0}
                                onClick={handleSendUnansweredNudge}
                                className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 hover:brightness-110 text-xs font-black text-white shadow-lg shadow-rose-500/20 disabled:opacity-45 cursor-pointer flex items-center gap-1.5"
                            >
                                {sendingNudge ? 'Gönderiliyor...' : `⚡ ${unansweredTargetCount} Kişiye Gönder`}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Chats;
