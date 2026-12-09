import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { X, Search, Send, UserCheck, MessageSquarePlus, Coins, MapPin, Loader2, ArrowRight } from 'lucide-react';

const USER_FILTERS = [
    { key: 'all', label: 'Tümü' },
    { key: 'online', label: 'Online' },
    { key: 'has_coins', label: 'Coinli' },
    { key: 'non_payer', label: 'Alım Yapmamış' },
];

export default function ComposeChatModal({ isOpen, onClose, token, initialUser = null, onSent }) {
    const [opSearch, setOpSearch] = useState('');
    const [operators, setOperators] = useState([]);
    const [opsLoading, setOpsLoading] = useState(false);
    const [selectedOperator, setSelectedOperator] = useState(null);

    const [userSearch, setUserSearch] = useState('');
    const [userFilter, setUserFilter] = useState('all');
    const [users, setUsers] = useState([]);
    const [usersLoading, setUsersLoading] = useState(false);
    const [selectedUser, setSelectedUser] = useState(null);

    const [messageText, setMessageText] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!isOpen) return;
        setError('');
        setMessageText('');
        setSelectedOperator(null);
        setSelectedUser(initialUser || null);
        setUserSearch('');
        setOpSearch('');
        setUserFilter('all');
    }, [isOpen, initialUser]);

    useEffect(() => {
        if (!isOpen || !token) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            setOpsLoading(true);
            try {
                const res = await axios.get('/api/chats/admin/compose/operators', {
                    params: { q: opSearch.trim() },
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (!cancelled) {
                    setOperators(res.data?.operators || []);
                }
            } catch (err) {
                if (!cancelled) setError(err.response?.data?.error || 'Operatörler yüklenemedi.');
            } finally {
                if (!cancelled) setOpsLoading(false);
            }
        }, 200);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [isOpen, token, opSearch]);

    useEffect(() => {
        if (!isOpen || !token) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            setUsersLoading(true);
            try {
                const res = await axios.get('/api/chats/admin/compose/users', {
                    params: { q: userSearch.trim(), filter: userFilter },
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (!cancelled) {
                    setUsers(res.data?.users || []);
                }
            } catch (err) {
                if (!cancelled) setError(err.response?.data?.error || 'Kullanıcılar yüklenemedi.');
            } finally {
                if (!cancelled) setUsersLoading(false);
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [isOpen, token, userSearch, userFilter]);

    if (!isOpen) return null;

    const handleSubmit = async (e) => {
        e?.preventDefault?.();
        if (!selectedOperator || !selectedUser || !messageText.trim() || sending) return;
        setSending(true);
        setError('');
        try {
            const res = await axios.post(
                '/api/chats/admin/compose/send',
                {
                    operatorId: selectedOperator.id,
                    userId: selectedUser.id,
                    content: messageText.trim(),
                },
                { headers: { Authorization: `Bearer ${token}` } }
            );
            if (res.data?.chat) {
                onSent?.(res.data.chat);
            }
            onClose();
        } catch (err) {
            setError(err.response?.data?.error || 'Mesaj gönderilemedi.');
        } finally {
            setSending(false);
        }
    };

    return (
        <div
            onClick={onClose}
            className="fixed inset-0 z-[130] bg-[#05060f]/85 backdrop-blur-md flex items-center justify-center p-3 md:p-6"
        >
            <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-5xl max-h-[92vh] bg-[#090b16] border border-white/[0.08] rounded-3xl shadow-2xl flex flex-col overflow-hidden"
            >
                {/* Header */}
                <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between gap-3 bg-[#060813]/90 shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-rose-950/40">
                            <MessageSquarePlus size={18} className="text-white" />
                        </div>
                        <div>
                            <h2 className="text-base font-black text-white tracking-tight">İstediğin Profilden Mesaj Gönder</h2>
                            <p className="text-[11px] text-slate-400">
                                Gönderen profili ve hedef kullanıcıyı seçin; mevcut sohbet varsa onun içine yazılır, yoksa yeni sohbet açılır.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition"
                    >
                        <X size={16} />
                    </button>
                </div>

                {error && (
                    <div className="mx-5 mt-3 px-4 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-bold shrink-0">
                        {error}
                    </div>
                )}

                {/* Dual Selector Body */}
                <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-white/10 overflow-hidden">
                    {/* Left: Operator Picker */}
                    <div className="flex flex-col min-h-[240px] max-h-[42vh] md:max-h-none overflow-hidden p-4 gap-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-black uppercase tracking-wider text-amber-300">
                                1. Gönderen Profil (Operatör)
                            </span>
                            {selectedOperator && (
                                <span className="text-[11px] font-bold text-emerald-300 flex items-center gap-1">
                                    <UserCheck size={13} /> {selectedOperator.display_name}
                                </span>
                            )}
                        </div>
                        <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                            <input
                                type="text"
                                value={opSearch}
                                onChange={(e) => setOpSearch(e.target.value)}
                                placeholder="Operatör adı, @kullanıcı veya şehir..."
                                className="w-full bg-slate-950 border border-white/10 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/50"
                            />
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                            {opsLoading && operators.length === 0 ? (
                                <div className="p-6 text-center text-xs text-slate-500">Yükleniyor...</div>
                            ) : operators.length === 0 ? (
                                <div className="p-6 text-center text-xs text-slate-500">Uygun operatör bulunamadı.</div>
                            ) : (
                                operators.map((op) => {
                                    const active = String(selectedOperator?.id) === String(op.id);
                                    return (
                                        <button
                                            key={op.id}
                                            type="button"
                                            onClick={() => setSelectedOperator(op)}
                                            className={`w-full p-2.5 rounded-2xl border text-left flex items-center gap-3 transition ${
                                                active
                                                    ? 'bg-amber-500/15 border-amber-400/50 shadow-lg shadow-amber-500/10'
                                                    : 'bg-slate-950/50 border-white/5 hover:bg-white/5'
                                            }`}
                                        >
                                            <div className="relative shrink-0">
                                                {op.avatar_url ? (
                                                    <img src={op.avatar_url} alt={op.display_name} className="w-10 h-10 rounded-xl object-cover" />
                                                ) : (
                                                    <div className="w-10 h-10 rounded-xl bg-amber-600/30 flex items-center justify-center text-amber-200 font-black text-sm">
                                                        {op.display_name?.charAt(0)?.toUpperCase() || 'O'}
                                                    </div>
                                                )}
                                                {op.is_online && (
                                                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-slate-900" />
                                                )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="text-xs font-black text-white truncate">{op.display_name}</div>
                                                <div className="text-[11px] text-slate-400 truncate">
                                                    @{op.username} {op.city ? `• ${op.city}` : ''}
                                                </div>
                                            </div>
                                            {active && (
                                                <span className="px-2 py-0.5 rounded-full bg-amber-500/25 text-amber-200 text-[10px] font-black">
                                                    Seçili
                                                </span>
                                            )}
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>

                    {/* Right: Customer Picker */}
                    <div className="flex flex-col min-h-[240px] max-h-[42vh] md:max-h-none overflow-hidden p-4 gap-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-black uppercase tracking-wider text-fuchsia-300">
                                2. Hedef Kullanıcı
                            </span>
                            {selectedUser && (
                                <span className="text-[11px] font-bold text-emerald-300 truncate max-w-[200px]">
                                    ✓ {selectedUser.display_name}
                                </span>
                            )}
                        </div>

                        <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                            <input
                                type="text"
                                value={userSearch}
                                onChange={(e) => setUserSearch(e.target.value)}
                                placeholder="İsim, @username, e-posta, şehir veya ID..."
                                className="w-full bg-slate-950 border border-white/10 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-fuchsia-500/50"
                            />
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                            {USER_FILTERS.map((f) => (
                                <button
                                    key={f.key}
                                    type="button"
                                    onClick={() => setUserFilter(f.key)}
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition ${
                                        userFilter === f.key
                                            ? 'bg-fuchsia-500/20 border-fuchsia-400/50 text-fuchsia-200'
                                            : 'bg-slate-950/70 border-white/10 text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {f.label}
                                </button>
                            ))}
                        </div>

                        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                            {selectedUser && !users.some((u) => String(u.id) === String(selectedUser.id)) && (
                                <div className="p-2.5 rounded-2xl border bg-fuchsia-500/15 border-fuchsia-400/50 flex items-center gap-3">
                                    {selectedUser.avatar_url ? (
                                        <img src={selectedUser.avatar_url} alt={selectedUser.display_name} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                                    ) : (
                                        <div className="w-10 h-10 rounded-xl bg-fuchsia-600/30 flex items-center justify-center text-fuchsia-200 font-black text-sm shrink-0">
                                            {selectedUser.display_name?.charAt(0)?.toUpperCase() || 'K'}
                                        </div>
                                    )}
                                    <div className="min-w-0 flex-1">
                                        <div className="text-xs font-black text-white truncate">{selectedUser.display_name}</div>
                                        <div className="text-[11px] text-slate-300 truncate">
                                            {selectedUser.email || `@${selectedUser.username}`}
                                        </div>
                                    </div>
                                    <span className="px-2 py-0.5 rounded-full bg-fuchsia-500/25 text-fuchsia-200 text-[10px] font-black shrink-0">
                                        Seçili
                                    </span>
                                </div>
                            )}

                            {usersLoading && users.length === 0 ? (
                                <div className="p-6 text-center text-xs text-slate-500">Yükleniyor...</div>
                            ) : users.length === 0 ? (
                                <div className="p-6 text-center text-xs text-slate-500">Eşleşen kullanıcı bulunamadı.</div>
                            ) : (
                                users.map((u) => {
                                    const active = String(selectedUser?.id) === String(u.id);
                                    return (
                                        <button
                                            key={u.id}
                                            type="button"
                                            onClick={() => setSelectedUser(u)}
                                            className={`w-full p-2.5 rounded-2xl border text-left flex items-center gap-3 transition ${
                                                active
                                                    ? 'bg-fuchsia-500/15 border-fuchsia-400/50 shadow-lg shadow-fuchsia-500/10'
                                                    : 'bg-slate-950/50 border-white/5 hover:bg-white/5'
                                            }`}
                                        >
                                            <div className="relative shrink-0">
                                                {u.avatar_url ? (
                                                    <img src={u.avatar_url} alt={u.display_name} className="w-10 h-10 rounded-xl object-cover" />
                                                ) : (
                                                    <div className="w-10 h-10 rounded-xl bg-fuchsia-600/30 flex items-center justify-center text-fuchsia-200 font-black text-sm">
                                                        {u.display_name?.charAt(0)?.toUpperCase() || 'K'}
                                                    </div>
                                                )}
                                                {u.is_online && (
                                                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-slate-900" />
                                                )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-xs font-black text-white truncate">{u.display_name}</span>
                                                    {!u.has_real_payment ? (
                                                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9px] font-bold shrink-0">
                                                            Alım Yok
                                                        </span>
                                                    ) : (
                                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-bold shrink-0">
                                                            Alıcı
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="text-[11px] text-slate-400 truncate flex items-center gap-2 mt-0.5">
                                                    <span>@{u.username || u.id}</span>
                                                    {u.city && (
                                                        <span className="inline-flex items-center gap-0.5 text-slate-300">
                                                            <MapPin size={10} /> {u.city}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[10px] font-black">
                                                    <Coins size={10} /> {u.balance || 0}
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>

                {/* Footer Message Composer */}
                <form onSubmit={handleSubmit} className="p-4 border-t border-white/10 bg-slate-950/75 space-y-3 shrink-0">
                    <div className="flex items-center gap-2 text-xs text-slate-300">
                        <span className="font-bold text-amber-300">
                            {selectedOperator ? selectedOperator.display_name : 'Operatör seçilmedi'}
                        </span>
                        <ArrowRight size={13} className="text-slate-500" />
                        <span className="font-bold text-fuchsia-300">
                            {selectedUser ? selectedUser.display_name : 'Kullanıcı seçilmedi'}
                        </span>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2.5">
                        <textarea
                            rows={2}
                            value={messageText}
                            onChange={(e) => setMessageText(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    handleSubmit();
                                }
                            }}
                            placeholder="Gönderilecek ilk mesajı yazın..."
                            className="flex-1 bg-[#060813] border border-white/[0.08] rounded-2xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-400/50 resize-none"
                        />
                        <button
                            type="submit"
                            disabled={!selectedOperator || !selectedUser || !messageText.trim() || sending}
                            className="px-5 py-3 rounded-2xl bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white font-black text-xs flex items-center justify-center gap-2 transition disabled:opacity-40 shrink-0"
                        >
                            {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                            Gönder ve Sohbeti Aç
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}

