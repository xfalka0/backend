import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useIsPhone } from '../utils/mobile';
import {
    LayoutDashboard,
    Users,
    Briefcase,
    MessageSquare,
    CreditCard,
    Gift,
    Crown,
    Video,
    Settings,
    UserSquare2,
    ShieldCheck,
    LogOut,
    Shield,
    Database,
    BarChart2,
    BellRing,
    Tag,
    Clock,
    Activity,
    Wallet,
    ChevronRight,
    TrendingUp,
    Building2,
    PlusCircle,
    Mic,
    Lock,
    Sparkles
} from 'lucide-react';

import falkaLogo from '../assets/falkasoft-logo.jpg';

export default function Sidebar() {
    const location = useLocation();
    const { user, token, logout } = useAuth();
    const navigate = useNavigate();
    const isPhone = useIsPhone();
    const [aiStatus, setAiStatus] = useState(null);

    useEffect(() => {
        if (!user || !token || isPhone || !['admin', 'super_admin'].includes(user.role)) return;
        let cancelled = false;
        const fetchStatus = async () => {
            try {
                const res = await fetch('/api/admin/ai/status', {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (res.ok && !cancelled) {
                    setAiStatus(await res.json());
                }
            } catch (_) {}
        };
        fetchStatus();
        const timer = setInterval(fetchStatus, 60000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [user, token, isPhone]);

    const handleLogout = () => {
        logout();
        navigate('/login');
    };

    if (!user || isPhone) return null;

    const categories = [
        {
            title: 'ANA MENÜ',
            items: [
                { path: '/', icon: <LayoutDashboard size={18} />, label: 'Genel Bakış', roles: ['admin', 'super_admin', 'staff', 'operator', 'affiliater'] },
                { path: '/chats', icon: <MessageSquare size={18} />, label: 'Sohbetler', roles: ['admin', 'super_admin', 'moderator', 'operator', 'staff'] },
                { path: '/users', icon: <Users size={18} />, label: 'Kullanıcılar', roles: ['admin', 'super_admin'] },
                { path: '/profiles', icon: <UserSquare2 size={18} />, label: 'Profiller', roles: ['admin', 'super_admin', 'moderator'] },
            ]
        },
        {
            title: 'AJANS',
            items: [
                { path: '/agency-payouts', icon: <Building2 size={18} />, label: 'Ajans Listesi / Ödemeler', roles: ['admin', 'super_admin'] },
                { path: '/agency-payouts?action=create', icon: <PlusCircle size={18} />, label: 'Yeni Ajans Aç', roles: ['admin', 'super_admin'] },
            ]
        },
        {
            title: 'PERSONEL & EKİP',
            items: [
                { path: '/staff-activity', icon: <TrendingUp size={18} />, label: 'Çalışma Takibi', roles: ['admin', 'super_admin'] },
                { path: '/referrals', icon: <Users size={18} />, label: 'Referans Takibi', roles: ['admin', 'super_admin'] },
                { path: '/operators', icon: <Shield size={18} />, label: 'Yetkililer', roles: ['admin', 'super_admin'] },
                { path: '/quick-replies', icon: <MessageSquare size={18} />, label: 'Hızlı Cevaplar', roles: ['admin', 'super_admin', 'moderator', 'operator', 'staff'] },
                { path: '/voice-messages', icon: <Mic size={18} />, label: 'Sesli Mesajlar', roles: ['admin', 'super_admin', 'moderator', 'operator', 'staff'] },
            ]
        },
        {
            title: 'MAĞAZA & FİNANS',
            items: [
                { path: '/crm', icon: <Briefcase size={18} />, label: 'Müşteri CRM', roles: ['admin', 'super_admin'] },
                { path: '/payments', icon: <CreditCard size={18} />, label: 'Ödemeler', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/subscriptions', icon: <Crown size={18} />, label: 'Premium / Abonelikler', roles: ['admin', 'super_admin'] },
                { path: '/withdrawals', icon: <Wallet size={18} />, label: 'Para Çekme', roles: ['admin', 'super_admin'] },
                { path: '/gifts', icon: <Gift size={18} />, label: 'Hediyeler', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/vip', icon: <Crown size={18} />, label: 'Coin Fiyatları', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/analytics', icon: <BarChart2 size={18} />, label: 'Analiz / Gelir', roles: ['admin', 'super_admin'] },
                { path: '/retention', icon: <Activity size={18} />, label: 'Retention / Elde Tutma', roles: ['admin', 'super_admin', 'moderator'] },
            ]
        },
        {
            title: 'SİSTEM & YÖNETİM',
            items: [
                { path: '/reports', icon: <ShieldCheck size={18} />, label: 'Destek / Raporlar', roles: ['admin', 'super_admin', 'staff'] },
                { path: '/social', icon: <Video size={18} />, label: 'Keşfet Yönetimi', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/notifications', icon: <BellRing size={18} />, label: 'Bildirimler', roles: ['admin', 'super_admin'] },
                { path: '/campaigns', icon: <Tag size={18} />, label: 'Kampanyalar', roles: ['admin', 'super_admin'] },
                { path: '/fake-scheduler', icon: <Clock size={18} />, label: 'Otomatik Mesaj', roles: ['admin', 'super_admin'] },
                { path: '/automations', icon: <Sparkles size={18} />, label: 'Otomasyonlar', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/maintenance', icon: <Database size={18} />, label: 'Sistem Bakımı', roles: ['admin', 'super_admin'] },
                { path: '/settings', icon: <Settings size={18} />, label: 'Ayarlar', roles: ['admin', 'super_admin'] },
            ]
        }
    ];

    return (
        <div className="hidden md:flex w-64 bg-slate-950 border-r border-white/5 h-screen fixed top-0 left-0 flex-col z-50">
            {/* Logo */}
            <div className="px-6 py-7 mb-2">
                <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl overflow-hidden ring-1 ring-fuchsia-400/30 shadow-lg shadow-fuchsia-950/60 shrink-0 bg-[#230618]">
                        <img
                            src={falkaLogo}
                            alt="FalkaSoft"
                            className="w-full h-full object-cover scale-110"
                        />
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-[21px] font-black tracking-tight leading-none">
                            <span className="text-white">Falka</span>
                            <span className="text-transparent bg-clip-text bg-gradient-to-r from-fuchsia-300 via-pink-200 to-purple-300">Soft</span>
                        </h1>
                        <p className="text-[9px] font-bold text-fuchsia-300/60 tracking-[0.22em] uppercase mt-1">
                            ADMIN PANEL
                        </p>
                    </div>
                </div>
            </div>

            {/* Menu */}
            <nav className="flex-1 px-4 space-y-8 overflow-y-auto custom-scrollbar pb-10">
                {categories.map((cat, idx) => {
                    const visibleItems = cat.items.filter(item => item.roles.includes(user.role));
                    if (visibleItems.length === 0) return null;

                    return (
                        <div key={idx} className="space-y-2">
                            <h3 className="px-4 text-[9px] font-black text-slate-600 tracking-[0.2em] uppercase">
                                {cat.title}
                            </h3>
                            <div className="space-y-1">
                                {visibleItems.map((item) => {
                                    const isActive = item.path.includes('?')
                                        ? (location.pathname + location.search) === item.path
                                        : location.pathname === item.path;
                                    return (
                                        <Link
                                            key={item.path}
                                            to={item.path}
                                            className={`flex items-center gap-3 px-4 py-2.5 rounded-xl transition-all duration-200 group ${isActive
                                                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/10'
                                                : 'text-slate-500 hover:text-slate-200 hover:bg-white/5'
                                                }`}
                                        >
                                            <div className={`${isActive ? 'text-white' : 'text-slate-600 group-hover:text-slate-400'} transition-colors`}>
                                                {item.icon}
                                            </div>
                                            <span className={`text-[12.5px] font-bold tracking-tight ${isActive ? 'translate-x-0.5' : ''}`}>
                                                {item.label}
                                            </span>
                                            {isActive && <ChevronRight size={14} className="ml-auto opacity-50" />}
                                        </Link>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </nav>

            {/* Footer / Profile */}
            <div className="p-4 mt-auto border-t border-white/5 bg-slate-950/50 backdrop-blur-xl">
                {aiStatus && (() => {
                    const isQuotaPaused = aiStatus.reason === 'quota_paused';
                    const pausedMins = Math.max(1, Math.ceil((aiStatus.pausedRemainingSec || 0) / 60));
                    const dotClass = aiStatus.active
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                        : isQuotaPaused
                            ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
                            : 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]';
                    const badgeClass = aiStatus.active
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                        : isQuotaPaused
                            ? 'bg-amber-500/10 border-amber-500/20 text-amber-300'
                            : 'bg-rose-500/10 border-rose-500/20 text-rose-300';
                    const label = aiStatus.active
                        ? 'AI Aktif'
                        : isQuotaPaused
                            ? `AI Kota Beklemede (${pausedMins} dk)`
                            : 'AI Kapalı';
                    return (
                        <div className={`flex items-center gap-2 px-3 py-1.5 mb-2.5 rounded-xl border text-[10px] font-bold tracking-wide ${badgeClass}`}>
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                            <span className="truncate">{label}</span>
                        </div>
                    );
                })()}

                <div className="flex items-center gap-3 px-4 py-3 bg-white/5 rounded-2xl border border-white/5 hover:bg-white/[0.08] transition-all group cursor-pointer mb-3">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center border border-white/10 overflow-hidden shadow-lg">
                        {user.avatar_url ? (
                            <img src={user.avatar_url} alt="av" className="w-full h-full object-cover" />
                        ) : (
                            <span className="text-sm font-black text-white">{user.username[0].toUpperCase()}</span>
                        )}
                    </div>
                    <div className="overflow-hidden">
                        <p className="text-xs font-black text-white truncate capitalize">{user.username}</p>
                        <p className="text-[9px] font-black text-blue-500 uppercase tracking-widest">{user.role}</p>
                    </div>
                </div>

                <button
                    onClick={handleLogout}
                    className="w-full flex items-center justify-center gap-2 text-slate-600 hover:text-rose-400 hover:bg-rose-500/10 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all duration-300"
                >
                    <LogOut size={14} /> Çıkış Yap
                </button>
            </div>
        </div>
    );
}
