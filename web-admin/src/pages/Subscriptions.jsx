import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Crown, Clock, RefreshCw, XCircle, AlertTriangle, Eye, DollarSign,
    CheckCircle2, Search, CalendarClock, ArrowRight
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { normalizeRole } from '../utils/mobile';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const fmtTl = (v) => `₺${Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const PLAN_LABELS = {
    '1_month': '1 Aylık',
    '3_months': '3 Aylık',
    '6_months': '6 Aylık',
    unspecified: 'Premium',
    other: 'Premium',
};

const CANCEL_REASON_LABELS = {
    UNSUBSCRIBE: 'Kullanıcı iptal etti',
    BILLING_ERROR: 'Ödeme / kart hatası',
    DEVELOPER_INITIATED: 'Geliştirici iptali',
    PRICE_INCREASE: 'Fiyat artışı',
    CUSTOMER_SUPPORT: 'Destek / iade',
    UNKNOWN: 'İptal edildi',
};

const EVENT_TYPE_META = {
    INITIAL_PURCHASE: { label: 'İlk Abonelik', cls: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/30' },
    RENEWAL: { label: 'Yenilendi', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30' },
    CANCELLATION: { label: 'İptal Etti', cls: 'bg-rose-500/20 text-rose-200 border-rose-400/30' },
    UNCANCELLATION: { label: 'İptali Geri Aldı', cls: 'bg-teal-500/20 text-teal-200 border-teal-400/30' },
    EXPIRATION: { label: 'Süresi Doldu', cls: 'bg-slate-500/20 text-slate-300 border-slate-400/30' },
    BILLING_ISSUE: { label: 'Ödeme Sorunu', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/30' },
    SUBSCRIPTION_PAUSED: { label: 'Duraklatıldı', cls: 'bg-orange-500/20 text-orange-200 border-orange-400/30' },
};

const maskName = (u) => {
    const raw = u?.display_name || u?.username || 'Üye';
    if (raw.length <= 3) return `${raw[0] || '*'}**`;
    return `${raw.slice(0, 2)}***${raw.slice(-1)}`;
};

export default function SubscriptionsPage() {
    const { token, user } = useAuth();
    const canViewUserDetail = ['admin', 'super_admin'].includes(normalizeRole(user?.role));
    const navigate = useNavigate();
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [excludeTest, setExcludeTest] = useState(true);
    const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'will_renew' | 'cancelled' | 'billing_issue' | 'next_7d'
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        fetchData();
    }, [excludeTest]);

    const fetchData = async () => {
        setLoading(true);
        try {
            const res = await fetch(`${API_URL}/admin/subscriptions/overview?excludeTest=${excludeTest ? '1' : '0'}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (res.ok) setData(await res.json());
        } catch (e) {
            console.error(e);
        }
        setLoading(false);
    };

    const active = data?.activeSummary || {};
    const renewal = data?.renewalSummary || {};
    const members = data?.activeMembers || [];
    const life = data?.lifecycle || {};
    const byProduct = data?.revenueByProduct || [];

    const filteredMembers = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return members.filter((m) => {
            if (statusFilter === 'will_renew' && m.renewal_status !== 'will_renew') return false;
            if (statusFilter === 'cancelled' && m.renewal_status !== 'cancelled') return false;
            if (statusFilter === 'billing_issue' && m.renewal_status !== 'billing_issue') return false;
            if (statusFilter === 'next_7d' && !(m.daysLeft != null && m.daysLeft <= 7)) return false;
            if (q) {
                const hay = `${m.display_name || ''} ${m.username || ''} ${m.email || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [members, statusFilter, searchQuery]);

    const renderStatusBadge = (m) => {
        if (m.renewal_status === 'cancelled') {
            const reasonTxt = CANCEL_REASON_LABELS[String(m.cancel_reason || '').toUpperCase()] || null;
            return (
                <div className="flex flex-col items-start gap-0.5">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/35 text-rose-200 text-[11px] font-black">
                        <XCircle size={12} /> İptal Etti • Yenilenmeyecek
                    </span>
                    {reasonTxt && <span className="text-[10px] text-rose-300/75 pl-1">{reasonTxt}</span>}
                </div>
            );
        }
        if (m.renewal_status === 'billing_issue') {
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/35 text-amber-200 text-[11px] font-black">
                    <AlertTriangle size={12} /> Ödeme Sorunu
                </span>
            );
        }
        return (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-[11px] font-black">
                <CheckCircle2 size={12} /> Otomatik Yenilenecek
            </span>
        );
    };

    return (
        <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto w-full">
            {/* Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-black text-white flex items-center gap-3">
                        <Crown className="text-amber-400" size={28} /> Yenilenen Abonelikler & Premium Takibi
                    </h1>
                    <p className="text-slate-400 text-sm mt-1">
                        Aktif premium üyelerin yenileme durumu, iptal edenler, yaklaşan yenilemeler ve tahmini abonelik geliri
                    </p>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                    <label className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/[0.04] backdrop-blur-xl border border-white/10 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={excludeTest}
                            onChange={(e) => setExcludeTest(e.target.checked)}
                            className="rounded border-white/20 bg-slate-800 text-emerald-500"
                        />
                        <span className="text-xs font-bold text-slate-200">Test / manual_ hariç</span>
                    </label>
                    <button
                        type="button"
                        onClick={fetchData}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 transition cursor-pointer"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Yenile
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    {[...Array(5)].map((_, i) => <div key={i} className="h-32 bg-white/[0.04] rounded-2xl animate-pulse border border-white/[0.06]" />)}
                </div>
            ) : (
                <>
                    {/* Renewal KPI Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                        <button
                            type="button"
                            onClick={() => setStatusFilter('all')}
                            className={`text-left rounded-2xl p-5 backdrop-blur-xl border transition cursor-pointer ${
                                statusFilter === 'all'
                                    ? 'bg-amber-500/15 border-amber-400/45 shadow-lg shadow-amber-500/10'
                                    : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.07]'
                            }`}
                        >
                            <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                                <Crown size={13} /> Toplam Aktif Premium
                            </span>
                            <p className="text-3xl font-black text-white mt-2 tabular-nums">{renewal.totalActive ?? active.total ?? 0}</p>
                            <p className="text-[11px] text-slate-400 mt-1">
                                1A: {active.oneMonth ?? 0} • 3A: {active.threeMonths ?? 0} • 6A: {active.sixMonths ?? 0}
                            </p>
                        </button>

                        <button
                            type="button"
                            onClick={() => setStatusFilter('will_renew')}
                            className={`text-left rounded-2xl p-5 backdrop-blur-xl border transition cursor-pointer ${
                                statusFilter === 'will_renew'
                                    ? 'bg-emerald-500/20 border-emerald-400/50 shadow-lg shadow-emerald-500/10'
                                    : 'bg-emerald-500/[0.08] border-emerald-400/25 hover:bg-emerald-500/[0.14]'
                            }`}
                        >
                            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                                <RefreshCw size={13} /> Otomatik Yenilenecek
                            </span>
                            <p className="text-3xl font-black text-emerald-300 mt-2 tabular-nums">{renewal.willRenewCount ?? 0}</p>
                            <p className="text-[11px] text-emerald-200/80 mt-1">
                                Tahmini Net: <strong className="text-white">{fmtTl(renewal.expectedRenewalNet)}</strong>
                            </p>
                        </button>

                        <button
                            type="button"
                            onClick={() => setStatusFilter('cancelled')}
                            className={`text-left rounded-2xl p-5 backdrop-blur-xl border transition cursor-pointer ${
                                statusFilter === 'cancelled'
                                    ? 'bg-rose-500/20 border-rose-400/50 shadow-lg shadow-rose-500/10'
                                    : 'bg-rose-500/[0.08] border-rose-400/25 hover:bg-rose-500/[0.14]'
                            }`}
                        >
                            <span className="text-[11px] font-black uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                                <XCircle size={13} /> İptal Etmiş (Aktif)
                            </span>
                            <p className="text-3xl font-black text-rose-300 mt-2 tabular-nums">{renewal.cancelledCount ?? 0}</p>
                            <p className="text-[11px] text-rose-200/75 mt-1">Süresi bitince yenilenmeyecek</p>
                        </button>

                        <button
                            type="button"
                            onClick={() => setStatusFilter('next_7d')}
                            className={`text-left rounded-2xl p-5 backdrop-blur-xl border transition cursor-pointer ${
                                statusFilter === 'next_7d'
                                    ? 'bg-violet-500/20 border-violet-400/50 shadow-lg shadow-violet-500/10'
                                    : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.07]'
                            }`}
                        >
                            <span className="text-[11px] font-black uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
                                <CalendarClock size={13} /> 7 Günde Yenilenecek
                            </span>
                            <p className="text-3xl font-black text-violet-200 mt-2 tabular-nums">{renewal.renewingNext7DaysCount ?? 0}</p>
                            <p className="text-[11px] text-slate-400 mt-1">
                                7G Tahmini Net: <strong className="text-violet-200">{fmtTl(renewal.expectedNext7DaysNet)}</strong>
                            </p>
                        </button>

                        <button
                            type="button"
                            onClick={() => setStatusFilter('billing_issue')}
                            className={`text-left rounded-2xl p-5 backdrop-blur-xl border transition cursor-pointer ${
                                statusFilter === 'billing_issue'
                                    ? 'bg-amber-500/20 border-amber-400/50'
                                    : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.07]'
                            }`}
                        >
                            <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                                <AlertTriangle size={13} /> Ödeme Sorunu
                            </span>
                            <p className="text-3xl font-black text-amber-300 mt-2 tabular-nums">{renewal.billingIssueCount ?? 0}</p>
                            <p className="text-[11px] text-slate-400 mt-1">Kart / tahsilat uyarısı</p>
                        </button>
                    </div>

                    {/* Active Premium Members & Renewal/Cancel Table */}
                    <div className="rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/10 p-5 sm:p-6 space-y-4">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            <div>
                                <h2 className="text-lg font-black text-white flex items-center gap-2">
                                    <RefreshCw size={18} className="text-emerald-400" /> Aktif Premium Üyeler & Yenileme Durumu
                                </h2>
                                <p className="text-xs text-slate-400 mt-0.5">
                                    Hangi üyenin aboneliği otomatik yenilenecek, hangisi Google Play'den iptal etmiş anlık olarak takip et
                                </p>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                                {[
                                    { id: 'all', label: `Tümü (${members.length})` },
                                    { id: 'will_renew', label: `Yenilenecek (${renewal.willRenewCount ?? 0})` },
                                    { id: 'cancelled', label: `İptal Edenler (${renewal.cancelledCount ?? 0})` },
                                    { id: 'next_7d', label: '7 Günde Bitecek' },
                                ].map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setStatusFilter(tab.id)}
                                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                            statusFilter === tab.id
                                                ? 'bg-violet-500/25 border-violet-400/45 text-white'
                                                : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.08]'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                                <div className="relative">
                                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                    <input
                                        type="text"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        placeholder="Üye ara..."
                                        className="pl-8 pr-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-400/50 w-44"
                                    />
                                </div>
                            </div>
                        </div>

                        {filteredMembers.length === 0 ? (
                            <div className="py-10 text-center text-sm text-slate-400">
                                Seçilen filtrede aktif premium üye bulunamadı.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-white/10 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                            <th className="py-3 px-3">Üye</th>
                                            <th className="py-3 px-3">Plan</th>
                                            <th className="py-3 px-3">Yenileme Durumu</th>
                                            <th className="py-3 px-3">Yenileme / Bitiş</th>
                                            <th className="py-3 px-3 text-right">Son Ödeme</th>
                                            {canViewUserDetail && <th className="py-3 px-3 text-right">İşlem</th>}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/[0.06] text-xs">
                                        {filteredMembers.map((m) => (
                                            <tr key={m.id} className="hover:bg-white/[0.03] transition">
                                                <td className="py-3 px-3">
                                                    <p className="font-bold text-white">
                                                        {canViewUserDetail ? (m.display_name || m.username || 'Üye') : maskName(m)}
                                                    </p>
                                                    {canViewUserDetail && m.email && (
                                                        <p className="text-[11px] text-slate-400">{m.email}</p>
                                                    )}
                                                </td>
                                                <td className="py-3 px-3">
                                                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-slate-200 font-bold text-[11px]">
                                                        {PLAN_LABELS[m.plan_bucket] || m.package_name || 'Premium'}
                                                    </span>
                                                </td>
                                                <td className="py-3 px-3">{renderStatusBadge(m)}</td>
                                                <td className="py-3 px-3">
                                                    {m.premium_expire_date ? (
                                                        <div>
                                                            <p className="font-bold text-slate-200 tabular-nums">
                                                                {new Date(m.premium_expire_date).toLocaleDateString('tr-TR')}
                                                            </p>
                                                            <p className={`text-[11px] font-semibold ${
                                                                m.daysLeft <= 3 ? 'text-amber-300' : 'text-slate-400'
                                                            }`}>
                                                                {m.daysLeft === 0 ? 'Bugün' : `${m.daysLeft} gün kaldı`}
                                                            </p>
                                                        </div>
                                                    ) : (
                                                        <span className="text-slate-500">Süresiz</span>
                                                    )}
                                                </td>
                                                <td className="py-3 px-3 text-right">
                                                    <p className="font-black text-emerald-300 tabular-nums">
                                                        {m.last_payment_amount != null ? fmtTl(m.last_payment_amount) : '—'}
                                                    </p>
                                                    {m.last_payment_at && (
                                                        <p className="text-[10px] text-slate-500">
                                                            {new Date(m.last_payment_at).toLocaleDateString('tr-TR')}
                                                        </p>
                                                    )}
                                                </td>
                                                {canViewUserDetail && (
                                                    <td className="py-3 px-3 text-right">
                                                        <button
                                                            type="button"
                                                            onClick={() => navigate(`/users/${m.id}`)}
                                                            className="px-3 py-1.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/30 text-violet-100 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                                                        >
                                                            <Eye size={12} /> Profil
                                                        </button>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    {/* Lifecycle Monthly Summary + Recent Webhook Events + Product Revenue */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/10 p-6 space-y-4">
                            <h2 className="text-base font-black text-white flex items-center gap-2">
                                <Clock size={17} className="text-amber-400" /> Bu Ay Webhook Olayları (Yenileme & İptal)
                            </h2>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                                    <span className="text-[10px] font-black uppercase text-slate-400">Yenileyen</span>
                                    <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">{life.thisMonthRenewals ?? 0}</p>
                                </div>
                                <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                                    <span className="text-[10px] font-black uppercase text-slate-400">İptal Eden</span>
                                    <p className="text-2xl font-black text-rose-400 mt-1 tabular-nums">{life.thisMonthCancellations ?? 0}</p>
                                </div>
                                <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                                    <span className="text-[10px] font-black uppercase text-slate-400">Süresi Dolan</span>
                                    <p className="text-2xl font-black text-slate-200 mt-1 tabular-nums">{life.thisMonthExpirations ?? 0}</p>
                                </div>
                                <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                                    <span className="text-[10px] font-black uppercase text-slate-400">Ödeme Hatası</span>
                                    <p className="text-2xl font-black text-amber-400 mt-1 tabular-nums">{life.thisMonthBillingIssues ?? 0}</p>
                                </div>
                            </div>

                            {Array.isArray(life.recentEvents) && life.recentEvents.length > 0 ? (
                                <div className="space-y-2 max-h-72 overflow-y-auto pr-1 pt-2">
                                    {life.recentEvents.map((ev) => {
                                        const meta = EVENT_TYPE_META[ev.event_type] || { label: ev.event_type, cls: 'bg-white/10 text-slate-200 border-white/15' };
                                        return (
                                            <div key={ev.id} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-black ${meta.cls}`}>
                                                            {meta.label}
                                                        </span>
                                                        <span className="font-bold text-white truncate">
                                                            {canViewUserDetail ? (ev.display_name || ev.username || ev.email || 'Üye') : maskName(ev)}
                                                        </span>
                                                    </div>
                                                    {ev.cancel_reason && (
                                                        <p className="text-[10px] text-rose-300/80 mt-0.5">
                                                            Sebep: {CANCEL_REASON_LABELS[ev.cancel_reason] || ev.cancel_reason}
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    {ev.price != null && (
                                                        <p className="font-bold text-emerald-300 tabular-nums">{fmtTl(ev.price)}</p>
                                                    )}
                                                    <p className="text-[10px] text-slate-500">
                                                        {new Date(ev.created_at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                                    </p>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <p className="text-xs text-slate-400 pt-2">
                                    Yeni RevenueCat yenileme / iptal webhook olayları geldikçe burada canlı listelenecek.
                                </p>
                            )}
                        </div>

                        <div className="rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/10 p-6 space-y-4">
                            <h2 className="text-base font-black text-white flex items-center gap-2">
                                <DollarSign size={17} className="text-emerald-400" /> Ürün Bazlı Abonelik Geliri
                            </h2>
                            {byProduct.length === 0 ? (
                                <p className="text-sm text-slate-500 py-6 text-center">Abonelik ödeme kaydı yok.</p>
                            ) : (
                                <div className="space-y-3">
                                    {byProduct.map((p) => (
                                        <div key={p.planKey} className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-between">
                                            <div>
                                                <p className="font-bold text-white">{p.label}</p>
                                                <p className="text-xs text-slate-400">{p.orders} işlem • {p.buyers} üye</p>
                                            </div>
                                            <span className="text-lg font-black text-emerald-400 tabular-nums">{fmtTl(p.revenue)}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
