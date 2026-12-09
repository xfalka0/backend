import React, { useState, useRef, useEffect } from 'react';
import { Search, Bell, ChevronDown, Plus, LogOut, User, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { isPaymentSoundEnabled, setPaymentSoundEnabled, playTrinkkSound } from '../utils/paymentSound';
import { normalizeRole } from '../utils/mobile';

export default function Navbar() {
    const { user, logout } = useAuth();
    const navigate = useNavigate();
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [soundEnabled, setSoundEnabled] = useState(() => isPaymentSoundEnabled());
    const menuRef = useRef(null);
    const role = normalizeRole(user?.role);
    const isAdmin = role === 'admin' || role === 'super_admin';

    const togglePaymentSound = () => {
        const next = !soundEnabled;
        setSoundEnabled(next);
        setPaymentSoundEnabled(next);
        if (next) {
            playTrinkkSound();
        }
    };

    // Close menu when clicking outside
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setIsMenuOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleLogout = () => {
        logout();
        navigate('/login');
    };

    return (
        <header className="h-20 border-b border-white/[0.06] bg-[#060813]/75 backdrop-blur-3xl sticky top-0 z-40 px-8 flex items-center justify-between">
            <div className="flex-1 max-w-xl">
                <div className="relative group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-600 group-focus-within:text-rose-400 transition-colors" size={18} />
                    <input
                        type="text"
                        placeholder="Herhangi bir şeyi arayın..."
                        className="w-full bg-white/[0.04] border border-white/[0.07] rounded-2xl py-3 pl-12 pr-4 text-sm focus:outline-none focus:ring-4 focus:ring-rose-500/10 focus:border-rose-400/40 transition-all placeholder:text-slate-600 font-medium"
                    />
                </div>
            </div>

            <div className="flex items-center gap-6">
                {/* Coin Balance Display - uses user.balance from /api/me */}
                {user?.balance !== undefined && (
                    <div className="hidden lg:flex items-center gap-2 px-4 py-2 bg-gradient-to-br from-amber-400/10 to-orange-500/5 border border-amber-500/20 rounded-2xl group transition-all hover:border-amber-500/40">
                        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg shadow-orange-500/20 group-hover:scale-110 transition-transform">
                            <span className="text-white text-xs font-black">🪙</span>
                        </div>
                        <div className="flex flex-col">
                            <span className="text-[10px] font-black text-amber-500/80 uppercase tracking-widest leading-none">Bakiye</span>
                            <span className="text-sm font-black text-white leading-none mt-1">
                                {Number(user.balance).toLocaleString()} <span className="text-amber-500/60 text-[10px]">COIN</span>
                            </span>
                        </div>
                    </div>
                )}

                <button className="flex items-center gap-2 px-5 py-3 bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white text-[11px] font-black uppercase tracking-widest rounded-2xl transition-all shadow-xl shadow-rose-950/30 hover:shadow-rose-500/25 active:scale-95">
                    <Plus size={16} />
                    <span>Hızlı Ekle</span>
                </button>

                <div className="flex items-center gap-2 border-r border-white/10 pr-6">
                    {isAdmin && (
                        <button
                            type="button"
                            onClick={togglePaymentSound}
                            title={soundEnabled ? 'Ödeme sesi açık (kapatmak için tıklayın)' : 'Ödeme sesi kapalı (açmak için tıklayın)'}
                            className={`p-3 hover:bg-white/5 rounded-2xl transition-all ${soundEnabled ? 'text-emerald-400 hover:text-emerald-300' : 'text-slate-600 hover:text-slate-400'}`}
                        >
                            {soundEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
                        </button>
                    )}
                    <button className="p-3 hover:bg-white/5 rounded-2xl text-slate-500 hover:text-white transition-all relative">
                        <Bell size={20} />
                        <span className="absolute top-2.5 right-2.5 w-2 h-2 bg-rose-500 border-2 border-[#060813] rounded-full shadow-[0_0_8px_rgba(244,63,94,0.75)]" />
                    </button>
                </div>

                <div
                    className="relative"
                    ref={menuRef}
                >
                    <div
                        className="flex items-center gap-4 cursor-pointer group"
                        onClick={() => setIsMenuOpen(!isMenuOpen)}
                    >
                        <div className="text-right hidden sm:block">
                            <p className="text-xs font-black text-white/90 tracking-tight capitalize">{user?.username || 'Admin'}</p>
                            <div className="flex items-center justify-end gap-1.5">
                                <span className="w-1 h-1 rounded-full bg-rose-400" />
                                <p className="text-[9px] font-black text-rose-300/80 uppercase tracking-widest">Çevrimiçi</p>
                            </div>
                        </div>
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-rose-500 to-fuchsia-600 p-[1px] shadow-lg group-hover:scale-105 transition-transform duration-300">
                            <div className="w-full h-full rounded-[14px] bg-[#0a0c18] overflow-hidden">
                                <img src={user?.avatar_url || "https://api.dicebear.com/7.x/avataaars/svg?seed=Admin"} alt="Admin" className="w-full h-full object-cover" />
                            </div>
                        </div>
                        <ChevronDown size={14} className={`text-slate-600 group-hover:text-white transition-transform duration-300 ${isMenuOpen ? 'rotate-180' : ''}`} />
                    </div>

                    {/* Dropdown Menu */}
                    {isMenuOpen && (
                        <div className="absolute right-0 top-full mt-3 w-56 premium-card p-2 z-50 border-rose-400/20 shadow-2xl">
                            <div className="px-4 py-3 border-b border-white/5 mb-1 sm:hidden">
                                <p className="text-sm font-bold text-white capitalize">{user?.username}</p>
                                <p className="text-xs text-slate-500 capitalize">{user?.role}</p>
                            </div>

                            <button className="w-full text-left px-4 py-3 text-[13px] font-bold text-slate-400 hover:text-white hover:bg-white/5 flex items-center gap-3 rounded-xl transition-all">
                                <User size={16} className="text-blue-400" /> Profili Düzenle
                            </button>

                            <button
                                onClick={handleLogout}
                                className="w-full text-left px-4 py-3 text-[13px] font-bold text-rose-500/80 hover:text-rose-400 hover:bg-rose-500/5 flex items-center gap-3 rounded-xl transition-all"
                            >
                                <LogOut size={16} /> Çıkış Yap
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
}
