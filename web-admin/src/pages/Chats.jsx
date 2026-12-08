import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import axios from 'axios';
import io from 'socket.io-client';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isPhoneDevice, useIsPhone } from '../utils/mobile';
import TopBuyersPanel from '../components/TopBuyersPanel';
import ComposeChatModal from '../components/ComposeChatModal';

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

const formatTime = (dateStr) => {
    if (!dateStr) return '';
    try {
        let str = dateStr.toString().trim();
        // Normalize PostgreSQL timestamp strings (space separator, no timezone = UTC)
        // e.g. "2026-09-16 20:18:00.123" -> "2026-09-16T20:18:00.123Z"
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(str)) {
            str = str.replace(' ', 'T') + 'Z';
        }
        const d = new Date(str);
        if (isNaN(d.getTime())) return '';
        // Add 3 hours manually for UTC+3 Turkey
        const localMs = d.getTime() + (3 * 60 * 60 * 1000);
        const local = new Date(localMs);
        const hh = local.getUTCHours().toString().padStart(2, '0');
        const mm = local.getUTCMinutes().toString().padStart(2, '0');
        return `${hh}:${mm}`;
    } catch (e) {
        return '';
    }
};
const formatMessagePreview = (msg) => {
    if (!msg) return 'Sohbeti başlattı ✨';
    if (msg.includes('{"latitude"')) return '📍 Konum gönderildi';
    if (msg.includes('{"assetId"')) return '📷 Fotoğraf gönderildi';
    if (msg.includes('{"duration"')) return '🎤 Ses kaydı gönderildi';
    if (msg.includes('{"type":"video"')) return '🎥 Video gönderildi';
    return msg;
};

