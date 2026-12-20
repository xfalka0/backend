import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    Wallet,
    MessageSquare,
    Clock,
    TrendingUp,
    Sparkles,
    Megaphone,
    Coins,
    Target,
    ArrowUpRight,
    Zap,
    Mic,
    ShieldAlert,
    CheckCircle2,
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import axios from 'axios';
import io from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { DeltaBadge } from '../components/dashboard/KpiDetailDrawer';
import HeartLoader from '../components/HeartLoader';

const API_URL = '';
const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

const STAFF_CACHE_KEY = 'fiora_staff_ov_v1';

const readStaffCache = (uid) => {
    if (!uid) return null;
    try {
        const raw = sessionStorage.getItem(STAFF_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (String(parsed?.userId || '') !== String(uid)) return null;
        return parsed.data || null;
    } catch {
        return null;
    }
};

const writeStaffCache = (uid, data) => {
    if (!uid || !data) return;
    try {
        sessionStorage.setItem(STAFF_CACHE_KEY, JSON.stringify({ userId: String(uid), data, ts: Date.now() }));
    } catch {
        // Ignore storage quota issues
    }
};

const formatRelTime = (d) => {
    if (!d) return '';
    const diffMin = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
    if (Number.isNaN(diffMin) || diffMin < 0) return '';
    if (diffMin < 1) return 'az önce';
    if (diffMin < 60) return `${diffMin} dk`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `${diffH} sa`;
    return `${Math.floor(diffH / 24)} gün`;
};

const formatReplySpeed = (sec) => {
    const s = Math.max(0, Number(sec || 0));
    if (s === 0) return '—';
    if (s < 60) return `${s} sn`;
    const min = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${min} dk ${rem} sn` : `${min} dk`;
};

export default function StaffDashboard() {
    const { user, token } = useAuth();
    const navigate = useNavigate();
    const initialData = readStaffCache(user?.id);

    const [showIntro, setShowIntro] = useState(true);
    const [introFading, setIntroFading] = useState(false);

    const [loading, setLoading] = useState(() => !initialData);
    const [overviewError, setOverviewError] = useState('');
    const [chartMetric, setChartMetric] = useState('share'); // 'share' | 'net'
    const [data, setData] = useState(() => initialData || {
        grossToday: 0,
        grossYesterday: 0,
        todayNet: 0,
        yesterdayNet: 0,
        todayOrders: 0,
        sharePct: 35,
        todayShare: 0,
        yesterdayShare: 0,
        todayDeltaPct: 0,
        baseReceivable: 0,
        earnedSinceCutoff: 0,
        paidAmount: 0,
        totalBalance: 0,
        mySales7d: [],
        myRecentPayments: [],
        performance: { messagesToday: 0, chatsRepliedToday: 0, avgReplySec: 0, unansweredChatsCount: 0 },
        settings: {
            defaultSharePct: 35,
            dailyTargetShare: 500,
            dailyTargetMessages: 80,
            announcementTitle: 'Yönetim Duyurusu & Çalışma Kuralları',
            announcementText: '',
            coinGuide: [],
        },
    });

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
        const fadeTimer = setTimeout(() => setIntroFading(true), 3700);
        const closeTimer = setTimeout(() => {
            setShowIntro(false);
            setIntroFading(false);
        }, 4550);
        return () => {
            clearTimeout(fadeTimer);
            clearTimeout(closeTimer);
        };
    }, [showIntro]);

    const fetchOverview = async (silent = false, forceRefresh = false) => {
        if (!token) return;
        const uid = user?.id;
        const cached = readStaffCache(uid);
        if (!silent && !cached) setLoading(true);

        try {
            const res = await axios.get(
                `${API_URL}/api/admin/staff/overview${forceRefresh ? '?refresh=1' : ''}`,
                { headers: { Authorization: `Bearer ${token}` }, timeout: 25000 }
            );
            if (res?.data) {
                setOverviewError('');
                setData((prev) => {
                    const next = { ...prev, ...res.data };
                    writeStaffCache(uid, next);
                    return next;
                });
            }
        } catch (err) {
            if (!silent || !cached) {
                const status = err?.response?.status;
                const msg = err?.response?.data?.error || err?.message || 'Sunucuya ulaşılamadı';
                setOverviewError(`Personel özet verisi alınamadı${status ? ` (HTTP ${status})` : ''}: ${msg}`);
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchOverview();

        const socket = io(SOCKET_URL, {
            auth: { token, client: 'web-admin' },
            transports: ['websocket', 'polling'],
        });

        let msgTimer = null;
        const scheduleRefresh = () => {
            if (msgTimer) return;
            msgTimer = setTimeout(() => {
                msgTimer = null;
                fetchOverview(true, false);
            }, 5000);
        };

        socket.on('new_payment', () => fetchOverview(true, true));
        socket.on('admin_payment_update', () => fetchOverview(true, true));
        socket.on('new_message', scheduleRefresh);

        return () => {
            clearTimeout(msgTimer);
            socket.disconnect();
        };
    }, [token]);

    const staffName = user?.display_name || user?.username || 'Personel';

    const welcomeOverlay = showIntro
        ? createPortal(
            <div
                onClick={dismissIntro}
                className={`fixed inset-0 z-[9998] flex items-center justify-center bg-[#050714] overflow-hidden cursor-pointer select-none transition-all duration-700 ease-out ${introFading ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'}`}
            >
                <div
                    className="absolute inset-0 pointer-events-none"
                    style={{
                        background:
                            'radial-gradient(50% 44% at 24% 22%, rgba(99, 102, 241, 0.20) 0%, transparent 72%), ' +
                            'radial-gradient(46% 42% at 78% 26%, rgba(45, 212, 191, 0.14) 0%, transparent 72%), ' +
                            'radial-gradient(48% 40% at 50% 84%, rgba(192, 38, 211, 0.14) 0%, transparent 74%), ' +
                            'linear-gradient(155deg, #070a1a 0%, #050714 55%, #070615 100%)',
                    }}
                />
                <div className="relative text-center px-6 py-10 max-w-3xl">
                    <div className="absolute -inset-28 bg-gradient-to-tr from-violet-500/20 via-fuchsia-500/14 to-teal-400/12 blur-[100px] rounded-full pointer-events-none animate-soft-glow" />
                    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-28 bg-white/10 blur-[70px] rounded-full pointer-events-none animate-soft-glow" />

                    <p className="relative text-[11px] font-bold uppercase tracking-[0.42em] text-violet-300/85 staff-intro-eyebrow">
                        Fiora Personel
                    </p>

                    <h1 className="relative mt-4 py-2 text-3xl sm:text-5xl font-black leading-[1.3] tracking-tight sm:whitespace-nowrap text-transparent bg-clip-text staff-intro-title drop-shadow-[0_0_28px_rgba(139,92,246,0.32)]">
                        İyi Mesailer, {staffName}
                    </h1>

                    <div className="relative mx-auto mt-5 h-px w-52 bg-gradient-to-r from-transparent via-violet-400/75 to-transparent shadow-[0_0_14px_rgba(139,92,246,0.65)] animate-soft-line" />

                    <p className="relative mt-4 text-sm font-medium text-slate-300/80 staff-intro-subtitle">
                        Kişisel kazancınız, hedefleriniz ve günlük rehberiniz hazır.
                    </p>
                    <p className="relative mt-8 text-[10px] font-bold uppercase tracking-[0.28em] text-slate-500 animate-soft-rise-4">
                        Geçmek için tıklayın
                    </p>
                </div>
            </div>,
            document.body
        )
        : null;

    if (showIntro) {
        return welcomeOverlay;
    }

    if (loading) {
        return (
            <div className="min-h-[80vh] flex items-center justify-center">
                <HeartLoader size={58} label="Personel Özeti Yükleniyor..." />
            </div>
        );
    }

    const sharePct = Number(data.sharePct ?? 35);
    const todayShare = Number(data.todayShare || 0);
    const yesterdayShare = Number(data.yesterdayShare || 0);
    const grossToday = Number(data.grossToday || 0);
    const todayNet = Number(data.todayNet || 0);
    const grossYesterday = Number(data.grossYesterday || 0);
    const yesterdayNet = Number(data.yesterdayNet || 0);
    const baseReceivable = Number(data.baseReceivable || 0);
    const earnedSinceCutoff = Number(data.earnedSinceCutoff || 0);
    const paidAmount = Number(data.paidAmount || 0);
    const totalBalance = Number(data.totalBalance || 0);

    const perf = data.performance || {};
    const messagesToday = Number(perf.messagesToday || 0);
    const chatsRepliedToday = Number(perf.chatsRepliedToday || 0);
    const avgReplySec = Number(perf.avgReplySec || 0);
    const unansweredChatsCount = Number(perf.unansweredChatsCount || 0);

    const settings = data.settings || {};
    const dailyTargetShare = Number(settings.dailyTargetShare || 0);
    const dailyTargetMessages = Number(settings.dailyTargetMessages || 0);
    const shareProgressPct = dailyTargetShare > 0 ? Math.min(100, Math.round((todayShare / dailyTargetShare) * 100)) : 0;
    const msgProgressPct = dailyTargetMessages > 0 ? Math.min(100, Math.round((messagesToday / dailyTargetMessages) * 100)) : 0;

    const coinGuide = Array.isArray(settings.coinGuide) ? settings.coinGuide : [];
    const sales7d = Array.isArray(data.mySales7d) ? data.mySales7d : [];
    const recentPayments = Array.isArray(data.myRecentPayments) ? data.myRecentPayments : [];

    const quickShortcuts = [
        { label: 'Sohbetlere Git', sub: `${unansweredChatsCount} yanıt bekliyor`, path: '/chats', icon: MessageSquare, accent: 'text-rose-300 bg-rose-500/10 border-rose-400/20' },
        { label: 'Hızlı Cevaplar', sub: 'Hazır şablonlar', path: '/quick-replies', icon: Zap, accent: 'text-amber-300 bg-amber-500/10 border-amber-400/20' },
        { label: 'Sesli Mesajlar', sub: 'Kayıt havuzu', path: '/voice-messages', icon: Mic, accent: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-400/20' },
        { label: 'Destek / Raporlar', sub: 'Kullanıcı bildirimleri', path: '/reports', icon: ShieldAlert, accent: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/20' },
    ];

    return (
        <div className="starloom-dashboard relative p-4 sm:p-8 space-y-6 max-w-[1440px] mx-auto w-full">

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

            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.22em] text-rose-300/80 mb-1">
                        Personel Komuta Merkezi • %{sharePct} Komisyon
                    </p>
                    <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                        İyi mesailer, {staffName}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                        Kendi satışlarınızdan doğan günlük hakedişiniz, yanıt hızınız ve coin kullanım rehberi.
                    </p>
                </div>

                <div className="flex items-center gap-2.5 self-start sm:self-auto">
                    <button
                        type="button"
                        onClick={() => navigate('/chats')}
                        className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-xs font-black text-white shadow-lg shadow-rose-950/35 flex items-center gap-2 cursor-pointer"
                    >
                        <MessageSquare size={15} />
                        Sohbete Başla
                    </button>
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

            {/* Bugünkü Kazancınız - Büyük Özet Kartı */}
            <div className="premium-card animate-card-in p-6 sm:p-7 bg-gradient-to-br from-emerald-500/[0.11] via-[#090b16] to-fuchsia-500/[0.06] border-emerald-400/20">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="p-3.5 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-400/30 shadow-[0_0_24px_rgba(16,185,129,0.18)]">
                            <Wallet size={24} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-300">Bugünkü Kazancınız</p>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-[10px] font-black">
                                    %{sharePct} Pay
                                </span>
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5">{data.todayOrders || 0} tamamlanan alımdan gelen bugünkü payınız</p>
                        </div>
                    </div>
                    <DeltaBadge pct={data.todayDeltaPct} suffix="düne göre" />
                </div>

                <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                    <div className="lg:col-span-7 flex flex-col justify-between">
                        <div>
                            <p className="text-4xl sm:text-5xl font-black text-white tracking-tight">
                                ₺{todayShare.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </p>
                        </div>
                        <div className="mt-5 grid grid-cols-3 gap-3">
                            <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.06]">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">Brüt Satış</span>
                                <span className="text-base sm:text-lg font-black text-slate-100 mt-0.5 block">
                                    ₺{grossToday.toLocaleString('tr-TR')}
                                </span>
                            </div>
                            <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.06]">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">Net Tutar</span>
                                <span className="text-base sm:text-lg font-black text-emerald-300 mt-0.5 block">
                                    ₺{todayNet.toLocaleString('tr-TR')}
                                </span>
                            </div>
                            <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.06]">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">Alım Adedi</span>
                                <span className="text-base sm:text-lg font-black text-rose-300 mt-0.5 block">
                                    {data.todayOrders || 0} alım
                                </span>
                            </div>
                        </div>
                    </div>

                    <div className="lg:col-span-5 p-5 rounded-2xl bg-gradient-to-br from-emerald-500/[0.13] via-[#060813] to-rose-500/[0.09] border border-emerald-400/25 flex flex-col justify-between">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-black uppercase tracking-[0.18em] text-emerald-300">Toplam Bekleyen Alacak</span>
                            <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-bold text-slate-300">Güncel Bakiye</span>
                        </div>
                        <p className="text-3xl sm:text-4xl font-black text-white tracking-tight mt-2">
                            ₺{totalBalance.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </p>
                        <p className="text-xs text-slate-400 mt-2">
                            {baseReceivable > 0 ? `₺${baseReceivable.toLocaleString('tr-TR')} sabit + ` : ''}
                            ₺{earnedSinceCutoff.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} biriken
                            {paidAmount > 0 ? ` - ₺${paidAmount.toLocaleString('tr-TR')} ödenen` : ''}
                        </p>
                    </div>
                </div>
            </div>

            {/* 3 Secondary KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* 1. Dünkü Kazancınız */}
                <div style={{ animationDelay: '60ms' }} className="premium-card animate-card-in p-5 flex flex-col">
                    <div className="flex items-start justify-between gap-2">
                        <div className="p-3 rounded-2xl bg-sky-500/10 text-sky-400 border border-sky-400/20">
                            <TrendingUp size={20} />
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-white/[0.05] text-slate-300 border border-white/10">
                            Dün
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">Dünkü Kazancınız</p>
                        <p className="text-3xl font-black text-sky-300 tracking-tight mt-1">
                            ₺{yesterdayShare.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-1">
                            Brüt: <strong className="text-slate-200">₺{grossYesterday.toLocaleString('tr-TR')}</strong> • Net: <strong className="text-sky-300">₺{yesterdayNet.toLocaleString('tr-TR')}</strong>
                        </p>
                    </div>
                    <div className="mt-auto pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">Ödenen Toplam</span>
                        <span className="text-emerald-300 font-black">₺{paidAmount.toLocaleString('tr-TR')}</span>
                    </div>
                </div>

                {/* 3. Günlük Mesaj & Yanıt Hızı */}
                <button
                    type="button"
                    onClick={() => navigate('/chats')}
                    style={{ animationDelay: '120ms' }}
                    className="premium-card animate-card-in p-5 text-left group hover:border-rose-400/35 cursor-pointer flex flex-col"
                >
                    <div className="flex items-start justify-between gap-2">
                        <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-400 border border-rose-400/20">
                            <Clock size={20} />
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${unansweredChatsCount > 0 ? 'bg-rose-500/15 text-rose-300 border-rose-400/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'}`}>
                            {unansweredChatsCount > 0 ? `${unansweredChatsCount} bekleyen` : 'Hepsi yanıtlı'}
                        </span>
                    </div>
                    <div className="mt-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">Bugünkü Mesaj &amp; Hız</p>
                        <div className="flex items-baseline gap-2.5 mt-1">
                            <p className="text-3xl font-black text-white tracking-tight">{messagesToday}</p>
                            <span className="text-xs font-bold text-slate-400">mesaj ({chatsRepliedToday} sohbet)</span>
                        </div>
                    </div>
                    <div className="mt-auto pt-3 border-t border-white/[0.05] flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">Ort. Yanıt: <strong className="text-emerald-300">{formatReplySpeed(avgReplySec)}</strong></span>
                        <span className="text-[11px] font-black text-rose-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                            Sohbete Git <ArrowUpRight size={13} />
                        </span>
                    </div>
                </button>

                {/* 4. Günlük Sabit Hedefler */}
                <div style={{ animationDelay: '180ms' }} className="premium-card animate-card-in p-5 flex flex-col">
                    <div className="flex items-start justify-between gap-2">
                        <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-400/20">
                            <Target size={20} />
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/10 text-amber-300 border border-amber-400/25">
                            Günlük Hedef
                        </span>
                    </div>

                    <div className="mt-4 space-y-3">
                        <div>
                            <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                                <span className="text-slate-400">Kazanç Hedefi</span>
                                <span className="text-emerald-300 font-black">
                                    ₺{todayShare.toLocaleString('tr-TR', { maximumFractionDigits: 0 })} / ₺{dailyTargetShare.toLocaleString('tr-TR')}
                                </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-white/[0.06] overflow-hidden">
                                <div
                                    className="h-full rounded-full bg-gradient-to-r from-rose-500 to-emerald-400 transition-all duration-700"
                                    style={{ width: `${shareProgressPct}%` }}
                                />
                            </div>
                        </div>

                        <div>
                            <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                                <span className="text-slate-400">Mesaj Hedefi</span>
                                <span className="text-amber-300 font-black">
                                    {messagesToday} / {dailyTargetMessages} mesaj
                                </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-white/[0.06] overflow-hidden">
                                <div
                                    className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-amber-400 transition-all duration-700"
                                    style={{ width: `${msgProgressPct}%` }}
                                />
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Yönetim Duyurusu / Personel Kuralları */}
            {settings.announcementText && (
                <div className="rounded-3xl p-5 border border-rose-400/25 bg-gradient-to-r from-rose-500/[0.09] via-[#090b16]/95 to-fuchsia-500/[0.08] flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-rose-300 flex items-center justify-center shrink-0">
                        <Megaphone size={19} />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-sm font-black text-white">{settings.announcementTitle || 'Yönetim Duyurusu'}</h3>
                        <p className="text-xs sm:text-sm text-slate-300 mt-1 whitespace-pre-line leading-relaxed">
                            {settings.announcementText}
                        </p>
                    </div>
                </div>
            )}

            {/* Chart + Coin Guide Row */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* 7d Own Sales Chart */}
                <div className="lg:col-span-7 premium-card p-6 flex flex-col">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                        <div>
                            <h3 className="text-base font-black text-white flex items-center gap-2">
                                <TrendingUp size={18} className="text-emerald-400" />
                                Son 7 Günlük Kişisel Kazancınız
                            </h3>
                            <p className="text-xs text-slate-400 mt-0.5">Yalnızca sizin yazışmalarınızdan gelen satışlar.</p>
                        </div>
                        <div className="inline-flex rounded-xl bg-white/[0.04] border border-white/[0.07] p-1 self-start">
                            <button
                                type="button"
                                onClick={() => setChartMetric('share')}
                                className={`px-3 py-1 rounded-lg text-[11px] font-black transition cursor-pointer ${chartMetric === 'share' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30' : 'text-slate-400 hover:text-white'}`}
                            >
                                Payım (%{sharePct})
                            </button>
                            <button
                                type="button"
                                onClick={() => setChartMetric('net')}
                                className={`px-3 py-1 rounded-lg text-[11px] font-black transition cursor-pointer ${chartMetric === 'net' ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30' : 'text-slate-400 hover:text-white'}`}
                            >
                                Net TL
                            </button>
                        </div>
                    </div>

                    <div className="h-[260px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={sales7d} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                                <defs>
                                    <linearGradient id="staffSalesGrad" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor={chartMetric === 'share' ? '#10b981' : '#f43f5e'} stopOpacity={0.35} />
                                        <stop offset="95%" stopColor={chartMetric === 'share' ? '#10b981' : '#f43f5e'} stopOpacity={0} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                                <XAxis dataKey="label" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                                <YAxis stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `₺${v}`} />
                                <Tooltip
                                    contentStyle={{ backgroundColor: '#090b16', borderColor: 'rgba(244,63,94,0.28)', borderRadius: 16, fontSize: 12 }}
                                    formatter={(val) => [`₺${Number(val || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`, chartMetric === 'share' ? `Payım (%${sharePct})` : 'Net TL']}
                                    labelFormatter={(lbl) => `Tarih: ${lbl}`}
                                />
                                <Area
                                    type="monotone"
                                    dataKey={chartMetric}
                                    stroke={chartMetric === 'share' ? '#10b981' : '#f43f5e'}
                                    strokeWidth={2.5}
                                    fillOpacity={1}
                                    fill="url(#staffSalesGrad)"
                                />
                            </AreaChart>
                        </ResponsiveContainer>
                    </div>
                </div>

                {/* Coin & Ücret Rehberi */}
                <div className="lg:col-span-5 premium-card p-6 flex flex-col">
                    <div className="flex items-center justify-between gap-2 mb-4">
                        <div>
                            <h3 className="text-base font-black text-white flex items-center gap-2">
                                <Coins size={18} className="text-amber-400" />
                                Uygulama Coin Rehberi
                            </h3>
                            <p className="text-xs text-slate-400 mt-0.5">Kullanıcılardan düşen işlem coin tutarları</p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-400/25 text-[10px] font-black text-amber-300">
                            Bilgi Kartı
                        </span>
                    </div>

                    <div className="space-y-2 flex-1">
                        {coinGuide.map((item, idx) => (
                            <div
                                key={`${item.label}-${idx}`}
                                className="p-3 rounded-2xl bg-white/[0.025] border border-white/[0.06] flex items-center justify-between gap-3"
                            >
                                <div className="min-w-0">
                                    <p className="text-xs font-black text-white truncate">{item.label}</p>
                                    {item.desc && <p className="text-[11px] text-slate-400 truncate mt-0.5">{item.desc}</p>}
                                </div>
                                <span className="px-3 py-1 rounded-xl bg-amber-500/15 border border-amber-400/30 text-xs font-black text-amber-300 shrink-0">
                                    {Number(item.coins || 0).toLocaleString('tr-TR')} Coin
                                </span>
                            </div>
                        ))}
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center gap-2 text-[11px] text-slate-400">
                        <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                        <span>Kullanıcı sizin son yazdığınız sohbette alım yaptığında %{sharePct} net pay doğrudan hesabınıza yansır.</span>
                    </div>
                </div>
            </div>

            {/* Son Alımlarım + Hızlı Erişim */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-8 premium-card p-6">
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <h3 className="text-base font-black text-white">Sizin Üzerinizden Gelen Son Alımlar</h3>
                            <p className="text-xs text-slate-400 mt-0.5">Satışlardan doğan %{sharePct} personel payınız burada listelenir.</p>
                        </div>
                        <span className="text-xs font-black text-emerald-300">{recentPayments.length} kayıt</span>
                    </div>

                    {recentPayments.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-white/[0.07] rounded-2xl">
                            Henüz üzerinizde kayıtlı ödeme bulunmuyor. Sohbetlerde aktif yazıştıkça alımlar burada listelenir.
                        </div>
                    ) : (
                        <div className="space-y-2.5 max-h-[340px] overflow-y-auto custom-scrollbar pr-1">
                            {recentPayments.map((p) => (
                                <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => navigate(p.attr_chat_id ? `/chats?chatId=${p.attr_chat_id}` : '/chats')}
                                    className="w-full p-3.5 rounded-2xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] flex items-center justify-between gap-3 text-left transition cursor-pointer"
                                >
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-xs font-black text-white">{p.user_name}</span>
                                            {p.attr_operator_name && (
                                                <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/25 text-[10px] font-black text-rose-200">
                                                    {p.attr_operator_name}
                                                </span>
                                            )}
                                            <span className="text-[11px] text-slate-400">{p.package_name}</span>
                                        </div>
                                        <p className="text-[11px] text-slate-500 mt-0.5">
                                            Brüt ₺{Number(p.gross || 0).toLocaleString('tr-TR')} → Net ₺{Number(p.net || 0).toLocaleString('tr-TR')} • {formatRelTime(p.created_at)}
                                        </p>
                                    </div>
                                    <span className="px-3 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-xs font-black text-emerald-300 shrink-0">
                                        +₺{Number(p.staff_share || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <div className="lg:col-span-4 premium-card p-6">
                    <h3 className="text-base font-black text-white mb-4">Hızlı Araçlar</h3>
                    <div className="space-y-2.5">
                        {quickShortcuts.map((sc) => {
                            const Icon = sc.icon;
                            return (
                                <button
                                    key={sc.label}
                                    type="button"
                                    onClick={() => navigate(sc.path)}
                                    className="w-full p-3.5 rounded-2xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] hover:border-rose-400/25 flex items-center justify-between gap-3 text-left transition cursor-pointer group"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${sc.accent}`}>
                                            <Icon size={17} />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-xs font-black text-white truncate">{sc.label}</p>
                                            <p className="text-[11px] text-slate-400 truncate">{sc.sub}</p>
                                        </div>
                                    </div>
                                    <ArrowUpRight size={15} className="text-slate-500 group-hover:text-rose-300 transition shrink-0" />
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
}
