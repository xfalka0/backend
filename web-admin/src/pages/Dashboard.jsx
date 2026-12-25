import React, { useState, useEffect, useRef } from 'react';
import {
    DollarSign, Users, MessageCircle, Award, Loader2, Activity, UserPlus, LogIn,
    ShoppingCart, ShieldCheck, Mail, Target, Flame, Crown, Clock, Copy, Check,
    Sparkles, ArrowUpRight, Filter, Zap, Calendar, RefreshCw, Volume2, VolumeX,
    ChevronDown, Plus, LogOut, User, TrendingUp, Wallet
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { motion } from 'framer-motion';
import axios from 'axios';
import io from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import KpiDetailDrawer, { DeltaBadge } from '../components/dashboard/KpiDetailDrawer';
import { formatAttributionMessage, getAttributionSenderMeta } from '../utils/paymentAttribution';
import { isPaymentSoundEnabled, setPaymentSoundEnabled, playTrinkkSound } from '../utils/paymentSound';
import HeartLoader from '../components/HeartLoader';
import WelcomeIntroOverlay from '../components/WelcomeIntroOverlay';
import {
    CountUpNumber,
    CircularGoalGauge,
    SpotlightGlassCard,
    SlidingTabGroup,
    MiniSparkline,
} from '../components/MotionPrimitives';

const API_URL = import.meta.env.VITE_API_URL || '';
const SOCKET_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000'
    : window.location.origin;

export default function Dashboard() {
    const { user, logout } = useAuth();
    const navigate = useNavigate();
    const isOperator = user?.role === 'operator';
    const [soundEnabled, setSoundEnabled] = useState(() => isPaymentSoundEnabled());
    const [profileMenuOpen, setProfileMenuOpen] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [chartMetric, setChartMetric] = useState('revenue'); // 'revenue' | 'users' | 'orders'
    const [breakdownTab, setBreakdownTab] = useState('packages'); // 'packages' | 'cities' | 'funnel'
    const profileMenuRef = useRef(null);

    const togglePaymentSound = () => {
        const next = !soundEnabled;
        setSoundEnabled(next);
        setPaymentSoundEnabled(next);
        if (next) playTrinkkSound();
    };

    useEffect(() => {
        const handleOutside = (e) => {
            if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
                setProfileMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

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
    const [subOverview, setSubOverview] = useState(null);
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
        if (!isOperator) {
            const tok = localStorage.getItem('token');
            if (tok) {
                axios.get(`${API_URL}/api/admin/subscriptions/overview?excludeTest=1`, {
                    headers: { Authorization: `Bearer ${tok}` }
                }).then((r) => {
                    if (r?.data) setSubOverview(r.data);
                }).catch(() => {});
            }
        }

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

    const welcomeOverlay = (
        <WelcomeIntroOverlay
            show={showIntro && !isOperator}
            fading={introFading}
            onDismiss={dismissIntro}
            eyebrow="Yönetim Özeti"
            title={`Hoş geldiniz, ${adminTitleName}`}
            subtitle="Canlı gelir ve günlük analizleriniz hazırlanıyor..."
            accent="violet"
        />
    );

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

    const dailyAsc = Array.isArray(stats?.dailyReport) ? [...stats.dailyReport].slice(0, 14).reverse() : [];
    const mainChartData = dailyAsc.map((d) => ({
        date: d.date,
        label: new Date(`${d.date}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }),
        revenue: Number(d.totalRevenue || 0),
        users: Number(d.registered || 0),
        orders: Number(d.totalOrders || 0),
    }));

    const revSpark = mainChartData.map((d) => d.revenue);
    const userSpark = mainChartData.map((d) => d.users);
    const orderSpark = mainChartData.map((d) => d.orders);
    const pulseSpark = (stats?.peakHours || []).slice(-12).map((h) => Number(h.registrations || 0) + Number(h.orders || 0));

    const todayNet = Number(revB.today || 0);
    const yesterdayNet = Number(revB.yesterday || 0);
    const weekNet = Number(revB.week || 0);
    const prevWeekNet = Number(revB.prevWeek || 0);
    const monthNet = Number(revB.month || 0);
    const prevMonthNet = Number(revB.prevMonth || 0);
    const totalNet = Number(revB.total || 0);
    const avgDaily7 = weekNet > 0 ? Math.round(weekNet / 7) : 0;
    const istanbulDay = Number(new Date().toLocaleDateString('en-US', { timeZone: 'Europe/Istanbul', day: 'numeric' })) || new Date().getDate();
    const avgDailyMonth = monthNet > 0 ? Math.round(monthNet / Math.max(1, istanbulDay)) : 0;

    const targetMonthlyRev = Number(targetsInfo?.target?.revenue_target || targetsInfo?.target?.revenueTarget || 0);
    const monthBenchmark = targetMonthlyRev > 0 ? targetMonthlyRev : prevMonthNet;
    const monthBenchmarkLabel = targetMonthlyRev > 0 ? 'Aylık Hedef' : 'Geçen Ay';
    const monthProgressPct = monthBenchmark > 0
        ? Math.min(100, Math.round((monthNet / monthBenchmark) * 100))
        : (monthNet > 0 ? 100 : 0);

    const weekProgressPct = prevWeekNet > 0
        ? Math.min(100, Math.round((weekNet / prevWeekNet) * 100))
        : (weekNet > 0 ? 100 : 0);

    const motivationHeadline = monthNet > prevMonthNet && prevMonthNet > 0
        ? ''
        : weekNet > prevWeekNet && prevWeekNet > 0
            ? 'Haftalık tempo yükselişte, harika gidiyorsun!'
            : todayNet >= yesterdayNet && todayNet > 0
                ? 'Bugün dünki performansı yakaladın!'
                : todayNet === 0 && yesterdayNet > 0
                    ? `Yeni gün başladı • Dün ₺${yesterdayNet.toLocaleString('tr-TR')} net ile kapandı`
                    : `Günlük ortalama ₺${avgDaily7.toLocaleString('tr-TR')} net ritminde`;

    const hasRevenueTarget = Number(targetsInfo?.target?.revenueTarget || 0) > 0;
    const goalGaugePct = hasRevenueTarget
        ? Math.min(100, Math.round(Number(targetsInfo?.target?.revenueProgressPct || 0)))
        : (Number(revB.yesterday || 0) > 0
            ? Math.min(100, Math.round((Number(revB.today || 0) / Number(revB.yesterday)) * 100))
            : (Number(revB.today || 0) > 0 ? 100 : 0));

    const todayDateLabel = new Date().toLocaleDateString('tr-TR', {
        timeZone: 'Europe/Istanbul',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
    });

    const handleManualRefresh = async () => {
        setRefreshing(true);
        await fetchDashboard();
        setTimeout(() => setRefreshing(false), 450);
    };

    const topCities = Array.isArray(usrG.topCities) ? usrG.topCities.slice(0, 5) : [];
    const totalCityCount = Math.max(1, topCities.reduce((sum, c) => sum + Number(c.count || 0), 0));

    const chartColorConfig = chartMetric === 'users'
        ? { stroke: '#38bdf8', fillTop: '#38bdf8', title: 'Kayıt Trendi', unit: ' üye' }
        : chartMetric === 'orders'
            ? { stroke: '#34d399', fillTop: '#34d399', title: 'Sipariş Trendi', unit: ' sip.' }
            : { stroke: '#a78bfa', fillTop: '#8b5cf6', title: 'Net Gelir', unit: '₺' };

    const formatRelativeTime = (isoDate) => {
        if (!isoDate) return '';
        const diffMin = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000));
        if (diffMin < 1) return 'şimdi';
        if (diffMin < 60) return `${diffMin} dk`;
        const diffHr = Math.floor(diffMin / 60);
        if (diffHr < 24) return `${diffHr} sa`;
        return `${Math.floor(diffHr / 24)} gün`;
    };

    return (
        <div className="starloom-dashboard relative px-5 py-5 md:px-7 md:py-6 space-y-5">
            {welcomeOverlay}

            {loading ? (
                !showIntro && <div className="p-20 flex justify-center"><HeartLoader size={60} label="Panel Hazırlanıyor..." /></div>
            ) : (
                <>
                    {/* Starloom Glass Header Bar */}
                    <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                        className="flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                        <div>
                            <h2 className="text-[26px] md:text-[28px] font-bold text-white tracking-tight leading-tight">Genel Bakış</h2>
                            <p className="text-xs font-medium text-slate-300/70 mt-0.5">
                                Hoş geldiniz, {adminTitleName} • Canlı gelir, kullanıcı ve operasyon özeti
                            </p>
                        </div>

                        <div className="flex items-center gap-2.5 flex-wrap">
                            {/* Yesterday Summary Copy Button */}
                            <button
                                type="button"
                                onClick={() => handleCopyWhatsappSummary('yesterday')}
                                title="Dünün özetini panoya kopyala"
                                className="starloom-pill h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-100 hover:text-white flex items-center gap-2 transition cursor-pointer"
                            >
                                {copiedYesterdaySummary ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} className="text-cyan-300" />}
                                <span>{copiedYesterdaySummary ? 'Dün Kopyalandı!' : 'Dünün Özeti'}</span>
                            </button>

                            {/* Refresh circular glass button */}
                            <button
                                type="button"
                                onClick={handleManualRefresh}
                                title="Verileri Yenile"
                                className="starloom-pill w-9 h-9 rounded-xl text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer"
                            >
                                <RefreshCw size={14} className={refreshing ? 'animate-spin text-violet-300' : ''} />
                            </button>

                            {/* Payment sound toggle */}
                            <button
                                type="button"
                                onClick={togglePaymentSound}
                                title={soundEnabled ? 'Ödeme sesi açık' : 'Ödeme sesi kapalı'}
                                className={`starloom-pill w-9 h-9 rounded-xl flex items-center justify-center transition cursor-pointer ${soundEnabled ? 'text-emerald-300' : 'text-slate-400'}`}
                            >
                                {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                            </button>

                            {/* Replay intro sparkles */}
                            <button
                                type="button"
                                onClick={replayIntro}
                                title="Karşılamayı Tekrar Oynat"
                                className="starloom-pill w-9 h-9 rounded-xl text-violet-300 hover:text-white flex items-center justify-center transition cursor-pointer"
                            >
                                <Sparkles size={14} />
                            </button>

                            {/* Glowing Violet CTA (mirrors "Export" button) */}
                            <button
                                type="button"
                                onClick={() => handleCopyWhatsappSummary('today')}
                                className="starloom-cta h-9 px-4 rounded-xl text-white text-xs font-bold flex items-center gap-2 transition cursor-pointer"
                            >
                                {copiedSummary ? <Check size={14} className="text-emerald-200" /> : <Copy size={14} />}
                                <span>{copiedSummary ? 'Kopyalandı!' : 'Gün Sonu Özeti'}</span>
                            </button>

                            {/* User Avatar with Dropdown */}
                            <div className="relative" ref={profileMenuRef}>
                                <button
                                    type="button"
                                    onClick={() => setProfileMenuOpen((v) => !v)}
                                    className="w-9 h-9 rounded-full p-[1.5px] bg-gradient-to-br from-violet-400/80 via-fuchsia-400/60 to-cyan-400/70 shadow-[0_0_18px_-4px_rgba(139,92,246,0.75)] cursor-pointer"
                                    title={user?.username || 'Admin'}
                                >
                                    <div className="w-full h-full rounded-full bg-[#0d1025] overflow-hidden">
                                        <img
                                            src={user?.avatar_url || 'https://api.dicebear.com/7.x/avataaars/svg?seed=Admin'}
                                            alt="Admin"
                                            className="w-full h-full object-cover"
                                        />
                                    </div>
                                </button>
                                {profileMenuOpen && (
                                    <div className="absolute right-0 top-full mt-2.5 w-48 starloom-card p-1.5 z-50">
                                        <div className="px-3 py-2 border-b border-white/[0.08] mb-1">
                                            <p className="text-xs font-bold text-white capitalize truncate">{user?.username || 'Admin'}</p>
                                            <p className="text-[10px] text-slate-400 uppercase tracking-wider">{user?.role || 'admin'}</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => { setProfileMenuOpen(false); navigate('/settings'); }}
                                            className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-200 hover:text-white hover:bg-white/[0.08] flex items-center gap-2.5 rounded-xl transition cursor-pointer"
                                        >
                                            <User size={14} className="text-violet-300" /> Ayarlar
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { logout(); navigate('/login'); }}
                                            className="w-full text-left px-3 py-2 text-xs font-semibold text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 flex items-center gap-2.5 rounded-xl transition cursor-pointer"
                                        >
                                            <LogOut size={14} /> Çıkış Yap
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </motion.div>

                    {/* Scheduler Missed Day Warning */}
                    {alertHealth?.hasLogsTable && alertHealth?.yesterdayMissed && (
                        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 backdrop-blur-xl flex items-center justify-between gap-4 flex-wrap">
                            <div className="text-xs text-amber-200">
                                <strong className="text-amber-300 uppercase tracking-wider">Gün Sonu Özeti Uyarısı:</strong>{' '}
                                Dün otomatik 22:00 e-posta özeti tetiklenmemiş görünüyor (Bugün: {alertHealth.todayRunCount} kez çalıştı).
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate('/settings')}
                                className="px-3.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-bold cursor-pointer"
                            >
                                Özet & Alarm Ayarlarına Git
                            </button>
                        </div>
                    )}

                    {/* TOP HERO: Flagship Revenue Command Center (Kazanç Merkezi) */}
                    <SpotlightGlassCard
                        delay={0.03}
                        spotlightColor="rgba(16, 185, 129, 0.22)"
                        className="p-5 md:p-6 relative overflow-hidden"
                    >
                        {/* Layered glowing mesh accents */}
                        <div className="absolute -top-28 -left-16 w-[420px] h-[300px] bg-emerald-500/[0.16] blur-[110px] rounded-full pointer-events-none" />
                        <div className="absolute -bottom-28 left-[32%] w-[360px] h-[260px] bg-violet-600/[0.18] blur-[115px] rounded-full pointer-events-none" />
                        <div className="absolute -top-20 right-[-5%] w-[300px] h-[240px] bg-cyan-400/[0.12] blur-[100px] rounded-full pointer-events-none" />

                        <div className="relative grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
                            {/* Left 5 cols: Big Hero Showcase — Bu Ay Net */}
                            <button
                                type="button"
                                onClick={() => openDrawer('revenue')}
                                className="xl:col-span-5 group rounded-[22px] p-5 md:p-6 text-left flex flex-col justify-between relative overflow-hidden bg-gradient-to-br from-emerald-500/[0.16] via-violet-500/[0.10] to-slate-950/35 border border-emerald-300/25 hover:border-emerald-300/45 transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_20px_50px_-20px_rgba(16,185,129,0.35)]"
                            >
                                <div className="absolute -right-12 -top-12 w-44 h-44 rounded-full bg-emerald-400/15 blur-3xl pointer-events-none" />

                                <div className="relative flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-400/35 to-teal-500/20 border border-emerald-300/40 text-emerald-100 flex items-center justify-center shrink-0 shadow-[0_8px_22px_-6px_rgba(16,185,129,0.7)]">
                                            <Wallet size={19} />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-200/90">Kazanç Merkezi</p>
                                            <p className="text-xs text-slate-300/75 truncate">Bu Ay Net Gelir</p>
                                        </div>
                                    </div>
                                    {prevMonthNet > 0 && <DeltaBadge pct={revB.monthDeltaPct} />}
                                </div>

                                <div className="relative mt-5">
                                    <p className="text-4xl sm:text-5xl xl:text-[48px] font-extrabold tracking-tight leading-none bg-gradient-to-r from-white via-emerald-50 to-emerald-200 bg-clip-text text-transparent">
                                        <CountUpNumber value={monthNet} prefix="₺" decimals={2} />
                                    </p>
                                    <div className="mt-3 flex items-center gap-2 text-xs font-medium text-emerald-200/95">
                                        <Sparkles size={14} className="text-emerald-300 shrink-0" />
                                        <span className="truncate">{motivationHeadline}</span>
                                    </div>

                                    {/* Günlük Ortalama Kazanç highlight pills */}
                                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                                        <div className="rounded-xl bg-white/[0.06] border border-white/[0.1] px-3 py-2">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300/75">Bu Ay Günlük Ort.</p>
                                            <p className="text-base font-extrabold text-emerald-200 tabular-nums mt-0.5">
                                                ₺{avgDailyMonth.toLocaleString('tr-TR')}
                                                <span className="text-[10px] font-semibold text-emerald-300/70">/gün</span>
                                            </p>
                                        </div>
                                        <div className="rounded-xl bg-white/[0.06] border border-white/[0.1] px-3 py-2">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300/75">7 Günlük Ort.</p>
                                            <p className="text-base font-extrabold text-violet-200 tabular-nums mt-0.5">
                                                ₺{avgDaily7.toLocaleString('tr-TR')}
                                                <span className="text-[10px] font-semibold text-violet-300/70">/gün</span>
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* Live 14-day mini momentum bars */}
                                {(() => {
                                    const bars = mainChartData.slice(-14);
                                    const maxBar = Math.max(1, ...bars.map((b) => b.revenue));
                                    return (
                                        <div className="relative mt-5 pt-4 border-t border-white/[0.1]">
                                            <div className="flex items-end gap-1.5 h-12">
                                                {(bars.length > 0 ? bars : Array.from({ length: 10 }, (_, i) => ({ date: i, label: '', revenue: 0 }))).map((b, idx) => {
                                                    const pct = b.revenue > 0 ? Math.max(12, Math.round((b.revenue / maxBar) * 100)) : 6;
                                                    const isLatest = idx === bars.length - 1;
                                                    return (
                                                        <div
                                                            key={b.date || idx}
                                                            title={b.label ? `${b.label}: ₺${b.revenue.toLocaleString('tr-TR')}` : ''}
                                                            className={`flex-1 rounded-t-md transition-all duration-500 ${isLatest
                                                                    ? 'bg-gradient-to-t from-emerald-400 to-teal-200 shadow-[0_0_12px_rgba(52,211,153,0.65)]'
                                                                    : b.revenue > 0
                                                                        ? 'bg-gradient-to-t from-emerald-500/35 to-violet-300/65 group-hover:from-emerald-400/50'
                                                                        : 'bg-white/[0.08]'
                                                                }`}
                                                            style={{ height: `${pct}%` }}
                                                        />
                                                    );
                                                })}
                                            </div>
                                            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] flex-wrap">
                                                <span className="text-slate-300/80">
                                                    Brüt <strong className="text-white font-semibold tabular-nums">₺{(revB.grossMonth || 0).toLocaleString('tr-TR')}</strong>
                                                    <span className="mx-1.5 text-white/25">•</span>
                                                    7G Ort <strong className="text-emerald-300 font-semibold tabular-nums">₺{avgDaily7.toLocaleString('tr-TR')}</strong>
                                                </span>
                                                <span className="text-emerald-200 font-bold flex items-center gap-1 group-hover:translate-x-0.5 transition">
                                                    Gelir Detayı <ArrowUpRight size={13} />
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </button>

                            {/* Right 7 cols: Spacious 2x2 Revenue Stat Matrix */}
                            <div className="xl:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                {/* Bugün Net */}
                                <button
                                    type="button"
                                    onClick={() => openDrawer('revenue')}
                                    className="group p-5 rounded-[20px] text-left relative overflow-hidden bg-gradient-to-br from-emerald-500/[0.11] via-white/[0.045] to-transparent border border-white/[0.12] hover:border-emerald-300/45 transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] flex flex-col justify-between min-h-[140px]"
                                >
                                    <div className="absolute -right-8 -bottom-8 w-28 h-28 rounded-full bg-emerald-500/15 blur-2xl pointer-events-none" />
                                    <div className="relative flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-300/30 text-emerald-200 flex items-center justify-center shrink-0">
                                                <Zap size={15} />
                                            </span>
                                            <span className="text-xs font-bold uppercase tracking-wider text-emerald-200/95">Bugün Net</span>
                                        </div>
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-200 border border-emerald-300/25 tabular-nums">
                                            {revB.todayOrders || 0} sipariş
                                        </span>
                                    </div>
                                    <div className="relative mt-3">
                                        <p className="text-3xl font-extrabold text-white tracking-tight leading-none tabular-nums">
                                            ₺{todayNet.toLocaleString('tr-TR')}
                                        </p>
                                        <div className="mt-3 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                            <div
                                                className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 transition-all duration-700"
                                                style={{ width: `${goalGaugePct}%` }}
                                            />
                                        </div>
                                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300/75">
                                            <span>Brüt ₺{(revB.grossToday || 0).toLocaleString('tr-TR')}</span>
                                            <span className="text-emerald-300 font-semibold tabular-nums">%{goalGaugePct} tempo</span>
                                        </div>
                                    </div>
                                </button>

                                {/* Dün Net */}
                                <button
                                    type="button"
                                    onClick={() => openDrawer('revenue')}
                                    className="group p-5 rounded-[20px] text-left relative overflow-hidden bg-gradient-to-br from-cyan-500/[0.11] via-white/[0.045] to-transparent border border-white/[0.12] hover:border-cyan-300/45 transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] flex flex-col justify-between min-h-[140px]"
                                >
                                    <div className="absolute -right-8 -bottom-8 w-28 h-28 rounded-full bg-cyan-500/15 blur-2xl pointer-events-none" />
                                    <div className="relative flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="w-8 h-8 rounded-xl bg-cyan-500/20 border border-cyan-300/30 text-cyan-200 flex items-center justify-center shrink-0">
                                                <Calendar size={15} />
                                            </span>
                                            <span className="text-xs font-bold uppercase tracking-wider text-cyan-200/95">Dün Net</span>
                                        </div>
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-200 border border-cyan-300/25 tabular-nums">
                                            {revB.yesterdayOrders || 0} sipariş
                                        </span>
                                    </div>
                                    <div className="relative mt-3">
                                        <p className="text-3xl font-extrabold text-white tracking-tight leading-none tabular-nums">
                                            ₺{yesterdayNet.toLocaleString('tr-TR')}
                                        </p>
                                        <div className="mt-3 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                            <div
                                                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-300 transition-all duration-700"
                                                style={{ width: `${yesterdayNet > 0 ? 100 : 0}%` }}
                                            />
                                        </div>
                                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300/75">
                                            <span>Brüt ₺{(revB.grossYesterday || 0).toLocaleString('tr-TR')}</span>
                                            <span className="text-cyan-200 font-semibold">Gün kapanışı</span>
                                        </div>
                                    </div>
                                </button>

                                {/* 1 Haftalık Net */}
                                <button
                                    type="button"
                                    onClick={() => openDrawer('revenue')}
                                    className="group p-5 rounded-[20px] text-left relative overflow-hidden bg-gradient-to-br from-violet-500/[0.13] via-white/[0.045] to-transparent border border-white/[0.12] hover:border-violet-300/45 transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] flex flex-col justify-between min-h-[140px]"
                                >
                                    <div className="absolute -right-8 -bottom-8 w-28 h-28 rounded-full bg-violet-500/18 blur-2xl pointer-events-none" />
                                    <div className="relative flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-300/30 text-violet-200 flex items-center justify-center shrink-0">
                                                <TrendingUp size={15} />
                                            </span>
                                            <span className="text-xs font-bold uppercase tracking-wider text-violet-200/95">1 Haftalık Net</span>
                                        </div>
                                        {prevWeekNet > 0 && <DeltaBadge pct={revB.weekDeltaPct} />}
                                    </div>
                                    <div className="relative mt-3">
                                        <p className="text-3xl font-extrabold text-white tracking-tight leading-none tabular-nums">
                                            ₺{weekNet.toLocaleString('tr-TR')}
                                        </p>
                                        <div className="mt-3 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                            <div
                                                className="h-full rounded-full bg-gradient-to-r from-violet-400 to-fuchsia-300 transition-all duration-700"
                                                style={{ width: `${weekProgressPct}%` }}
                                            />
                                        </div>
                                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300/75">
                                            <span>Önceki 7G: ₺{prevWeekNet.toLocaleString('tr-TR')}</span>
                                            <span className="text-violet-200 font-semibold tabular-nums">Ort ₺{avgDaily7.toLocaleString('tr-TR')}</span>
                                        </div>
                                    </div>
                                </button>

                                {/* Geçen Ay Net */}
                                <button
                                    type="button"
                                    onClick={() => openDrawer('revenue')}
                                    className="group p-5 rounded-[20px] text-left relative overflow-hidden bg-gradient-to-br from-amber-500/[0.11] via-white/[0.045] to-transparent border border-white/[0.12] hover:border-amber-300/45 transition-all cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] flex flex-col justify-between min-h-[140px]"
                                >
                                    <div className="absolute -right-8 -bottom-8 w-28 h-28 rounded-full bg-amber-500/15 blur-2xl pointer-events-none" />
                                    <div className="relative flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-300/30 text-amber-200 flex items-center justify-center shrink-0">
                                                <Award size={15} />
                                            </span>
                                            <span className="text-xs font-bold uppercase tracking-wider text-amber-200/95">Geçen Ay Net</span>
                                        </div>
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-200 border border-amber-300/25">
                                            Referans
                                        </span>
                                    </div>
                                    <div className="relative mt-3">
                                        <p className="text-3xl font-extrabold text-white tracking-tight leading-none tabular-nums">
                                            ₺{prevMonthNet.toLocaleString('tr-TR')}
                                        </p>
                                        <div className="mt-3 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                            <div
                                                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-300 transition-all duration-700"
                                                style={{ width: `${prevMonthNet > 0 ? 100 : 0}%` }}
                                            />
                                        </div>
                                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300/75">
                                            <span>Brüt ₺{(revB.grossPrevMonth || 0).toLocaleString('tr-TR')}</span>
                                            <span className="text-amber-200 font-semibold tabular-nums">
                                                {monthBenchmarkLabel}: %{monthProgressPct}
                                            </span>
                                        </div>
                                    </div>
                                </button>
                            </div>
                        </div>
                    </SpotlightGlassCard>

                    {/* Renewing Subscriptions Quick Strip (Admin Overview) */}
                    {subOverview?.renewalSummary && (
                        <SpotlightGlassCard
                            delay={0.06}
                            spotlightColor="rgba(245, 158, 11, 0.22)"
                            className="p-4 sm:p-5 relative overflow-hidden"
                        >
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400/30 to-emerald-500/20 border border-amber-300/35 text-amber-200 flex items-center justify-center shrink-0">
                                        <Crown size={18} />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-[11px] font-black uppercase tracking-[0.16em] text-amber-200/90">Yenilenen Abonelikler</p>
                                        <p className="text-xs text-slate-300/80 truncate">
                                            Aktif premium üyelerin yenileme & iptal durumu
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1 lg:max-w-3xl">
                                    <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/[0.10] border border-emerald-400/25">
                                        <p className="text-[10px] font-bold uppercase text-emerald-300/90">Yenilenecek</p>
                                        <p className="text-lg font-black text-emerald-200 tabular-nums mt-0.5">
                                            {subOverview.renewalSummary.willRenewCount ?? 0} <span className="text-[11px] font-semibold text-emerald-300/75">kişi</span>
                                        </p>
                                    </div>
                                    <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/[0.10] border border-rose-400/25">
                                        <p className="text-[10px] font-bold uppercase text-rose-300/90">İptal Etmiş</p>
                                        <p className="text-lg font-black text-rose-200 tabular-nums mt-0.5">
                                            {subOverview.renewalSummary.cancelledCount ?? 0} <span className="text-[11px] font-semibold text-rose-300/75">kişi</span>
                                        </p>
                                    </div>
                                    <div className="px-3.5 py-2.5 rounded-xl bg-violet-500/[0.10] border border-violet-400/25">
                                        <p className="text-[10px] font-bold uppercase text-violet-300/90">7G Yenileme</p>
                                        <p className="text-lg font-black text-violet-100 tabular-nums mt-0.5">
                                            {subOverview.renewalSummary.renewingNext7DaysCount ?? 0} <span className="text-[11px] font-semibold text-violet-300/75">kişi</span>
                                        </p>
                                    </div>
                                    <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10">
                                        <p className="text-[10px] font-bold uppercase text-slate-300/80">Tahmini Net</p>
                                        <p className="text-lg font-black text-white tabular-nums mt-0.5">
                                            ₺{Number(subOverview.renewalSummary.expectedRenewalNet || 0).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}
                                        </p>
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => navigate('/subscriptions')}
                                    className="px-4 py-2.5 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/35 text-amber-100 text-xs font-black flex items-center justify-center gap-1.5 shrink-0 transition cursor-pointer"
                                >
                                    <span>Detaylar</span>
                                    <ArrowUpRight size={14} />
                                </button>
                            </div>
                        </SpotlightGlassCard>
                    )}

                    {/* Row 1 (Below Kazanç Merkezi): 4 Enhanced Starloom Glass KPI Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                        {/* 1. Net Gelir */}
                        <SpotlightGlassCard
                            as="button"
                            delay={0.08}
                            spotlightColor="rgba(139, 92, 246, 0.24)"
                            onClick={() => openDrawer('revenue')}
                            className="p-5 text-left group cursor-pointer relative overflow-hidden"
                        >
                            <div className="absolute -top-10 -left-10 w-28 h-28 rounded-full bg-violet-500/20 blur-2xl pointer-events-none group-hover:bg-violet-400/30 transition-colors" />
                            <div className="relative flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500/35 to-indigo-500/20 border border-violet-300/35 text-violet-100 flex items-center justify-center shrink-0 shadow-[0_6px_18px_-6px_rgba(139,92,246,0.65)]">
                                        <DollarSign size={16} />
                                    </div>
                                    <span className="text-xs font-semibold text-slate-200/90 truncate">Toplam Net Gelir</span>
                                </div>
                                {todayNet > 0 ? (
                                    <DeltaBadge pct={revB.todayDeltaPct} />
                                ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/20 text-violet-200 border border-violet-300/30 shrink-0">
                                        Tüm zamanlar
                                    </span>
                                )}
                            </div>
                            <div className="relative mt-4 flex items-end justify-between gap-2">
                                <p className="text-[28px] font-bold text-white tracking-tight leading-none">
                                    <CountUpNumber value={totalNet} prefix="₺" />
                                </p>
                                <MiniSparkline data={revSpark} colorFrom="#a78bfa" colorTo="#e879f9" width={82} height={28} />
                            </div>
                            <div className="relative mt-3 pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-slate-300/75">
                                <span className="truncate">
                                    Brüt <strong className="text-white font-semibold tabular-nums">₺{(revB.grossTotal || 0).toLocaleString('tr-TR')}</strong>
                                </span>
                                <ArrowUpRight size={13} className="text-slate-400 group-hover:text-white group-hover:translate-x-0.5 transition shrink-0" />
                            </div>
                        </SpotlightGlassCard>

                        {/* 2. Aktif Kullanıcılar */}
                        <SpotlightGlassCard
                            as="button"
                            delay={0.12}
                            spotlightColor="rgba(56, 189, 248, 0.24)"
                            onClick={() => openDrawer('users')}
                            className="p-5 text-left group cursor-pointer relative overflow-hidden"
                        >
                            <div className="absolute -top-10 -left-10 w-28 h-28 rounded-full bg-cyan-500/18 blur-2xl pointer-events-none group-hover:bg-cyan-400/28 transition-colors" />
                            <div className="relative flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/35 to-blue-500/20 border border-cyan-300/35 text-cyan-100 flex items-center justify-center shrink-0 shadow-[0_6px_18px_-6px_rgba(34,211,238,0.55)]">
                                        <Users size={16} />
                                    </div>
                                    <span className="text-xs font-semibold text-slate-200/90 truncate">Kullanıcılar</span>
                                </div>
                                {Number(usrG.today || 0) > 0 ? (
                                    <DeltaBadge pct={usrG.todayDeltaPct} />
                                ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-200 border border-cyan-300/30 shrink-0">
                                        Yeni gün
                                    </span>
                                )}
                            </div>
                            <div className="relative mt-4 flex items-end justify-between gap-2">
                                <p className="text-[28px] font-bold text-white tracking-tight leading-none">
                                    <CountUpNumber value={usrG.total || 0} />
                                </p>
                                <MiniSparkline data={userSpark} colorFrom="#38bdf8" colorTo="#818cf8" width={82} height={28} />
                            </div>
                            <div className="relative mt-3 pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-slate-300/75">
                                <span className="truncate">
                                    Bugün <strong className="text-cyan-300 font-semibold tabular-nums">+{usrG.today || 0}</strong> yeni üye
                                </span>
                                <ArrowUpRight size={13} className="text-slate-400 group-hover:text-white group-hover:translate-x-0.5 transition shrink-0" />
                            </div>
                        </SpotlightGlassCard>

                        {/* 3. Siparişler & Dönüşüm */}
                        <SpotlightGlassCard
                            as="button"
                            delay={0.16}
                            spotlightColor="rgba(232, 121, 249, 0.24)"
                            onClick={() => openDrawer('conversion')}
                            className="p-5 text-left group cursor-pointer relative overflow-hidden"
                        >
                            <div className="absolute -top-10 -left-10 w-28 h-28 rounded-full bg-fuchsia-500/18 blur-2xl pointer-events-none group-hover:bg-fuchsia-400/28 transition-colors" />
                            <div className="relative flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-fuchsia-500/35 to-pink-500/20 border border-fuchsia-300/35 text-fuchsia-100 flex items-center justify-center shrink-0 shadow-[0_6px_18px_-6px_rgba(232,121,249,0.55)]">
                                        <ShoppingCart size={16} />
                                    </div>
                                    <span className="text-xs font-semibold text-slate-200/90 truncate">Siparişler</span>
                                </div>
                                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 tabular-nums shrink-0">
                                    %{mon.conversionRatePct || 0} dönüşüm
                                </span>
                            </div>
                            <div className="relative mt-4 flex items-end justify-between gap-2">
                                <p className="text-[28px] font-bold text-white tracking-tight leading-none">
                                    <CountUpNumber value={revB.totalOrders || 0} />
                                </p>
                                <MiniSparkline data={orderSpark} colorFrom="#e879f9" colorTo="#fb7185" width={82} height={28} />
                            </div>
                            <div className="relative mt-3 pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-slate-300/75">
                                <span className="truncate">
                                    ARPPU <strong className="text-white font-semibold tabular-nums">₺{(mon.arppu || 0).toLocaleString('tr-TR')}</strong> • {mon.payingUsers || 0} ödeyen
                                </span>
                                <ArrowUpRight size={13} className="text-slate-400 group-hover:text-white group-hover:translate-x-0.5 transition shrink-0" />
                            </div>
                        </SpotlightGlassCard>

                        {/* 4. Canlı Aktiflik */}
                        <SpotlightGlassCard
                            as="button"
                            delay={0.2}
                            spotlightColor="rgba(45, 212, 191, 0.24)"
                            onClick={() => openDrawer('pulse')}
                            className="p-5 text-left group cursor-pointer relative overflow-hidden"
                        >
                            <div className="absolute -top-10 -left-10 w-28 h-28 rounded-full bg-emerald-500/18 blur-2xl pointer-events-none group-hover:bg-emerald-400/28 transition-colors" />
                            <div className="relative flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500/35 to-teal-500/20 border border-emerald-300/35 text-emerald-100 flex items-center justify-center shrink-0 shadow-[0_6px_18px_-6px_rgba(52,211,153,0.55)]">
                                        <Flame size={16} />
                                    </div>
                                    <span className="text-xs font-semibold text-slate-200/90 truncate">Canlı Aktiflik</span>
                                </div>
                                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 flex items-center gap-1.5 shrink-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" /> Canlı
                                </span>
                            </div>
                            <div className="relative mt-4 flex items-end justify-between gap-2">
                                <p className="text-[28px] font-bold text-white tracking-tight leading-none">
                                    <CountUpNumber value={pulse.liveOnlineCount || 0} />
                                </p>
                                <MiniSparkline data={pulseSpark} colorFrom="#34d399" colorTo="#2dd4bf" width={82} height={28} />
                            </div>
                            <div className="relative mt-3 pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-slate-300/75">
                                <span className="truncate">
                                    0 Coin: <strong className="text-amber-300 font-semibold tabular-nums">{pulse.exhausted24h || 0}</strong> • Silen: <strong className="text-rose-300 font-semibold tabular-nums">{pulse.pushUnregistered24h || 0}</strong>
                                </span>
                                <ArrowUpRight size={13} className="text-slate-400 group-hover:text-white group-hover:translate-x-0.5 transition shrink-0" />
                            </div>
                        </SpotlightGlassCard>
                    </div>

                    {/* Row 2: Starloom 8+4 Asymmetric Bento (Main Revenue Area Chart + Today Live Radial Card) */}
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                        {/* Left 8 cols: Main Area Chart (mirrors "Revenue" chart card) */}
                        <SpotlightGlassCard delay={0.22} spotlightColor="rgba(139, 92, 246, 0.14)" className="xl:col-span-8 p-5 md:p-6">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                                <div>
                                    <h3 className="text-base font-semibold text-white tracking-tight">{chartColorConfig.title}</h3>
                                    <p className="text-[11px] text-slate-300/60 mt-0.5">Son 14 gün • günlük dağılım</p>
                                </div>
                                <SlidingTabGroup
                                    layoutId="starloom-main-chart-tab"
                                    activeId={chartMetric}
                                    onChange={setChartMetric}
                                    items={[
                                        { id: 'revenue', label: 'Gelir' },
                                        { id: 'users', label: 'Kayıtlar' },
                                        { id: 'orders', label: 'Sipariş' },
                                    ]}
                                />
                            </div>

                            <div className="h-[240px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <AreaChart data={mainChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                                        <defs>
                                            <linearGradient id="starloomMainArea" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor={chartColorConfig.fillTop} stopOpacity={0.34} />
                                                <stop offset="100%" stopColor={chartColorConfig.fillTop} stopOpacity={0.0} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="rgba(255,255,255,0.07)" />
                                        <XAxis
                                            dataKey="label"
                                            stroke="rgba(203,213,225,0.45)"
                                            fontSize={10.5}
                                            tickLine={false}
                                            axisLine={false}
                                            dy={6}
                                        />
                                        <YAxis
                                            stroke="rgba(203,213,225,0.45)"
                                            fontSize={10.5}
                                            tickLine={false}
                                            axisLine={false}
                                            tickFormatter={(val) =>
                                                chartMetric === 'revenue'
                                                    ? (val >= 1000 ? `₺${(val / 1000).toFixed(1)}k` : `₺${val}`)
                                                    : String(val)
                                            }
                                        />
                                        <Tooltip
                                            contentStyle={{
                                                background: 'rgba(13, 17, 38, 0.88)',
                                                backdropFilter: 'blur(16px)',
                                                border: '1px solid rgba(255,255,255,0.16)',
                                                borderRadius: '14px',
                                                boxShadow: '0 16px 36px rgba(0,0,0,0.55)',
                                                fontSize: '12px',
                                                color: '#fff',
                                            }}
                                            formatter={(val) => [
                                                chartMetric === 'revenue'
                                                    ? `₺${Number(val || 0).toLocaleString('tr-TR')}`
                                                    : `${Number(val || 0).toLocaleString('tr-TR')}${chartColorConfig.unit}`,
                                                chartColorConfig.title,
                                            ]}
                                        />
                                        <Area
                                            type="monotone"
                                            dataKey={chartMetric}
                                            stroke={chartColorConfig.stroke}
                                            strokeWidth={2.5}
                                            fill="url(#starloomMainArea)"
                                            activeDot={{ r: 5, fill: '#fff', stroke: chartColorConfig.stroke, strokeWidth: 2 }}
                                        />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        </SpotlightGlassCard>

                        {/* Right 4 cols: "Bugün" (Today) Live Radial Card */}
                        <SpotlightGlassCard
                            delay={0.26}
                            spotlightColor="rgba(45, 212, 191, 0.16)"
                            className="xl:col-span-4 p-5 md:p-6 flex flex-col justify-between"
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <h3 className="text-base font-semibold text-white tracking-tight">Bugün</h3>
                                    <p className="text-[11px] text-slate-300/65 capitalize mt-0.5">{todayDateLabel}</p>
                                </div>
                                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[10.5px] font-bold text-emerald-300 flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> Canlı
                                </span>
                            </div>

                            <div className="my-5 flex items-center justify-between gap-4">
                                <CircularGoalGauge
                                    percent={goalGaugePct}
                                    size={132}
                                    strokeWidth={11}
                                    label={hasRevenueTarget ? 'aylık hedef' : 'günlük hedef'}
                                />

                                <div className="flex-1 min-w-0 space-y-2.5">
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="flex items-center gap-2 text-slate-300/80 truncate">
                                            <span className="w-2 h-2 rounded-full bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.8)] shrink-0" />
                                            Net Gelir
                                        </span>
                                        <span className="font-bold text-white tabular-nums">₺{(revB.today || 0).toLocaleString('tr-TR')}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="flex items-center gap-2 text-slate-300/80 truncate">
                                            <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)] shrink-0" />
                                            Sipariş
                                        </span>
                                        <span className="font-bold text-white tabular-nums">{revB.todayOrders || 0}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="flex items-center gap-2 text-slate-300/80 truncate">
                                            <span className="w-2 h-2 rounded-full bg-fuchsia-400 shadow-[0_0_8px_rgba(232,121,249,0.8)] shrink-0" />
                                            Yeni Kayıt
                                        </span>
                                        <span className="font-bold text-white tabular-nums">{usrG.today || 0}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="flex items-center gap-2 text-slate-300/80 truncate">
                                            <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)] shrink-0" />
                                            Aktif Üye
                                        </span>
                                        <span className="font-bold text-white tabular-nums">{pulse.liveOnlineCount || 0}</span>
                                    </div>
                                </div>
                            </div>

                            <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between text-[11px] text-slate-300/65">
                                <button
                                    type="button"
                                    onClick={() => navigate('/analytics')}
                                    className="hover:text-white transition truncate cursor-pointer"
                                >
                                    {targetsInfo?.target?.forecastRevenue
                                        ? `Aylık tahmin: ₺${Number(targetsInfo.target.forecastRevenue).toLocaleString('tr-TR')}`
                                        : 'Gelir analizine git →'}
                                </button>
                                <span className="tabular-nums shrink-0">00:00 – şimdi</span>
                            </div>
                        </SpotlightGlassCard>
                    </div>

                    {/* Row 3: Starloom 5 + 3 + 4 Asymmetric Bento (Recent Orders + Breakdown by Package/City/Funnel + Performance Pulse) */}
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                        {/* Left 5 cols: Son Ödemeler / 0 Coin / Sadık & VIP (mirrors "Recent orders") */}
                        <SpotlightGlassCard delay={0.28} spotlightColor="rgba(168, 85, 247, 0.14)" className="xl:col-span-5 p-5 flex flex-col justify-between">
                            <div className="flex flex-col h-full">
                                <div className="flex items-start justify-between gap-2 mb-3.5">
                                    <div>
                                        <h3 className="text-sm font-semibold text-white tracking-tight">Son Ödemeler</h3>
                                        <p className="text-[11px] text-slate-300/60 mt-0.5">
                                            Toplam {(revB.totalOrders || 0).toLocaleString('tr-TR')} sipariş • canlı akış
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <div className="inline-flex bg-white/[0.05] p-0.5 rounded-lg border border-white/[0.09] text-[10px] font-bold">
                                            {[
                                                { id: 'payments', label: 'Ödeme' },
                                                { id: 'hot', label: `0 Coin (${pulse.hotZeroCoinUsers?.length || 0})` },
                                                { id: 'loyal', label: 'VIP' },
                                            ].map((t) => (
                                                <button
                                                    key={t.id}
                                                    type="button"
                                                    onClick={() => setRightTab(t.id)}
                                                    className={`px-2 py-1 rounded-md transition cursor-pointer ${rightTab === t.id ? 'bg-white/[0.16] text-white' : 'text-slate-400 hover:text-white'
                                                        }`}
                                                >
                                                    {t.label}
                                                </button>
                                            ))}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => navigate('/payments')}
                                            className="text-[11px] font-semibold text-violet-300 hover:text-violet-200 transition shrink-0 cursor-pointer"
                                        >
                                            Tümü
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-2 max-h-[268px] overflow-y-auto pr-1 custom-scrollbar flex-1">
                                    {rightTab === 'payments' && (stats?.recentPayments || []).slice(0, 8).map((p) => {
                                        const senderMeta = getAttributionSenderMeta(p);
                                        return (
                                            <div
                                                key={p.id}
                                                onClick={() => navigate(p.attr_chat_id ? `/chats?chatId=${p.attr_chat_id}` : '/payments')}
                                                className="px-3 py-2.5 rounded-xl bg-white/[0.035] hover:bg-white/[0.075] border border-white/[0.06] hover:border-white/[0.14] flex items-center justify-between gap-2.5 transition cursor-pointer"
                                                title={p.attr_chat_id ? 'Sohbete Git' : 'Ödemelere Git'}
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                    <img
                                                        src={p.user_avatar || 'https://via.placeholder.com/80'}
                                                        alt=""
                                                        className="w-8 h-8 rounded-lg object-cover border border-white/15 shrink-0"
                                                    />
                                                    <div className="min-w-0">
                                                        <p className="text-xs font-semibold text-white truncate">{p.package_name || 'Coin Paketi'}</p>
                                                        <p className="text-[10.5px] text-slate-300/65 truncate">
                                                            {p.user_name}
                                                            {p.attr_operator_name ? ` • ${p.attr_operator_name}` : ''}
                                                            {senderMeta ? ` ${senderMeta.icon}` : ''}
                                                        </p>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <span className="text-xs font-bold text-white tabular-nums">
                                                        ₺{Number(p.amount || 0).toLocaleString('tr-TR')}
                                                    </span>
                                                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-[10px] font-bold text-emerald-300">
                                                        Ödendi
                                                    </span>
                                                    <span className="text-[10px] text-slate-400 tabular-nums w-9 text-right hidden sm:inline">
                                                        {formatRelativeTime(p.created_at)}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}

                                    {rightTab === 'hot' && (pulse.hotZeroCoinUsers || []).map((hu) => (
                                        <div
                                            key={hu.id}
                                            onClick={() => navigate(hu.last_chat_id ? `/chats?chatId=${hu.last_chat_id}` : '/users')}
                                            className="px-3 py-2.5 rounded-xl bg-white/[0.035] hover:bg-white/[0.075] border border-white/[0.06] hover:border-amber-400/25 flex items-center justify-between gap-2.5 transition cursor-pointer"
                                        >
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <div className="relative shrink-0">
                                                    <img src={hu.avatar_url || 'https://via.placeholder.com/80'} alt="" className="w-8 h-8 rounded-lg object-cover border border-amber-400/30" />
                                                    {hu.is_online && <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#0d1025]" />}
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-white truncate">{hu.display_name || hu.username}</p>
                                                    <p className="text-[10.5px] text-slate-300/65 truncate">{hu.city || 'Şehir yok'} • 🪙 {hu.balance} • {hu.pay_count > 0 ? `${hu.pay_count} alım` : 'Yeni'}</p>
                                                </div>
                                            </div>
                                            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/25 text-[10px] font-bold text-amber-300 shrink-0">
                                                Sohbet →
                                            </span>
                                        </div>
                                    ))}

                                    {rightTab === 'loyal' && (
                                        <>
                                            {(stats?.expiringPremiums || []).length > 0 && (
                                                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-400/20 space-y-1 mb-1">
                                                    <p className="text-[10px] font-bold uppercase text-rose-300">Bitecek Premiumlar (7G)</p>
                                                    {stats.expiringPremiums.map((ep) => (
                                                        <div key={ep.id} className="flex justify-between text-[11px] text-white">
                                                            <span className="truncate">{ep.display_name || ep.username}</span>
                                                            <span className="text-rose-300">{new Date(ep.expires_at).toLocaleDateString('tr-TR')}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                            {(stats?.loyalBuyers || []).slice(0, 8).map((lb, idx) => (
                                                <div
                                                    key={lb.id}
                                                    className="px-3 py-2.5 rounded-xl bg-white/[0.035] border border-white/[0.06] flex items-center justify-between gap-2.5"
                                                >
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <span className="w-6 h-6 rounded-lg bg-violet-500/20 border border-violet-400/25 text-violet-200 text-[10px] font-bold flex items-center justify-center shrink-0">#{idx + 1}</span>
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-semibold text-white truncate">{lb.display_name || lb.username} {lb.is_active_premium ? '👑' : ''}</p>
                                                            <p className="text-[10.5px] text-slate-300/65">{lb.orders} sip. • VIP Lv.{lb.vip_level || 0}</p>
                                                        </div>
                                                    </div>
                                                    <span className="text-xs font-bold text-emerald-300 tabular-nums shrink-0">₺{lb.total_tl.toLocaleString('tr-TR')}</span>
                                                </div>
                                            ))}
                                        </>
                                    )}
                                </div>
                            </div>
                        </SpotlightGlassCard>

                        {/* Middle 3 cols: Paket / Şehir / Huni Dağılımı (mirrors "Revenue by region") */}
                        <SpotlightGlassCard delay={0.32} spotlightColor="rgba(56, 189, 248, 0.14)" className="xl:col-span-3 p-5 flex flex-col">
                            <div className="flex items-start justify-between gap-2 mb-4">
                                <div>
                                    <h3 className="text-sm font-semibold text-white tracking-tight">
                                        {breakdownTab === 'packages' ? 'Paket Payı' : breakdownTab === 'cities' ? 'Şehir Dağılımı' : 'Dönüşüm Hunisi'}
                                    </h3>
                                    <p className="text-[11px] text-slate-300/60 mt-0.5">Oransal dağılım</p>
                                </div>
                                <div className="inline-flex bg-white/[0.05] p-0.5 rounded-lg border border-white/[0.09] text-[9.5px] font-bold">
                                    {[
                                        { id: 'packages', label: 'Paket' },
                                        { id: 'cities', label: 'Şehir' },
                                        { id: 'funnel', label: 'Huni' },
                                    ].map((t) => (
                                        <button
                                            key={t.id}
                                            type="button"
                                            onClick={() => setBreakdownTab(t.id)}
                                            className={`px-1.5 py-1 rounded-md transition cursor-pointer ${breakdownTab === t.id ? 'bg-white/[0.16] text-white' : 'text-slate-400 hover:text-white'
                                                }`}
                                        >
                                            {t.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-3.5 flex-1 flex flex-col justify-center">
                                {breakdownTab === 'packages' && (revB.byPackage || []).slice(0, 5).map((pk, idx) => (
                                    <div key={idx} className="space-y-1.5">
                                        <div className="flex items-center justify-between text-xs gap-2">
                                            <span className="text-slate-200/85 font-medium truncate">{pk.name}</span>
                                            <span className="text-white font-semibold tabular-nums shrink-0">{pk.sharePct || 0}%</span>
                                        </div>
                                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                                            <motion.div
                                                initial={{ width: 0 }}
                                                animate={{ width: `${Math.max(4, pk.sharePct || 0)}%` }}
                                                transition={{ duration: 0.7, delay: idx * 0.05 }}
                                                className="h-full rounded-full bg-gradient-to-r from-violet-400 to-cyan-400"
                                            />
                                        </div>
                                    </div>
                                ))}

                                {breakdownTab === 'cities' && (topCities.length > 0 ? topCities.map((c, idx) => {
                                    const pct = Math.round((Number(c.count || 0) / totalCityCount) * 100);
                                    return (
                                        <div key={idx} className="space-y-1.5">
                                            <div className="flex items-center justify-between text-xs gap-2">
                                                <span className="text-slate-200/85 font-medium truncate">{c.city || 'Bilinmiyor'}</span>
                                                <span className="text-white font-semibold tabular-nums shrink-0">{pct}%</span>
                                            </div>
                                            <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                                                <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${Math.max(4, pct)}%` }}
                                                    transition={{ duration: 0.7, delay: idx * 0.05 }}
                                                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400"
                                                />
                                            </div>
                                        </div>
                                    );
                                }) : <p className="text-xs text-slate-400 text-center py-6">Şehir verisi yok</p>)}

                                {breakdownTab === 'funnel' && funnelSteps.map((step, idx) => {
                                    const barPct = Math.round((step.value / funnelMax) * 100);
                                    return (
                                        <div key={step.key} className="space-y-1">
                                            <div className="flex items-center justify-between text-[11px] gap-2">
                                                <span className="text-slate-200/85 font-medium truncate">{step.label}</span>
                                                <span className="text-white font-semibold tabular-nums shrink-0">{step.value}</span>
                                            </div>
                                            <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                                                <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${Math.max(4, barPct)}%` }}
                                                    transition={{ duration: 0.65, delay: idx * 0.04 }}
                                                    className={`h-full rounded-full bg-gradient-to-r ${step.color}`}
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </SpotlightGlassCard>

                        {/* Right 4 cols: Performans & Canlı Nabız (mirrors "AI assistant" card) */}
                        <SpotlightGlassCard delay={0.36} spotlightColor="rgba(232, 121, 249, 0.16)" className="xl:col-span-4 p-5 flex flex-col justify-between">
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <h3 className="text-sm font-semibold text-white tracking-tight">Performans & Dönüşüm</h3>
                                    <p className="text-[11px] text-slate-300/60 mt-0.5">Bugün • Reklam & AI kalitesi</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => openDrawer('pulse')}
                                    title="Canlı Radar Detayları"
                                    className="w-7 h-7 rounded-lg bg-fuchsia-500/15 hover:bg-fuchsia-500/25 border border-fuchsia-400/25 text-fuchsia-200 flex items-center justify-center transition cursor-pointer"
                                >
                                    <Plus size={14} />
                                </button>
                            </div>

                            <div className="my-4">
                                <div className="flex items-baseline gap-2">
                                    <span className="text-3xl font-bold text-white tracking-tight">
                                        <CountUpNumber value={mon.payingUsers || 0} />
                                    </span>
                                    <span className="text-xs text-slate-300/65 font-medium">ödeyen üye</span>
                                </div>

                                {/* 3-col mini stats row */}
                                <div className="grid grid-cols-3 gap-3 mt-4 pt-3.5 border-t border-white/[0.07]">
                                    <div>
                                        <p className="text-[10px] text-slate-400 font-medium">İlk 30 dk (7G)</p>
                                        <p className="text-sm font-bold text-white mt-0.5 tabular-nums">%{adQ.within30mPct7d || 0}</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] text-slate-400 font-medium">Ort. Ödeme</p>
                                        <p className="text-sm font-bold text-white mt-0.5 tabular-nums">{adQ.avgMinutesToPay || 0} dk</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] text-slate-400 font-medium">Dönüşüm</p>
                                        <p className="text-sm font-bold text-emerald-300 mt-0.5 tabular-nums">%{mon.conversionRatePct || 0}</p>
                                    </div>
                                </div>
                            </div>

                            {/* 2x2 colored-dot legend */}
                            <div className="pt-3 border-t border-white/[0.07] grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1.5 text-slate-300/80 truncate">
                                        <span className="w-1.5 h-1.5 rounded-full bg-violet-400 shrink-0" /> Tekrar Alım
                                    </span>
                                    <span className="font-semibold text-white tabular-nums">%{mon.repeatRatePct || 0}</span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1.5 text-slate-300/80 truncate">
                                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" /> AI Hook
                                    </span>
                                    <span className="font-semibold text-white tabular-nums">%{pulse.aiHookConversionPct || 0}</span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1.5 text-slate-300/80 truncate">
                                        <span className="w-1.5 h-1.5 rounded-full bg-fuchsia-400 shrink-0" /> Bugün 30dk
                                    </span>
                                    <span className="font-semibold text-white tabular-nums">%{adQ.within30mPctToday || 0}</span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1.5 text-slate-300/80 truncate">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" /> Premium
                                    </span>
                                    <span className="font-semibold text-white tabular-nums">{usrG.activePremiumUsers || 0}</span>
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
                                                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition ${dailyRangeMode === opt.id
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
                                                className={`px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition flex items-center gap-1.5 ${newUserTab === tab.id ? 'bg-fuchsia-600 text-white shadow-lg shadow-fuchsia-600/30' : 'text-slate-400 hover:text-white'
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
