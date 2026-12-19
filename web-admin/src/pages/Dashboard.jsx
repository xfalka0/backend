import React, { useState, useEffect } from 'react';
import {
    DollarSign, Users, MessageCircle, Award, Loader2, Activity, UserPlus, LogIn,
    ShoppingCart, ShieldCheck, Mail, Target, Flame, Crown, Clock, Copy, Check,
    Sparkles, ArrowUpRight, Filter, Zap, Calendar
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { motion } from 'framer-motion';
import axios from 'axios';
import io from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import KpiDetailDrawer, { DeltaBadge } from '../components/dashboard/KpiDetailDrawer';
import { formatAttributionMessage, getAttributionSenderMeta } from '../utils/paymentAttribution';
import HeartLoader from '../components/HeartLoader';
import {
    CountUpNumber,
    MiniSparkline,
    CircularGoalGauge,
    SpotlightGlassCard,
    SlidingTabGroup,
} from '../components/MotionPrimitives';

const API_URL = import.meta.env.VITE_API_URL || '';
const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

export default function Dashboard() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const isOperator = user?.role === 'operator';

    const [showIntro, setShowIntro] = useState(() => !isOperator);
    const [introFading, setIntroFading] = useState(false);

    const [stats, setStats] = useState(null);
    const [personalStats, setPersonalStats] = useState({ today: { messages: 0, coins: 0 }, info: { pending_balance: 0, lifetime_earnings: 0 }, chart: [] });
    const [activities, setActivities] = useState([]);
    const [loading, setLoading] = useState(true);

    // Interactive States
    const [drawerTab, setDrawerTab] = useState(null);
    const [drawerRange, setDrawerRange] = useState(null);
    const openDrawer = (tab, range = null) => {
        setDrawerRange(range);
        setDrawerTab(tab);
    };
    const [leftTab, setLeftTab] = useState('funnel'); // 'funnel' | 'packages'
    const [funnelScope, setFunnelScope] = useState('all'); // 'all' | 'week7d'
    const [rightTab, setRightTab] = useState('payments'); // 'payments' | 'hot' | 'loyal'
    const [peakTab, setPeakTab] = useState('registrations'); // 'registrations' | 'revenue'
    const [newUserTab, setNewUserTab] = useState('today'); // 'today' | 'yesterday' | 'week' | 'month' | 'custom'
    const [customStart, setCustomStart] = useState(() => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10));
    const [customEnd, setCustomEnd] = useState(() => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10));
    const [customNewUsers, setCustomNewUsers] = useState(null);
    const [copiedSummary, setCopiedSummary] = useState(false);
    const [copiedYesterdaySummary, setCopiedYesterdaySummary] = useState(false);
    const [targetsInfo, setTargetsInfo] = useState(null);
    const [alertHealth, setAlertHealth] = useState(null);
    const [dailyRangeMode, setDailyRangeMode] = useState('14d'); // '14d' | '30d' | '90d' | 'all' | 'custom'
    const [dailyStart, setDailyStart] = useState(() => new Date(Date.now() + 3 * 3600 * 1000 - 29 * 86400000).toISOString().slice(0, 10));
    const [dailyEnd, setDailyEnd] = useState(() => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10));
    const [dailyHistoryRows, setDailyHistoryRows] = useState(null);
    const [dailyHistoryLoading, setDailyHistoryLoading] = useState(false);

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
        if (!showIntro || isOperator) return undefined;
        const fadeTimer = setTimeout(() => setIntroFading(true), 4000);
        const closeTimer = setTimeout(() => {
            setShowIntro(false);
            setIntroFading(false);
        }, 5000);
        return () => {
            clearTimeout(fadeTimer);
            clearTimeout(closeTimer);
        };
    }, [showIntro, isOperator]);

    const fetchDashboard = async () => {
        try {
            const token = localStorage.getItem('token');
            const headers = { Authorization: `Bearer ${token}` };

            if (isOperator) {
                const [statsRes, actsRes] = await Promise.all([
                    axios.get(`${API_URL}/api/admin/my-stats`, { headers }),
                    axios.get(`${API_URL}/api/admin/activities`, { headers })
                ]);
                setPersonalStats(statsRes.data);
                setActivities(actsRes.data);
            } else {
                const [statsRes, actsRes, tgtRes, altRes] = await Promise.all([
                    axios.get(`${API_URL}/api/admin/stats`, { headers }),
                    axios.get(`${API_URL}/api/admin/activities`, { headers }),
                    axios.get(`${API_URL}/api/admin/targets`, { headers }).catch(() => ({ data: null })),
                    axios.get(`${API_URL}/api/admin/alerts/status`, { headers }).catch(() => ({ data: null })),
                ]);
                setStats(statsRes.data);
                setActivities(actsRes.data);
                if (tgtRes?.data) setTargetsInfo(tgtRes.data);
                if (altRes?.data?.health) setAlertHealth(altRes.data.health);
            }
        } catch (err) {
            console.error('Dashboard Data Error:', err);
        } finally {
            setLoading(false);
        }
    };

    const fetchLivePulse = async () => {
        if (isOperator) return;
        try {
            const token = localStorage.getItem('token');
            if (!token) return;
            const res = await axios.get(`${API_URL}/api/admin/live-pulse`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (res?.data) {
                setStats((prev) => (prev ? { ...prev, livePulse: res.data } : prev));
            }
        } catch (err) {
            // Silent transient retry on next tick/event
        }
    };

    useEffect(() => {
        fetchDashboard();

        const socket = io(SOCKET_URL, {
            auth: { token: localStorage.getItem('token'), client: 'web-admin' },
            transports: ['websocket', 'polling']
        });

        let pulseTimer = null;
        const schedulePulseRefresh = (delayMs = 500) => {
            if (isOperator) return;
            clearTimeout(pulseTimer);
            pulseTimer = setTimeout(() => {
                fetchLivePulse();
            }, delayMs);
        };

        socket.on('new_activity', (newActivity) => {
            setActivities((prev) => [newActivity, ...prev].slice(0, 20));
            if (['free_messages_exhausted', 'push_unregistered', 'register', 'login'].includes(newActivity?.action_type)) {
                schedulePulseRefresh(400);
            }
        });

        socket.on('user_presence_changed', (payload) => {
            if (!payload?.role || payload.role === 'user') {
                schedulePulseRefresh(350);
            }
        });

        socket.on('admin_balance_update', () => {
            schedulePulseRefresh(450);
        });

        socket.on('new_payment', () => {
            if (!isOperator) fetchDashboard();
        });

        const intervalId = !isOperator
            ? setInterval(() => {
                if (document.visibilityState === 'visible') {
                    fetchLivePulse();
                }
            }, 10000)
            : null;

        return () => {
            clearTimeout(pulseTimer);
            if (intervalId) clearInterval(intervalId);
            socket.disconnect();
        };
    }, [isOperator]);

    const fetchCustomNewUsers = async () => {
        try {
            const token = localStorage.getItem('token');
            const res = await axios.get(`${API_URL}/api/admin/stats/range?start=${customStart}&end=${customEnd}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setCustomNewUsers(res.data?.users || null);
        } catch (err) {
            console.error('Custom range new users error:', err);
        }
    };

    const loadDailyReportHistory = async (mode, customS = dailyStart, customE = dailyEnd) => {
        setDailyRangeMode(mode);
        if (mode === '14d') {
            setDailyHistoryRows(null);
            return;
        }
        if (mode === 'custom' && (!customS || !customE)) return;
        setDailyHistoryLoading(true);
        try {
            const token = localStorage.getItem('token');
            const params = new URLSearchParams();
            if (mode === '30d') params.set('days', '30');
            else if (mode === '90d') params.set('days', '90');
            else if (mode === 'all') params.set('days', 'all');
            else if (mode === 'custom') {
                params.set('start', customS);
                params.set('end', customE);
            }
            const res = await axios.get(`${API_URL}/api/admin/stats/daily-report?${params.toString()}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (Array.isArray(res.data?.rows)) {
                setDailyHistoryRows(res.data.rows);
            }
        } catch (err) {
            console.error('Daily report history error:', err);
        } finally {
            setDailyHistoryLoading(false);
        }
    };

    const handleCopyWhatsappSummary = (mode = 'today') => {
        if (!stats) return;
        const isYesterday = mode === 'yesterday';
        const revB = stats.revenueBreakdown || {};
        const usrG = stats.userGrowth || {};
        const npPeriod = (isYesterday ? stats.newUsers?.periods?.yesterday : stats.newUsers?.periods?.today) || {};
        const npWeek = stats.newUsers?.periods?.week || {};
        const npMonth = stats.newUsers?.periods?.month || {};
        const mon = stats.monetization || {};
        const pulse = stats.livePulse || {};
        const adQ = stats.adQuality || {};
        const ds = (isYesterday ? stats.yesterdaySummary : stats.todaySummary) || {};

        const fmtTl = (v) => `₺${Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        const fmtDelta = (v) => `${Number(v || 0) >= 0 ? '+' : ''}${Number(v || 0)}%`;
        const targetDate = isYesterday ? new Date(Date.now() - 86400000) : new Date();
        const dateStr = targetDate.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric' });
        const periodLabel = isYesterday ? 'Dün' : 'Bugün';
        const netRevVal = isYesterday ? revB.yesterday : revB.today;
        const grossRevVal = isYesterday ? revB.grossYesterday : revB.grossToday;
        const ordersVal = isYesterday ? (revB.yesterdayOrders || 0) : (revB.todayOrders || 0);
        const regVal = isYesterday ? (npPeriod.count || usrG.yesterday || 0) : (npPeriod.count || 0);
        const onboardPct = regVal > 0 ? Math.round(((ds.onboarded || 0) / regVal) * 100) : 0;

        const dayPkgsStr = Array.isArray(ds.byPackage) && ds.byPackage.length > 0
            ? ds.byPackage.slice(0, 3).map((p, idx) => `${idx + 1}) ${p.name} (${p.orders} ad / ${fmtTl(p.revenue)})`).join(' • ')
            : (revB.byPackage?.[0]?.name || '-');
        const topCitiesStr = Array.isArray(usrG.topCities) && usrG.topCities.length > 0
            ? usrG.topCities.slice(0, 3).map((c) => `${c.city} (${c.count})`).join(', ')
            : '-';

        const lines = [
            `📊 *Fiora Detaylı ${isYesterday ? 'Dünün Özeti' : 'Gün Sonu Özeti'} (${dateStr})*`,
            `━━━━━━━━━━━━━━━━━━━━`,
            ``,
            `💰 *GELİR & SİPARİŞ*`,
            `• ${periodLabel} Ciro: *${fmtTl(netRevVal)} Net* (Brüt: ${fmtTl(grossRevVal)})`,
            `• ${periodLabel} Sipariş: *${ordersVal} sipariş* / *${ds.buyers || 0} ödeyen kişi* (Tekrar sipariş: ${ds.repeatOrders || 0}${!isYesterday ? ` | Düne göre: ${fmtDelta(revB.todayDeltaPct)}` : ''})`,
            ...(!isYesterday ? [`• Dün Ciro: ${fmtTl(revB.yesterday)} (${revB.yesterdayOrders || 0} sip.) | Bu Hafta: ${fmtTl(revB.week)} | Bu Ay: ${fmtTl(revB.month)}`] : [`• Bu Hafta: ${fmtTl(revB.week)} | Bu Ay: ${fmtTl(revB.month)}`]),
            `• Toplam Ciro: *${fmtTl(revB.total)} Net* (Brüt: ${fmtTl(revB.grossTotal)} | ${revB.totalOrders || 0} sipariş)`,
            ``,
            `📐 *ARPU / ARPPU & BİRİM EKONOMİ*`,
            `• ${periodLabel} ARPU (Kayıt Başı): *${fmtTl(ds.arpuReg)}* | ${periodLabel} ARPU (DAU): *${fmtTl(ds.arpuDau)}*`,
            `• ${periodLabel} ARPPU (Ödeyen Başı): *${fmtTl(ds.arppu)}* | ${periodLabel} Ort. Sepet (AOV): *${fmtTl(ds.aov)}*`,
            `• Genel ARPU: *${fmtTl(mon.arpu)}* | Genel ARPPU: *${fmtTl(mon.arppu)}* | Genel AOV: *${fmtTl(mon.avgOrderValue)}*`,
            `• İlk 30dk Ödeme: *%${adQ.within30mPctToday || 0}* (7g: %${adQ.within30mPct7d || 0}) | Ort. İlk Ödeme: *${adQ.avgMinutesToPay || 0} dk*`,
            ``,
            `👥 *KAYIT & DÖNÜŞÜM HUNİSİ*`,
            `• ${periodLabel} Kayıt: *${regVal}* (Erkek: ${ds.male || 0} | Kadın: ${ds.female || 0} | Önceki güne göre: ${fmtDelta(npPeriod.deltaPct)})`,
            `• Profil Tamamlama (${periodLabel}): *${ds.onboarded || 0}* (%${onboardPct}) | Mesaj Atan: *${ds.messagedUsers || 0}*`,
            `• ${periodLabel} Kayıtlardan Ödeyen: *${npPeriod.payingCount || 0} kişi* (%${npPeriod.payingRatePct || 0} dönüşüm | Kohort: ${fmtTl(npPeriod.revenue)})`,
            `• Bu Hafta: ${npWeek.count || 0} (%${npWeek.payingRatePct || 0}) | Bu Ay: ${npMonth.count || 0} (%${npMonth.payingRatePct || 0}) | Toplam Üye: *${usrG.total || 0}*`,
            `• Genel Dönüşüm: *%${mon.conversionRatePct || 0}* (${mon.payingUsers || 0} ödeyen) | Tekrar Alım: *%${mon.repeatRatePct || 0}* (${mon.repeatBuyers || 0} kişi)`,
            ``,
            `🔥 *AKTİVİTE & OPERASYON*`,
            `• Anlık Online: *${pulse.liveOnlineCount || 0}* | ${periodLabel} Aktif Üye (DAU): *${ds.dau || 0}*`,
            `• ${periodLabel} Kullanıcı Mesajı: *${ds.messagesCount || 0}* (${ds.messagedUsers || 0} farklı üye)`,
            `• Coin'i Biten Üye: *${usrG.zeroCoinUsers || 0}* | Aktif Premium: *${usrG.activePremiumUsers || 0}*`,
            ...(ds.lockedPhotos?.sent > 0
                ? [`• Kilitli Foto Oto (${periodLabel}): *${ds.lockedPhotos.sent}* gönderim • *${ds.lockedPhotos.unlocked}* açılma • *${ds.lockedPhotos.conversions}* satış`]
                : []),
            ...(ds.adSpend > 0
                ? [`• Reklam Harcaması (${periodLabel}): *${fmtTl(ds.adSpend)}* | ROAS: *${ds.roas || 0}x*`]
                : []),
            `• Numara Hook Dönüşümü: *%${pulse.aiHookConversionPct || 0}* (${pulse.aiHooksPaid || 0}/${pulse.aiHooksTotal || 0})`,
            ``,
            `🏆 *PAKETLER, ŞEHİR & HEDEF*`,
            `• ${periodLabel} En Çok Satanlar: ${dayPkgsStr}`,
            `• Genel Lider Paket: ${revB.byPackage?.[0]?.name || '-'} (%${revB.byPackage?.[0]?.sharePct || 0} pay)`,
            ...(targetsInfo?.target?.revenue_target > 0
                ? [`• Aylık Ciro Hedefi: *%${Math.round(((revB.month || 0) / targetsInfo.target.revenue_target) * 100)}* (${fmtTl(revB.month)} / ${fmtTl(targetsInfo.target.revenue_target)})`]
                : []),
            `• En Yoğun Şehirler: ${topCitiesStr}`,
        ];

        const text = lines.join('\n');
        navigator.clipboard?.writeText(text);
        if (isYesterday) {
            setCopiedYesterdaySummary(true);
            setTimeout(() => setCopiedYesterdaySummary(false), 2500);
        } else {
            setCopiedSummary(true);
            setTimeout(() => setCopiedSummary(false), 2500);
        }
    };

    const adminTitleName = user?.display_name || (user?.username?.toLowerCase().includes('furkan') ? 'Furkan Bey' : 'Furkan Bey');

    const welcomeOverlay = showIntro && !isOperator ? (
        <div
            onClick={dismissIntro}
            className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#05060f]/95 backdrop-blur-2xl cursor-pointer transition-all duration-1000 ease-out ${introFading ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'}`}
        >
            <div className="relative text-center px-6 py-10 max-w-3xl">
                {/* Soft breathing ambient light */}
                <div className="absolute -inset-28 bg-gradient-to-tr from-rose-500/18 via-fuchsia-500/14 to-emerald-400/10 blur-[100px] rounded-full pointer-events-none animate-soft-glow" />
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-28 bg-white/10 blur-[70px] rounded-full pointer-events-none animate-soft-glow" />

                <p className="relative text-[11px] font-bold uppercase tracking-[0.42em] text-rose-300/80 animate-soft-rise-1">
                    Yönetim Özeti
                </p>

                <h1 className="relative mt-4 py-2 text-3xl sm:text-5xl font-black leading-[1.3] tracking-tight sm:whitespace-nowrap text-transparent bg-clip-text soft-shimmer-text opacity-0 drop-shadow-[0_0_28px_rgba(244,114,182,0.28)]">
                    Hoş geldiniz, {adminTitleName}
                </h1>

                <div className="relative mx-auto mt-5 h-px w-52 bg-gradient-to-r from-transparent via-rose-400/65 to-transparent shadow-[0_0_14px_rgba(244,63,94,0.65)] animate-soft-line" />

                <p className="relative mt-4 text-sm font-medium text-slate-400 animate-soft-rise-3">
                    Canlı gelir ve günlük analizleriniz hazırlanıyor...
                </p>
            </div>
        </div>
    ) : null;

    // Operator legacy dashboard preserved cleanly
    if (isOperator) {
        if (loading) {
            return <div className="p-20 flex justify-center"><HeartLoader size={56} label="Yükleniyor..." /></div>;
        }
        const operatorStatItems = [
            { title: 'Bugünkü Mesajlarım', value: personalStats.today.messages || 0, icon: <MessageCircle />, color: 'text-blue-400', bg: 'bg-blue-500/10' },
            { title: 'Bugünkü Kazancım', value: `${personalStats.today.coins || 0} Coin`, icon: <Award />, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
            { title: 'Genel Bakiyem', value: `${personalStats.info.pending_balance || 0} Coin`, icon: <DollarSign />, color: 'text-orange-400', bg: 'bg-orange-500/10' },
            { title: 'Toplam Kazanç', value: `${personalStats.info.lifetime_earnings || 0} Coin`, icon: <Target />, color: 'text-purple-400', bg: 'bg-purple-500/10' },
        ];
        return (
            <div className="p-10 space-y-10 animate-fade-up">
                <div>
                    <h2 className="text-4xl font-black text-white tracking-tight">Hoş Geldin, Personel</h2>
                    <p className="text-slate-500 font-bold text-sm mt-1">Bugünkü performansını ve kazançlarını buradan takip edebilirsin.</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
                    {operatorStatItems.map((stat, i) => (
                        <div key={i} className="premium-card">
                            <div className="flex items-center gap-5">
                                <div className={`p-4 rounded-2xl ${stat.bg} ${stat.color}`}>{stat.icon}</div>
                                <div>
                                    <p className="text-slate-500 text-[10px] font-black uppercase tracking-[0.2em] mb-1">{stat.title}</p>
                                    <p className="text-3xl font-black text-white tracking-tighter italic">{stat.value}</p>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
                <div className="premium-card p-8 h-[320px]">
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={personalStats.chart}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(255,255,255,0.03)" />
                            <XAxis dataKey="label" stroke="#475569" fontSize={11} />
                            <YAxis stroke="#475569" fontSize={11} />
                            <Tooltip />
                            <Area type="monotone" dataKey="value" stroke="#3b82f6" fill="#3b82f633" strokeWidth={3} />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>
        );
    }

    const revB = stats?.revenueBreakdown || {};
    const usrG = stats?.userGrowth || {};
    const mon = stats?.monetization || {};
    const pulse = stats?.livePulse || {};
    const adQ = stats?.adQuality || {};
    const funnelData = stats?.funnel?.[funnelScope] || {};

    const funnelSteps = [
        { key: 'registered', label: 'Kayıt Oldu', value: funnelData.registered || 0, color: 'from-blue-600 to-indigo-500' },
        { key: 'onboarded', label: 'Profil Tamamladı', value: funnelData.onboarded || 0, color: 'from-indigo-500 to-purple-500' },
        { key: 'messaged', label: 'İlk Mesajı Attı', value: funnelData.messaged || 0, color: 'from-purple-500 to-fuchsia-500' },
        { key: 'exhausted', label: 'Ücretsiz Hak / Coin Bitti', value: funnelData.exhausted || 0, color: 'from-amber-500 to-orange-500' },
        { key: 'paid', label: 'İlk Ödemeyi Yaptı', value: funnelData.paid || 0, color: 'from-emerald-500 to-teal-400' },
        { key: 'repeat', label: 'Tekrar Satın Aldı (2+)', value: funnelData.repeat || 0, color: 'from-pink-500 to-rose-400' }
    ];
    const funnelMax = Math.max(1, funnelSteps[0]?.value || 1);

    const activePeriodStats = newUserTab === 'custom' && customNewUsers
        ? {
            count: customNewUsers.total,
            deltaPct: customNewUsers.deltaPct,
            payingCount: customNewUsers.payingCount,
            payingRatePct: customNewUsers.payingRatePct,
            revenue: customNewUsers.cohortRevenue
          }
        : (stats?.newUsers?.periods?.[newUserTab] || { count: 0, deltaPct: 0, payingCount: 0, payingRatePct: 0, revenue: 0 });

    const activeNewUserList = newUserTab === 'custom' && customNewUsers
        ? (customNewUsers.list || [])
        : (stats?.newUsers?.lists?.[newUserTab] || []);

    const peakSeries = stats?.peakHours || [];
    const maxPeakVal = Math.max(1, ...peakSeries.map((h) => (peakTab === 'revenue' ? h.revenue : h.registrations)));
    const topPeakHour = peakSeries.reduce((best, cur) => ((peakTab === 'revenue' ? cur.revenue : cur.registrations) > (peakTab === 'revenue' ? best.revenue : best.registrations) ? cur : best), peakSeries[0] || { label: '00:00', registrations: 0, revenue: 0 });

    const dailyAsc = Array.isArray(stats?.dailyReport) ? [...stats.dailyReport].slice(0, 10).reverse() : [];
    const revSpark = dailyAsc.map((d) => Number(d.totalRevenue || 0));
    const userSpark = dailyAsc.map((d) => Number(d.registered || 0));
    const ordersSpark = dailyAsc.map((d) => Number(d.totalOrders || 0));
    const pulseSpark = peakSeries.length >= 2 ? peakSeries.slice(-12).map((h) => Number(h.registrations || 0)) : [1, 2, 2, 3, 4, 3, 5];
    const hasRevenueTarget = Number(targetsInfo?.target?.revenueTarget || 0) > 0;
    const goalGaugePct = hasRevenueTarget
        ? Math.min(100, Math.round(Number(targetsInfo?.target?.revenueProgressPct || 0)))
        : (Number(revB.yesterday || 0) > 0
            ? Math.min(100, Math.round((Number(revB.today || 0) / Number(revB.yesterday)) * 100))
            : (Number(revB.today || 0) > 0 ? 100 : 0));

    return (
        <div className="starloom-dashboard relative p-6 md:p-10 space-y-8">
            {welcomeOverlay}

            {loading ? (
                !showIntro && <div className="p-20 flex justify-center"><HeartLoader size={60} label="Panel Hazırlanıyor..." /></div>
            ) : (
                <>
            {/* Header */}
            <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
                <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                        <span className="text-[11px] font-black uppercase tracking-[0.3em] text-cyan-400">Yönetim Özeti</span>
                        <span className="text-slate-600">•</span>
                        <span className="text-xs font-bold text-slate-400">Hoş geldiniz, {adminTitleName}</span>
                    </div>
                    <h2 className="text-3xl md:text-4xl font-black text-white tracking-tight">Genel Bakış</h2>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                    <button
                        type="button"
                        onClick={() => handleCopyWhatsappSummary('today')}
                        className="px-4 py-2.5 rounded-2xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-indigo-200 text-xs font-black flex items-center gap-2 transition active:scale-95 backdrop-blur-xl"
                    >
                        {copiedSummary ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
                        <span>{copiedSummary ? 'Özet Kopyalandı!' : 'Gün Sonu Özeti Kopyala'}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => handleCopyWhatsappSummary('yesterday')}
                        className="px-4 py-2.5 rounded-2xl bg-cyan-500/12 hover:bg-cyan-500/22 border border-cyan-400/25 text-cyan-200 text-xs font-black flex items-center gap-2 transition active:scale-95 backdrop-blur-xl"
                    >
                        {copiedYesterdaySummary ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
                        <span>{copiedYesterdaySummary ? 'Dünün Özeti Kopyalandı!' : 'Dünün Özeti Kopyala'}</span>
                    </button>

                    <button
                        type="button"
                        onClick={replayIntro}
                        className="px-3.5 py-2.5 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-indigo-300/15 text-slate-300 text-xs font-bold flex items-center gap-1.5 transition backdrop-blur-xl"
                        title="Karşılamayı Tekrar Oynat"
                    >
                        <Sparkles size={14} className="text-cyan-400" />
                    </button>

                    <div className="px-4 py-2.5 bg-emerald-500/[0.09] rounded-2xl border border-emerald-400/25 flex items-center gap-2 backdrop-blur-xl">
                        <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                        </span>
                        <span className="text-[11px] font-black text-emerald-300 uppercase tracking-[0.2em]">Sistem Yayında</span>
                    </div>
                </div>
            </motion.div>

            {/* Scheduler Missed Day Warning */}
            {alertHealth?.hasLogsTable && alertHealth?.yesterdayMissed && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-4 flex-wrap">
                    <div className="text-xs text-amber-200">
                        <strong className="text-amber-300 uppercase tracking-wider">Gün Sonu Özeti Uyarısı:</strong>{' '}
                        Dün otomatik 22:00 e-posta özeti tetiklenmemiş görünüyor (Bugün: {alertHealth.todayRunCount} kez çalıştı).
                    </div>
                    <button
                        type="button"
                        onClick={() => navigate('/settings')}
                        className="px-3.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-black"
                    >
                        Özet & Alarm Ayarlarına Git
                    </button>
                </div>
            )}

            {/* Row 1: 4 Starloom Bento Glass KPI Cards with Count-Up & Sparklines */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
                {/* 1. Toplam Gelir */}
                <SpotlightGlassCard
                    as="button"
                    delay={0.04}
                    spotlightColor="rgba(52, 211, 153, 0.16)"
                    onClick={() => openDrawer('revenue')}
                    className="p-6 text-left group cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 shadow-[0_0_20px_-6px_rgba(99,102,241,0.55)]">
                            <DollarSign size={20} />
                        </div>
                        <DeltaBadge pct={revB.todayDeltaPct} suffix="düne göre" />
                    </div>
                    <div className="mt-4 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Toplam Net Gelir</p>
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-black uppercase">-%35</span>
                            </div>
                            <p className="text-2xl xl:text-[28px] font-black text-white tracking-tight mt-1 leading-none">
                                <CountUpNumber value={revB.total || 0} prefix="₺" />
                            </p>
                        </div>
                        <MiniSparkline data={revSpark} colorFrom="#6366f1" colorTo="#34d399" width={92} height={32} />
                    </div>
                    <div className="mt-4 pt-3 border-t border-indigo-300/10 flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold truncate">
                            Bugün: <strong className="text-emerald-300 tabular-nums">₺{(revB.today || 0).toLocaleString('tr-TR')}</strong>{' '}
                            <span className="text-[10px] text-slate-500">(Brüt ₺{(revB.grossTotal || 0).toLocaleString('tr-TR')})</span>
                        </span>
                        <span className="text-[11px] font-black text-cyan-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform shrink-0">
                            Detay <ArrowUpRight size={13} />
                        </span>
                    </div>
                </SpotlightGlassCard>

                {/* 2. Kullanıcı Sayısı */}
                <SpotlightGlassCard
                    as="button"
                    delay={0.10}
                    spotlightColor="rgba(34, 211, 238, 0.16)"
                    onClick={() => openDrawer('users')}
                    className="p-6 text-left group cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 shadow-[0_0_20px_-6px_rgba(34,211,238,0.55)]">
                            <Users size={20} />
                        </div>
                        <DeltaBadge pct={usrG.todayDeltaPct} suffix="düne göre" />
                    </div>
                    <div className="mt-4 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Kullanıcı Sayısı</p>
                                {(usrG.total || 0) < 30 && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] font-black">az veri</span>
                                )}
                            </div>
                            <p className="text-2xl xl:text-[28px] font-black text-white tracking-tight mt-1 leading-none">
                                <CountUpNumber value={usrG.total || 0} />
                            </p>
                        </div>
                        <MiniSparkline data={userSpark} colorFrom="#3b82f6" colorTo="#22d3ee" width={92} height={32} />
                    </div>
                    <div className="mt-4 pt-3 border-t border-indigo-300/10 flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">
                            Bugün: <strong className="text-cyan-300 tabular-nums">+{usrG.today || 0} üye</strong>
                        </span>
                        <span className="text-[11px] font-black text-cyan-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform shrink-0">
                            Detay <ArrowUpRight size={13} />
                        </span>
                    </div>
                </SpotlightGlassCard>

                {/* 3. Ödeme Dönüşümü & ARPPU */}
                <SpotlightGlassCard
                    as="button"
                    delay={0.16}
                    spotlightColor="rgba(168, 85, 247, 0.18)"
                    onClick={() => openDrawer('conversion')}
                    className="p-6 text-left group cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-violet-500/15 text-violet-300 border border-violet-400/25 shadow-[0_0_20px_-6px_rgba(168,85,247,0.55)]">
                            <Award size={20} />
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-violet-500/15 text-violet-200 border border-violet-400/30 tabular-nums">
                            {revB.totalOrders || 0} Sipariş
                        </span>
                    </div>
                    <div className="mt-4 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Dönüşüm & ARPPU</p>
                                {(usrG.total || 0) < 30 && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] font-black">az veri</span>
                                )}
                            </div>
                            <div className="flex items-baseline gap-2 mt-1">
                                <p className="text-2xl xl:text-[28px] font-black text-white tracking-tight leading-none">
                                    <CountUpNumber value={mon.conversionRatePct || 0} prefix="%" decimals={1} />
                                </p>
                                <span className="text-[11px] font-bold text-violet-300">({mon.payingUsers || 0})</span>
                            </div>
                        </div>
                        <MiniSparkline data={ordersSpark} colorFrom="#a855f7" colorTo="#ec4899" width={88} height={32} />
                    </div>
                    <div className="mt-4 pt-3 border-t border-indigo-300/10 flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold">
                            ARPPU: <strong className="text-white tabular-nums">₺{(mon.arppu || 0).toLocaleString('tr-TR')}</strong>
                        </span>
                        <span className="text-[11px] font-black text-violet-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform shrink-0">
                            Paketler <ArrowUpRight size={13} />
                        </span>
                    </div>
                </SpotlightGlassCard>

                {/* 4. Canlı Nabız & Fırsat Radarı */}
                <SpotlightGlassCard
                    as="button"
                    delay={0.22}
                    spotlightColor="rgba(45, 212, 191, 0.16)"
                    onClick={() => openDrawer('pulse')}
                    className="p-6 text-left group cursor-pointer"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="p-3 rounded-2xl bg-teal-500/15 text-teal-300 border border-teal-400/25 shadow-[0_0_20px_-6px_rgba(45,212,191,0.55)]">
                            <Flame size={20} />
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" /> Canlı
                        </span>
                    </div>
                    <div className="mt-4 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Canlı Aktiflik</p>
                            <div className="flex items-baseline gap-2 mt-1">
                                <p className="text-2xl xl:text-[28px] font-black text-white tracking-tight leading-none">
                                    <CountUpNumber value={pulse.liveOnlineCount || 0} />
                                </p>
                                <span className="text-xs font-bold text-slate-400">aktif üye</span>
                            </div>
                        </div>
                        <MiniSparkline data={pulseSpark} colorFrom="#14b8a6" colorTo="#34d399" width={88} height={32} />
                    </div>
                    <div className="mt-4 pt-3 border-t border-indigo-300/10 flex items-center justify-between text-xs">
                        <span className="text-slate-400 font-semibold truncate">
                            0 Coin: <strong className="text-amber-300 tabular-nums">{pulse.exhausted24h || 0}</strong> • Silen: <strong className="text-rose-400 tabular-nums">{pulse.pushUnregistered24h || 0}</strong>
                        </span>
                        <span className="text-[11px] font-black text-teal-300 flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform shrink-0">
                            Radar <ArrowUpRight size={13} />
                        </span>
                    </div>
                </SpotlightGlassCard>
            </div>

            {/* Period Comparison & Starloom Circular Goal Strip */}
            {targetsInfo && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <SpotlightGlassCard delay={0.18} spotlightColor="rgba(99, 102, 241, 0.16)" className="p-5 flex flex-col justify-between space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-widest text-indigo-300">Bu Hafta vs Geçen Hafta</span>
                            <DeltaBadge pct={targetsInfo.comparisons?.weekVsPrevWeek?.revenue?.deltaPct} />
                        </div>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="text-2xl font-black text-white">
                                <CountUpNumber value={targetsInfo.comparisons?.weekVsPrevWeek?.revenue?.current || 0} prefix="₺" />
                            </span>
                            <span className="text-slate-400 tabular-nums">
                                {targetsInfo.comparisons?.weekVsPrevWeek?.registrations?.current || 0} kayıt • %{targetsInfo.comparisons?.weekVsPrevWeek?.conversionPct?.current || 0} dönüşüm
                            </span>
                        </div>
                    </SpotlightGlassCard>

                    <SpotlightGlassCard delay={0.22} spotlightColor="rgba(56, 189, 248, 0.16)" className="p-5 flex flex-col justify-between space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300">Bu Ay vs Geçen Ay</span>
                            <DeltaBadge pct={targetsInfo.comparisons?.monthVsPrevMonth?.revenue?.deltaPct} />
                        </div>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="text-2xl font-black text-white">
                                <CountUpNumber value={targetsInfo.comparisons?.monthVsPrevMonth?.revenue?.current || 0} prefix="₺" />
                            </span>
                            <span className="text-slate-400 tabular-nums">
                                {targetsInfo.comparisons?.monthVsPrevMonth?.registrations?.current || 0} kayıt • %{targetsInfo.comparisons?.monthVsPrevMonth?.conversionPct?.current || 0} dönüşüm
                            </span>
                        </div>
                    </SpotlightGlassCard>

                    <SpotlightGlassCard
                        as="button"
                        delay={0.26}
                        spotlightColor="rgba(52, 211, 153, 0.16)"
                        onClick={() => navigate('/analytics')}
                        className="p-5 text-left cursor-pointer"
                    >
                        <div className="flex items-center gap-4">
                            <CircularGoalGauge
                                percent={goalGaugePct}
                                size={78}
                                strokeWidth={7}
                                label={hasRevenueTarget ? 'aylık' : 'düne'}
                            />
                            <div className="flex-1 min-w-0 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300 truncate">
                                        Hedef ({targetsInfo.monthKey})
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[9.5px] font-black text-emerald-300 shrink-0">
                                        ● Canlı
                                    </span>
                                </div>
                                <p className="text-xs font-bold text-slate-300 tabular-nums truncate">
                                    Tahmin: <strong className="text-white">₺{(targetsInfo.target?.forecastRevenue || 0).toLocaleString('tr-TR')}</strong>
                                </p>
                                <div className="h-1.5 bg-slate-800/90 rounded-full overflow-hidden">
                                    <motion.div
                                        initial={{ width: 0 }}
                                        animate={{ width: `${Math.min(100, goalGaugePct)}%` }}
                                        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                                        className="h-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 rounded-full"
                                    />
                                </div>
                                <p className="text-[10.5px] text-slate-400 flex justify-between tabular-nums">
                                    <span>₺{(targetsInfo.target?.actualRevenue || 0).toLocaleString('tr-TR')} / {hasRevenueTarget ? `₺${targetsInfo.target.revenueTarget.toLocaleString('tr-TR')}` : 'Hedef ekle →'}</span>
                                    <span>{targetsInfo.target?.actualRegistrations || 0} üye</span>
                                </p>
                            </div>
                        </div>
                    </SpotlightGlassCard>
                </div>
            )}

            {/* Row 2: Actionable Decision Modules with Spring Sliding Tabs & Animated Bars */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                {/* Left Module: Dönüşüm Hunisi & İlk 30dk Reklam Kalitesi + Paket Payı */}
                <SpotlightGlassCard delay={0.2} spotlightColor="rgba(99, 102, 241, 0.14)" className="p-6 md:p-7">
                    <div className="flex flex-col justify-between h-full space-y-6">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                        <SlidingTabGroup
                            layoutId="dashboard-left-tab"
                            activeId={leftTab}
                            onChange={setLeftTab}
                            items={[
                                { id: 'funnel', label: 'Dönüşüm Hunisi', icon: <Filter size={13} /> },
                                { id: 'packages', label: 'Paket Payı' },
                            ]}
                        />

                        {leftTab === 'funnel' && (
                            <SlidingTabGroup
                                layoutId="dashboard-funnel-scope"
                                activeId={funnelScope}
                                onChange={setFunnelScope}
                                pillClassName="bg-white/15 border border-white/15"
                                items={[
                                    { id: 'all', label: 'Tümü' },
                                    { id: 'week7d', label: 'Son 7 Gün' },
                                ]}
                            />
                        )}
                    </div>

                    {leftTab === 'funnel' ? (
                        <div className="space-y-3">
                            {funnelSteps.map((step, i) => {
                                const prevVal = i > 0 ? (funnelSteps[i - 1].value || 0) : step.value;
                                const stepPct = prevVal > 0 ? Math.round((step.value / prevVal) * 100) : 0;
                                const barWidth = Math.max(4, Math.round((step.value / funnelMax) * 100));
                                return (
                                    <div key={step.key} className="space-y-1">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="font-bold text-slate-200">{step.label}</span>
                                            <div className="flex items-center gap-2">
                                                {i > 0 && <span className="text-[10px] font-black text-cyan-200/80 bg-indigo-500/15 border border-indigo-400/20 px-2 py-0.5 rounded-full tabular-nums">%{stepPct} geçiş</span>}
                                                <span className="font-black text-white w-10 text-right tabular-nums">{step.value}</span>
                                            </div>
                                        </div>
                                        <div className="h-2.5 rounded-full bg-[#090e20] overflow-hidden border border-indigo-300/10">
                                            <motion.div
                                                key={`${funnelScope}-${step.key}`}
                                                initial={{ width: 0 }}
                                                animate={{ width: `${barWidth}%` }}
                                                transition={{ duration: 0.7, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                                                className={`h-full rounded-full bg-gradient-to-r ${step.color}`}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1 custom-scrollbar">
                            {(revB.byPackage || []).map((pk, idx) => (
                                <div key={idx} className="space-y-1">
                                    <div className="flex justify-between text-xs font-bold">
                                        <span className="text-white">{pk.name} <span className="text-slate-400">({pk.orders} adet)</span></span>
                                        <span className="text-cyan-300 tabular-nums">₺{pk.revenue.toLocaleString('tr-TR')} • %{pk.sharePct}</span>
                                    </div>
                                    <div className="h-2.5 rounded-full bg-[#090e20] overflow-hidden border border-indigo-300/10">
                                        <motion.div
                                            initial={{ width: 0 }}
                                            animate={{ width: `${Math.max(3, pk.sharePct)}%` }}
                                            transition={{ duration: 0.65, delay: idx * 0.05, ease: [0.22, 1, 0.36, 1] }}
                                            className="h-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 rounded-full"
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Ek Öneri 1: İlk 30 Dk Reklam Kalitesi & Hız Barı */}
                    <div className="p-4 rounded-2xl bg-gradient-to-r from-indigo-500/15 via-cyan-500/10 to-violet-500/15 border border-indigo-300/15 grid grid-cols-3 gap-3 text-center">
                        <div>
                            <p className="text-[10px] font-black uppercase text-slate-400">İlk 30 Dk Ödeyen (7G)</p>
                            <p className="text-lg font-black text-cyan-300 mt-0.5 tabular-nums">%{adQ.within30mPct7d || 0} <span className="text-xs text-slate-400">({adQ.paidWithin30m7d || 0})</span></p>
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase text-slate-400">Bugün İlk 30 Dk</p>
                            <p className="text-lg font-black text-emerald-300 mt-0.5 tabular-nums">%{adQ.within30mPctToday || 0} <span className="text-xs text-slate-400">({adQ.paidWithin30mToday || 0})</span></p>
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase text-slate-400">Ort. İlk Ödeme Hızı</p>
                            <p className="text-lg font-black text-white mt-0.5 tabular-nums">{adQ.avgMinutesToPay || 0} dk</p>
                        </div>
                    </div>
                    </div>
                </SpotlightGlassCard>

                {/* Right Module: Canlı Ödemeler / 0 Coin Sıcak Liste / Sadık Müşteriler & Biten Premiumlar */}
                <SpotlightGlassCard delay={0.26} spotlightColor="rgba(45, 212, 191, 0.14)" className="p-6 md:p-7">
                    <div className="flex flex-col h-full space-y-5">
                    <SlidingTabGroup
                        layoutId="dashboard-right-tab"
                        activeId={rightTab}
                        onChange={setRightTab}
                        items={[
                            {
                                id: 'payments',
                                label: 'Canlı Ödemeler',
                                activeClass: 'bg-gradient-to-r from-emerald-500/85 to-teal-500/80 shadow-[0_6px_18px_-4px_rgba(16,185,129,0.45)]',
                            },
                            {
                                id: 'hot',
                                label: `0 Coin Sıcak (${pulse.hotZeroCoinUsers?.length || 0})`,
                                activeClass: 'bg-gradient-to-r from-amber-500/85 to-orange-500/80 shadow-[0_6px_18px_-4px_rgba(245,158,11,0.45)]',
                            },
                            {
                                id: 'loyal',
                                label: 'Sadık & VIP',
                                icon: <Crown size={12} />,
                                activeClass: 'bg-gradient-to-r from-violet-500/85 to-fuchsia-500/80 shadow-[0_6px_18px_-4px_rgba(168,85,247,0.45)]',
                            },
                        ]}
                    />

                    <div className="flex-1 space-y-2.5 max-h-[340px] overflow-y-auto pr-1 custom-scrollbar">
                        {rightTab === 'payments' && (stats?.recentPayments || []).map((p, idx) => {
                            const senderMeta = getAttributionSenderMeta(p);
                            return (
                            <motion.div
                                key={p.id}
                                initial={{ opacity: 0, x: -8 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ duration: 0.3, delay: Math.min(idx * 0.035, 0.3) }}
                                onClick={() => navigate(p.attr_chat_id ? `/chats?chatId=${p.attr_chat_id}` : '/payments')}
                                className="p-3 rounded-2xl bg-[#0b1024]/75 border border-indigo-300/10 flex items-center justify-between gap-3 hover:bg-[#111936]/85 hover:border-cyan-400/30 transition cursor-pointer"
                                title={p.attr_chat_id ? 'Sohbete Git' : 'Ödemelere Git'}
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <img src={p.user_avatar || 'https://via.placeholder.com/80'} alt="" className="w-10 h-10 rounded-xl object-cover border border-indigo-300/20 shrink-0" />
                                    <div className="min-w-0">
                                        <p className="text-xs font-black text-white truncate">{p.user_name}</p>
                                        <p className="text-[11px] text-slate-400 truncate">{p.package_name} • {new Date(p.created_at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</p>
                                        {p.attr_chat_id && (
                                            <p className="text-[10px] text-cyan-300/90 truncate mt-0.5">
                                                {p.attr_operator_name ? `🎭 ${p.attr_operator_name}` : ''}
                                                {senderMeta ? ` • ${senderMeta.icon} ${senderMeta.label}` : ''}
                                                {` • "${formatAttributionMessage(p.attr_message_type, p.attr_message_content)}"`}
                                            </p>
                                        )}
                                    </div>
                                </div>
                                <span className="px-3 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-black shrink-0 tabular-nums">
                                    +₺{p.amount.toLocaleString('tr-TR')}
                                </span>
                            </motion.div>
                        );
                        })}

                        {rightTab === 'hot' && (pulse.hotZeroCoinUsers || []).map((hu, idx) => (
                            <motion.div
                                key={hu.id}
                                initial={{ opacity: 0, x: -8 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ duration: 0.3, delay: Math.min(idx * 0.035, 0.3) }}
                                className="p-3 rounded-2xl bg-[#0b1024]/75 border border-indigo-300/10 flex items-center justify-between gap-3"
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="relative shrink-0">
                                        <img src={hu.avatar_url || 'https://via.placeholder.com/80'} alt="" className="w-10 h-10 rounded-xl object-cover border border-amber-500/30" />
                                        {hu.is_online && <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#0b1024]" title="Şu an çevrimiçi" />}
                                    </div>
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <p className="text-xs font-black text-white truncate">{hu.display_name || hu.username}</p>
                                            {hu.is_online && <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-black shrink-0">Online</span>}
                                        </div>
                                        <p className="text-[11px] text-slate-400 truncate">{hu.city || 'Şehir yok'} • 🪙 {hu.balance} Coin • {hu.pay_count > 0 ? `${hu.pay_count} alım` : 'Yeni'}</p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => navigate(hu.last_chat_id ? `/chats?chatId=${hu.last_chat_id}` : '/users')}
                                    className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[11px] font-black shrink-0 cursor-pointer"
                                >
                                    Sohbet →
                                </button>
                            </motion.div>
                        ))}

                        {rightTab === 'loyal' && (
                            <>
                                {(stats?.expiringPremiums || []).length > 0 && (
                                    <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 space-y-1.5 mb-2">
                                        <p className="text-[10px] font-black uppercase text-rose-300">Süresi Yakında Bitecek Premiumlar (7 Gün)</p>
                                        {stats.expiringPremiums.map((ep) => (
                                            <div key={ep.id} className="flex justify-between text-xs text-white">
                                                <span className="font-bold truncate">{ep.display_name || ep.username}</span>
                                                <span className="text-rose-300 font-bold">{new Date(ep.expires_at).toLocaleDateString('tr-TR')}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {(stats?.loyalBuyers || []).map((lb, idx) => (
                                    <motion.div
                                        key={lb.id}
                                        initial={{ opacity: 0, x: -8 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        transition={{ duration: 0.3, delay: Math.min(idx * 0.035, 0.3) }}
                                        className="p-3 rounded-2xl bg-[#0b1024]/75 border border-indigo-300/10 flex items-center justify-between gap-3"
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <span className="w-6 h-6 rounded-lg bg-violet-500/20 text-violet-300 text-xs font-black flex items-center justify-center shrink-0">#{idx + 1}</span>
                                            <div className="min-w-0">
                                                <p className="text-xs font-black text-white truncate">{lb.display_name || lb.username} {lb.is_active_premium ? '👑' : ''}</p>
                                                <p className="text-[11px] text-slate-400">{lb.orders} sipariş • VIP Lv.{lb.vip_level || 0} • 🪙 {lb.balance}</p>
                                            </div>
                                        </div>
                                        <span className="text-xs font-black text-emerald-300 shrink-0 tabular-nums">₺{lb.total_tl.toLocaleString('tr-TR')}</span>
                                    </motion.div>
                                ))}
                            </>
                        )}
                    </div>
                    </div>
                </SpotlightGlassCard>
            </div>

            {/* Ek Öneri 3: 24 Saatlik Yoğunluk Şeridi (Peak Hours - Animated Starloom Bars) */}
            <SpotlightGlassCard delay={0.3} spotlightColor="rgba(56, 189, 248, 0.14)" className="p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                            <Clock size={16} className="text-cyan-400" /> 24 Saatlik Yoğunluk Şeridi (Son 7 Gün • TR Saati)
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                            En yoğun saat: <strong className="text-cyan-300">{topPeakHour.label}</strong> ({peakTab === 'revenue' ? `₺${(topPeakHour.revenue || 0).toLocaleString('tr-TR')}` : `${topPeakHour.registrations || 0} kayıt`})
                        </p>
                    </div>
                    <SlidingTabGroup
                        layoutId="dashboard-peak-tab"
                        activeId={peakTab}
                        onChange={setPeakTab}
                        items={[
                            {
                                id: 'registrations',
                                label: 'Kayıt Yoğunluğu',
                                activeClass: 'bg-gradient-to-r from-indigo-500/85 to-cyan-500/80 shadow-[0_6px_16px_-4px_rgba(56,189,248,0.45)]',
                            },
                            {
                                id: 'revenue',
                                label: 'Satış Yoğunluğu',
                                activeClass: 'bg-gradient-to-r from-emerald-500/85 to-teal-500/80 shadow-[0_6px_16px_-4px_rgba(16,185,129,0.45)]',
                            },
                        ]}
                    />
                </div>
                <div className="flex items-end gap-1 sm:gap-1.5 h-28 pt-3">
                    {peakSeries.map((h, idx) => {
                        const val = peakTab === 'revenue' ? h.revenue : h.registrations;
                        const pct = Math.max(8, Math.round((val / maxPeakVal) * 100));
                        return (
                            <div key={h.hour} className="flex-1 min-w-0 flex flex-col items-center gap-1.5 h-full justify-end group relative" title={`${h.label}: ${peakTab === 'revenue' ? `₺${h.revenue} (${h.orders} sip.)` : `${h.registrations} kayıt`}`}>
                                <div className="w-full bg-[#090e20]/90 rounded-lg h-full flex items-end overflow-hidden border border-indigo-300/10">
                                    <motion.div
                                        key={`${peakTab}-${h.hour}`}
                                        initial={{ height: 0 }}
                                        animate={{ height: `${pct}%` }}
                                        transition={{ duration: 0.65, delay: idx * 0.018, ease: [0.22, 1, 0.36, 1] }}
                                        className={`w-full rounded-t-md ${peakTab === 'revenue' ? 'bg-gradient-to-t from-emerald-600 via-teal-400 to-cyan-300' : 'bg-gradient-to-t from-indigo-600 via-blue-500 to-cyan-300'} ${val === 0 ? 'opacity-20' : 'opacity-90 group-hover:opacity-100'}`}
                                    />
                                </div>
                                <span className="text-[9px] font-bold text-slate-500 tabular-nums">{String(h.hour).padStart(2, '0')}</span>
                            </div>
                        );
                    })}
                </div>
            </SpotlightGlassCard>

            {/* Günlük Kayıt, Alım & Ciro Raporu */}
            {(stats?.dailyReport?.length > 0 || (dailyHistoryRows && dailyHistoryRows.length > 0)) && (() => {
                const activeDailyRows = dailyRangeMode === '14d'
                    ? (stats?.dailyReport || [])
                    : (dailyHistoryRows || stats?.dailyReport || []);
                const todayTrDate = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
                const dailyTitleSuffix = dailyRangeMode === '14d'
                    ? 'Son 14 Gün'
                    : dailyRangeMode === '30d'
                        ? 'Son 30 Gün'
                        : dailyRangeMode === '90d'
                            ? 'Son 90 Gün'
                            : dailyRangeMode === 'all'
                                ? `Tüm Geçmiş • ${activeDailyRows.length} Gün`
                                : `${dailyStart} – ${dailyEnd}`;
                const dailyTotals = activeDailyRows.reduce((acc, d) => {
                    acc.registered += Number(d.registered || 0);
                    acc.cohortPaying += Number(d.cohortPaying || 0);
                    acc.cohortRevenue += Number(d.cohortRevenue || 0);
                    acc.totalOrders += Number(d.totalOrders || 0);
                    acc.totalRevenue += Number(d.totalRevenue || 0);
                    acc.grossTotalRevenue += Number(d.grossTotalRevenue || 0);
                    return acc;
                }, { registered: 0, cohortPaying: 0, cohortRevenue: 0, totalOrders: 0, totalRevenue: 0, grossTotalRevenue: 0 });
                const totalCohortRate = dailyTotals.registered > 0
                    ? Number(((dailyTotals.cohortPaying / dailyTotals.registered) * 100).toFixed(1))
                    : 0;

                return (
                <div className="premium-card p-6 md:p-8 space-y-5 animate-fade-up stagger-3">
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                        <div>
                            <h3 className="text-lg font-black text-white uppercase tracking-tight flex items-center gap-2.5">
                                <Calendar size={20} className="text-emerald-400" /> Günlük Kayıt & Alım Raporu ({dailyTitleSuffix})
                                {dailyHistoryLoading && <Loader2 size={16} className="animate-spin text-emerald-400 ml-1" />}
                            </h3>
                            <p className="text-xs text-slate-400 mt-0.5">
                                Her gün kaç kişi kayıt olmuş, o günün kayıtlarından kaçı ödeme yapmış ve gün içinde toplam kaç kişi kaç TL kazandırmış (detay için satıra tıklayın).
                            </p>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
                            <div className="flex bg-slate-900/80 p-1 rounded-xl border border-white/10 flex-wrap">
                                {[
                                    { id: '14d', label: '14 Gün' },
                                    { id: '30d', label: '30 Gün' },
                                    { id: '90d', label: '90 Gün' },
                                    { id: 'all', label: 'Tümü' },
                                    { id: 'custom', label: 'Tarih Seç' },
                                ].map((opt) => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => {
                                            if (opt.id === 'custom') {
                                                setDailyRangeMode('custom');
                                                loadDailyReportHistory('custom', dailyStart, dailyEnd);
                                            } else {
                                                loadDailyReportHistory(opt.id);
                                            }
                                        }}
                                        className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition ${
                                            dailyRangeMode === opt.id
                                                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/25'
                                                : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                            {dailyRangeMode === 'custom' && (
                                <div className="flex items-center gap-1.5 bg-slate-900/80 p-1 rounded-xl border border-white/10">
                                    <input
                                        type="date"
                                        value={dailyStart}
                                        max={todayTrDate}
                                        onChange={(e) => setDailyStart(e.target.value)}
                                        className="bg-slate-950 text-white text-xs font-bold px-2.5 py-1.5 rounded-lg border border-white/10 focus:outline-none focus:border-emerald-500"
                                    />
                                    <span className="text-slate-500 text-xs font-bold">–</span>
                                    <input
                                        type="date"
                                        value={dailyEnd}
                                        max={todayTrDate}
                                        onChange={(e) => setDailyEnd(e.target.value)}
                                        className="bg-slate-950 text-white text-xs font-bold px-2.5 py-1.5 rounded-lg border border-white/10 focus:outline-none focus:border-emerald-500"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => loadDailyReportHistory('custom', dailyStart, dailyEnd)}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black uppercase transition"
                                    >
                                        Getir
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Dönem Özeti Şeridi */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        <div className="bg-slate-900/60 border border-white/5 rounded-xl px-3.5 py-2.5">
                            <div className="text-[10px] font-bold uppercase text-slate-400">Dönem Kayıt</div>
                            <div className="text-sm font-black text-blue-300 mt-0.5">{dailyTotals.registered.toLocaleString('tr-TR')} üye</div>
                        </div>
                        <div className="bg-slate-900/60 border border-white/5 rounded-xl px-3.5 py-2.5">
                            <div className="text-[10px] font-bold uppercase text-slate-400">Kayıttan Ödeyen</div>
                            <div className="text-sm font-black text-amber-300 mt-0.5">
                                {dailyTotals.cohortPaying.toLocaleString('tr-TR')} kişi <span className="text-[11px] text-amber-200/80">(%{totalCohortRate})</span>
                            </div>
                        </div>
                        <div className="bg-slate-900/60 border border-white/5 rounded-xl px-3.5 py-2.5">
                            <div className="text-[10px] font-bold uppercase text-slate-400">Toplam Sipariş</div>
                            <div className="text-sm font-black text-slate-200 mt-0.5">{dailyTotals.totalOrders.toLocaleString('tr-TR')} sipariş</div>
                        </div>
                        <div className="bg-slate-900/60 border border-white/5 rounded-xl px-3.5 py-2.5">
                            <div className="text-[10px] font-bold uppercase text-slate-400">Dönem Net Kazanç (-%35)</div>
                            <div className="text-sm font-black text-emerald-400 mt-0.5">
                                ₺{dailyTotals.totalRevenue.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                {dailyTotals.grossTotalRevenue > 0 && (
                                    <span className="ml-1.5 text-[10px] font-medium text-slate-500">
                                        (Brüt ₺{dailyTotals.grossTotalRevenue.toLocaleString('tr-TR', { maximumFractionDigits: 2 })})
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="overflow-x-auto max-h-[560px] overflow-y-auto rounded-xl border border-white/5">
                        <table className="w-full text-left border-collapse min-w-[680px]">
                            <thead className="sticky top-0 z-10 bg-slate-950/95 backdrop-blur">
                                <tr className="border-b border-white/10 text-[10px] font-black uppercase tracking-widest text-slate-400">
                                    <th className="py-3 px-3">Tarih</th>
                                    <th className="py-3 px-3">Kayıt Olan</th>
                                    <th className="py-3 px-3">Bugünkü Kayıttan Yatıran</th>
                                    <th className="py-3 px-3">O Gün Alım Yapan (Tüm)</th>
                                    <th className="py-3 px-3 text-right">Günlük Net Kazanç (-%35)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5 text-xs">
                                {activeDailyRows.map((day) => (
                                    <tr
                                        key={day.date}
                                        onClick={() => openDrawer('revenue', { start: day.date, end: day.date })}
                                        className="hover:bg-white/[0.04] transition cursor-pointer group"
                                    >
                                        <td className="py-3 px-3 font-bold text-white whitespace-nowrap">
                                            {new Date(`${day.date}T12:00:00`).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: dailyRangeMode !== '14d' ? '2-digit' : undefined, weekday: 'short' })}
                                            {day.date === todayTrDate && <span className="ml-2 px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 text-[9px] font-black uppercase">Bugün</span>}
                                        </td>
                                        <td className="py-3 px-3 font-black text-blue-300">
                                            {day.registered} üye
                                        </td>
                                        <td className="py-3 px-3">
                                            <span className="font-black text-amber-300">{day.cohortPaying} kişi</span>
                                            <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 text-[10px] font-bold">%{day.cohortRatePct}</span>
                                            {day.cohortRevenue > 0 && (
                                                <span className="ml-2 text-[11px] text-slate-400">(₺{day.cohortRevenue.toLocaleString('tr-TR')})</span>
                                            )}
                                        </td>
                                        <td className="py-3 px-3 text-slate-200 font-bold">
                                            {day.totalBuyers} kişi <span className="text-slate-500 font-medium">({day.totalOrders} sipariş)</span>
                                        </td>
                                        <td className="py-3 px-3 text-right font-black text-emerald-400 group-hover:underline">
                                            <div>₺{day.totalRevenue.toLocaleString('tr-TR')}</div>
                                            {day.grossTotalRevenue > 0 && (
                                                <div className="text-[10px] font-medium text-slate-500 no-underline">Brüt: ₺{day.grossTotalRevenue.toLocaleString('tr-TR')}</div>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
                );
            })()}

            {/* Row 4: Gelişmiş Yeni Kayıt Olanlar (Kıyaslama % & Ödeme Oranı %) */}
            {stats?.newUsers && (
                <div className="premium-card p-6 md:p-8 space-y-6 animate-fade-up stagger-4">
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                        <div>
                            <h3 className="text-xl font-black text-white uppercase tracking-tight flex items-center gap-2.5">
                                <UserPlus className="text-fuchsia-500" size={22} /> Yeni Kayıt Olanlar & Dönüşüm
                            </h3>
                            <div className="flex items-center gap-3 flex-wrap mt-2">
                                <span className="text-xs font-bold text-slate-300">
                                    Toplam: <strong className="text-white text-sm">{activePeriodStats.count}</strong> üye
                                </span>
                                <DeltaBadge pct={activePeriodStats.deltaPct} suffix="önceki dönem" />
                                <span className="px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-black">
                                    Ödeme Oranı: %{activePeriodStats.payingRatePct} ({activePeriodStats.payingCount} kişi • ₺{(activePeriodStats.revenue || 0).toLocaleString('tr-TR')})
                                </span>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                            <div className="flex bg-slate-900/70 p-1 rounded-2xl border border-white/10 flex-wrap">
                                {[
                                    { id: 'today', label: 'Bugün', count: stats.newUsers.counts.today },
                                    { id: 'yesterday', label: 'Dün', count: stats.newUsers.counts.yesterday },
                                    { id: 'week', label: 'Bu Hafta', count: stats.newUsers.counts.week },
                                    { id: 'month', label: 'Bu Ay', count: stats.newUsers.counts.month },
                                    { id: 'custom', label: 'Tarih Seç', count: null }
                                ].map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setNewUserTab(tab.id)}
                                        className={`px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition flex items-center gap-1.5 ${
                                            newUserTab === tab.id ? 'bg-fuchsia-600 text-white shadow-lg shadow-fuchsia-600/30' : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {tab.id === 'custom' && <Calendar size={12} />}
                                        {tab.label}
                                        {tab.count !== null && (
                                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${newUserTab === tab.id ? 'bg-white/20' : 'bg-slate-800'}`}>
                                                {tab.count}
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {newUserTab === 'custom' && (
                        <div className="flex items-center gap-2.5 flex-wrap p-3 rounded-2xl bg-slate-900/70 border border-white/10">
                            <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs font-bold text-white" />
                            <span className="text-slate-500 text-xs font-bold">→</span>
                            <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs font-bold text-white" />
                            <button type="button" onClick={fetchCustomNewUsers} className="px-4 py-1.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-xs font-black text-white">Getir</button>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                        {activeNewUserList.length > 0 ? activeNewUserList.map((u) => (
                            <div
                                key={u.id}
                                onClick={() => navigate('/chats')}
                                className="bg-slate-900/60 border border-white/10 rounded-2xl p-3.5 flex flex-col gap-2.5 hover:bg-slate-800/80 hover:border-fuchsia-500/40 transition cursor-pointer group"
                            >
                                <div className="flex items-center gap-3">
                                    <div className="relative shrink-0">
                                        <img src={u.avatar_url || 'https://via.placeholder.com/100'} alt={u.username} className="w-11 h-11 rounded-full object-cover border border-white/10" />
                                        {u.is_online && <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-slate-900" title="Çevrimiçi" />}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-sm font-bold text-white truncate">{u.display_name || u.username}</p>
                                        <p className="text-[11px] text-slate-400 truncate">{u.city || 'Şehir yok'}{u.age ? ` • ${u.age}y` : ''}</p>
                                    </div>
                                </div>
                                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/5 text-[10px] font-black">
                                    <span className={`px-2 py-0.5 rounded-full ${Number(u.balance || 0) <= 0 ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'}`}>
                                        🪙 {u.balance || 0}
                                    </span>
                                    {Number(u.paid_total || 0) > 0 ? (
                                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                            💳 ₺{Number(u.paid_total).toLocaleString('tr-TR')}
                                        </span>
                                    ) : (
                                        <span className="text-slate-500">
                                            {new Date(u.created_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )) : (
                            <div className="col-span-full py-8 text-center text-slate-500 text-sm font-medium">
                                Bu aralıkta yeni kayıt bulunmuyor.
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Bottom Section: Recent Activities + Quick Access */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 premium-card p-6 md:p-8">
                    <h3 className="text-lg font-black text-white mb-6 flex items-center gap-2.5">
                        <Activity size={20} className="text-blue-500" /> Son Aktiviteler
                    </h3>
                    <div className="space-y-3 max-h-[380px] overflow-y-auto pr-2 custom-scrollbar">
                        {activities.map((act) => (
                            <div key={act.id} className="flex items-center gap-4 p-3.5 rounded-2xl bg-white/[0.02] border border-white/5 hover:bg-white/[0.05] transition">
                                <div className="w-10 h-10 rounded-xl bg-slate-900 flex items-center justify-center shrink-0 border border-white/5">
                                    {act.action_type === 'purchase' ? <ShoppingCart className="text-emerald-400" size={18} /> :
                                        act.action_type === 'free_messages_exhausted' ? <Zap className="text-amber-400" size={18} /> :
                                        act.action_type === 'register' ? <UserPlus className="text-blue-400" size={18} /> :
                                        <LogIn className="text-slate-400" size={18} />}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className="text-xs font-bold text-white truncate"><span className="text-blue-400">@{act.user_name}</span> {act.description}</p>
                                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">{act.action_type}</span>
                                </div>
                                <span className="text-[11px] text-slate-500 font-black shrink-0">{new Date(act.created_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</span>
                            </div>
                        ))}
                    </div>
                </div>

                <div className="premium-card p-6 md:p-8 space-y-4">
                    <h3 className="text-lg font-black text-white uppercase tracking-tight">Hızlı Erişim</h3>
                    <button type="button" onClick={() => navigate('/notifications')} className="w-full p-4 bg-white/5 hover:bg-blue-600/15 rounded-2xl flex items-center gap-4 transition border border-white/5 text-left">
                        <div className="p-3 bg-blue-500/10 text-blue-400 rounded-xl"><Mail size={20} /></div>
                        <div>
                            <p className="text-sm font-black text-white">Toplu Bildirim</p>
                            <p className="text-[11px] text-slate-400">Tüm kullanıcılara push ilet</p>
                        </div>
                    </button>
                    <button type="button" onClick={() => navigate('/admin-users')} className="w-full p-4 bg-white/5 hover:bg-indigo-600/15 rounded-2xl flex items-center gap-4 transition border border-white/5 text-left">
                        <div className="p-3 bg-indigo-500/10 text-indigo-400 rounded-xl"><ShieldCheck size={20} /></div>
                        <div>
                            <p className="text-sm font-black text-white">Yetkili & Moderatör</p>
                            <p className="text-[11px] text-slate-400">Personel izinlerini yönet</p>
                        </div>
                    </button>
                    <button type="button" onClick={() => navigate('/payments')} className="w-full p-4 bg-white/5 hover:bg-emerald-600/15 rounded-2xl flex items-center gap-4 transition border border-white/5 text-left">
                        <div className="p-3 bg-emerald-500/10 text-emerald-400 rounded-xl"><DollarSign size={20} /></div>
                        <div>
                            <p className="text-sm font-black text-white">Ödemeler & Paketler</p>
                            <p className="text-[11px] text-slate-400">Detaylı ödeme geçmişi</p>
                        </div>
                    </button>
                </div>
            </div>

            {/* Interactive KPI Detail Drawer */}
            <KpiDetailDrawer openTab={drawerTab} initialRange={drawerRange} onClose={() => { setDrawerTab(null); setDrawerRange(null); }} stats={stats} />
                </>
            )}
        </div>
    );
}