const getWaitingTime = (chat) => {
    if (!chat) return null;
    const msgTime = chat.last_message_time || chat.last_message_at;
    if (!msgTime) return null;

    const isUserSender = (chat.last_message_sender_id && chat.user_id && chat.last_message_sender_id.toString() === chat.user_id.toString()) || (chat.unread_count > 0);

    if (!isUserSender) {
        return null;
    }

    const diffMs = Date.now() - new Date(msgTime).getTime();
    if (isNaN(diffMs) || diffMs < 0) return null;
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'Az önce mesaj attı ⚡';
    if (minutes < 60) return `${minutes} dk'dır yanıt bekliyor ⏳`;
    const hours = Math.floor(minutes / 60);
    const remMinutes = minutes % 60;
    if (hours < 24) return `${hours}sa ${remMinutes}dk'dır bekliyor ⏳`;
    const days = Math.floor(hours / 24);
    return `${days} gündür bekliyor ⏳`;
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
    const [sidebarTab, setSidebarTab] = useState('chats');
    const [chats, setChats] = useState([]);
    const [regularChats, setRegularChats] = useState([]);
    const [regularsLoading, setRegularsLoading] = useState(false);
    const [regularSearch, setRegularSearch] = useState('');
    const [regularMenu, setRegularMenu] = useState(null);
    const [regularActionLoading, setRegularActionLoading] = useState(false);
    const [composeOpen, setComposeOpen] = useState(false);
    const [composeInitialUser, setComposeInitialUser] = useState(null);
    const [selectedChat, setSelectedChat] = useState(null);
    const [showMobileDetails, setShowMobileDetails] = useState(false);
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
    const socketRef = useRef(null);
    const messagesEndRef = useRef(null);
    const typingTimeoutRef = useRef(null);
    const fileInputRef = useRef(null);
    const selectedChatIdRef = useRef(null);
    const chatListRef = useRef(null);
    const chatsRef = useRef([]);
    const pendingChatListScrollRef = useRef(null);
    const messagesContainerRef = useRef(null);
    const skipNextAutoScrollRef = useRef(false);
    const popupsContainerRef = useRef(null);
    const isSendingTypingRef = useRef(false);
    const isFetchingChatsRef = useRef(false);
    const saveUserNotesTimeoutRef = useRef(null);
    const saveOpNotesTimeoutRef = useRef(null);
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
            if (selectedChatIdRef.current == msg.chat_id) {
                setMessages((prev) => {
                    if (prev.some(m => m.id === msg.id)) return prev;

                    if (msg.tempId) {
                        const optimisticIndex = prev.findIndex(m => m.id === msg.tempId);
                        if (optimisticIndex !== -1) {
                            const newMessages = [...prev];
                            newMessages[optimisticIndex] = msg;
                            return newMessages;
                        }
                    }

                    const optimisticMatchIndex = prev.findIndex(m =>
                        m.is_optimistic && m.content === msg.content && m.sender_id === msg.sender_id && Date.now() - new Date(m.created_at).getTime() < 10000
                    );

                    if (optimisticMatchIndex !== -1) {
                        const newMessages = [...prev];
                        newMessages[optimisticMatchIndex] = msg;
                        return newMessages;
                    }
                    return [...prev, msg];
                });
            }
        });

        socketRef.current.on('admin_notification', (msg) => {
            const existingChat = msg?.chat_id
                ? chatsRef.current.find(c => c.id == msg.chat_id)
                : null;
            const isOperatorReply = Boolean(
                existingChat &&
                msg?.sender_id != null &&
                existingChat.operator_id == msg.sender_id
            );

            if (isOperatorReply) {
                if (chatListRef.current && chatListRef.current.scrollTop > 0) {
                    pendingChatListScrollRef.current = chatListRef.current.scrollTop;
                }
                setChats(prev => prev.map(c => {
                    if (c.id != msg.chat_id) return c;
                    const nextAiCount = msg.sender_source === 'ai'
                        ? Math.min(5, Number(c.user_ai_messages_count || 0) + 1)
                        : c.user_ai_messages_count;
                    return {
                        ...c,
                        last_message: msg.content ?? c.last_message,
                        last_message_sender_id: msg.sender_id,
                        last_message_at: msg.created_at || c.last_message_at,
                        user_ai_messages_count: nextAiCount,
                        unread_count: 0
                    };
                }));
                if (msg.sender_source === 'ai') {
                    setSelectedChat(prev => (prev && prev.id == msg.chat_id)
                        ? { ...prev, user_ai_messages_count: Math.min(5, Number(prev.user_ai_messages_count || 0) + 1) }
                        : prev
                    );
                }
                return;
            }
            fetchChats();
            fetchRegularChats();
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
            if (selectedChatIdRef.current == data.chatId) {
                setIsTyping(true);
                if (window.adminTypingTimeout) clearTimeout(window.adminTypingTimeout);
                window.adminTypingTimeout = setTimeout(() => setIsTyping(false), 5000);
            }
        });

        socketRef.current.on('hide_typing', (data) => {
            if (selectedChatIdRef.current == data.chatId) {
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
        if (skipNextAutoScrollRef.current) {
            skipNextAutoScrollRef.current = false;
            return;
        }
        scrollToBottom();
    }, [messages, isTyping]);

    const scrollToBottom = () => {
        const container = messagesContainerRef.current;
        if (container) {
            container.scrollTop = container.scrollHeight;
        } else {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }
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

            if (isLoadMore) {
                if (list && currentScroll > 0) {
                    pendingChatListScrollRef.current = currentScroll;
                }
                setChats(prev => {
                    const existingIds = new Set(prev.map(c => c.id));
                    const newChats = res.data.filter(c => !existingIds.has(c.id));
                    return [...prev, ...newChats];
                });
            } else {
                if (list && currentScroll > 0) {
                    pendingChatListScrollRef.current = currentScroll;
                }
                setChats(res.data);
                // Auto-restore last selected chat on desktop reload only; on phones start on the Sohbetler list
                const isDesktop = !isPhoneDevice();
                const lastChatId = localStorage.getItem('fiva_admin_last_chat_id');
                if (isDesktop && lastChatId && !selectedChatIdRef.current && !targetChatIdParam) {
                    const matched = res.data.find(c => c.id.toString() === lastChatId.toString());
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
        }
    };

    const fetchMessages = async (chat, isLoadMore = false) => {
        if (!isLoadMore) {
            console.log('[Admin] Switching to chat:', chat.id);
            const wasChatOpen = Boolean(selectedChatIdRef.current);
            setSelectedChat(chat);
            setShowMobileDetails(false);
            selectedChatIdRef.current = chat.id;
            localStorage.setItem('fiva_admin_last_chat_id', chat.id);

            if (isPhoneDevice()) {
                if (!wasChatOpen && !window.history.state?.mobileChatOpen) {
                    window.history.pushState({ mobileChatOpen: true, chatId: chat.id }, '');
                } else {
                    window.history.replaceState({ mobileChatOpen: true, chatId: chat.id }, '');
                }
            }

            const initialUserNote = chat.user_notes || chat.notes || localStorage.getItem(`draft_user_notes_${chat.id}`) || '';
            const initialOpNote = chat.operator_notes || localStorage.getItem(`draft_op_notes_${chat.id}`) || '';
            setUserNotes(initialUserNote);
            setOperatorNotes(initialOpNote);
            setNotesSavedStatus('');
            setOperatorNotesSavedStatus('');
            setMessages([]); // Clear previous messages
            setIsTyping(false); // Reset typing status on switch

            // Fetch live isolated single chat notes from server
            const localToken = localStorage.getItem('token') || token;
            axios.get(`${API_URL}/api/chats/${chat.id}/notes`, {
                headers: { Authorization: `Bearer ${localToken}` }
            }).then(notesRes => {
                if (notesRes.data && selectedChatIdRef.current === chat.id) {
                    const dbUserNote = notesRes.data.user_notes !== undefined ? notesRes.data.user_notes : '';
                    const dbOpNote = notesRes.data.operator_notes !== undefined ? notesRes.data.operator_notes : '';
                    setUserNotes(dbUserNote);
                    setOperatorNotes(dbOpNote);
                    if (dbUserNote) localStorage.setItem(`draft_user_notes_${chat.id}`, dbUserNote);
                    if (dbOpNote) localStorage.setItem(`draft_op_notes_${chat.id}`, dbOpNote);
                }
            }).catch(err => {
                console.warn('Single chat notes fetch err:', err.message);
            });

            if (socketRef.current) {
                console.log('[Admin] Joining room:', chat.id);
                socketRef.current.emit('join_room', chat.id.toString());
            }
        }

        try {
            const limit = 50;
            const offset = isLoadMore ? messages.length : 0;

            const res = await axios.get(`${API_URL}/api/messages/${chat.id}?limit=${limit}&offset=${offset}`, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (isLoadMore) {
                const container = messagesContainerRef.current;
                const prevScrollHeight = container ? container.scrollHeight : 0;
                const prevScrollTop = container ? container.scrollTop : 0;
                skipNextAutoScrollRef.current = true;
                setMessages(prev => [...res.data, ...prev]);
                requestAnimationFrame(() => {
                    if (messagesContainerRef.current) {
                        const heightDiff = messagesContainerRef.current.scrollHeight - prevScrollHeight;
                        messagesContainerRef.current.scrollTop = prevScrollTop + heightDiff;
                    }
                });
            } else {
                setMessages(res.data);
                await axios.put(`${API_URL}/api/chats/${chat.id}/read`, {
                    userId: chat.operator_id
                }, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (chatListRef.current && chatListRef.current.scrollTop > 0) {
                    pendingChatListScrollRef.current = chatListRef.current.scrollTop;
                }
                setChats(prev => prev.map(c => c.id === chat.id ? { ...c, unread_count: 0 } : c));
            }
        } catch (err) {
            console.error('Error fetching messages:', err);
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

    const handleSaveNotes = async (chatId, notesText, type = 'user') => {
        if (!chatId) return;
        if (type === 'user') {
            setSavingNotes(true);
            setNotesSavedStatus('');
            localStorage.setItem(`draft_user_notes_${chatId}`, notesText);
        } else {
            setSavingOperatorNotes(true);
            setOperatorNotesSavedStatus('');
            localStorage.setItem(`draft_op_notes_${chatId}`, notesText);
        }

        try {
            const localToken = localStorage.getItem('token') || token;
            await axios.post(`${API_URL}/api/chats/${chatId}/notes`, {
                notes: notesText,
                type: type
            }, {
                headers: { Authorization: `Bearer ${localToken}` }
            });

            if (type === 'user') {
                setNotesSavedStatus('Kaydedildi ✓');
                setSelectedChat(prev => (prev && prev.id === chatId) ? { ...prev, user_notes: notesText, notes: notesText } : prev);
                setChats(prev => prev.map(c => c.id === chatId ? { ...c, user_notes: notesText, notes: notesText } : c));
                setTimeout(() => setNotesSavedStatus(''), 3000);
            } else {
                setOperatorNotesSavedStatus('Kaydedildi ✓');
                setSelectedChat(prev => (prev && prev.id === chatId) ? { ...prev, operator_notes: notesText } : prev);
                setChats(prev => prev.map(c => c.id === chatId ? { ...c, operator_notes: notesText } : c));
                setTimeout(() => setOperatorNotesSavedStatus(''), 3000);
            }
        } catch (err) {
            console.error('Error saving notes:', err);
            if (type === 'user') setNotesSavedStatus('Hata ❌');
            else setOperatorNotesSavedStatus('Hata ❌');
        } finally {
            if (type === 'user') setSavingNotes(false);
            else setSavingOperatorNotes(false);
        }
    };

    const handleLoadMore = () => {
        if (selectedChat) {
            fetchMessages(selectedChat, true);
        }
    };

    const navigateToNextUnreadChat = (currentChatId) => {
        // Find next chat that has unread count > 0 or where last message was from user
        const nextChat = chats.find(c => {
            if (c.id === currentChatId) return false;
            const isUserSender = (c.last_message_sender_id && c.user_id && c.last_message_sender_id.toString() === c.user_id.toString()) || (c.unread_count > 0);
            return c.unread_count > 0 || isUserSender;
        });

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

        setMessages((prev) => [...prev, optimisticMsg]);
        setInput('');

        if (autoJump) {
            setTimeout(() => {
                navigateToNextUnreadChat(currentChatId);
            }, 100);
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
                content: fileUrl,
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

    // Performance Optimization: Memoize the chat list to prevent re-rendering on every keystroke
    const memoizedChatList = React.useMemo(() => {
        return chats.map((chat) => {
            const isRegular = regularChatIdSet.has(String(chat.id)) || Boolean(chat.is_regular_customer);
            return (
            <button
                key={chat.id}
                onClick={() => fetchMessages(chat)}
                onContextMenu={(e) => handleChatContextMenu(e, chat)}
                className={`w-full px-4 py-4 md:p-5 flex items-center gap-4 hover:bg-white/5 active:bg-white/10 transition-all text-left border-b border-white/5 relative group ${selectedChat?.id === chat.id ? 'bg-fuchsia-600/10 border-r-4 border-r-fuchsia-600' : ''} ${chat.unread_count > 0 ? 'bg-fuchsia-500/20 shadow-[inset_0_0_30px_rgba(217,70,239,0.4)] border-l-4 border-l-fuchsia-500' : ''}`}
            >
                <div className="relative shrink-0">
                    <div className={`w-[68px] h-[68px] md:w-16 md:h-16 rounded-2xl overflow-hidden border-2 shadow-2xl transition-all ${chat.unread_count > 0 ? 'border-fuchsia-500 shadow-fuchsia-500/20' : 'border-white/5'}`}>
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
                            className="w-full h-full bg-gradient-to-br from-fuchsia-600 to-purple-600 flex items-center justify-center"
                            style={{ display: chat.user_avatar ? 'none' : 'flex' }}
                        >
                            <span className="text-white font-black text-xl">
                                {chat.user_name?.charAt(0)?.toUpperCase() || '?'}
                            </span>
                        </div>
                    </div>
                    <div className="absolute -bottom-1 -right-1 w-4 h-4 bg-green-500 rounded-full border-2 border-slate-900 shadow-lg"></div>
                </div>

                <div className="flex-1 overflow-hidden">
                    <div className="flex justify-between items-start">
                        <div className="flex flex-col flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <h3 className={`font-black text-lg truncate transition-colors uppercase tracking-tight ${chat.unread_count > 0 ? 'text-fuchsia-400' : 'text-white group-hover:text-fuchsia-400'}`}>
                                    {chat.user_name}
                                </h3>
                                {chat.user_is_premium && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 text-pink-200 text-[9px] font-black tracking-wide shrink-0">
                                        👑 PREMIUM
                                    </span>
                                )}
                                {isRegular && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[9px] font-black tracking-wide shrink-0">
                                        DAİMİ
                                    </span>
                                )}
                            </div>
                            {chat.user_email && (
                                <p className="text-[11px] text-slate-400 font-medium truncate opacity-70 normal-case tracking-tight">
                                    {chat.user_email}
                                </p>
                            )}
                            <p className={`text-sm truncate font-medium mt-1 ${chat.unread_count > 0 ? 'text-white opacity-90' : 'text-slate-400 opacity-60'}`}>
                                {formatMessagePreview(chat.last_message)}
                            </p>
                            {getWaitingTime(chat) && (
                                <span className="text-[10px] font-bold text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30 mt-1 inline-block truncate">
                                    {getWaitingTime(chat)}
                                </span>
                            )}
                            {!chat.user_has_real_payment && (
                                Number(chat.user_ai_messages_count || 0) < 5 ? (
                                    <span
                                        className="text-[10px] font-bold text-cyan-300 bg-cyan-500/15 px-2 py-0.5 rounded border border-cyan-500/35 mt-1 inline-block truncate"
                                        title={`Yeni üye — AI otomatik cevaplıyor (${Number(chat.user_ai_messages_count || 0)}/5)`}
                                    >
                                        🤖 AI Cevaplıyor ({Number(chat.user_ai_messages_count || 0)}/5)
                                    </span>
                                ) : (
                                    <span
                                        className="text-[10px] font-bold text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/35 mt-1 inline-block truncate"
                                        title="AI 5/5 mesaj kotasını doldurdu — artık personel yazabilir"
                                    >
                                        🤖 AI Bitti (5/5)
                                    </span>
                                )
                            )}
                        </div>

                        <div className="flex flex-col items-end gap-2 ml-2">
                            <span className="text-[10px] text-slate-500 font-black shrink-0">
                                {formatTime(chat.last_message_at)}
                            </span>
                            {chat.unread_count > 0 && (
                                <div className="bg-fuchsia-600 text-white text-[10px] font-black min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full shadow-lg shadow-fuchsia-600/40">
                                    {chat.unread_count}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </button>
            );
        });
    }, [chats, selectedChat, regularChatIdSet, handleChatContextMenu]);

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

    // Performance Optimization: Memoize message elements to prevent re-rendering when typing
    const memoizedMessageList = React.useMemo(() => {
        if (!selectedChat) return null;
        return messages.map((msg, idx) => (
            <div
                key={idx}
                className={`flex ${msg.sender_id == selectedChat.operator_id || msg.sender_id == user?.id ? 'justify-end' : 'justify-start'}`}
            >
                <div className={`max-w-[88%] md:max-w-[82%] space-y-1`}>
                    {/* Gift Message Styling */}
                    {(msg.content_type === 'gift' || msg.type === 'gift' || msg.gift_id) ? (
                        <div className="bg-gradient-to-r from-amber-200 via-yellow-300 to-amber-200 text-amber-900 p-0.5 rounded-2xl shadow-lg shadow-amber-500/20 transform hover:scale-[1.02] transition-transform duration-300">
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
                            className={`p-3.5 md:p-5 rounded-2xl text-[15px] font-medium shadow-sm ${msg.sender_id == selectedChat.operator_id || msg.sender_id == user?.id
                                ? 'bg-purple-600 text-white rounded-br-none'
                                : 'bg-slate-800 text-slate-200 rounded-bl-none border border-slate-700'
                                }`}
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
                                        className="relative group/img overflow-hidden rounded-lg cursor-zoom-in border border-white/10 shadow-2xl bg-black"
                                        onClick={() => window.open(msg.content, '_blank')}
                                    >
                                        <img
                                            src={msg.content}
                                            className="max-w-full rounded-lg opacity-0 blur-3xl scale-105 group-hover/img:opacity-100 group-hover/img:blur-none group-hover/img:scale-100 transition-all duration-150"
                                            alt="Resim"
                                        />
                                        <div className="absolute inset-0 bg-black flex items-center justify-center pointer-events-none transition-opacity duration-150 group-hover/img:opacity-0">
                                            <span className="px-3 py-1.5 rounded-full bg-slate-900 border border-white/15 text-[10px] font-bold text-slate-200 shadow-lg">
                                                👁️ Açmak için üstüne gel
                                            </span>
                                        </div>
                                        {(msg.content_type === 'locked_image' || msg.type === 'locked_image') && (
                                            <div className={`absolute top-2 right-2 text-white text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1 font-bold shadow-lg backdrop-blur-md border pointer-events-none ${msg.is_unlocked ? 'bg-emerald-600/90 border-emerald-400/50' : 'bg-rose-600/90 border-rose-400/50'}`}>
                                                <span>{msg.is_unlocked ? '🔓' : '🔒'}</span> {msg.is_unlocked ? 'Açıldı' : 'Açılmadı'} ({msg.unlock_cost || 200} Coin)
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
                        </div>
                    )}
                    <p className={`text-[10px] opacity-60 flex items-center gap-1.5 ${msg.sender_id == selectedChat.operator_id || msg.sender_id == user?.id ? 'justify-end text-right' : 'justify-start text-left'}`}>
                        {msg.sender_id == selectedChat.operator_id && msg.sender_source === 'ai' && (
                            <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/30 font-bold text-[9px]">🤖 AI</span>
                        )}
                        {msg.sender_id == selectedChat.operator_id && msg.sender_source === 'auto_message' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30 font-bold text-[9px]">⚡ Oto</span>
                        )}
                        {msg.sender_id == selectedChat.operator_id && msg.sender_source === 'locked_promo' && (
                            <span className="px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-200 border border-pink-400/30 font-bold text-[9px]">🔒 Promo</span>
                        )}
                        {msg.sender_id == selectedChat.operator_id && msg.sender_source === 'numara_hook' && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/30 font-bold text-[9px]">📞 Hook</span>
                        )}
                        {(msg.sender_id == selectedChat.operator_id || msg.sender_id == user?.id) && (msg.sender_source === 'staff' || msg.staff_email || msg.staff_username || msg.staff_name) && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 font-bold text-[9px]">
                                👤 {msg.staff_email || msg.staff_username || msg.staff_name || 'Personel'}
                            </span>
                        )}
                        <span>{formatTime(msg.created_at)}</span>
                    </p>
                </div>
            </div>
        ));
    }, [messages, selectedChat, user?.id]);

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
        const isVideoUrl = /\.(mp4|mov|webm|m4v|avi)(\?.*)?$/i.test(url) || url.includes('/video/');
        const msgType = isVideoUrl
            ? (presetMediaLocked ? 'locked_video' : 'video')
            : (presetMediaLocked ? 'locked_image' : 'image');
        const cost = presetMediaLocked ? Number(photo.unlock_cost || lockedImageCost || 100) : 0;
        const tempId = Date.now().toString();

        socketRef.current.emit('send_message', {
            chatId: selectedChat.id,
            senderId: selectedChat.operator_id,
            content: url,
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

    const totalUnreadChats = React.useMemo(
        () => chats.reduce((acc, c) => acc + (Number(c.unread_count) > 0 ? 1 : 0), 0),
        [chats]
    );

    return (
        <div className={`${isPhone ? 'fixed inset-0 z-20 flex flex-col h-[100dvh]' : 'flex flex-col md:flex-row h-[100dvh] md:h-screen'} w-full bg-slate-950/50 overflow-hidden`}>
            <div className={`${isPhone ? (selectedChat ? 'hidden' : 'flex w-full') : `${selectedChat ? 'hidden md:flex' : 'flex'} w-full md:w-96`} h-full border-r border-white/5 flex-col bg-slate-900/50`}>
                <div className="px-3 py-3.5 md:px-4 md:py-4 border-b border-white/10 md:border-white/5 bg-slate-950/80 md:bg-transparent backdrop-blur-xl flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1 flex-nowrap">
                        <button
                            type="button"
                            onClick={() => setSidebarTab('chats')}
                            className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center gap-1 transition cursor-pointer ${
                                sidebarTab === 'chats'
                                    ? 'bg-white/10 border-white/20 text-white shadow'
                                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white hover:bg-white/10'
                            }`}
                        >
                            <span>SOHBET</span>
                            {totalUnreadChats > 0 && (
                                <span className="px-1.5 py-0.5 rounded-full bg-fuchsia-600/30 text-fuchsia-200 text-[9px] font-black">
                                    {totalUnreadChats}
                                </span>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setSidebarTab('regulars');
                                fetchRegularChats();
                            }}
                            className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center gap-1 transition cursor-pointer ${
                                sidebarTab === 'regulars'
                                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300 shadow-lg shadow-emerald-500/10'
                                    : 'bg-white/5 border-white/10 text-slate-300 hover:text-emerald-300 hover:border-emerald-500/30'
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
                                className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border text-[11px] font-black tracking-wide whitespace-nowrap flex items-center justify-center transition cursor-pointer ${
                                    sidebarTab === 'top_buyers'
                                        ? 'bg-gradient-to-r from-amber-500/25 to-orange-500/20 border-amber-400/50 text-amber-300 shadow-lg shadow-amber-500/10'
                                        : 'bg-white/5 border-white/10 text-slate-300 hover:text-amber-300 hover:border-amber-500/30'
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
                                className="w-8 h-8 rounded-xl border border-fuchsia-500/40 bg-fuchsia-600/20 hover:bg-fuchsia-600/35 text-fuchsia-200 font-black text-base flex items-center justify-center transition shrink-0 cursor-pointer"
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
                                            <div className="w-14 h-14 rounded-2xl overflow-hidden border-2 border-emerald-500/35 shadow-lg">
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
                    <div
                        ref={chatListRef}
                        onScroll={handleChatListScroll}
                        className="flex-1 overflow-y-auto pb-4 md:pb-0"
                        style={{ overflowAnchor: 'none' }}
                    >
                        {memoizedChatList}
                        {loadingMoreChats && (
                            <div className="p-4 text-center text-xs font-bold text-slate-500 animate-pulse uppercase tracking-widest">
                                Daha fazla sohbet yükleniyor...
                            </div>
                        )}
                    </div>
                )}
            </div>

            <div className={`${isPhone ? (selectedChat && !showMobileDetails ? 'flex' : 'hidden') : (selectedChat && !showMobileDetails ? 'flex' : 'hidden md:flex')} flex-1 min-w-0 w-full h-full flex-col bg-slate-950/20`}>
                {selectedChat ? (
                    <>
                        {/* Mobile Chat Header */}
                        <div className={`${isPhone ? 'flex' : 'flex md:hidden'} sticky top-0 z-30 items-center justify-between gap-2.5 px-3 py-3 bg-slate-900/95 backdrop-blur-xl border-b border-white/10 shrink-0`}>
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
                                <div className="w-11 h-11 rounded-xl overflow-hidden border border-purple-500/40 bg-slate-800 shrink-0 flex items-center justify-center">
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
                                            <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 text-pink-200 text-[9px] font-black tracking-wide shrink-0">👑 PREMIUM</span>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 text-[11px] font-bold">
                                        <span className="text-amber-400">🪙 {Number(selectedChat.user_balance || 0).toLocaleString()}</span>
                                        {selectedChat.operator_name && (
                                            <span className="text-fuchsia-300/80 truncate">• 🎭 {selectedChat.operator_name}</span>
                                        )}
                                        {!selectedChat.user_has_real_payment && (
                                            Number(selectedChat.user_ai_messages_count || 0) < 5 ? (
                                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[9px] font-black shrink-0">
                                                    🤖 AI {Number(selectedChat.user_ai_messages_count || 0)}/5
                                                </span>
                                            ) : (
                                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[9px] font-black shrink-0">
                                                    🤖 AI Bitti (5/5)
                                                </span>
                                            )
                                        )}
                                    </div>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleOpenMobileDetails}
                                className="px-3 py-2 rounded-xl bg-purple-600/25 border border-purple-500/40 text-purple-200 text-xs font-black shrink-0 active:scale-95"
                            >
                                Profil & Notlar
                            </button>
                        </div>

                        <div
                            ref={messagesContainerRef}
                            className="flex-1 overflow-y-auto p-3.5 md:p-6 space-y-4 md:space-y-5 relative scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-transparent"
                            style={{ overflowAnchor: 'none' }}
                        >
                            {/* Load More Button */}
                            <div className="flex justify-center mb-4">
                                <button
                                    onClick={handleLoadMore}
                                    className="text-xs font-bold text-slate-500 hover:text-white bg-slate-800/50 hover:bg-slate-700 px-4 py-2 rounded-full transition-colors"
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



                        <form ref={popupsContainerRef} onSubmit={(e) => { e.preventDefault(); }} className="p-3 md:p-6 bg-slate-900/90 md:bg-slate-900/80 border-t border-white/10 flex flex-col gap-2 md:gap-2.5 relative shrink-0">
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
                                        className="p-3 md:p-4 rounded-xl md:rounded-2xl border border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-300 hover:bg-fuchsia-500/30 active:scale-95 transition disabled:opacity-50 flex items-center justify-center shadow-lg shadow-fuchsia-500/10"
                                    >
                                        <span className="text-lg md:text-xl font-bold">⚡</span>
                                    </button>
                                    {showQuickMessages && (
                                        <div className="absolute bottom-[calc(100%+12px)] left-0 z-30 w-[calc(100vw-24px)] max-w-[336px] md:w-80 rounded-2xl border border-fuchsia-400/30 bg-slate-900 p-3 shadow-2xl shadow-fuchsia-950/50">
                                            <p className="px-3 py-2 text-xs font-black uppercase tracking-widest text-fuchsia-300 border-b border-white/5 mb-1">Hazır mesajlar</p>
                                            {quickReplies.length > 0 ? quickReplies.map((qr) => (
                                                <button key={qr.id} type="button" onClick={() => { setShowQuickMessages(false); sendQuickMessage(qr.content); }} className="block w-full rounded-xl px-4 py-3 text-left text-sm font-medium text-slate-200 transition hover:bg-fuchsia-500/20 hover:text-white">
                                                    {qr.content}
                                                </button>
                                            )) : (
                                                <p className="px-3 py-2 text-xs text-slate-400">Henüz hazır mesaj yok.</p>
                                            )}

                                            {['admin', 'super_admin', 'moderator'].includes(user?.role) && (
                                                <div className="border-t border-white/10 mt-1 pt-1">
                                                    <Link to="/quick-replies" onClick={() => setShowQuickMessages(false)} className="block w-full rounded-xl px-4 py-3 text-center text-sm font-bold text-fuchsia-400 transition hover:bg-fuchsia-500/10">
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
                                        className="p-3 md:p-4 rounded-xl md:rounded-2xl border border-indigo-400/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/30 active:scale-95 transition disabled:opacity-50 flex items-center justify-center shadow-lg shadow-indigo-500/10"
                                    >
                                        <svg className="w-5 h-5 md:w-6 md:h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                                        </svg>
                                    </button>
                                    {showVoiceMessages && (
                                        <div className="absolute bottom-[calc(100%+12px)] -left-10 md:left-0 z-30 w-[calc(100vw-24px)] max-w-[336px] md:w-80 rounded-2xl border border-indigo-400/30 bg-slate-900 p-3 shadow-2xl shadow-indigo-950/50">
                                            <p className="px-3 py-2 text-xs font-black uppercase tracking-widest text-indigo-300 border-b border-white/5 mb-1">Sesli mesajlar</p>
                                            {voiceMessages.length > 0 ? voiceMessages.map((vm) => (
                                                <div key={vm.id} className="flex flex-col gap-2 rounded-xl p-3 border border-white/5 mb-2 hover:bg-indigo-500/10 transition">
                                                    <p className="text-sm font-medium text-slate-200">{vm.title}</p>
                                                    <div className="flex items-center gap-3">
                                                        <audio id={`voice-audio-${vm.id}`} src={vm.audio_url} controls className="h-8 max-w-[180px]" />
                                                        <button
                                                            onClick={() => {
                                                                const audioEl = document.getElementById(`voice-audio-${vm.id}`);
                                                                const sec = audioEl ? audioEl.duration : 0;
                                                                sendVoiceMessage(vm.audio_url, sec);
                                                            }}
                                                            className="flex-1 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white py-1.5 text-xs font-bold transition"
                                                        >
                                                            Gönder
                                                        </button>
                                                    </div>
                                                </div>
                                            )) : (
                                                <p className="px-3 py-2 text-xs text-slate-400">Henüz sesli mesaj yok.</p>
                                            )}

                                            {['admin', 'super_admin', 'moderator'].includes(user?.role) && (
                                                <div className="border-t border-white/10 mt-1 pt-1">
                                                    <Link to="/voice-messages" onClick={() => setShowVoiceMessages(false)} className="block w-full rounded-xl px-4 py-3 text-center text-sm font-bold text-indigo-400 transition hover:bg-indigo-500/10">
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
                                        className={`p-3 md:p-4 rounded-xl md:rounded-2xl border transition-all active:scale-95 flex items-center justify-center shadow-md ${showAttachmentMenu ? 'bg-slate-700 text-white border-slate-600' : 'bg-slate-800/50 border-white/10 text-slate-300 hover:text-white hover:bg-white/10'} ${uploading ? 'animate-pulse opacity-50' : ''}`}
                                    >
                                        <svg className={`w-5 h-5 md:w-6 md:h-6 transition-transform ${showAttachmentMenu ? 'rotate-45' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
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
                                        <div className="absolute bottom-[calc(100%+12px)] -left-20 md:left-0 z-30 w-[calc(100vw-32px)] max-w-[300px] md:w-72 rounded-2xl border border-white/10 bg-slate-900 p-2 shadow-2xl flex flex-col gap-1">
                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); sendLocationMessage(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-4 py-3 text-left text-sm font-medium text-slate-200 transition hover:bg-slate-800"
                                            >
                                                <svg className="w-5 h-5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                                                </svg>
                                                Konum Gönder
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); sendVoiceCallMessage(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-4 py-3 text-left text-sm font-medium text-slate-200 transition hover:bg-emerald-500/10 hover:text-emerald-400"
                                            >
                                                <svg className="w-5 h-5 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                                                </svg>
                                                Sesli Arama
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); sendVideoCallMessage(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-4 py-3 text-left text-sm font-medium text-slate-200 transition hover:bg-indigo-500/10 hover:text-indigo-400"
                                            >
                                                <svg className="w-5 h-5 text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                                </svg>
                                                Görüntülü Arama
                                            </button>

                                            <div className="h-px bg-white/10 my-1"></div>

                                            <button
                                                type="button"
                                                onClick={() => { setShowAttachmentMenu(false); fileInputRef.current?.click(); }}
                                                className="flex items-center gap-3 w-full rounded-xl px-4 py-2.5 text-left text-sm font-medium text-slate-200 transition hover:bg-slate-800"
                                            >
                                                <svg className="w-5 h-5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                                </svg>
                                                {isLockedImage ? '🔒 Kilitli Medya Seç & Gönder' : 'Medya Seç & Gönder'}
                                            </button>

                                            <button
                                                type="button"
                                                onClick={openPresetMediaModal}
                                                className="flex items-center gap-3 w-full rounded-xl px-4 py-2.5 text-left text-sm font-bold text-pink-300 transition hover:bg-pink-500/15"
                                            >
                                                <span className="text-base leading-none">🖼️</span>
                                                <span>Hazır Medya Seç (Havuz)</span>
                                            </button>

                                            <div className="p-2.5 rounded-xl bg-slate-950/80 border border-white/5 space-y-2 mt-0.5">
                                                <label className="flex items-center justify-between cursor-pointer select-none">
                                                    <div className="flex items-center gap-2.5">
                                                        <input
                                                            type="checkbox"
                                                            checked={isLockedImage}
                                                            onChange={(e) => setIsLockedImage(e.target.checked)}
                                                            className="w-4 h-4 rounded bg-slate-900 border-white/30 text-amber-500 focus:ring-amber-500/50 cursor-pointer"
                                                        />
                                                        <span className={`text-xs font-bold ${isLockedImage ? 'text-amber-400' : 'text-slate-300'}`}>
                                                            🔒 Medyayı Ücretli Yap
                                                        </span>
                                                    </div>
                                                    {isLockedImage && (
                                                        <span className="text-[10px] font-black text-amber-400 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30">
                                                            {lockedImageCost} Coin
                                                        </span>
                                                    )}
                                                </label>

                                                {isLockedImage && (
                                                    <div className="pt-2 border-t border-white/5 space-y-1.5">
                                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Coin Seçimi:</span>
                                                        <div className="grid grid-cols-3 gap-1.5">
                                                            {[100, 200, 500, 1000, 2000, 5000].map((cost) => (
                                                                <button
                                                                    key={cost}
                                                                    type="button"
                                                                    onClick={() => setLockedImageCost(cost)}
                                                                    className={`py-1.5 px-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                                                                        lockedImageCost === cost
                                                                            ? 'bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 shadow-md shadow-amber-500/30 font-black scale-105'
                                                                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white border border-white/10'
                                                                    }`}
                                                                >
                                                                    {cost} 🪙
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
                                    className="min-w-0 flex-1 bg-slate-800/70 border border-white/15 rounded-xl md:rounded-2xl px-4 py-3 md:px-6 md:py-4 text-sm md:text-base text-white placeholder:text-slate-400 focus:outline-none focus:border-fuchsia-500 focus:ring-2 focus:ring-fuchsia-500/20 transition-all font-medium disabled:opacity-50 shadow-inner"
                                />

                                {/* Buttons */}
                                <div className="w-full md:w-auto flex items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => sendTextMessage(input, false)}
                                        disabled={uploading || !input.trim()}
                                        className="flex-1 md:flex-none bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 md:px-5 py-3 md:py-4 rounded-xl md:rounded-2xl font-bold text-xs uppercase tracking-wider transition-all border border-white/10 active:scale-95 disabled:opacity-50 cursor-pointer"
                                        title="Sadece Gönder (Enter)"
                                    >
                                        Gönder
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => sendTextMessage(input, true)}
                                        disabled={uploading || !input.trim()}
                                        className="flex-[1.5] md:flex-none justify-center bg-gradient-to-r from-fuchsia-600 to-purple-600 hover:from-fuchsia-500 hover:to-purple-500 text-white px-4 md:px-6 py-3 md:py-4 rounded-xl md:rounded-2xl font-black text-xs uppercase tracking-wider transition-all shadow-xl shadow-fuchsia-600/30 active:scale-95 disabled:opacity-50 flex items-center gap-2 shrink-0 cursor-pointer"
                                        title="Gönder & Sonraki Mesaja Geç (Shift + Enter)"
                                    >
                                        <span>Gönder & Sonraki</span>
                                        <span>➔</span>
                                    </button>
                                </div>
                            </div>

                            {/* Informative Note Below Input */}
                            <div className="flex items-center justify-end md:justify-between text-[11px] text-slate-400 font-medium px-1 md:px-2 pt-0.5 opacity-80">
                                <div className="hidden md:flex items-center gap-3">
                                    <span className="flex items-center gap-1.5 bg-slate-800/80 px-2.5 py-1 rounded-lg border border-white/5 text-slate-300">
                                        <span className="text-fuchsia-400 font-bold">⚡ Shift + Enter:</span> Gönder & Sonraki Mesaja Geç
                                    </span>
                                    <span className="flex items-center gap-1.5 bg-slate-800/80 px-2.5 py-1 rounded-lg border border-white/5 text-slate-400">
                                        <span className="font-bold text-slate-300">↵ Enter:</span> Sadece Gönder
                                    </span>
                                </div>
                                <span className={`text-[10px] font-bold ${input.trim().length > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                                    {input.trim().length} karakter
                                </span>
                            </div>
                        </form>
                    </>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center text-slate-500 gap-4">
                        <div className="w-20 h-20 rounded-full bg-slate-900 flex items-center justify-center">
                            <svg className="w-10 h-10 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                            </svg>
                        </div>
                        <p className="font-black uppercase tracking-widest text-xs">Sohbet seçilmedi</p>
                    </div>
                )}
            </div>

            {/* Right Sidebar - User & Operator Details */}
            {selectedChat && (
                <div className={`${isPhone ? (showMobileDetails ? 'flex fixed inset-0 z-40 w-full' : 'hidden') : `${showMobileDetails ? 'flex fixed inset-0 z-40 w-full' : 'hidden'} md:static md:z-auto md:flex md:w-[410px]`} border-l border-white/10 bg-slate-950/95 md:bg-slate-900/90 backdrop-blur-xl flex-col shrink-0 h-full overflow-hidden shadow-2xl`}>
                    {/* Mobile Details Back Bar */}
                    <div className={`${isPhone ? 'flex' : 'flex md:hidden'} items-center justify-between px-4 py-3 border-b border-white/10 bg-slate-950 shrink-0`}>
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

                    {/* Scrollable Content Container (Both User and Operator visible directly) */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-6 scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-transparent">

                        {/* ================= SECTION 1: KARŞI TARAF (MÜŞTERİ) ================= */}
                        <div className="space-y-4">
                            <div className="flex items-center justify-between border-b border-white/10 pb-2 gap-2">
                                <h5 className="text-xs font-black uppercase tracking-wider text-purple-400 flex items-center gap-2">
                                    <span>👤</span>
                                    <span>Karşı Taraf </span>
                                </h5>
                                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                    {selectedChat.user_is_premium ? (
                                        <span className="text-[10px] font-black text-pink-200 bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 px-2 py-0.5 rounded-full shrink-0">
                                            👑 PREMIUM
                                        </span>
                                    ) : (
                                        <span className="text-[10px] font-bold text-slate-400 bg-slate-800/80 border border-white/10 px-2 py-0.5 rounded-full shrink-0">
                                            Premium Yok
                                        </span>
                                    )}
                                    {selectedChat.vip_level > 0 && (
                                        <span className="text-[10px] font-black text-amber-300 bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 rounded-full shrink-0">
                                            💎 VIP Lv.{selectedChat.vip_level}
                                        </span>
                                    )}
                                    {!selectedChat.user_has_real_payment && (
                                        Number(selectedChat.user_ai_messages_count || 0) < 5 ? (
                                            <span className="text-[10px] font-black text-cyan-300 bg-cyan-500/15 border border-cyan-500/35 px-2 py-0.5 rounded-full shrink-0">
                                                🤖 AI Cevaplıyor ({Number(selectedChat.user_ai_messages_count || 0)}/5)
                                            </span>
                                        ) : (
                                            <span className="text-[10px] font-black text-amber-300 bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 rounded-full shrink-0">
                                                🤖 AI Bitti (5/5)
                                            </span>
                                        )
                                    )}
                                </div>
                            </div>

                            {/* User Hero Card */}
                            <div className="relative p-4 bg-gradient-to-br from-slate-950 via-slate-900 to-purple-950/40 border border-purple-500/20 rounded-2xl shadow-xl overflow-hidden group">
                                <div className="absolute top-0 right-0 w-28 h-28 bg-purple-500/10 rounded-full blur-2xl pointer-events-none"></div>

                                <div className="flex items-center gap-3.5 relative z-10">
                                    <div className="relative shrink-0">
                                        <div className="w-14 h-14 rounded-2xl overflow-hidden border-2 border-purple-500/40 shadow-xl bg-slate-800">
                                            {selectedChat.user_avatar ? (
                                                <img
                                                    src={selectedChat.user_avatar}
                                                    alt={selectedChat.user_name}
                                                    className="w-full h-full object-cover"
                                                    onError={(e) => {
                                                        e.target.style.display = 'none';
                                                        e.target.nextSibling.style.display = 'flex';
                                                    }}
                                                />
                                            ) : null}
                                            <div
                                                className="w-full h-full bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center"
                                                style={{ display: selectedChat.user_avatar ? 'none' : 'flex' }}
                                            >
                                                <span className="text-white font-black text-xl">
                                                    {selectedChat.user_name?.charAt(0)?.toUpperCase() || '?'}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-green-500 rounded-full border-2 border-slate-900 shadow"></div>
                                    </div>

                                    <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <h3 className="text-base font-black text-white truncate uppercase tracking-tight">
                                                {selectedChat.user_name}
                                            </h3>
                                            {selectedChat.user_is_premium && (
                                                <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-pink-600/40 to-purple-600/40 border border-pink-400/50 text-pink-200 text-[9px] font-black tracking-wide shrink-0">
                                                    👑 PREMIUM
                                                </span>
                                            )}
                                        </div>
                                        {selectedChat.user_email && (
                                            <p className="text-xs font-medium text-purple-300/80 truncate normal-case tracking-normal">
                                                {selectedChat.user_email}
                                            </p>
                                        )}

                                        {/* Coin Balance Pill + Quick +/- */}
                                        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-amber-500/10 border border-amber-500/25 rounded-full">
                                                <span className="text-xs">🪙</span>
                                                <span className="text-amber-400 font-black text-xs">
                                                    {selectedChat.user_balance !== undefined && selectedChat.user_balance !== null
                                                        ? Number(selectedChat.user_balance).toLocaleString()
                                                        : '0'}
                                                </span>
                                                <span className="text-amber-500/80 text-[9px] font-bold uppercase">Coin</span>
                                            </div>
                                            {['admin', 'super_admin'].includes(user?.role) && (
                                                <div className="inline-flex items-center gap-1 bg-slate-950/70 border border-white/10 rounded-full px-1.5 py-0.5">
                                                    <button
                                                        type="button"
                                                        disabled={coinAdjustLoading}
                                                        onClick={() => handleAdjustUserCoins(-(Math.abs(parseInt(coinAdjustInput || '10', 10)) || 10))}
                                                        className="w-5 h-5 rounded-full bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 text-xs font-black flex items-center justify-center transition disabled:opacity-40"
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
                                                        className="w-12 bg-transparent text-center text-[11px] font-bold text-white outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                    />
                                                    <button
                                                        type="button"
                                                        disabled={coinAdjustLoading}
                                                        onClick={() => handleAdjustUserCoins(Math.abs(parseInt(coinAdjustInput || '10', 10)) || 10)}
                                                        className="w-5 h-5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 text-xs font-black flex items-center justify-center transition disabled:opacity-40"
                                                        title="Coin Artır"
                                                    >
                                                        +
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {/* Grid Details */}
                                <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-white/10">
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">📍 Şehir</p>
                                        <p className="text-xs font-black text-white mt-0.5 truncate">
                                            {selectedChat.user_city || selectedChat.city || 'Belirtilmedi'}
                                        </p>
                                    </div>
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">🎂 Yaş</p>
                                        <p className="text-xs font-black text-white mt-0.5 truncate">
                                            {selectedChat.age ? `${selectedChat.age} Yaş` : 'Belirtilmedi'}
                                        </p>
                                    </div>
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">💼 Meslek</p>
                                        <p className="text-xs font-black text-white mt-0.5 truncate">
                                            {selectedChat.job || 'Belirtilmedi'}
                                        </p>
                                    </div>
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">👤 Cinsiyet</p>
                                        <p className="text-xs font-black text-white mt-0.5 truncate">
                                            {formatGender(selectedChat.gender)}
                                        </p>
                                    </div>
                                </div>

                                {/* Bio */}
                                {selectedChat.user_bio && (
                                    <div className="mt-2.5 bg-purple-950/30 border border-purple-500/20 p-2.5 rounded-xl text-xs text-purple-200 italic leading-relaxed">
                                        "{selectedChat.user_bio}"
                                    </div>
                                )}

                                {/* Interests */}
                                {(selectedChat.user_interests || selectedChat.interests) && (
                                    <div className="mt-2.5">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase mb-1">🎯 İlgi Alanları</p>
                                        <div className="flex flex-wrap gap-1">
                                            {(selectedChat.user_interests || selectedChat.interests).toString().split(',').map((interest, idx) => (
                                                <span key={idx} className="bg-purple-500/15 border border-purple-500/30 text-purple-300 text-[10px] font-bold px-2 py-0.5 rounded-md">
                                                    {interest.trim()}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* User Notes Area */}
                            <div className="bg-slate-950/60 border border-white/10 p-3.5 rounded-2xl space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                                        <span>📝</span>
                                        <span>Kullanıcıya Özel Notlar</span>
                                    </label>
                                    {notesSavedStatus ? (
                                        <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded animate-pulse">
                                            {notesSavedStatus}
                                        </span>
                                    ) : (
                                        <span className="text-[10px] text-slate-500 font-bold">Enter: Kaydet • Shift+Enter: Alt Satır</span>
                                    )}
                                </div>
                                <textarea
                                    value={userNotes}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setUserNotes(val);
                                        if (selectedChat) {
                                            localStorage.setItem(`draft_user_notes_${selectedChat.id}`, val);
                                            setSelectedChat(prev => prev ? { ...prev, user_notes: val, notes: val } : prev);
                                            setChats(prev => prev.map(c => c.id === selectedChat.id ? { ...c, user_notes: val, notes: val } : c));
                                            if (saveUserNotesTimeoutRef.current) clearTimeout(saveUserNotesTimeoutRef.current);
                                            saveUserNotesTimeoutRef.current = setTimeout(() => {
                                                handleSaveNotes(selectedChat.id, val, 'user');
                                            }, 800);
                                        }
                                    }}
                                    onBlur={() => {
                                        if (selectedChat?.id) {
                                            if (saveUserNotesTimeoutRef.current) clearTimeout(saveUserNotesTimeoutRef.current);
                                            handleSaveNotes(selectedChat.id, userNotes, 'user');
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            if (saveUserNotesTimeoutRef.current) clearTimeout(saveUserNotesTimeoutRef.current);
                                            handleSaveNotes(selectedChat.id, userNotes, 'user');
                                        }
                                    }}
                                    placeholder="Örn: Bu kişi Ankara'da yaşıyor, yazılım mühendisi..."
                                    className="w-full h-56 min-h-[200px] bg-slate-900 border border-white/15 rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500/20 transition-all resize-y font-medium leading-relaxed"
                                />
                                <button
                                    onClick={() => {
                                        if (saveUserNotesTimeoutRef.current) clearTimeout(saveUserNotesTimeoutRef.current);
                                        handleSaveNotes(selectedChat.id, userNotes, 'user');
                                    }}
                                    disabled={savingNotes}
                                    className="w-full py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 active:scale-95 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                                >
                                    {savingNotes ? 'Kaydediliyor...' : '💾 Notu Kaydet (Enter)'}
                                </button>
                            </div>
                        </div>

                        {/* ================= SECTION 2: OPERATÖR PROFİLİ (KADIN/SAHTE) ================= */}
                        <div className="space-y-4 pt-2">
                            <div className="flex items-center justify-between border-b border-white/10 pb-2">
                                <h5 className="text-xs font-black uppercase tracking-wider text-fuchsia-400 flex items-center gap-2">
                                    <span>🎭</span>
                                    <span>Operatör Profili</span>
                                </h5>
                            </div>

                            {/* Operator Hero Card */}
                            <div className="relative p-4 bg-gradient-to-br from-slate-950 via-slate-900 to-fuchsia-950/40 border border-fuchsia-500/25 rounded-2xl shadow-xl overflow-hidden">
                                <div className="absolute top-0 right-0 w-28 h-28 bg-fuchsia-500/10 rounded-full blur-2xl pointer-events-none"></div>

                                <div className="flex items-center gap-3.5 relative z-10">
                                    <div className="relative shrink-0">
                                        <div className="w-14 h-14 rounded-2xl overflow-hidden border-2 border-fuchsia-500/50 shadow-xl shadow-fuchsia-500/20 bg-slate-800">
                                            {selectedChat.operator_avatar ? (
                                                <img
                                                    src={selectedChat.operator_avatar}
                                                    alt={selectedChat.operator_name}
                                                    className="w-full h-full object-cover"
                                                    onError={(e) => {
                                                        e.target.style.display = 'none';
                                                        e.target.nextSibling.style.display = 'flex';
                                                    }}
                                                />
                                            ) : null}
                                            <div
                                                className="w-full h-full bg-gradient-to-br from-fuchsia-600 to-pink-600 flex items-center justify-center"
                                                style={{ display: selectedChat.operator_avatar ? 'none' : 'flex' }}
                                            >
                                                <span className="text-white font-black text-xl">
                                                    {selectedChat.operator_name?.charAt(0)?.toUpperCase() || 'O'}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-fuchsia-500 rounded-full border-2 border-slate-900 shadow"></div>
                                    </div>

                                    <div className="min-w-0 flex-1 space-y-1">
                                        <h3 className="text-base font-black text-white truncate uppercase tracking-tight">
                                            {selectedChat.operator_name}
                                        </h3>

                                    </div>
                                </div>

                                {/* Grid Details */}
                                <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-white/10">
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">📍 Şehir</p>
                                        <p className="text-xs font-black text-fuchsia-300 mt-0.5 truncate">
                                            {selectedChat.operator_city || 'İstanbul'}
                                        </p>
                                    </div>
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">🎂 Yaş</p>
                                        <p className="text-xs font-black text-fuchsia-300 mt-0.5 truncate">
                                            {selectedChat.operator_age ? `${selectedChat.operator_age} Yaş` : '24 Yaş'}
                                        </p>
                                    </div>
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">💼 Meslek / Rol</p>
                                        <p className="text-xs font-black text-fuchsia-300 mt-0.5 truncate">
                                            {selectedChat.operator_job || 'Mimar / Tasarımcı'}
                                        </p>
                                    </div>
                                    <div className="bg-slate-900/80 border border-white/5 p-2 rounded-xl">
                                        <p className="text-[9px] font-bold text-slate-400 uppercase">👤 Cinsiyet</p>
                                        <p className="text-xs font-black text-fuchsia-300 mt-0.5 truncate">
                                            {formatGender(selectedChat.operator_gender || 'kadin')}
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Operator Notes Area */}
                            <div className="bg-slate-950/60 border border-fuchsia-500/25 p-3.5 rounded-2xl space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-black uppercase tracking-wider text-fuchsia-300 flex items-center gap-1.5">
                                        <span>📝</span>
                                        <span>Operatöre Özel Notlar</span>
                                    </label>
                                    {operatorNotesSavedStatus ? (
                                        <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded animate-pulse">
                                            {operatorNotesSavedStatus}
                                        </span>
                                    ) : (
                                        <span className="text-[10px] text-slate-500 font-bold">Enter: Kaydet • Shift+Enter: Alt Satır</span>
                                    )}
                                </div>
                                <textarea
                                    value={operatorNotes}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setOperatorNotes(val);
                                        if (selectedChat) {
                                            localStorage.setItem(`draft_op_notes_${selectedChat.id}`, val);
                                            setSelectedChat(prev => prev ? { ...prev, operator_notes: val } : prev);
                                            setChats(prev => prev.map(c => c.id === selectedChat.id ? { ...c, operator_notes: val } : c));
                                            if (saveOpNotesTimeoutRef.current) clearTimeout(saveOpNotesTimeoutRef.current);
                                            saveOpNotesTimeoutRef.current = setTimeout(() => {
                                                handleSaveNotes(selectedChat.id, val, 'operator');
                                            }, 800);
                                        }
                                    }}
                                    onBlur={() => {
                                        if (selectedChat?.id) {
                                            if (saveOpNotesTimeoutRef.current) clearTimeout(saveOpNotesTimeoutRef.current);
                                            handleSaveNotes(selectedChat.id, operatorNotes, 'operator');
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            if (saveOpNotesTimeoutRef.current) clearTimeout(saveOpNotesTimeoutRef.current);
                                            handleSaveNotes(selectedChat.id, operatorNotes, 'operator');
                                        }
                                    }}
                                    placeholder="Örn: Bu operatör/kadın profili hakkında özel notlar, hikayesi, konuşma tarzı..."
                                    className="w-full h-56 min-h-[200px] bg-slate-900 border border-white/15 rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-500 focus:ring-1 focus:ring-fuchsia-500/20 transition-all resize-y font-medium leading-relaxed"
                                />
                                <button
                                    onClick={() => {
                                        if (saveOpNotesTimeoutRef.current) clearTimeout(saveOpNotesTimeoutRef.current);
                                        handleSaveNotes(selectedChat.id, operatorNotes, 'operator');
                                    }}
                                    disabled={savingOperatorNotes}
                                    className="w-full py-2.5 bg-gradient-to-r from-fuchsia-600 to-pink-600 hover:from-fuchsia-500 hover:to-pink-500 active:scale-95 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-fuchsia-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                                >
                                    {savingOperatorNotes ? 'Kaydediliyor...' : '💾 Operatör Notunu Kaydet (Enter)'}
                                </button>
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
                        return [chat, ...filtered];
                    });
                    setSidebarTab('chats');
                    fetchMessages(chat);
                }}
            />
        </div>
    );
};

export default Chats;
