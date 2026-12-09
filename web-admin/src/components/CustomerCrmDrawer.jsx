import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
    X, Crown, MessageSquare, Sparkles, Phone, Gift, Lock,
    ArrowUpRight, ArrowDownRight, FileText
} from 'lucide-react';
import HeartLoader from './HeartLoader';

const API_URL = '';

const SEGMENT_META = {
    vip: { label: 'VIP Balina', badge: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
    repeat: { label: 'Sadık Alıcı', badge: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
    first_time: { label: 'İlk Alım', badge: 'bg-rose-500/15 text-rose-300 border-rose-400/30' },
    churn_risk: { label: 'Kayıp Riski', badge: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    free_hooked: { label: 'Kancalı Ücretsiz', badge: 'bg-pink-500/15 text-pink-400 border-pink-500/30' },
    free: { label: 'Ücretsiz Üye', badge: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
};

const TX_TYPE_LABELS = {
    spend_message: 'Mesaj Harcaması',
    spend_media: 'Foto/Video Gönderimi',
    spend_audio: 'Sesli Mesaj',
    spend_gift: 'Hediye Gönderimi',
    spend_unlock: 'Kilitli İçerik Açma',
    spend_call: 'Sesli/Görüntülü Arama',
    spend_premium: 'VIP / Premium',
    purchase: 'Paket Satın Alma',
    admin_grant: 'Admin Coin Ekleme',
    admin_deduct: 'Admin Coin Düşme',
    referral_bonus: 'Referans Bonusu',
    welcome_bonus: 'Hoş Geldin Bonusu',
    vip_bonus: 'VIP Ödülü',
};

const formatMoney = (val) => `₺${parseFloat(val || 0).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const formatNum = (val) => parseInt(val || 0, 10).toLocaleString('tr-TR');
const formatDateTime = (d) => {
    if (!d) return '-';
    return new Date(d).toLocaleString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/**
 * Slide-over 360° CRM drawer rendered inline inside Chats without leaving the conversation page.
 */
export default function CustomerCrmDrawer({ userId, token, onClose }) {
    const [loading, setLoading] = useState(true);
    const [detailData, setDetailData] = useState(null);
    const [error, setError] = useState('');
    const [detailTab, setDetailTab] = useState('payments');
    const [noteText, setNoteText] = useState('');
    const [noteSaving, setNoteSaving] = useState(false);
    const [actionMessage, setActionMessage] = useState(null);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        setLoading(true);
        setError('');
        setActionMessage(null);
        setDetailTab('payments');

        axios
            .get(`${API_URL}/api/admin/crm/customers/${userId}`, {
                headers: { Authorization: `Bearer ${token}` },
            })
            .then((res) => {
                if (cancelled) return;
                setDetailData(res.data);
                setNoteText(res.data?.profile?.admin_notes || '');
            })
            .catch((err) => {
                if (cancelled) return;
                setError(err.response?.data?.error || 'CRM bilgileri yüklenemedi.');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [userId, token]);

    useEffect(() => {
        if (!userId) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [userId, onClose]);

    const handleSaveNote = async () => {
        if (!userId) return;
        setNoteSaving(true);
        setActionMessage(null);
        try {
            await axios.post(
                `${API_URL}/api/admin/crm/customers/${userId}/notes`,
                { notes: noteText },
                { headers: { Authorization: `Bearer ${token}` } }
            );
            setActionMessage({ type: 'success', text: 'CRM notu kaydedildi.' });
        } catch (err) {
            setActionMessage({ type: 'error', text: err.response?.data?.error || 'Not kaydedilemedi.' });
        } finally {
            setNoteSaving(false);
        }
    };

    if (!userId) return null;

    return (
        <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div
                className="w-full max-w-3xl bg-[#060813] border-l border-white/[0.08] h-full overflow-y-auto shadow-2xl flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                {loading ? (
                    <div className="flex-1 flex items-center justify-center p-12">
                        <HeartLoader size={52} label="CRM Yükleniyor..." />
                    </div>
                ) : error || !detailData ? (
                    <div className="p-6 space-y-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-base font-black text-white">Müşteri CRM</h3>
                            <button
                                type="button"
                                onClick={onClose}
                                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                            >
                                <X size={18} />
                            </button>
                        </div>
                        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold">
                            {error || 'Müşteri bulunamadı.'}
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="p-6 border-b border-white/[0.07] bg-[#090b16]/90 sticky top-0 z-10 backdrop-blur-xl">
                            <div className="flex items-start justify-between gap-4">
                                <div className="flex items-center gap-4">
                                    <img
                                        src={detailData.profile.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(detailData.profile.display_name || 'U')}&background=1e293b&color=fff`}
                                        alt=""
                                        className="w-14 h-14 rounded-2xl object-cover border border-rose-400/30"
                                    />
                                    <div>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <h3 className="text-lg font-black text-white">{detailData.profile.display_name}</h3>
                                            <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${(SEGMENT_META[detailData.profile.segment] || SEGMENT_META.free).badge}`}>
                                                {(SEGMENT_META[detailData.profile.segment] || SEGMENT_META.free).label}
                                            </span>
                                            {detailData.profile.vip_level > 0 && (
                                                <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center gap-1">
                                                    <Crown size={10} /> VIP {detailData.profile.vip_level}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-slate-400 mt-1">
                                            @{detailData.profile.username} • {detailData.profile.email || 'E-posta yok'} {detailData.profile.phone ? `• ${detailData.profile.phone}` : ''}
                                        </p>
                                        <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                                            ID: {detailData.profile.id} • Kayıt: {formatDateTime(detailData.profile.created_at)}
                                        </p>
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors cursor-pointer"
                                    title="Kapat (ESC)"
                                >
                                    <X size={20} />
                                </button>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 mt-4">
                                <div className="bg-[#060813] border border-white/[0.06] rounded-xl p-2.5">
                                    <span className="text-[9px] font-black uppercase text-slate-500 block">Toplam Ödeme</span>
                                    <span className="text-sm font-black text-emerald-400">{formatMoney(detailData.profile.real_spent_amount)}</span>
                                </div>
                                <div className="bg-[#060813] border border-white/[0.06] rounded-xl p-2.5">
                                    <span className="text-[9px] font-black uppercase text-slate-500 block">Alınan Paket</span>
                                    <span className="text-sm font-black text-white">{detailData.profile.purchase_count} Adet</span>
                                </div>
                                <div className="bg-[#060813] border border-white/[0.06] rounded-xl p-2.5">
                                    <span className="text-[9px] font-black uppercase text-slate-500 block">Verilen Coin</span>
                                    <span className="text-sm font-black text-amber-400">{formatNum(detailData.profile.total_coins_granted)}</span>
                                </div>
                                <div className="bg-[#060813] border border-white/[0.06] rounded-xl p-2.5">
                                    <span className="text-[9px] font-black uppercase text-slate-500 block">Harcanan Coin</span>
                                    <span className="text-sm font-black text-rose-300">{formatNum(detailData.profile.effective_spent_coins)}</span>
                                </div>
                                <div className="bg-[#060813] border border-white/[0.06] rounded-xl p-2.5">
                                    <span className="text-[9px] font-black uppercase text-slate-500 block">Güncel Bakiye</span>
                                    <span className="text-sm font-black text-white">{formatNum(detailData.profile.balance)}</span>
                                </div>
                            </div>

                            <div className="flex gap-2 mt-4 overflow-x-auto pb-1">
                                {[
                                    { id: 'payments', label: 'Paket & Ödemeler' },
                                    { id: 'coins', label: 'Coin & Harcama Analizi' },
                                    { id: 'operators', label: 'Sohbet & AI Kancası' },
                                    { id: 'notes', label: 'CRM Notları' },
                                ].map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setDetailTab(tab.id)}
                                        className={`px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                                            detailTab === tab.id
                                                ? 'bg-gradient-to-r from-rose-500 to-fuchsia-600 text-white'
                                                : 'bg-[#060813] text-slate-400 hover:text-white border border-white/[0.06]'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="p-6 space-y-6 flex-1">
                            {actionMessage && (
                                <div className={`p-3.5 rounded-xl border text-xs font-bold ${
                                    actionMessage.type === 'success'
                                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                        : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                                }`}>
                                    {actionMessage.text}
                                </div>
                            )}

                            {detailTab === 'payments' && (
                                <div className="space-y-6">
                                    <div>
                                        <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">
                                            Aldığı Paketlerin Özeti
                                        </h4>
                                        {detailData.package_summary.length === 0 ? (
                                            <div className="p-6 rounded-2xl bg-[#090b16] border border-white/[0.06] text-center text-xs text-slate-500">
                                                Bu kullanıcı henüz paket satın alımı yapmamış.
                                            </div>
                                        ) : (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                {detailData.package_summary.map((ps, i) => (
                                                    <div key={i} className="p-4 rounded-2xl bg-[#090b16] border border-white/[0.07] flex items-center justify-between">
                                                        <div>
                                                            <p className="text-sm font-black text-white">{ps.package_name}</p>
                                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                                {ps.count} kez alındı • +{formatNum(ps.total_coins)} Coin
                                                            </p>
                                                        </div>
                                                        <span className="text-base font-black text-emerald-400">
                                                            {formatMoney(ps.total_amount)}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">
                                            Tüm Ödeme Geçmişi ({detailData.payments.length})
                                        </h4>
                                        <div className="space-y-2.5">
                                            {detailData.payments.length === 0 ? (
                                                <div className="p-6 rounded-2xl bg-[#090b16] border border-white/[0.06] text-center text-xs text-slate-500">
                                                    Ödeme kaydı bulunmuyor.
                                                </div>
                                            ) : (
                                                detailData.payments.map((p) => (
                                                    <div key={p.id} className="p-4 rounded-2xl bg-[#090b16] border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                        <div>
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-xs font-black text-white">{p.package_name}</span>
                                                                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-black">
                                                                    +{formatNum(p.coins_given)} Coin
                                                                </span>
                                                                {p.payment_method && (
                                                                    <span className="px-2 py-0.5 rounded bg-white/5 text-slate-400 text-[10px] font-bold">
                                                                        {p.payment_method}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <p className="text-[10px] text-slate-500 font-mono mt-1">
                                                                {formatDateTime(p.created_at)} • TX: {p.transaction_id || '-'}
                                                            </p>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="text-sm font-black text-emerald-400 block">{formatMoney(p.amount)}</span>
                                                            <span className="text-[10px] uppercase font-bold text-slate-400">{p.status || 'completed'}</span>
                                                        </div>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {detailTab === 'coins' && (
                                <div className="space-y-6">
                                    <div>
                                        <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">
                                            Kullanım Aktivite Özeti & Coin Kırılımı
                                        </h4>
                                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                                            <div className="p-3 rounded-xl bg-[#090b16] border border-white/[0.06]">
                                                <MessageSquare size={14} className="text-rose-300 mb-1" />
                                                <span className="text-sm font-black text-white block">{detailData.activity_stats.text_sent}</span>
                                                <span className="text-[10px] text-slate-500">Yazılı Mesaj</span>
                                            </div>
                                            <div className="p-3 rounded-xl bg-[#090b16] border border-white/[0.06]">
                                                <Sparkles size={14} className="text-fuchsia-400 mb-1" />
                                                <span className="text-sm font-black text-white block">{detailData.activity_stats.media_sent}</span>
                                                <span className="text-[10px] text-slate-500">Foto/Video</span>
                                            </div>
                                            <div className="p-3 rounded-xl bg-[#090b16] border border-white/[0.06]">
                                                <Phone size={14} className="text-emerald-400 mb-1" />
                                                <span className="text-sm font-black text-white block">{detailData.activity_stats.audio_sent}</span>
                                                <span className="text-[10px] text-slate-500">Sesli Mesaj</span>
                                            </div>
                                            <div className="p-3 rounded-xl bg-[#090b16] border border-white/[0.06]">
                                                <Gift size={14} className="text-pink-400 mb-1" />
                                                <span className="text-sm font-black text-white block">{detailData.activity_stats.gifts_sent}</span>
                                                <span className="text-[10px] text-slate-500">Hediye</span>
                                            </div>
                                            <div className="p-3 rounded-xl bg-[#090b16] border border-white/[0.06]">
                                                <Lock size={14} className="text-amber-400 mb-1" />
                                                <span className="text-sm font-black text-white block">{detailData.activity_stats.media_unlocked}</span>
                                                <span className="text-[10px] text-slate-500">Kilitli Açma</span>
                                            </div>
                                        </div>

                                        {detailData.spending_breakdown.length > 0 && (
                                            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                                {detailData.spending_breakdown.map((sb) => (
                                                    <div key={sb.type} className="p-3 rounded-xl bg-[#090b16] border border-white/[0.06] flex items-center justify-between">
                                                        <div>
                                                            <span className="text-xs font-bold text-white block">{TX_TYPE_LABELS[sb.type] || sb.type}</span>
                                                            <span className="text-[10px] text-slate-500">{sb.count} işlem</span>
                                                        </div>
                                                        <span className="text-xs font-black text-rose-300">-{formatNum(sb.total_coins)} Coin</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">
                                            Coin Hareket Defteri (Son {detailData.transactions.length} Kayıt)
                                        </h4>
                                        <div className="space-y-2">
                                            {detailData.transactions.length === 0 ? (
                                                <div className="p-6 rounded-2xl bg-[#090b16] border border-white/[0.06] text-center text-xs text-slate-500">
                                                    Henüz coin hareketi loglanmamış.
                                                </div>
                                            ) : (
                                                detailData.transactions.map((tx) => {
                                                    const isPositive = tx.amount >= 0;
                                                    return (
                                                        <div key={tx.id} className="p-3.5 rounded-xl bg-[#090b16] border border-white/[0.06] flex items-center justify-between gap-3">
                                                            <div className="flex items-center gap-3">
                                                                <div className={`p-2 rounded-lg ${isPositive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}`}>
                                                                    {isPositive ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                                                                </div>
                                                                <div>
                                                                    <p className="text-xs font-bold text-white">{tx.description || TX_TYPE_LABELS[tx.type] || tx.type}</p>
                                                                    <p className="text-[10px] text-slate-500">
                                                                        {TX_TYPE_LABELS[tx.type] || tx.type} • {formatDateTime(tx.created_at)}
                                                                    </p>
                                                                </div>
                                                            </div>
                                                            <span className={`text-sm font-black whitespace-nowrap ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                                {isPositive ? '+' : ''}{formatNum(tx.amount)} Coin
                                                            </span>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {detailTab === 'operators' && (
                                <div className="space-y-6">
                                    <div className="p-4 rounded-2xl bg-[#090b16] border border-white/[0.07] flex flex-wrap items-center justify-between gap-4">
                                        <div>
                                            <h4 className="text-xs font-black uppercase tracking-widest text-slate-400">Yeni Üye AI & Kanca Durumu</h4>
                                            <p className="text-xs text-slate-300 mt-1">
                                                Kullanılan AI Mesajı: <span className="text-white font-black">{detailData.profile.ai_messages_count} / 5</span>
                                            </p>
                                        </div>
                                        <span className={`px-3 py-1.5 rounded-xl text-xs font-black ${
                                            detailData.profile.ai_hook_sent
                                                ? 'bg-rose-500/15 text-rose-300 border border-rose-400/30'
                                                : 'bg-white/5 text-slate-400'
                                        }`}>
                                            {detailData.profile.ai_hook_sent ? 'Numara Onay Kancası Gönderildi' : 'Kanca Henüz Gönderilmedi'}
                                        </span>
                                    </div>

                                    <div>
                                        <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">
                                            En Çok Etkileşime Girdiği Profiller ({detailData.top_operators.length})
                                        </h4>
                                        <div className="space-y-2.5">
                                            {detailData.top_operators.length === 0 ? (
                                                <div className="p-6 rounded-2xl bg-[#090b16] border border-white/[0.06] text-center text-xs text-slate-500">
                                                    Sohbet geçmişi bulunmuyor.
                                                </div>
                                            ) : (
                                                detailData.top_operators.map((op) => (
                                                    <div key={op.chat_id} className="p-3.5 rounded-2xl bg-[#090b16] border border-white/[0.06] flex items-center justify-between">
                                                        <div className="flex items-center gap-3">
                                                            <img
                                                                src={op.operator_avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(op.operator_name || 'O')}&background=1e293b&color=fff`}
                                                                alt=""
                                                                className="w-10 h-10 rounded-xl object-cover border border-white/10"
                                                            />
                                                            <div>
                                                                <p className="text-xs font-black text-white">{op.operator_name}</p>
                                                                <p className="text-[10px] text-slate-500">
                                                                    Son etkileşim: {formatDateTime(op.last_interaction_at)}
                                                                </p>
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="text-xs font-black text-rose-300 block">{op.user_messages_count} Müşteri Mesajı</span>
                                                            <span className="text-[10px] text-slate-400">{op.operator_messages_count} Profil Yanıtı</span>
                                                        </div>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {detailTab === 'notes' && (
                                <div className="p-5 rounded-2xl bg-[#090b16] border border-white/[0.07] space-y-3">
                                    <div className="flex items-center gap-2">
                                        <FileText size={16} className="text-rose-400" />
                                        <h4 className="text-xs font-black uppercase tracking-widest text-white">Yönetici CRM Notu</h4>
                                    </div>
                                    <textarea
                                        rows={5}
                                        value={noteText}
                                        onChange={(e) => setNoteText(e.target.value)}
                                        placeholder="Müşteri hakkında özel CRM notları..."
                                        className="w-full bg-[#060813] border border-white/10 rounded-xl p-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-rose-400/50"
                                    />
                                    <div className="flex justify-end">
                                        <button
                                            type="button"
                                            onClick={handleSaveNote}
                                            disabled={noteSaving}
                                            className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white text-xs font-black transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            {noteSaving ? 'Kaydediliyor...' : 'Notu Kaydet'}
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

