import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import io from 'socket.io-client';
import { Crown, Search, Zap, MessageCircle, Bell, BellOff, Coins, RefreshCw, X, CheckCircle2, Clock, ArrowDownUp } from 'lucide-react';

const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

const NUDGE_TEMPLATES = [
    { label: 'Özledim', text: 'Seni çok özledim, neden buralara uğramıyorsun? 🥺' },
    { label: 'Yazışalım', text: 'Bugün aklıma geldin, müsait olduğunda yazışalım mı? ✨' },
    { label: 'Sürpriz', text: 'Sana küçük bir sürpriz bıraktım, gelince görürsün 🎁' },
    { label: 'Bekliyorum', text: 'Kaç gündür yoksun, seni burada bekleyen biri var 💫' },
];

const BONUS_PRESETS = [0, 25, 50, 100, 250];

const FILTERS = [
    { key: 'all', label: 'Tümü' },
    { key: 'inactive_3d', label: '3+ Gün Yok' },
    { key: 'inactive_7d', label: '7+ Gün Yok' },
    { key: 'never_nudged', label: 'Dürtülmedi' },
];

const SORTS = [
    { key: 'spent', label: 'En Çok Harcayan' },
    { key: 'recent', label: 'Son Alımlar' },
];

const formatCurrencyTL = (amount) => {
    const num = Number(amount || 0);
    return `₺${num.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
};

const formatRelativeTime = (dateStr) => {
    if (!dateStr) return 'Bilinmiyor';
    const ts = new Date(dateStr).getTime();
    if (Number.isNaN(ts)) return 'Bilinmiyor';
    const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (diffMin < 1) return 'Az önce';
    if (diffMin < 60) return `${diffMin} dk önce`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours} sa önce`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays} gün önce`;
};

const getActivityBadge = (daysInactive) => {
    if (daysInactive <= 0) {
        return { text: 'Bugün aktif', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    }
    if (daysInactive < 3) {
        return { text: `${daysInactive} gün önce`, cls: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25' };
    }
    if (daysInactive < 7) {
        return { text: `${daysInactive} gün yok`, cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    }
    return { text: `${daysInactive} gün yok`, cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
};

const TopBuyersPanel = ({ token, isActive, onOpenChat }) => {
    const [buyers, setBuyers] = useState([]);
    const [operators, setOperators] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('all');
    const [sort, setSort] = useState('spent');
    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const hasOperatorsRef = useRef(false);

    // Nudge Modal state
    const [nudgeTarget, setNudgeTarget] = useState(null);
    const [selectedOperatorId, setSelectedOperatorId] = useState('');
    const [nudgeMessage, setNudgeMessage] = useState(NUDGE_TEMPLATES[0].text);
    const [bonusCoins, setBonusCoins] = useState(0);
    const [sendMessage, setSendMessage] = useState(true);
    const [sendPush, setSendPush] = useState(true);
    const [pushTitle, setPushTitle] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [nudgeFeedback, setNudgeFeedback] = useState(null);

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(search), 300);
        return () => clearTimeout(timer);
    }, [search]);

    const fetchTopBuyers = useCallback(async (offsetVal = 0, append = false, silent = false) => {
        if (!token) return;
        if (append) setLoadingMore(true);
        else if (!silent) setLoading(true);
        if (!silent) setError('');

        try {
            const res = await axios.get('/api/chats/top-buyers', {
                params: {
                    filter,
                    sort,
                    search: debouncedSearch,
                    limit: 100,
                    offset: offsetVal,
                    includeOperators: hasOperatorsRef.current ? '0' : '1',
                },
                headers: { Authorization: `Bearer ${token}` },
            });

            const rows = res.data?.buyers || [];
            setTotal(res.data?.total || 0);
            if (Array.isArray(res.data?.operators)) {
                setOperators(res.data.operators);
                hasOperatorsRef.current = res.data.operators.length > 0;
            }
            if (append) {
                setBuyers((prev) => {
                    const seen = new Set(prev.map((b) => String(b.id)));
                    return [...prev, ...rows.filter((b) => !seen.has(String(b.id)))];
                });
            } else {
                setBuyers(rows);
            }
        } catch (err) {
            if (!silent) {
                setError(err.response?.data?.error || 'Alıcılar yüklenemedi.');
            }
        } finally {
            setLoading(false);
            setLoadingMore(false);
        }
    }, [token, filter, sort, debouncedSearch]);

    useEffect(() => {
        if (isActive) {
            fetchTopBuyers(0, false);
        }
    }, [isActive, filter, sort, debouncedSearch, fetchTopBuyers]);

    // Real-time refresh when new purchases arrive
    useEffect(() => {
        if (!isActive || !token) return;
        const socket = io(SOCKET_URL, {
            transports: ['websocket', 'polling'],
            auth: { token },
        });
        const handlePaymentEvent = () => {
            fetchTopBuyers(0, false, true);
        };
        socket.on('new_payment', handlePaymentEvent);
        socket.on('admin_payment_update', handlePaymentEvent);
        return () => {
            socket.off('new_payment', handlePaymentEvent);
            socket.off('admin_payment_update', handlePaymentEvent);
            socket.disconnect();
        };
    }, [isActive, token, fetchTopBuyers]);

    const openNudgeModal = (buyer) => {
        setNudgeTarget(buyer);
        const defaultOp = buyer.last_operator_id
            ? String(buyer.last_operator_id)
            : (operators[0]?.id ? String(operators[0].id) : '');
        setSelectedOperatorId(defaultOp);
        setNudgeMessage(NUDGE_TEMPLATES[0].text);
        setBonusCoins(buyer.days_inactive >= 7 ? 50 : 0);
        setSendMessage(true);
        setSendPush(Boolean(buyer.has_push_token));
        setPushTitle('');
        setNudgeFeedback(null);
    };

    const closeNudgeModal = () => {
        if (submitting) return;
        setNudgeTarget(null);
        setNudgeFeedback(null);
    };

    const handleNudgeSubmit = async (e) => {
        e.preventDefault();
        if (!nudgeTarget || submitting) return;

        setSubmitting(true);
        setNudgeFeedback(null);

        try {
            const res = await axios.post(
                `/api/chats/top-buyers/${nudgeTarget.id}/nudge`,
                {
                    operatorId: selectedOperatorId || undefined,
                    message: nudgeMessage,
                    bonusCoins: Number(bonusCoins) || 0,
                    pushTitle: pushTitle.trim() || undefined,
                    sendMessage,
                    sendPush,
                },
                { headers: { Authorization: `Bearer ${token}` } }
            );

            const data = res.data;
            setBuyers((prev) =>
                prev.map((b) =>
                    String(b.id) === String(nudgeTarget.id)
                        ? {
                            ...b,
                            balance: data.newBalance ?? b.balance,
                            last_chat_id: data.chatId || b.last_chat_id,
                            last_operator_id: data.operatorId || b.last_operator_id,
                            last_operator_name: data.operatorName || b.last_operator_name,
                            last_nudge_at: data.nudge?.created_at || new Date().toISOString(),
                            last_nudge_message: data.nudge?.message_text || nudgeMessage,
                            last_nudge_bonus: data.bonusCoins || 0,
                            last_nudge_push_sent: data.pushSent,
                            nudge_count: (b.nudge_count || 0) + 1,
                            returned_after_nudge: false,
                        }
                        : b
                )
            );

            setNudgeTarget((prev) =>
                prev
                    ? {
                        ...prev,
                        balance: data.newBalance ?? prev.balance,
                        last_chat_id: data.chatId || prev.last_chat_id,
                    }
                    : prev
            );

            const parts = [];
            if (data.messageSent) parts.push(`${data.operatorName || 'Operatör'} adına mesaj gönderildi`);
            if (data.bonusCoins > 0) parts.push(`+${data.bonusCoins} Coin eklendi`);
            if (data.pushSent) parts.push('Push bildirimi iletildi');
            else if (sendPush) parts.push('Push iletilemedi (token yok/geçersiz)');

            setNudgeFeedback({
                type: 'success',
                text: parts.join(' • ') || 'Dürtme tamamlandı.',
                chatId: data.chatId,
            });
        } catch (err) {
            setNudgeFeedback({
                type: 'error',
                text: err.response?.data?.error || 'Dürtme gönderilemedi.',
            });
        } finally {
            setSubmitting(false);
        }
    };

    const selectedOpObj = operators.find((op) => String(op.id) === String(selectedOperatorId));

    return (
        <div className="flex-1 flex flex-col min-h-0">
            {/* Search & Filters */}
            <div className="p-3 border-b border-white/5 space-y-2.5 bg-slate-950/30 shrink-0">
                <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Alıcı ara (isim, kullanıcı adı, email)..."
                            className="w-full bg-slate-900/90 border border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400/60"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => fetchTopBuyers(0, false)}
                        disabled={loading}
                        title="Listeyi Yenile"
                        className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition disabled:opacity-50"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                    </button>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {FILTERS.map((f) => (
                        <button
                            key={f.key}
                            type="button"
                            onClick={() => setFilter(f.key)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap border transition ${
                                filter === f.key
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                    : 'bg-white/5 text-slate-400 border-white/5 hover:text-white hover:bg-white/10'
                            }`}
                        >
                            {f.label}
                        </button>
                    ))}
                    <span className="ml-auto text-[10px] font-bold text-slate-500 whitespace-nowrap pl-1">
                        {total} kişi
                    </span>
                </div>

                <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 mr-0.5">
                        <ArrowDownUp size={11} />
                        Sırala:
                    </span>
                    {SORTS.map((s) => (
                        <button
                            key={s.key}
                            type="button"
                            onClick={() => setSort(s.key)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black whitespace-nowrap border transition ${
                                sort === s.key
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : 'bg-white/5 text-slate-400 border-white/5 hover:text-white hover:bg-white/10'
                            }`}
                        >
                            {s.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Buyer List */}
            <div className="flex-1 overflow-y-auto divide-y divide-white/5">
                {error && (
                    <div className="m-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-bold">
                        {error}
                    </div>
                )}

                {loading && buyers.length === 0 ? (
                    <div className="p-8 text-center text-xs font-bold text-slate-500 animate-pulse uppercase tracking-widest">
                        En çok alım yapanlar yükleniyor...
                    </div>
                ) : buyers.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                        <Crown size={28} className="mx-auto text-slate-600" />
                        <p className="text-xs font-bold text-slate-400">Bu filtrede ödeme yapan kullanıcı bulunamadı.</p>
                    </div>
                ) : (
                    buyers.map((buyer, idx) => {
                        const activity = getActivityBadge(buyer.days_inactive);
                        const rankCls =
                            idx === 0
                                ? 'bg-amber-400 text-slate-950'
                                : idx === 1
                                ? 'bg-slate-300 text-slate-950'
                                : idx === 2
                                ? 'bg-orange-400 text-slate-950'
                                : 'bg-slate-800 text-slate-300 border border-white/10';

                        return (
                            <div
                                key={buyer.id}
                                className="p-3.5 hover:bg-white/[0.03] transition space-y-2.5"
                            >
                                <div className="flex items-start gap-3">
                                    <div className="relative shrink-0">
                                        <div className="w-12 h-12 rounded-2xl overflow-hidden border border-amber-500/30 bg-slate-800 flex items-center justify-center">
                                            {buyer.avatar_url ? (
                                                <img
                                                    src={buyer.avatar_url}
                                                    alt={buyer.display_name}
                                                    className="w-full h-full object-cover"
                                                />
                                            ) : (
                                                <span className="text-sm font-black text-amber-300">
                                                    {buyer.display_name?.charAt(0)?.toUpperCase() || '?'}
                                                </span>
                                            )}
                                        </div>
                                        <span className={`absolute -top-1.5 -left-1.5 text-[10px] font-black px-1.5 py-0.5 rounded-md shadow ${rankCls}`}>
                                            #{idx + 1}
                                        </span>
                                    </div>

                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between gap-2">
                                            <h4 className="text-sm font-black text-white truncate uppercase tracking-tight">
                                                {buyer.display_name}
                                            </h4>
                                            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-black shrink-0">
                                                {formatCurrencyTL(buyer.total_spent_amount)}
                                            </span>
                                        </div>

                                        <p className="text-[11px] text-slate-400 truncate">
                                            @{buyer.username || 'kullanici'} • {buyer.purchase_count} alım • 🪙 {Number(buyer.balance || 0).toLocaleString('tr-TR')}
                                        </p>
                                        {buyer.last_purchase_at && (
                                            <p className="text-[10px] text-emerald-300/80 mt-0.5 truncate">
                                                Son alım: {formatRelativeTime(buyer.last_purchase_at)}
                                                {buyer.last_package_name ? ` (${buyer.last_package_name})` : ''}
                                            </p>
                                        )}

                                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${activity.cls}`}>
                                                {activity.text}
                                            </span>
                                            {buyer.has_push_token ? (
                                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-sky-500/10 text-sky-300 border border-sky-500/25">
                                                    <Bell size={10} /> Push
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-500 border border-white/5">
                                                    <BellOff size={10} /> Push Yok
                                                </span>
                                            )}
                                            {buyer.returned_after_nudge && (
                                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                                    <CheckCircle2 size={10} /> Geri Döndü
                                                </span>
                                            )}
                                        </div>

                                        {buyer.last_nudge_at && (
                                            <p className="text-[10px] text-amber-300/80 mt-1.5 flex items-center gap-1 truncate">
                                                <Clock size={10} className="shrink-0" />
                                                <span>
                                                    Son dürtme: {formatRelativeTime(buyer.last_nudge_at)}
                                                    {buyer.last_nudge_bonus > 0 ? ` (+${buyer.last_nudge_bonus} 🪙)` : ''}
                                                </span>
                                            </p>
                                        )}
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    {buyer.last_chat_id && (
                                        <button
                                            type="button"
                                            onClick={() => onOpenChat(buyer.last_chat_id)}
                                            className="flex-1 py-1.5 px-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                                        >
                                            <MessageCircle size={13} />
                                            <span>Sohbete Git</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => openNudgeModal(buyer)}
                                        className="flex-1 py-1.5 px-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 shadow-lg shadow-amber-500/20 transition cursor-pointer"
                                    >
                                        <Zap size={13} />
                                        <span>Dürt</span>
                                    </button>
                                </div>
                            </div>
                        );
                    })
                )}

                {buyers.length < total && (
                    <div className="p-3 text-center">
                        <button
                            type="button"
                            onClick={() => fetchTopBuyers(buyers.length, true)}
                            disabled={loadingMore}
                            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300 disabled:opacity-50"
                        >
                            {loadingMore ? 'Yükleniyor...' : 'Daha Fazla Göster'}
                        </button>
                    </div>
                )}
            </div>

            {/* Nudge Modal */}
            {nudgeTarget && (
                <div
                    className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={closeNudgeModal}
                >
                    <div
                        className="w-full max-w-lg bg-slate-900 border border-white/15 rounded-2xl shadow-2xl overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="px-5 py-4 border-b border-white/10 bg-gradient-to-r from-amber-500/15 via-orange-500/10 to-transparent flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                    <Zap size={18} className="text-amber-400 shrink-0" />
                                    <h3 className="text-base font-black text-white truncate">
                                        Kullanıcıyı Dürt: {nudgeTarget.display_name}
                                    </h3>
                                </div>
                                <p className="text-xs text-slate-300 mt-0.5">
                                    Toplam Yatırım: <strong className="text-emerald-300">{formatCurrencyTL(nudgeTarget.total_spent_amount)}</strong>
                                    {' • '}Bakiye: <strong className="text-amber-300">🪙 {Number(nudgeTarget.balance || 0).toLocaleString('tr-TR')}</strong>
                                    {' • '}{nudgeTarget.days_inactive} gün önce aktifti
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={closeNudgeModal}
                                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleNudgeSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
                            {/* Operator Selector */}
                            <div>
                                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1.5">
                                    Gönderen Operatör / Profil
                                </label>
                                <select
                                    value={selectedOperatorId}
                                    onChange={(e) => setSelectedOperatorId(e.target.value)}
                                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2.5 text-xs font-bold text-white focus:outline-none focus:border-amber-400"
                                >
                                    {operators.length === 0 && (
                                        <option value="">Otomatik Aktif Operatör</option>
                                    )}
                                    {operators.map((op) => (
                                        <option key={op.id} value={String(op.id)}>
                                            {op.name}
                                            {nudgeTarget.last_operator_id && String(op.id) === String(nudgeTarget.last_operator_id)
                                                ? ' (Son konuştuğu profil)'
                                                : ''}
                                            {op.is_online ? ' • Çevrimiçi' : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Quick Templates */}
                            <div>
                                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1.5">
                                    Hazır Dürtme Şablonları
                                </label>
                                <div className="flex flex-wrap gap-1.5">
                                    {NUDGE_TEMPLATES.map((tpl) => (
                                        <button
                                            key={tpl.label}
                                            type="button"
                                            onClick={() => setNudgeMessage(tpl.text)}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                                nudgeMessage === tpl.text
                                                    ? 'bg-fuchsia-500/20 border-fuchsia-500/40 text-fuchsia-200'
                                                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                                            }`}
                                        >
                                            {tpl.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Message Input */}
                            <div>
                                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1.5">
                                    Dürtme Mesajı
                                </label>
                                <textarea
                                    rows={3}
                                    value={nudgeMessage}
                                    onChange={(e) => setNudgeMessage(e.target.value)}
                                    placeholder="Kullanıcıyı geri döndürecek sıcak mesajı yazın..."
                                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                                />
                            </div>

                            {/* Bonus Coin Section (Option B) */}
                            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                                        <Coins size={14} />
                                        Geri Dönüş Bonus Coin (Opsiyonel)
                                    </span>
                                    <span className="text-[11px] font-bold text-amber-200/80">
                                        {bonusCoins > 0 ? `+${bonusCoins} 🪙 tanımlanacak` : 'Bonus yok'}
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {BONUS_PRESETS.map((amt) => (
                                        <button
                                            key={amt}
                                            type="button"
                                            onClick={() => setBonusCoins(amt)}
                                            className={`px-2.5 py-1 rounded-lg text-xs font-black border transition cursor-pointer ${
                                                Number(bonusCoins) === amt
                                                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                                                    : 'bg-slate-900/80 text-slate-300 border-white/10 hover:bg-slate-800'
                                            }`}
                                        >
                                            {amt === 0 ? 'Yok' : `+${amt} 🪙`}
                                        </button>
                                    ))}
                                    <input
                                        type="number"
                                        min="0"
                                        max="10000"
                                        value={bonusCoins}
                                        onChange={(e) => setBonusCoins(Math.max(0, Math.min(10000, parseInt(e.target.value || '0', 10) || 0)))}
                                        className="w-24 ml-auto bg-slate-950 border border-white/15 rounded-lg px-2.5 py-1 text-xs font-bold text-white text-right focus:outline-none focus:border-amber-400"
                                    />
                                </div>
                            </div>

                            {/* Channels */}
                            <div className="space-y-2 p-3 rounded-xl bg-slate-950/70 border border-white/10">
                                <label className="flex items-center gap-2.5 text-xs font-bold text-slate-200 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={sendMessage}
                                        onChange={(e) => setSendMessage(e.target.checked)}
                                        className="w-4 h-4 rounded bg-slate-900 border-white/30 text-amber-500"
                                    />
                                    <span>💬 Sohbetten mesaj olarak gönder ({selectedOpObj?.name || 'Operatör'} adına)</span>
                                </label>

                                <label className="flex items-center gap-2.5 text-xs font-bold text-slate-200 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={sendPush}
                                        onChange={(e) => setSendPush(e.target.checked)}
                                        className="w-4 h-4 rounded bg-slate-900 border-white/30 text-amber-500"
                                    />
                                    <span>
                                        🔔 Anlık Push Bildirimi gönder
                                        {!nudgeTarget.has_push_token && (
                                            <span className="ml-1.5 text-[10px] text-rose-400 font-bold">(Push token yok)</span>
                                        )}
                                    </span>
                                </label>

                                {sendPush && (
                                    <input
                                        type="text"
                                        value={pushTitle}
                                        onChange={(e) => setPushTitle(e.target.value)}
                                        placeholder={`Push Başlığı (varsayılan: ${selectedOpObj?.name || 'Operatör adı'})`}
                                        className="w-full mt-1 bg-slate-900 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                                    />
                                )}
                            </div>

                            {nudgeFeedback && (
                                <div
                                    className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                                        nudgeFeedback.type === 'success'
                                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                                            : 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                                    }`}
                                >
                                    <span>{nudgeFeedback.text}</span>
                                    {nudgeFeedback.type === 'success' && nudgeFeedback.chatId && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const cid = nudgeFeedback.chatId;
                                                closeNudgeModal();
                                                onOpenChat(cid);
                                            }}
                                            className="px-2.5 py-1 rounded-lg bg-emerald-400 text-slate-950 font-black text-[11px] shrink-0"
                                        >
                                            Sohbeti Aç
                                        </button>
                                    )}
                                </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={closeNudgeModal}
                                    disabled={submitting}
                                    className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-bold"
                                >
                                    Kapat
                                </button>
                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-lg shadow-amber-500/25 disabled:opacity-50 cursor-pointer"
                                >
                                    <Zap size={14} />
                                    <span>{submitting ? 'Gönderiliyor...' : 'Dürt ve Gönder'}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TopBuyersPanel;

