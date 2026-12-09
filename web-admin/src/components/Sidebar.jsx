import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useIsPhone, normalizeRole } from '../utils/mobile';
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
    ChevronDown,
    ChevronRight,
    TrendingUp,
    Building2,
    PlusCircle,
    Mic,
    Sparkles,
    Search,
    PanelLeftClose,
    PanelLeftOpen,
    X,
} from 'lucide-react';
import falkaLogo from '../assets/falkasoft-logo.jpg';

const DEFAULT_OPEN_GROUPS = {
    'ANA MENÜ': true,
    'AJANS': false,
    'PERSONEL & EKİP': false,
    'MAĞAZA & FİNANS': true,
    'SİSTEM & YÖNETİM': true,
};

export default function Sidebar({ collapsed = false, onToggleCollapse = null }) {
    const location = useLocation();
    const { user, token, logout } = useAuth();
    const navigate = useNavigate();
    const isPhone = useIsPhone();
    const [aiStatus, setAiStatus] = useState(null);
    const [menuSearch, setMenuSearch] = useState('');
    const searchInputRef = useRef(null);

    const [openGroups, setOpenGroups] = useState(() => {
        try {
            const raw = localStorage.getItem('falka_sidebar_open_groups');
            if (raw) {
                return { ...DEFAULT_OPEN_GROUPS, ...JSON.parse(raw) };
            }
        } catch (_) {}
        return DEFAULT_OPEN_GROUPS;
    });

    const userRole = normalizeRole(user?.role);

    useEffect(() => {
        if (!user || !token || isPhone || !['admin', 'super_admin'].includes(userRole)) return;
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
    }, [user, token, isPhone, userRole]);

    useEffect(() => {
        const handleShortcut = (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                if (collapsed && onToggleCollapse) {
                    onToggleCollapse();
                    setTimeout(() => searchInputRef.current?.focus(), 120);
                } else {
                    searchInputRef.current?.focus();
                }
            }
        };
        window.addEventListener('keydown', handleShortcut);
        return () => window.removeEventListener('keydown', handleShortcut);
    }, [collapsed, onToggleCollapse]);

    const categories = useMemo(() => [
        {
            title: 'ANA MENÜ',
            items: [
                { path: '/', icon: <LayoutDashboard size={17} />, label: 'Genel Bakış', roles: ['admin', 'super_admin', 'staff', 'operator', 'affiliater'] },
                { path: '/chats', matchPaths: ['/chats', '/formatted-chats'], icon: <MessageSquare size={17} />, label: 'Sohbetler', roles: ['admin', 'super_admin', 'moderator', 'operator', 'staff'] },
                { path: '/users', icon: <Users size={17} />, label: 'Kullanıcılar', roles: ['admin', 'super_admin'] },
                { path: '/profiles', icon: <UserSquare2 size={17} />, label: 'Profiller', roles: ['admin', 'super_admin', 'moderator'] },
            ]
        },
        {
            title: 'AJANS',
            items: [
                { path: '/agency-payouts', icon: <Building2 size={17} />, label: 'Ajans Listesi / Ödemeler', roles: ['admin', 'super_admin'] },
                { path: '/agency-payouts?action=create', icon: <PlusCircle size={17} />, label: 'Yeni Ajans Aç', roles: ['admin', 'super_admin'] },
            ]
        },
        {
            title: 'PERSONEL & EKİP',
            items: [
                { path: '/staff-activity', icon: <TrendingUp size={17} />, label: 'Çalışma Takibi', roles: ['admin', 'super_admin'] },
                { path: '/referrals', icon: <Users size={17} />, label: 'Referans Takibi', roles: ['admin', 'super_admin'] },
                { path: '/operators', icon: <Shield size={17} />, label: 'Yetkililer', roles: ['admin', 'super_admin'] },
                { path: '/quick-replies', icon: <MessageSquare size={17} />, label: 'Hızlı Cevaplar', roles: ['admin', 'super_admin', 'moderator', 'operator', 'staff'] },
                { path: '/voice-messages', icon: <Mic size={17} />, label: 'Sesli Mesajlar', roles: ['admin', 'super_admin', 'moderator', 'operator', 'staff'] },
            ]
        },
        {
            title: 'MAĞAZA & FİNANS',
            items: [
                { path: '/crm', icon: <Briefcase size={17} />, label: 'Müşteri CRM', roles: ['admin', 'super_admin'] },
                { path: '/payments', icon: <CreditCard size={17} />, label: 'Ödemeler', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/subscriptions', icon: <Crown size={17} />, label: 'Premium / Abonelikler', roles: ['admin', 'super_admin'] },
                { path: '/withdrawals', icon: <Wallet size={17} />, label: 'Para Çekme', roles: ['admin', 'super_admin'] },
                { path: '/gifts', icon: <Gift size={17} />, label: 'Hediyeler', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/vip', icon: <Crown size={17} />, label: 'Coin Fiyatları', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/analytics', icon: <BarChart2 size={17} />, label: 'Analiz / Gelir', roles: ['admin', 'super_admin'] },
                { path: '/retention', icon: <Activity size={17} />, label: 'Retention / Elde Tutma', roles: ['admin', 'super_admin', 'moderator'] },
            ]
        },
        {
            title: 'SİSTEM & YÖNETİM',
            items: [
                { path: '/automations', matchPaths: ['/automations', '/locked-photos'], icon: <Sparkles size={17} />, label: 'Otomasyonlar', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/reports', icon: <ShieldCheck size={17} />, label: 'Destek / Raporlar', roles: ['admin', 'super_admin', 'staff'] },
                { path: '/social', icon: <Video size={17} />, label: 'Keşfet Yönetimi', roles: ['admin', 'super_admin', 'moderator'] },
                { path: '/notifications', icon: <BellRing size={17} />, label: 'Bildirimler', roles: ['admin', 'super_admin'] },
                { path: '/campaigns', icon: <Tag size={17} />, label: 'Kampanyalar', roles: ['admin', 'super_admin'] },
                { path: '/fake-scheduler', icon: <Clock size={17} />, label: 'Otomatik Mesaj', roles: ['admin', 'super_admin'] },
                { path: '/maintenance', icon: <Database size={17} />, label: 'Sistem Bakımı', roles: ['admin', 'super_admin'] },
                { path: '/settings', icon: <Settings size={17} />, label: 'Ayarlar', roles: ['admin', 'super_admin'] },
            ]
        }
    ], []);

    const isItemActive = (item) => {
        if (item.path.includes('?')) {
            return (location.pathname + location.search) === item.path;
        }
        if (Array.isArray(item.matchPaths)) {
            return item.matchPaths.includes(location.pathname);
        }
        return location.pathname === item.path;
    };

    const toggleGroup = (title) => {
        setOpenGroups((prev) => {
            const next = { ...prev, [title]: !prev[title] };
            try {
                localStorage.setItem('falka_sidebar_open_groups', JSON.stringify(next));
            } catch (_) {}
            return next;
        });
    };

    const handleLogout = () => {
        logout();
        navigate('/login');
    };

    if (!user || isPhone) return null;

    const searchQuery = menuSearch.trim().toLocaleLowerCase('tr-TR');

    return (
        <aside
            className={`hidden md:flex ${collapsed ? 'w-[74px]' : 'w-64'} bg-[#060813]/95 backdrop-blur-2xl border-r border-white/[0.06] h-screen fixed top-0 left-0 flex-col z-50 transition-[width] duration-200 select-none`}
        >
            {/* Header: FalkaSoft Logo + Collapse Toggle */}
            <div className={`pt-5 pb-3.5 ${collapsed ? 'px-3 flex justify-center' : 'px-4 flex items-center justify-between gap-2'}`}>
                <Link to="/" className="flex items-center gap-3 min-w-0 group">
                    <div className="w-9 h-9 rounded-xl overflow-hidden ring-1 ring-fuchsia-400/35 shadow-lg shadow-rose-950/60 shrink-0 bg-[#230618] transition-transform group-hover:scale-105">
                        <img
                            src={falkaLogo}
                            alt="FalkaSoft"
                            className="w-full h-full object-cover scale-110"
                        />
                    </div>
                    {!collapsed && (
                        <div className="min-w-0">
                            <h1 className="text-[19px] font-black tracking-tight leading-none">
                                <span className="text-white">Falka</span>
                                <span className="text-transparent bg-clip-text bg-gradient-to-r from-fuchsia-300 via-pink-200 to-purple-300">Soft</span>
                            </h1>
                            <p className="text-[8.5px] font-bold text-fuchsia-300/60 tracking-[0.22em] uppercase mt-1">
                                FIVA PANEL
                            </p>
                        </div>
                    )}
                </Link>

                {!collapsed && onToggleCollapse && (
                    <button
                        type="button"
                        onClick={onToggleCollapse}
                        title="Menüyü Daralt"
                        className="w-7 h-7 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-slate-400 hover:text-white flex items-center justify-center transition shrink-0 cursor-pointer"
                    >
                        <PanelLeftClose size={14} />
                    </button>
                )}
            </div>

            {collapsed && onToggleCollapse && (
                <div className="px-3 pb-3 flex justify-center">
                    <button
                        type="button"
                        onClick={onToggleCollapse}
                        title="Menüyü Genişlet"
                        className="w-9 h-7 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer"
                    >
                        <PanelLeftOpen size={14} />
                    </button>
                </div>
            )}

            {/* Quick Search Bar */}
            {!collapsed && (
                <div className="px-3.5 pb-3 shrink-0">
                    <div className="relative flex items-center">
                        <Search size={13} className="absolute left-3 text-slate-500 pointer-events-none" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={menuSearch}
                            onChange={(e) => setMenuSearch(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Escape') setMenuSearch('');
                            }}
                            placeholder="Menüde ara..."
                            className="w-full bg-white/[0.035] hover:bg-white/[0.05] focus:bg-white/[0.06] border border-white/[0.07] focus:border-rose-400/40 rounded-xl pl-8 pr-11 py-1.5 text-[11.5px] text-white placeholder-slate-500 focus:outline-none transition"
                        />
                        {menuSearch ? (
                            <button
                                type="button"
                                onClick={() => setMenuSearch('')}
                                className="absolute right-2.5 text-slate-400 hover:text-white"
                            >
                                <X size={12} />
                            </button>
                        ) : (
                            <span className="absolute right-2 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.06] text-[9px] font-bold text-slate-500 pointer-events-none">
                                ⌘K
                            </span>
                        )}
                    </div>
                </div>
            )}

            {/* Navigation Groups */}
            <nav className={`flex-1 ${collapsed ? 'px-2.5' : 'px-3'} space-y-3 overflow-y-auto custom-scrollbar pb-4`}>
                {categories.map((cat) => {
                    const roleItems = cat.items.filter((item) => item.roles.includes(userRole));
                    if (roleItems.length === 0) return null;

                    const filteredItems = searchQuery
                        ? roleItems.filter((item) => item.label.toLocaleLowerCase('tr-TR').includes(searchQuery))
                        : roleItems;

                    if (searchQuery && filteredItems.length === 0) return null;

                    const containsActive = roleItems.some((item) => isItemActive(item));
                    const isOpen = collapsed || Boolean(searchQuery) || containsActive || openGroups[cat.title] !== false;

                    return (
                        <div key={cat.title} className="space-y-1">
                            {!collapsed && (
                                <button
                                    type="button"
                                    onClick={() => toggleGroup(cat.title)}
                                    className="w-full px-2.5 py-1 flex items-center justify-between text-[9.5px] font-black text-slate-500 hover:text-slate-300 tracking-[0.16em] uppercase transition cursor-pointer"
                                >
                                    <span>{cat.title}</span>
                                    {isOpen ? <ChevronDown size={12} className="opacity-70" /> : <ChevronRight size={12} className="opacity-50" />}
                                </button>
                            )}

                            {isOpen && (
                                <div className="space-y-0.5">
                                    {filteredItems.map((item) => {
                                        const active = isItemActive(item);
                                        return (
                                            <Link
                                                key={item.path}
                                                to={item.path}
                                                title={collapsed ? item.label : undefined}
                                                className={`relative flex items-center ${collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2'} rounded-xl transition-all duration-200 group ${
                                                    active
                                                        ? 'bg-gradient-to-r from-rose-500/[0.16] via-fuchsia-500/[0.08] to-transparent border border-rose-400/25 text-white shadow-[0_8px_22px_-8px_rgba(225,29,72,0.45)]'
                                                        : 'border border-transparent text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                                                }`}
                                            >
                                                {active && (
                                                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-gradient-to-b from-rose-400 to-pink-500 shadow-[0_0_10px_rgba(244,63,94,0.9)]" />
                                                )}
                                                <div className={`${active ? 'text-rose-300' : 'text-slate-500 group-hover:text-slate-300'} transition-colors shrink-0`}>
                                                    {item.icon}
                                                </div>
                                                {!collapsed && (
                                                    <span className={`text-[12.5px] font-semibold tracking-tight truncate ${active ? 'text-white font-bold' : ''}`}>
                                                        {item.label}
                                                    </span>
                                                )}
                                            </Link>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })}
            </nav>

            {/* Clean Sticky Footer (Non-overlapping) */}
            <div className={`${collapsed ? 'p-2.5' : 'p-3.5'} mt-auto border-t border-white/[0.06] bg-[#05060f] space-y-2.5 shrink-0`}>
                {aiStatus && (() => {
                    const isQuotaPaused = aiStatus.reason === 'quota_paused';
                    const pausedMins = Math.max(1, Math.ceil((aiStatus.pausedRemainingSec || 0) / 60));
                    const dotClass = aiStatus.active
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                        : isQuotaPaused
                            ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]'
                            : 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.85)]';
                    const badgeClass = aiStatus.active
                        ? 'bg-emerald-500/[0.09] border-emerald-500/20 text-emerald-300'
                        : isQuotaPaused
                            ? 'bg-amber-500/[0.09] border-amber-500/20 text-amber-300'
                            : 'bg-rose-500/[0.09] border-rose-500/20 text-rose-300';
                    const label = aiStatus.active
                        ? 'AI Aktif'
                        : isQuotaPaused
                            ? `AI Beklemede (${pausedMins} dk)`
                            : 'AI Kapalı';
                    return (
                        <div
                            title={label}
                            className={`flex items-center ${collapsed ? 'justify-center px-0 py-1.5' : 'justify-between px-3 py-1.5'} rounded-xl border text-[10.5px] font-bold ${badgeClass}`}
                        >
                            <div className="flex items-center gap-2 min-w-0">
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                                {!collapsed && <span className="truncate">{label}</span>}
                            </div>
                            {!collapsed && aiStatus.active && (
                                <span className="w-5 h-3 rounded-full bg-emerald-400/25 border border-emerald-400/40 flex items-center justify-end p-0.5 shrink-0">
                                    <span className="w-2 h-2 rounded-full bg-emerald-300" />
                                </span>
                            )}
                        </div>
                    );
                })()}

                {/* User Row + Inline Logout */}
                <div className={`flex items-center ${collapsed ? 'flex-col gap-2 py-2' : 'justify-between gap-2 px-2.5 py-2'} rounded-xl bg-white/[0.035] border border-white/[0.06]`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-fuchsia-500/30 to-rose-500/30 border border-fuchsia-400/30 flex items-center justify-center overflow-hidden shrink-0">
                            {user.avatar_url ? (
                                <img src={user.avatar_url} alt="av" className="w-full h-full object-cover" />
                            ) : (
                                <span className="text-xs font-black text-fuchsia-200">{user.username?.[0]?.toUpperCase() || 'F'}</span>
                            )}
                        </div>
                        {!collapsed && (
                            <div className="min-w-0 flex items-center gap-1.5">
                                <p className="text-xs font-bold text-white truncate capitalize">{user.username}</p>
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.07] text-[8.5px] font-black text-slate-300 uppercase tracking-wider shrink-0">
                                    {userRole}
                                </span>
                            </div>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={handleLogout}
                        title="Çıkış Yap"
                        className="w-7 h-7 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/15 flex items-center justify-center transition shrink-0 cursor-pointer"
                    >
                        <LogOut size={14} />
                    </button>
                </div>
            </div>
        </aside>
    );
}
