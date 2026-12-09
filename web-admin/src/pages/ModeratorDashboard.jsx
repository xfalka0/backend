import React, { useEffect, useState } from 'react';
import {
    MessageSquare,
    ShieldAlert,
    Crown,
    Sparkles,
    CreditCard,
    Clock,
    CheckCircle2,
    ArrowUpRight,
    Lock,
    MessageCircleHeart,
    Activity,
    UserSquare2,
    Video,
    RefreshCw,
} from 'lucide-react';
import axios from 'axios';
import io from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import HeartLoader from '../components/HeartLoader';

const API_URL = '';
const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

const maskName = (u) => {
    const raw = u?.display_name || u?.username || 'Üye';
    if (raw.length <= 3) return `${raw[0] || '*'}**`;
    return `${raw.slice(0, 2)}***${raw.slice(-1)}`;
};

const formatRelTime = (d) => {
    if (!d) return '';
    const diffMin = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
    if (isNaN(diffMin) || diffMin < 0) return '';
    if (diffMin < 1) return 'az önce';
    if (diffMin < 60) return `${diffMin} dk`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `${diffH} sa`;
    return `${Math.floor(diffH / 24)} gün`;
};

export default function ModeratorDashboard() {
    const { user, token } = useAuth();
    const navigate = useNavigate();

    const [showIntro, setShowIntro] = useState(true);
    const [introFading, setIntroFading] = useState(false);

    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [chats, setChats] = useState([]);
    const [reports, setReports] = useState([]);
    const [subsData, setSubsData] = useState(null);
    const [payments, setPayments] = useState([]);
    const [lockedData, setLockedData] = useState(null);
    const [promiseData, setPromiseData] = useState(null);
    const [retentionData, setRetentionData] = useState(null);
    const [resolvingReportId, setResolvingReportId] = useState(null);

    const dismissIntro = () => {
        setIntroFading(true);
        setTimeout(() => {
            setShowIntro(false);
            setIntroFading(false);
        }, 900);
    };

    const replayIntro = () => {
        setIntroFading(false);
        setShowIntro(true);
    };

    useEffect(() => {
        if (!showIntro) return undefined;
        const fadeTimer = setTimeout(() => setIntroFading(true), 3800);
        const closeTimer = setTimeout(() => {
            setShowIntro(false);
            setIntroFading(false);
        }, 4800);
        return () => {
            clearTimeout(fadeTimer);
            clearTimeout(closeTimer);
        };
    }, [showIntro]);

    const fetchOverview = async (silent = false) => {
        if (!token) return;
        if (!silent) setLoading(true);
        else setRefreshing(true);

        const headers = { Authorization: `Bearer ${token}` };
        const [
            chatsRes,
            reportsRes,
            subsRes,
            paymentsRes,
            lockedRes,
            promiseRes,
            retentionRes,
        ] = await Promise.allSettled([
            axios.get(`${API_URL}/api/chats/admin?limit=50`, { headers }),
            axios.get(`${API_URL}/api/admin/reports`, { headers }),
            axios.get(`${API_URL}/api/admin/subscriptions/overview?excludeTest=1`, { headers }),
            axios.get(`${API_URL}/api/admin/payments`, { headers }),
            axios.get(`${API_URL}/api/admin/locked-photos`, { headers }),
            axios.get(`${API_URL}/api/admin/first-buyer-promise`, { headers }),
            axios.get(`${API_URL}/api/admin/analytics/retention?days=7`, { headers }),
        ]);

        if (chatsRes.status === 'fulfilled' && Array.isArray(chatsRes.value.data)) {
            setChats(chatsRes.value.data);
        }
        if (reportsRes.status === 'fulfilled' && Array.isArray(reportsRes.value.data)) {
            setReports(reportsRes.value.data);
        }
        if (subsRes.status === 'fulfilled' && subsRes.value.data) {
            setSubsData(subsRes.value.data);
        }
        if (paymentsRes.status === 'fulfilled' && Array.isArray(paymentsRes.value.data)) {
            setPayments(paymentsRes.value.data);
        }
        if (lockedRes.status === 'fulfilled' && lockedRes.value.data) {
            setLockedData(lockedRes.value.data);
        }
        if (promiseRes.status === 'fulfilled' && promiseRes.value.data) {
            setPromiseData(promiseRes.value.data);
        }
        if (retentionRes.status === 'fulfilled' && retentionRes.value.data) {
            setRetentionData(retentionRes.value.data);
        }

        setLoading(false);
        setRefreshing(false);
    };

    useEffect(() => {
        fetchOverview();

        const socket = io(SOCKET_URL, {
            auth: { token },
            transports: ['websocket', 'polling'],
        });

        socket.on('new_payment', () => fetchOverview(true));
        socket.on('admin_payment_update', () => fetchOverview(true));
        socket.on('new_message', () => fetchOverview(true));

        return () => socket.disconnect();
    }, [token]);

    const handleResolveReport = async (reportId) => {
        setResolvingReportId(reportId);
        try {
            await axios.put(
                `${API_URL}/api/admin/reports/${reportId}`,
                { status: 'resolved' },
                { headers: { Authorization: `Bearer ${token}` } }
            );
            setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, status: 'resolved' } : r)));
        } catch (err) {
            alert(err.response?.data?.error || 'Rapor güncellenemedi.');
        } finally {
            setResolvingReportId(null);
        }
    };

    const modDisplayName = user?.display_name || user?.username || 'Moderatör';

    const welcomeOverlay = showIntro ? (
        <div
            onClick={dismissIntro}
            className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#05060f]/95 backdrop-blur-2xl cursor-pointer transition-all duration-1000 ease-out ${introFading ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'}`}
        >
            <div className="relative text-center px-6 py-10 max-w-3xl">
                <div className="absolute -inset-28 bg-gradient-to-tr from-rose-500/18 via-fuchsia-500/14 to-emerald-400/10 blur-[100px] rounded-full pointer-events-none animate-soft-glow" />
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-28 bg-white/10 blur-[70px] rounded-full pointer-events-none animate-soft-glow" />

                <p className="relative text-[11px] font-bold uppercase tracking-[0.42em] text-rose-300/80 animate-soft-rise-1">
                    Operasyon &amp; Moderasyon
                </p>

                <h1 className="relative mt-4 py-2 text-3xl sm:text-5xl font-black leading-[1.3] tracking-tight sm:whitespace-nowrap text-transparent bg-clip-text soft-shimmer-text opacity-0 drop-shadow-[0_0_28px_rgba(244,114,182,0.28)]">
                    Hoş geldiniz, {modDisplayName}
                </h1>

                <div className="relative mx-auto mt-5 h-px w-52 bg-gradient-to-r from-transparent via-rose-400/65 to-transparent shadow-[0_0_14px_rgba(244,63,94,0.65)] animate-soft-line" />

                <p className="relative mt-4 text-sm font-medium text-slate-400 animate-soft-rise-3">
                    Yetkili moderasyon ve operasyon özetiniz hazır.
                </p>
                <p className="relative mt-8 text-[10px] font-bold uppercase tracking-[0.28em] text-slate-600 animate-soft-rise-4">
                    Geçmek için tıklayın
                </p>
            </div>
        </div>
    ) : null;

    if (loading) {
        return (
            <div className="min-h-[80vh] flex items-center justify-center">
                {welcomeOverlay}
                <HeartLoader size={58} label="Moderasyon Özeti Yükleniyor..." />
            </div>
        );
    }

    const unreadChatsCount = chats.filter((c) => Number(c.unread_count || 0) > 0).length;
    const pendingReports = reports.filter((r) => r.status !== 'resolved');
    const activeVipCount = Number(subsData?.activeSummary?.total || 0);
    const expiringSoon = subsData?.expiringSoon || [];
    const recentPayments = payments.slice(0, 6);

    const lockedSummary = lockedData?.summary || {};
    const lockedEnabled = lockedData?.settings?.is_enabled;
    const promiseSummary = promiseData?.summary || {};
    const promiseEnabled = promiseData?.settings?.is_enabled;

    const todayStr = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    const todayPaymentsCount = payments.filter((p) => {
        if (!p.created_at) return false;
        const trDate = new Date(new Date(p.created_at).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
        return trDate === todayStr;
    }).length;

    const quickShortcuts = [
        { label: 'Sohbetler', sub: `${unreadChatsCount} okunmamış`, path: '/chats', icon: MessageSquare, accent: 'text-rose-300 bg-rose-500/10 border-rose-400/20' },
        { label: 'Profiller', sub: 'Operatör profilleri', path: '/profiles', icon: UserSquare2, accent: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-400/20' },
        { label: 'Ödemeler', sub: `${todayPaymentsCount} bugün`, path: '/payments', icon: CreditCard, accent: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/20' },
        { label: 'Premium / Abonelikler', sub: `${activeVipCount} aktif`, path: '/subscriptions', icon: Crown, accent: 'text-amber-300 bg-amber-500/10 border-amber-400/20' },
        { label: 'Otomasyonlar', sub: 'Foto & İlk Vaat', path: '/automations', icon: Sparkles, accent: 'text-rose-300 bg-rose-500/10 border-rose-400/20' },
        { label: 'Destek / Raporlar', sub: `${pendingReports.length} bekleyen`, path: '/reports', icon: ShieldAlert, accent: 'text-amber-300 bg-amber-500/10 border-amber-400/20' },
        { label: 'Keşfet Yönetimi', sub: 'Akış & hikaye', path: '/social', icon: Video, accent: 'text-pink-300 bg-pink-500/10 border-pink-400/20' },
        { label: 'Retention', sub: `${retentionData?.dau ?? 0} günlük aktif`, path: '/retention', icon: Activity, accent: 'text-cyan-300 bg-cyan-500/10 border-cyan-400/20' },
    ];

    return (
        <div className="p-4 sm:p-8 space-y-7 max-w-[1460px] mx-auto w-full">
            {welcomeOverlay}

            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.22em] text-rose-300/80 mb-1">
                        <span>Moderatör Komuta Merkezi</span>
                    </div>
                    <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                        Hoş geldiniz, {modDisplayName}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                        Sohbetler, destek raporları, abonelikler ve otomasyon akışlarının canlı özeti.
                    </p>
                </div>

                <div className="flex items-center gap-2.5 self-start sm:self-auto">
                    <button
                        type="button"
                        onClick={replayIntro}
                        className="p-2.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-slate-300 hover:text-rose-300 transition cursor-pointer"
                        title="Karşılamayı Tekrar Oynat"
                    >
                        <Sparkles size={16} className="text-rose-400" />
                    </button>
                    <button
                        type="button"
                        onClick={() => fetchOverview(true)}
                        disabled={refreshing}
                        className="px-4 py-2.5 rounded-2xl bg-[#090b16] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-bold text-slate-200 flex items-center gap-2 transition cursor-pointer"
                    >
                        <RefreshCw size={14} className={refreshing ? 'animate-spin text-rose-400' : 'text-rose-400'} />
                        Yenile
                    </button>
                    <div className="px-3.5 py-2.5 bg-rose-500/[0.08] rounded-2xl border border-rose-400/20 flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span className="text-[11px] font-black text-rose-200 uppercase tracking-[0.18em]">Canlı</span>
                    </div>
                </div>
            </div>

            {/* 4 Primary KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {/* 1. Sohbetler */}
                <button
                    type="button"
                    onClick={() => navigate('/chats')}
                    className="premium-card p-5 text-left group hover:border-rose-400/35 hover:-translate-y-0.5 transition-all cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-400 border border-rose-400/20">
                            <MessageSquare size={20} />
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${unreadChatsCount > 0 ? 'bg-rose-500/15 text-rose-300 border-rose-400/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'}`}>
                            {unreadChatsCount > 0 ? `${unreadChatsCount} okunmamış` : 'Güncel'}
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Aktif Sohbetler</p>
                        <p className="text-3xl font-black text-white tracking-tight mt-1">{chats.length}</p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">Son 50 konuşma</span>
                        <span className="text-[11px] font-black text-rose-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Sohbete Git <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>

                {/* 2. Destek / Raporlar */}
                <button
                    type="button"
                    onClick={() => navigate('/reports')}
                    className="premium-card p-5 text-left group hover:border-amber-400/35 hover:-translate-y-0.5 transition-all cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-400/20">
                            <ShieldAlert size={20} />
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${pendingReports.length > 0 ? 'bg-amber-500/15 text-amber-300 border-amber-400/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'}`}>
                            {pendingReports.length > 0 ? 'İnceleme Bekliyor' : 'Tümü Çözüldü'}
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Bekleyen Raporlar</p>
                        <p className="text-3xl font-black text-white tracking-tight mt-1">{pendingReports.length}</p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">Toplam: <strong className="text-white">{reports.length}</strong> kayıt</span>
                        <span className="text-[11px] font-black text-amber-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Raporlar <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>

                {/* 3. Premium / Abonelikler & Ödemeler */}
                <button
                    type="button"
                    onClick={() => navigate('/subscriptions')}
                    className="premium-card p-5 text-left group hover:border-emerald-400/35 hover:-translate-y-0.5 transition-all cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-400/20">
                            <Crown size={20} />
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/10 text-amber-300 border border-amber-400/20">
                            {expiringSoon.length} yakında bitiyor
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Aktif Premium Üye</p>
                        <p className="text-3xl font-black text-white tracking-tight mt-1">{activeVipCount}</p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">Bugün alım: <strong className="text-emerald-400">{todayPaymentsCount} adet</strong></span>
                        <span className="text-[11px] font-black text-emerald-400 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Abonelikler <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>

                {/* 4. Otomasyonlar & Retention */}
                <button
                    type="button"
                    onClick={() => navigate('/automations')}
                    className="premium-card p-5 text-left group hover:border-fuchsia-400/35 hover:-translate-y-0.5 transition-all cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-fuchsia-500/10 text-fuchsia-300 border border-fuchsia-400/20">
                            <Sparkles size={20} />
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${lockedEnabled || promiseEnabled ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' : 'bg-slate-500/15 text-slate-400 border-white/10'}`}>
                            {lockedEnabled || promiseEnabled ? 'Aktif Akışlar' : 'Pasif'}
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Otomasyon Gönderimi</p>
                        <p className="text-3xl font-black text-white tracking-tight mt-1">
                            {(Number(lockedSummary.totalSent || 0) + Number(promiseSummary.totalSent || 0)).toLocaleString('tr-TR')}
                        </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">DAU: <strong className="text-fuchsia-300">{retentionData?.dau ?? 0}</strong> aktif</span>
                        <span className="text-[11px] font-black text-fuchsia-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Otomasyonlar <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>
            </div>

            {/* 2-Column Operations Center */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left Column: Pending Reports + Expiring Subscriptions */}
                <div className="space-y-6">
                    <div className="premium-card p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <ShieldAlert size={18} className="text-amber-400" />
                                <h3 className="text-base font-black text-white">Bekleyen Destek &amp; Raporlar</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/reports')}
                                className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                            >
                                Tümü <ArrowUpRight size={13} />
                            </button>
                        </div>

                        {pendingReports.length === 0 ? (
                            <div className="p-6 rounded-2xl bg-[#060813]/80 border border-white/[0.05] text-center space-y-1.5">
                                <CheckCircle2 size={22} className="text-emerald-400 mx-auto" />
                                <p className="text-xs font-bold text-slate-300">Bekleyen destek talebi yok</p>
                                <p className="text-[11px] text-slate-500">Tüm raporlar çözümlenmiş görünüyor.</p>
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                {pendingReports.slice(0, 5).map((r) => (
                                    <div key={r.id} className="p-3.5 rounded-2xl bg-[#060813]/85 border border-white/[0.06] flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="text-xs font-black text-white truncate">
                                                {r.reason || 'Şikayet / Destek Kaydı'}
                                            </p>
                                            <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                                Bildiren: <strong className="text-slate-300">{r.reporter_name || 'Üye'}</strong>
                                                {r.reported_name ? ` → Hedef: ${r.reported_name}` : ''}
                                                {r.created_at ? ` • ${formatRelTime(r.created_at)}` : ''}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={resolvingReportId === r.id}
                                            onClick={() => handleResolveReport(r.id)}
                                            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 text-[10px] font-black shrink-0 transition cursor-pointer disabled:opacity-50"
                                        >
                                            {resolvingReportId === r.id ? '...' : 'Çözüldü'}
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="premium-card p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <Clock size={18} className="text-amber-400" />
                                <h3 className="text-base font-black text-white">Süresi Dolmak Üzere Olan VIP Üyeler</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/subscriptions')}
                                className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                            >
                                Detay <ArrowUpRight size={13} />
                            </button>
                        </div>

                        {expiringSoon.length === 0 ? (
                            <div className="p-6 rounded-2xl bg-[#060813]/80 border border-white/[0.05] text-center text-xs text-slate-500">
                                Önümüzdeki 7 gün içinde süresi bitecek Premium üye yok.
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {expiringSoon.slice(0, 5).map((u) => (
                                    <div key={u.id} className="p-3 rounded-2xl bg-[#060813]/85 border border-white/[0.06] flex items-center justify-between gap-3">
                                        <div>
                                            <p className="text-xs font-black text-white">{maskName(u)}</p>
                                            <p className="text-[11px] text-slate-400">
                                                Bitiş: {new Date(u.premium_expire_date).toLocaleDateString('tr-TR')}
                                            </p>
                                        </div>
                                        <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[10px] font-black shrink-0">
                                            {u.daysLeft} gün kaldı
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Right Column: Recent Purchases + Automation Status */}
                <div className="space-y-6">
                    <div className="premium-card p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <CreditCard size={18} className="text-emerald-400" />
                                <h3 className="text-base font-black text-white">Son Satın Alımlar</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/payments')}
                                className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                            >
                                Ödemeler <ArrowUpRight size={13} />
                            </button>
                        </div>

                        {recentPayments.length === 0 ? (
                            <div className="p-6 rounded-2xl bg-[#060813]/80 border border-white/[0.05] text-center text-xs text-slate-500">
                                Henüz satın alım kaydı bulunmuyor.
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                {recentPayments.map((p) => (
                                    <div key={p.id} className="p-3.5 rounded-2xl bg-[#060813]/85 border border-white/[0.06] flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                                <span className="text-xs font-black text-white truncate uppercase">{p.user_name || 'Üye'}</span>
                                                {p.coin_amount > 0 && (
                                                    <span className="text-[10px] font-black text-amber-300 bg-amber-500/10 border border-amber-400/20 px-1.5 py-0.5 rounded">
                                                        +{p.coin_amount} Coin
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                                {p.package_name || 'Paket'}
                                                {p.attr_operator_name ? ` • ${p.attr_operator_name}` : ''}
                                                {p.created_at ? ` • ${formatRelTime(p.created_at)}` : ''}
                                            </p>
                                        </div>
                                        {p.attr_chat_id ? (
                                            <button
                                                type="button"
                                                onClick={() => navigate(`/chats?chatId=${p.attr_chat_id}`)}
                                                className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-200 text-[10px] font-black shrink-0 cursor-pointer"
                                            >
                                                Sohbet
                                            </button>
                                        ) : (
                                            <span className="text-xs font-black text-emerald-400 shrink-0">
                                                ₺{Number(p.amount || 0).toLocaleString('tr-TR')}
                                            </span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="premium-card p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <Sparkles size={18} className="text-rose-400" />
                                <h3 className="text-base font-black text-white">Otomasyon Durumu</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/automations')}
                                className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                            >
                                Yönet <ArrowUpRight size={13} />
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <button
                                type="button"
                                onClick={() => navigate('/automations?tab=locked-photos')}
                                className="p-4 rounded-2xl bg-[#060813]/85 hover:bg-white/[0.04] border border-white/[0.06] text-left transition cursor-pointer"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <Lock size={16} className="text-rose-400" />
                                    <span className={`text-[9px] font-black px-2 py-0.5 rounded-full uppercase ${lockedEnabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/40 text-slate-400'}`}>
                                        {lockedEnabled ? 'Aktif' : 'Kapalı'}
                                    </span>
                                </div>
                                <p className="text-xs font-black text-white mt-3">Kilitli Foto Havuzu</p>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    {(lockedData?.photos || []).filter((ph) => ph.is_active).length} aktif foto • {Number(lockedSummary.totalSent || 0)} gönderim
                                </p>
                            </button>

                            <button
                                type="button"
                                onClick={() => navigate('/automations?tab=first-buyer-promise')}
                                className="p-4 rounded-2xl bg-[#060813]/85 hover:bg-white/[0.04] border border-white/[0.06] text-left transition cursor-pointer"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <MessageCircleHeart size={16} className="text-amber-400" />
                                    <span className={`text-[9px] font-black px-2 py-0.5 rounded-full uppercase ${promiseEnabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/40 text-slate-400'}`}>
                                        {promiseEnabled ? 'Aktif' : 'Kapalı'}
                                    </span>
                                </div>
                                <p className="text-xs font-black text-white mt-3">İlk Alım Vaatleri</p>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    {Number(promiseSummary.pendingCount || 0)} bekleyen • {Number(promiseSummary.totalSent || 0)} gönderim
                                </p>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Quick Access Grid for All Moderator Pages */}
            <div className="premium-card p-5 space-y-3">
                <h3 className="text-xs font-black uppercase tracking-[0.2em] text-slate-400">Hızlı Erişim</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5">
                    {quickShortcuts.map((item) => {
                        const Icon = item.icon;
                        return (
                            <button
                                key={item.path}
                                type="button"
                                onClick={() => navigate(item.path)}
                                className="p-3 rounded-2xl bg-[#060813]/80 hover:bg-white/[0.05] border border-white/[0.06] hover:border-rose-400/25 text-left transition cursor-pointer group"
                            >
                                <div className={`w-8 h-8 rounded-xl border flex items-center justify-center mb-2 ${item.accent}`}>
                                    <Icon size={15} />
                                </div>
                                <p className="text-xs font-black text-white truncate group-hover:text-rose-200 transition-colors">{item.label}</p>
                                <p className="text-[10px] text-slate-500 truncate mt-0.5">{item.sub}</p>
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

