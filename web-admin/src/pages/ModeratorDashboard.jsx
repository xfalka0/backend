import React, { useEffect, useState } from 'react';
import {
    MessageSquare,
    DollarSign,
    Crown,
    Sparkles,
    CreditCard,
    ArrowUpRight,
    Lock,
    MessageCircleHeart,
    Activity,
    UserSquare2,
    Video,
    ShieldAlert,
    Star,
    TrendingUp,
    AlertCircle,
    CheckCircle2,
    Plus,
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import axios from 'axios';
import io from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { DeltaBadge } from '../components/dashboard/KpiDetailDrawer';
import { formatAttributionMessage, getAttributionSenderMeta } from '../utils/paymentAttribution';
import HeartLoader from '../components/HeartLoader';

const API_URL = '';
const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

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

const MOD_CACHE_KEY = 'fiora_mod_ov_v1';

const readModCache = (uid) => {
    if (!uid) return null;
    try {
        const raw = sessionStorage.getItem(MOD_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (String(parsed?.userId || '') !== String(uid)) return null;
        return parsed;
    } catch {
        return null;
    }
};

const writeModCache = (uid, patch) => {
    if (!uid) return;
    try {
        const prev = readModCache(uid) || { userId: String(uid) };
        sessionStorage.setItem(MOD_CACHE_KEY, JSON.stringify({ ...prev, ...patch, userId: String(uid), ts: Date.now() }));
    } catch {
        // Ignore storage quota issues
    }
};

export default function ModeratorDashboard() {
    const { user, token } = useAuth();
    const navigate = useNavigate();
    const initialCache = readModCache(user?.id);

    const [showIntro, setShowIntro] = useState(true);
    const [introFading, setIntroFading] = useState(false);

    const [loading, setLoading] = useState(() => !initialCache?.overview);
    const [overviewError, setOverviewError] = useState('');
    const [chartMetric, setChartMetric] = useState('net'); // 'net' | 'gross'
    const [overview, setOverview] = useState(() => initialCache?.overview || {
        todayNet: 0,
        grossToday: 0,
        yesterdayNet: 0,
        todayOrders: 0,
        todayDeltaPct: null,
        moderatorSharePct: 50,
        todayModeratorShare: 0,
        yesterdayModeratorShare: 0,
        platformTodayNet: 0,
        platformTodayGross: 0,
        platformTodayOrders: 0,
        platformTodayDeltaPct: 0,
        platformYesterdayNet: 0,
        platformYesterdayGross: 0,
        platformYesterdayOrders: 0,
        baseReceivable: 6800,
        earnedSinceCutoff: 0,
        paidAmount: 0,
        totalModeratorBalance: 6800,
        dailyTarget: 0,
        todayDau: 0,
        sales7d: [],
        contentReminder: { postsToday: 0, storiesToday: 0, profilesToday: 0, totalActiveProfiles: 0 },
    });
    const [chats, setChats] = useState(() => initialCache?.chats || []);
    const [regularChats, setRegularChats] = useState(() => initialCache?.regularChats || []);
    const [topBuyers, setTopBuyers] = useState(() => initialCache?.topBuyers || []);
    const [subsData, setSubsData] = useState(() => initialCache?.subsData || null);
    const [payments, setPayments] = useState(() => initialCache?.payments || []);
    const [lockedData, setLockedData] = useState(() => initialCache?.lockedData || null);
    const [promiseData, setPromiseData] = useState(() => initialCache?.promiseData || null);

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

    const fetchSecondaryWidgets = (headers, uid) => {
        axios.get(`${API_URL}/api/chats/admin?limit=30`, { headers })
            .then((res) => {
                if (Array.isArray(res.data)) {
                    setChats(res.data);
                    writeModCache(uid, { chats: res.data.slice(0, 30) });
                }
            })
            .catch(() => {});

        axios.get(`${API_URL}/api/chats/admin/regulars`, { headers })
            .then((res) => {
                if (Array.isArray(res.data)) {
                    setRegularChats(res.data);
                    writeModCache(uid, { regularChats: res.data.slice(0, 20) });
                }
            })
            .catch(() => {});

        axios.get(`${API_URL}/api/chats/top-buyers?limit=6&sort=spent&includeOperators=0`, { headers })
            .then((res) => {
                if (Array.isArray(res.data?.buyers)) {
                    setTopBuyers(res.data.buyers);
                    writeModCache(uid, { topBuyers: res.data.buyers });
                }
            })
            .catch(() => {});

        axios.get(`${API_URL}/api/admin/subscriptions/overview?excludeTest=1`, { headers })
            .then((res) => {
                if (res.data) {
                    setSubsData(res.data);
                    writeModCache(uid, { subsData: res.data });
                }
            })
            .catch(() => {});

        axios.get(`${API_URL}/api/admin/payments?limit=12`, { headers })
            .then((res) => {
                if (Array.isArray(res.data)) {
                    setPayments(res.data);
                    writeModCache(uid, { payments: res.data.slice(0, 12) });
                }
            })
            .catch(() => {});

        axios.get(`${API_URL}/api/admin/locked-photos`, { headers })
            .then((res) => {
                if (res.data) {
                    setLockedData(res.data);
                    writeModCache(uid, { lockedData: res.data });
                }
            })
            .catch(() => {});

        axios.get(`${API_URL}/api/admin/first-buyer-promise`, { headers })
            .then((res) => {
                if (res.data) {
                    setPromiseData(res.data);
                    writeModCache(uid, { promiseData: res.data });
                }
            })
            .catch(() => {});
    };

    const fetchOverview = async (silent = false, forceRefresh = false) => {
        if (!token) return;
        const uid = user?.id;
        const cached = readModCache(uid);
        if (!silent && !cached?.overview) setLoading(true);

        const headers = { Authorization: `Bearer ${token}` };
        fetchSecondaryWidgets(headers, uid);

        try {
            const ovRes = await axios.get(
                `${API_URL}/api/admin/moderator/overview${forceRefresh ? '?refresh=1' : ''}`,
                { headers }
            );
            if (ovRes?.data) {
                setOverviewError('');
                setOverview((prev) => {
                    const next = { ...prev, ...ovRes.data };
                    writeModCache(uid, { overview: next });
                    return next;
                });
            }
        } catch (err) {
            const status = err?.response?.status;
            const msg = err?.response?.data?.error || err?.message || 'Sunucuya ulaşılamadı';
            setOverviewError(`Hakediş verisi alınamadı${status ? ` (HTTP ${status})` : ''}: ${msg}`);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchOverview();

        const socket = io(SOCKET_URL, {
            auth: { token },
            transports: ['websocket', 'polling'],
        });

        let msgTimer = null;
        const refreshChatsOnly = () => {
            if (!token) return;
            clearTimeout(msgTimer);
            msgTimer = setTimeout(() => {
                const headers = { Authorization: `Bearer ${token}` };
                axios.get(`${API_URL}/api/chats/admin?limit=30`, { headers })
                    .then((r) => Array.isArray(r.data) && setChats(r.data))
                    .catch(() => {});
            }, 1500);
        };

        socket.on('new_payment', () => fetchOverview(true, true));
        socket.on('admin_payment_update', () => fetchOverview(true, true));
        socket.on('new_message', refreshChatsOnly);

        return () => {
            clearTimeout(msgTimer);
            socket.disconnect();
        };
    }, [token]);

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
    const unreadRegularsCount = regularChats.filter((c) => Number(c.unread_count || 0) > 0).length;
    const activeVipCount = Number(subsData?.activeSummary?.total || 0);
    const recentPayments = payments.slice(0, 6);
    const attributedPayments = payments.filter((p) => p.attr_chat_id || p.attr_operator_name).slice(0, 6);

    const lockedSummary = lockedData?.summary || {};
    const lockedEnabled = lockedData?.settings?.is_enabled;
    const promiseSummary = promiseData?.summary || {};
    const promiseEnabled = promiseData?.settings?.is_enabled;

    const todayNet = Number(overview.todayNet || 0);
    const grossToday = Number(overview.grossToday || 0);
    const todayModeratorShare = Number(overview.todayModeratorShare || 0);
    const yesterdayModeratorShare = Number(overview.yesterdayModeratorShare || 0);
    const sales7dList = Array.isArray(overview.sales7d) ? overview.sales7d : [];
    const fallbackToday = sales7dList.length > 0 ? sales7dList[sales7dList.length - 1] : null;
    const fallbackYesterday = sales7dList.length > 1 ? sales7dList[sales7dList.length - 2] : null;
    const platformTodayNet = Number(overview.platformTodayNet ?? fallbackToday?.net ?? 0);
    const platformTodayGross = Number(overview.platformTodayGross ?? fallbackToday?.gross ?? 0);
    const platformTodayOrders = Number(overview.platformTodayOrders ?? fallbackToday?.orders ?? 0);
    const platformYesterdayNet = Number(overview.platformYesterdayNet ?? fallbackYesterday?.net ?? 0);
    const platformYesterdayGross = Number(overview.platformYesterdayGross ?? fallbackYesterday?.gross ?? 0);
    const platformYesterdayOrders = Number(overview.platformYesterdayOrders ?? fallbackYesterday?.orders ?? 0);
    const platformTodayDeltaPct = Number(
        overview.platformTodayDeltaPct
        ?? (platformYesterdayNet > 0
            ? Number((((platformTodayNet - platformYesterdayNet) / platformYesterdayNet) * 100).toFixed(1))
            : (platformTodayNet > 0 ? 100 : 0))
    );
    const baseReceivable = Number(overview.baseReceivable ?? 0);
    const earnedSinceCutoff = Number(overview.earnedSinceCutoff || 0);
    const paidAmount = Number(overview.paidAmount || 0);
    const totalModeratorBalance = Number(overview.totalModeratorBalance ?? 0);
    const dailyTarget = Number(overview.dailyTarget || 0);
    const benchmarkVal = dailyTarget > 0 ? Number((dailyTarget * 0.5).toFixed(2)) : Math.max(1, yesterdayModeratorShare);
    const goalProgressPct = benchmarkVal > 0 ? Math.min(100, Math.round((todayModeratorShare / benchmarkVal) * 100)) : 0;

    const reminder = overview.contentReminder || {};
    const exploreSharedToday = Number(reminder.postsToday || 0) + Number(reminder.storiesToday || 0);
    const profilesAddedToday = Number(reminder.profilesToday || 0);
    const needsExploreReminder = exploreSharedToday === 0;
    const needsProfileReminder = profilesAddedToday === 0;

    const quickShortcuts = [
        { label: 'Sohbetler', sub: `${unreadChatsCount} okunmamış`, path: '/chats', icon: MessageSquare, accent: 'text-rose-300 bg-rose-500/10 border-rose-400/20' },
        { label: 'Profiller', sub: `${reminder.totalActiveProfiles || 0} aktif`, path: '/profiles', icon: UserSquare2, accent: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-400/20' },
        { label: 'Ödemeler', sub: `${overview.todayOrders || 0} bugün`, path: '/payments', icon: CreditCard, accent: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/20' },
        { label: 'Premium / Abonelik', sub: `${activeVipCount} aktif`, path: '/subscriptions', icon: Crown, accent: 'text-amber-300 bg-amber-500/10 border-amber-400/20' },
        { label: 'Otomasyonlar', sub: 'Foto & İlk Vaat', path: '/automations', icon: Sparkles, accent: 'text-rose-300 bg-rose-500/10 border-rose-400/20' },
        { label: 'Destek / Raporlar', sub: 'Rapor yönetimi', path: '/reports', icon: ShieldAlert, accent: 'text-amber-300 bg-amber-500/10 border-amber-400/20' },
        { label: 'Keşfet Yönetimi', sub: `${exploreSharedToday} bugün`, path: '/social', icon: Video, accent: 'text-pink-300 bg-pink-500/10 border-pink-400/20' },
        { label: 'Retention', sub: `${overview.todayDau ?? 0} günlük aktif`, path: '/retention', icon: Activity, accent: 'text-cyan-300 bg-cyan-500/10 border-cyan-400/20' },
    ];

    return (
        <div className="starloom-dashboard relative p-4 sm:p-8 space-y-6 max-w-[1460px] mx-auto w-full">
            {welcomeOverlay}

            {/* Header */}
            {overviewError && (
                <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
                    <span className="font-semibold">{overviewError}</span>
                    <button
                        type="button"
                        onClick={() => fetchOverview(false, true)}
                        className="px-3 py-1 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-[11px] font-black text-rose-100 shrink-0 cursor-pointer"
                    >
                        Tekrar Dene
                    </button>
                </div>
            )}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.22em] text-rose-300/80 mb-1">

                    </p>
                    <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                        Hoş geldiniz, {modDisplayName}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                        Bugünkü gelir, son 7 gün satış akışı, daimi müşteriler ve içerik hatırlatıcıları.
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
                </div>
            </div>

            {/* Bugünkü ve Dünkü Toplam Uygulama Geliri (Net & Brüt - Büyük Özet) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <button
                    type="button"
                    onClick={() => navigate('/payments')}
                    className="premium-card animate-card-in p-6 text-left group hover:border-emerald-400/35 cursor-pointer bg-gradient-to-br from-emerald-500/[0.08] via-[#090b16] to-[#090b16]"
                >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2.5">
                            <div className="p-2.5 rounded-2xl bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                                <TrendingUp size={20} />
                            </div>
                            <div>
                                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-emerald-300">Bugünkü Toplam Gelir</p>
                                <p className="text-[11px] text-slate-400 font-semibold">{platformTodayOrders} tamamlanan işlem • -%35 kesinti</p>
                            </div>
                        </div>
                        <DeltaBadge pct={platformTodayDeltaPct} suffix="düne göre" />
                    </div>

                    <div className="mt-5 grid grid-cols-2 gap-4 pt-4 border-t border-white/[0.06]">
                        <div>
                            <span className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 block">Bugünkü Net</span>
                            <span className="text-3xl sm:text-4xl font-black text-emerald-300 tracking-tight mt-1 block">
                                ₺{platformTodayNet.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                        <div className="border-l border-white/[0.06] pl-4">
                            <span className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 block">Bugünkü Brüt</span>
                            <span className="text-3xl sm:text-4xl font-black text-white tracking-tight mt-1 block">
                                ₺{platformTodayGross.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                    </div>
                </button>

                <button
                    type="button"
                    onClick={() => navigate('/payments')}
                    style={{ animationDelay: '60ms' }}
                    className="premium-card animate-card-in p-6 text-left group hover:border-sky-400/35 cursor-pointer bg-gradient-to-br from-sky-500/[0.07] via-[#090b16] to-[#090b16]"
                >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2.5">
                            <div className="p-2.5 rounded-2xl bg-sky-500/15 text-sky-300 border border-sky-400/25">
                                <CreditCard size={20} />
                            </div>
                            <div>
                                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-sky-300">Dünkü Toplam Gelir</p>
                                <p className="text-[11px] text-slate-400 font-semibold">{platformYesterdayOrders} tamamlanan işlem • -%35 kesinti</p>
                            </div>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-white/[0.05] text-slate-300 border border-white/10">
                            Dün Toplam
                        </span>
                    </div>

                    <div className="mt-5 grid grid-cols-2 gap-4 pt-4 border-t border-white/[0.06]">
                        <div>
                            <span className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 block">Dünkü Net</span>
                            <span className="text-3xl sm:text-4xl font-black text-sky-300 tracking-tight mt-1 block">
                                ₺{platformYesterdayNet.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                        <div className="border-l border-white/[0.06] pl-4">
                            <span className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 block">Dünkü Brüt</span>
                            <span className="text-3xl sm:text-4xl font-black text-slate-100 tracking-tight mt-1 block">
                                ₺{platformYesterdayGross.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                    </div>
                </button>
            </div>

            {/* 4 Primary KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {/* 1. Bugünkü Moderatör Kazancı (%35 Net -> %50 Pay) & Toplam Alacak (₺6.800 Dahil) */}
                <button
                    type="button"
                    onClick={() => navigate('/payments')}
                    style={{ animationDelay: '110ms' }}
                    className="premium-card animate-card-in p-5 text-left group hover:border-emerald-400/35 cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-2">
                        <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-400/20">
                            <DollarSign size={20} />
                        </div>
                        <DeltaBadge pct={overview.todayDeltaPct} suffix="düne göre" />
                    </div>
                    <div className="mt-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">Bugünkü Kazancınız</p>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 text-[9px] font-black">Sizin Alımlar • -%35 Net • %50</span>
                        </div>
                        <p className="text-3xl font-black text-white tracking-tight mt-0.5">
                            ₺{todayModeratorShare.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                            Brüt: <strong className="text-slate-200">₺{grossToday.toLocaleString('tr-TR')}</strong> • Net: <strong className="text-emerald-300">₺{todayNet.toLocaleString('tr-TR')}</strong> <span className="text-slate-500">({overview.todayOrders || 0} alım)</span>
                        </p>
                    </div>

                    {/* Total Receivable Highlight (6800 TL + New Accruals) */}
                    <div className="mt-3 p-2.5 rounded-xl bg-gradient-to-r from-emerald-500/[0.12] via-[#060813] to-rose-500/[0.08] border border-emerald-400/25">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300">Toplam Kazancınız</span>
                            <span className="text-base font-black text-white">
                                ₺{totalModeratorBalance.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                            ₺{baseReceivable.toLocaleString('tr-TR')} alacak + ₺{earnedSinceCutoff.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} yeni pay{paidAmount > 0 ? ` - ₺${paidAmount.toLocaleString('tr-TR')} ödenen` : ''}
                        </p>
                    </div>

                    {/* Daily Goal Progress Bar */}
                    <div className="mt-2.5 space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-bold">
                            <span className="text-slate-400">
                                {dailyTarget > 0
                                    ? `Günlük Pay Hedefi: ₺${Number((dailyTarget * 0.5).toFixed(0)).toLocaleString('tr-TR')}`
                                    : `Dünkü Kazancınız: ₺${yesterdayModeratorShare.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`}
                            </span>
                            <span className="text-emerald-300 font-black">%{goalProgressPct}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                            <div
                                className="h-full rounded-full bg-gradient-to-r from-rose-500 via-fuchsia-500 to-emerald-400 transition-all duration-700"
                                style={{ width: `${goalProgressPct}%` }}
                            />
                        </div>
                    </div>
                </button>

                {/* 2. Aktif Sohbetler */}
                <button
                    type="button"
                    onClick={() => navigate('/chats')}
                    style={{ animationDelay: '160ms' }}
                    className="premium-card animate-card-in p-5 text-left group hover:border-rose-400/35 cursor-pointer"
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
                    <div className="mt-auto pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">Son 30 konuşma</span>
                        <span className="text-[11px] font-black text-rose-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Sohbete Git <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>

                {/* 3. Daimi Müşteriler */}
                <button
                    type="button"
                    onClick={() => navigate('/chats')}
                    style={{ animationDelay: '210ms' }}
                    className="premium-card animate-card-in p-5 text-left group hover:border-amber-400/35 cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-400/20">
                            <Star size={20} />
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${unreadRegularsCount > 0 ? 'bg-amber-500/15 text-amber-300 border-amber-400/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'}`}>
                            {unreadRegularsCount > 0 ? `${unreadRegularsCount} mesaj bekliyor` : 'Daimi Takip'}
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Daimi Müşteriler</p>
                        <p className="text-3xl font-black text-white tracking-tight mt-1">{regularChats.length}</p>
                    </div>
                    <div className="mt-auto pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">VIP Üye: <strong className="text-white">{activeVipCount}</strong></span>
                        <span className="text-[11px] font-black text-amber-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Sohbetler <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>

                {/* 4. Otomasyonlar & Retention */}
                <button
                    type="button"
                    onClick={() => navigate('/automations')}
                    style={{ animationDelay: '260ms' }}
                    className="premium-card animate-card-in p-5 text-left group hover:border-fuchsia-400/35 cursor-pointer"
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
                    <div className="mt-auto pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">DAU: <strong className="text-fuchsia-300">{overview.todayDau ?? 0}</strong> aktif</span>
                        <span className="text-[11px] font-black text-fuchsia-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Otomasyonlar <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>
            </div>

            {/* Daily Task Reminder Strip: Explore Content & Add New Profile */}
            <div className={`rounded-3xl p-4 sm:p-5 border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${needsExploreReminder || needsProfileReminder
                    ? 'bg-gradient-to-r from-rose-500/[0.11] via-[#090b16]/95 to-amber-500/[0.08] border-rose-400/25'
                    : 'bg-[#090b16]/90 border-emerald-500/25'
                }`}>
                <div className="flex items-start sm:items-center gap-3.5">
                    <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${needsExploreReminder || needsProfileReminder
                            ? 'bg-rose-500/15 border-rose-400/30 text-rose-300'
                            : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                        }`}>
                        {needsExploreReminder || needsProfileReminder ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}
                    </div>
                    <div>
                        <h3 className="text-sm font-black text-white">
                            {needsExploreReminder || needsProfileReminder
                                ? 'Günlük Keşfet & Profil Hatırlatması'
                                : 'Bugünkü Keşfet & Profil Paylaşımları Güncel'}
                        </h3>
                        <p className="text-xs text-slate-300 mt-0.5">
                            Bugün Keşfet: <strong className={needsExploreReminder ? 'text-rose-300' : 'text-emerald-300'}>
                                {Number(reminder.postsToday || 0)} gönderi, {Number(reminder.storiesToday || 0)} hikaye
                            </strong>
                            {' • '}
                            Bugün Eklenen Profil: <strong className={needsProfileReminder ? 'text-amber-300' : 'text-emerald-300'}>
                                {profilesAddedToday} adet
                            </strong>
                            {' '}({reminder.totalActiveProfiles || 0} aktif profil)
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                        type="button"
                        onClick={() => navigate('/social')}
                        className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition cursor-pointer ${needsExploreReminder
                                ? 'bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white shadow-lg shadow-rose-950/35'
                                : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200'
                            }`}
                    >
                        <Video size={14} /> Keşfete İçerik Paylaş
                    </button>
                    <button
                        type="button"
                        onClick={() => navigate('/profiles')}
                        className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition cursor-pointer ${needsProfileReminder
                                ? 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200'
                                : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200'
                            }`}
                    >
                        <Plus size={14} /> Yeni Profil Ekle
                    </button>
                </div>
            </div>

            {/* Middle Grid: 7-Day Sales Chart + Attribution Summary */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left 1: Bugün & Son 7 Gün Satış Grafiği */}
                <div className="premium-card p-6 space-y-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2.5">
                            <TrendingUp size={18} className="text-rose-400" />
                            <div>
                                <h3 className="text-base font-black text-white">Son 7 Gün Satış Grafiği</h3>
                                <p className="text-[11px] text-slate-400">Günlük Net / Brüt gelir ve paket adedi</p>
                            </div>
                        </div>
                        <div className="bg-[#060813] p-1 rounded-xl border border-white/[0.07] flex gap-1">
                            <button
                                type="button"
                                onClick={() => setChartMetric('net')}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase cursor-pointer transition ${chartMetric === 'net' ? 'bg-rose-500/20 text-rose-200 border border-rose-400/30' : 'text-slate-400 hover:text-white'
                                    }`}
                            >
                                Net ₺
                            </button>
                            <button
                                type="button"
                                onClick={() => setChartMetric('gross')}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase cursor-pointer transition ${chartMetric === 'gross' ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30' : 'text-slate-400 hover:text-white'
                                    }`}
                            >
                                Brüt ₺
                            </button>
                        </div>
                    </div>

                    <div className="h-[220px] w-full">
                        {overview.sales7d && overview.sales7d.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={overview.sales7d} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                                    <defs>
                                        <linearGradient id="modSalesGrad" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor={chartMetric === 'net' ? '#f43f5e' : '#10b981'} stopOpacity={0.35} />
                                            <stop offset="95%" stopColor={chartMetric === 'net' ? '#f43f5e' : '#10b981'} stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                                    <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                                    <YAxis tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                                    <Tooltip
                                        contentStyle={{ backgroundColor: '#090b16', borderColor: 'rgba(255,255,255,0.1)', borderRadius: '14px', fontSize: '12px' }}
                                        formatter={(val, _, item) => [
                                            `₺${Number(val || 0).toLocaleString('tr-TR')} (${item?.payload?.orders || 0} alım)`,
                                            chartMetric === 'net' ? 'Net Gelir' : 'Brüt Gelir',
                                        ]}
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey={chartMetric}
                                        stroke={chartMetric === 'net' ? '#f43f5e' : '#10b981'}
                                        strokeWidth={2.5}
                                        fill="url(#modSalesGrad)"
                                    />
                                </AreaChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="h-full flex items-center justify-center text-xs text-slate-500">
                                Son 7 güne ait satış verisi bulunamadı.
                            </div>
                        )}
                    </div>
                </div>

                {/* Right 1: Hangi Mesaj / Profil Satış Getirdi */}
                <div className="premium-card p-6 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                            <CreditCard size={18} className="text-emerald-400" />
                            <div>
                                <h3 className="text-base font-black text-white">Alım Getiren Mesaj &amp; Profiller</h3>
                                <p className="text-[11px] text-slate-400">Satın alımı tetikleyen son profil ve mesajlar</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => navigate('/payments')}
                            className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                        >
                            Ödemeler <ArrowUpRight size={13} />
                        </button>
                    </div>

                    {(attributedPayments.length > 0 ? attributedPayments : recentPayments).length === 0 ? (
                        <div className="p-6 rounded-2xl bg-[#060813]/80 border border-white/[0.05] text-center text-xs text-slate-500">
                            Henüz alım kaydı bulunmuyor.
                        </div>
                    ) : (
                        <div className="space-y-2.5 max-h-[245px] overflow-y-auto pr-1">
                            {(attributedPayments.length > 0 ? attributedPayments : recentPayments).map((p) => {
                                const senderMeta = getAttributionSenderMeta(p);
                                const msgPreview = p.attr_chat_id
                                    ? formatAttributionMessage(p.attr_message_type, p.attr_message_content)
                                    : null;
                                return (
                                    <div key={p.id} className="p-3 rounded-2xl bg-[#060813]/85 border border-white/[0.06] flex items-center justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="text-xs font-black text-white uppercase truncate">{p.user_name || 'Üye'}</span>
                                                {p.attr_operator_name && (
                                                    <span className="text-[10px] font-bold text-rose-300 bg-rose-500/10 border border-rose-400/20 px-1.5 py-0.5 rounded">
                                                        → {p.attr_operator_name}
                                                    </span>
                                                )}
                                                {senderMeta && (
                                                    <span className={`text-[9px] font-black px-1.5 py-0.5 rounded border ${senderMeta.badgeClass}`}>
                                                        {senderMeta.label}
                                                    </span>
                                                )}
                                                <span className="text-[10px] font-bold text-amber-300">
                                                    {p.coin_amount > 0 ? `+${p.coin_amount} Coin` : (p.package_name || 'Paket')}
                                                </span>
                                            </div>
                                            <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                                {msgPreview || p.package_name || 'Satın alma'}
                                                {p.created_at ? ` • ${formatRelTime(p.created_at)}` : ''}
                                            </p>
                                        </div>
                                        {p.attr_chat_id && (
                                            <button
                                                type="button"
                                                onClick={() => navigate(`/chats?chatId=${p.attr_chat_id}`)}
                                                className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-200 text-[10px] font-black shrink-0 cursor-pointer"
                                            >
                                                Sohbet
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Bottom Grid: En Çok Alış Yapanlar + Daimi Müşteriler */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left 2: En Çok Alış Yapan Kullanıcılar */}
                <div className="premium-card p-6 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                            <Crown size={18} className="text-amber-400" />
                            <div>
                                <h3 className="text-base font-black text-white">En Çok Alış Yapan Kullanıcılar</h3>
                                <p className="text-[11px] text-slate-400">Alım adedi, güncel bakiye ve son paket</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => navigate('/chats')}
                            className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                        >
                            TOP50 <ArrowUpRight size={13} />
                        </button>
                    </div>

                    {topBuyers.length === 0 ? (
                        <div className="p-6 rounded-2xl bg-[#060813]/80 border border-white/[0.05] text-center text-xs text-slate-500">
                            Henüz alım yapan kullanıcı kaydı bulunmuyor.
                        </div>
                    ) : (
                        <div className="space-y-2.5">
                            {topBuyers.slice(0, 6).map((b, idx) => (
                                <div key={b.id} className="p-3 rounded-2xl bg-[#060813]/85 border border-white/[0.06] flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <span className="w-6 h-6 rounded-lg bg-amber-500/15 border border-amber-400/25 text-amber-300 text-[11px] font-black flex items-center justify-center shrink-0">
                                            {idx + 1}
                                        </span>
                                        <div className="min-w-0">
                                            <p className="text-xs font-black text-white uppercase truncate">{b.display_name || b.username || 'Üye'}</p>
                                            <p className="text-[11px] text-slate-400 truncate">
                                                {b.purchase_count} alım • <strong className="text-amber-300">{Number(b.balance || 0).toLocaleString('tr-TR')} Coin</strong>
                                                {b.last_package_name ? ` • ${b.last_package_name}` : ''}
                                            </p>
                                        </div>
                                    </div>
                                    {b.last_chat_id && (
                                        <button
                                            type="button"
                                            onClick={() => navigate(`/chats?chatId=${b.last_chat_id}`)}
                                            className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] hover:border-rose-400/30 text-slate-200 hover:text-rose-200 text-[10px] font-black shrink-0 cursor-pointer"
                                        >
                                            Sohbet
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Right 2: Daimi Müşteriler + Otomasyon Durumu */}
                <div className="space-y-6">
                    <div className="premium-card p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <Star size={18} className="text-emerald-400" />
                                <h3 className="text-base font-black text-white">Daimi Müşteriler ({regularChats.length})</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/chats')}
                                className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                            >
                                Tümü <ArrowUpRight size={13} />
                            </button>
                        </div>

                        {regularChats.length === 0 ? (
                            <div className="p-5 rounded-2xl bg-[#060813]/80 border border-white/[0.05] text-center text-xs text-slate-500">
                                Henüz daimi müşteri eklenmemiş.
                            </div>
                        ) : (
                            <div className="space-y-2 max-h-[210px] overflow-y-auto pr-1">
                                {regularChats.slice(0, 6).map((rc) => (
                                    <div key={rc.id} className="p-3 rounded-2xl bg-[#060813]/85 border border-white/[0.06] flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                                <span className="text-xs font-black text-white uppercase truncate">{rc.user_name}</span>
                                                <span className="text-[10px] font-bold text-rose-300 bg-rose-500/10 border border-rose-400/20 px-1.5 py-0.5 rounded truncate">
                                                    → {rc.operator_name || 'Operatör'}
                                                </span>
                                                {Number(rc.unread_count || 0) > 0 && (
                                                    <span className="bg-rose-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full">
                                                        {rc.unread_count}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[11px] text-slate-400 truncate mt-0.5">{rc.last_message || 'Sohbet kaydı'}</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => navigate(`/chats?chatId=${rc.id}`)}
                                            className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 text-[10px] font-black shrink-0 cursor-pointer"
                                        >
                                            Sohbet
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="premium-card p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Sparkles size={16} className="text-rose-400" />
                                <h3 className="text-sm font-black text-white">Otomasyon Durumu</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/automations')}
                                className="text-[11px] font-black text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                            >
                                Yönet <ArrowUpRight size={13} />
                            </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                                type="button"
                                onClick={() => navigate('/automations?tab=locked-photos')}
                                className="p-3.5 rounded-2xl bg-[#060813]/85 hover:bg-white/[0.04] border border-white/[0.06] text-left transition cursor-pointer"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <Lock size={14} className="text-rose-400" />
                                    <span className={`text-[9px] font-black px-2 py-0.5 rounded-full uppercase ${lockedEnabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/40 text-slate-400'}`}>
                                        {lockedEnabled ? 'Aktif' : 'Kapalı'}
                                    </span>
                                </div>
                                <p className="text-xs font-black text-white mt-2">Kilitli Foto Havuzu</p>
                                <p className="text-[10px] text-slate-400 mt-0.5">
                                    {(lockedData?.photos || []).filter((ph) => ph.is_active).length} aktif • {Number(lockedSummary.totalSent || 0)} gönderim
                                </p>
                            </button>
                            <button
                                type="button"
                                onClick={() => navigate('/automations?tab=first-buyer-promise')}
                                className="p-3.5 rounded-2xl bg-[#060813]/85 hover:bg-white/[0.04] border border-white/[0.06] text-left transition cursor-pointer"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <MessageCircleHeart size={14} className="text-amber-400" />
                                    <span className={`text-[9px] font-black px-2 py-0.5 rounded-full uppercase ${promiseEnabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/40 text-slate-400'}`}>
                                        {promiseEnabled ? 'Aktif' : 'Kapalı'}
                                    </span>
                                </div>
                                <p className="text-xs font-black text-white mt-2">İlk Alım Vaatleri</p>
                                <p className="text-[10px] text-slate-400 mt-0.5">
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
