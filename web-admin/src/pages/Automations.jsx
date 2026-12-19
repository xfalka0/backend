import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Camera, Clock, Coins, Lock, MessageCircleHeart, Sparkles, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { normalizeRole } from '../utils/mobile';
import LockedPhotos from './LockedPhotos';
import FirstBuyerPromiseTab from '../components/FirstBuyerPromiseTab';
import CoinIdleTab from '../components/CoinIdleTab';
import CoinDepletedPhotoTab from '../components/CoinDepletedPhotoTab';
import AutoEngagementTab from '../components/AutoEngagementTab';
import FakeScheduler from './FakeScheduler';

const ALL_ITEMS = [
    {
        id: 'locked-photos',
        label: 'Kilitli Foto Havuzu',
        subtitle: 'Akşam aktif & pasif push',
        icon: Lock,
        badgeClass: 'from-rose-500 to-pink-600 shadow-rose-500/20',
        activeClass: 'bg-rose-500/12 border-rose-500/35 text-white',
        roles: ['admin', 'super_admin', 'moderator'],
    },
    {
        id: 'first-buyer-promise',
        label: 'İlk Alım Vaatleri',
        subtitle: '1. alım sonrası 3 dalga vaat',
        icon: MessageCircleHeart,
        badgeClass: 'from-amber-500 to-rose-600 shadow-amber-500/20',
        activeClass: 'bg-amber-500/12 border-amber-500/35 text-white',
        roles: ['admin', 'super_admin', 'moderator'],
    },
    {
        id: 'coin-idle',
        label: 'Coinli Pasif Kullanıcı',
        subtitle: 'Coinden sonra girmeyene mesaj',
        icon: Coins,
        badgeClass: 'from-emerald-500 to-teal-600 shadow-emerald-500/20',
        activeClass: 'bg-emerald-500/12 border-emerald-500/35 text-white',
        roles: ['admin', 'super_admin', 'moderator'],
    },
    {
        id: 'coin-depleted-photo',
        label: 'Coin Bitince Kilitli Foto',
        subtitle: 'Yeni üye coin 0 → 2 dk sonra',
        icon: Camera,
        badgeClass: 'from-pink-500 to-amber-500 shadow-pink-500/20',
        activeClass: 'bg-pink-500/12 border-pink-500/35 text-white',
        roles: ['admin', 'super_admin', 'moderator'],
    },
    {
        id: 'auto-engagement',
        label: 'Yeni Kullanıcı Karşılama',
        subtitle: 'Anında + 5 dalga ilk mesaj',
        icon: Zap,
        badgeClass: 'from-violet-500 to-fuchsia-600 shadow-violet-500/20',
        activeClass: 'bg-violet-500/12 border-violet-500/35 text-white',
        roles: ['admin', 'super_admin', 'moderator'],
    },
    {
        id: 'scheduler',
        label: 'Zamanlanmış Mesajlar',
        subtitle: 'Saatlik / günlük otomatik mesaj',
        icon: Clock,
        badgeClass: 'from-rose-500 to-fuchsia-600 shadow-rose-500/20',
        activeClass: 'bg-rose-500/12 border-rose-400/35 text-white',
        roles: ['admin', 'super_admin'],
    },
];

export default function Automations({ initialTab = 'locked-photos' }) {
    const { user } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const role = normalizeRole(user?.role);

    const visibleItems = useMemo(
        () => ALL_ITEMS.filter((item) => item.roles.includes(role)),
        [role]
    );

    const urlTab = searchParams.get('tab');
    const resolvedInitial = visibleItems.some((t) => t.id === urlTab)
        ? urlTab
        : (visibleItems.some((t) => t.id === initialTab) ? initialTab : visibleItems[0]?.id || 'locked-photos');

    const [activeTab, setActiveTab] = useState(resolvedInitial);

    useEffect(() => {
        if (urlTab && visibleItems.some((t) => t.id === urlTab) && urlTab !== activeTab) {
            setActiveTab(urlTab);
        }
    }, [urlTab, visibleItems, activeTab]);

    const handleSelectTab = (tabId) => {
        setActiveTab(tabId);
        setSearchParams({ tab: tabId }, { replace: true });
    };

    return (
        <div className="flex-1 flex flex-col md:flex-row min-h-full">
            {/* Secondary Left Sidebar for Automations */}
            <aside className="w-full md:w-64 lg:w-72 shrink-0 bg-[#060813]/85 border-b md:border-b-0 md:border-r border-white/[0.06] p-4 md:p-5 flex flex-col gap-5 backdrop-blur-xl">
                <div className="flex items-center gap-3 px-2 pt-1">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-rose-950/40 shrink-0">
                        <Sparkles size={18} className="text-white" />
                    </div>
                    <div>
                        <h1 className="text-sm font-black uppercase tracking-wider text-white">Otomasyonlar</h1>
                        <p className="text-[11px] text-slate-500 leading-tight mt-0.5">Satış &amp; etkileşim akışları</p>
                    </div>
                </div>

                <nav className="flex md:flex-col gap-2 overflow-x-auto md:overflow-visible pb-1 md:pb-0">
                    {visibleItems.map((item) => {
                        const Icon = item.icon;
                        const active = activeTab === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => handleSelectTab(item.id)}
                                className={`shrink-0 md:shrink md:w-full text-left px-3.5 py-3 rounded-2xl border transition-all flex items-center gap-3 ${
                                    active
                                        ? item.activeClass
                                        : 'bg-white/[0.02] border-transparent text-slate-400 hover:text-white hover:bg-white/[0.05]'
                                }`}
                            >
                                <div
                                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                                        active
                                            ? `bg-gradient-to-br ${item.badgeClass} shadow-lg text-white`
                                            : 'bg-slate-900 text-slate-400 border border-white/5'
                                    }`}
                                >
                                    <Icon size={16} />
                                </div>
                                <div className="min-w-0">
                                    <div className="text-xs font-bold truncate">{item.label}</div>
                                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{item.subtitle}</div>
                                </div>
                            </button>
                        );
                    })}
                </nav>
            </aside>

            {/* Active Automation Content */}
            <section className="flex-1 min-w-0 p-5 md:p-8 max-w-7xl">
                {activeTab === 'locked-photos' && (
                    <div className="[&>div]:p-0 [&>div]:max-w-none">
                        <LockedPhotos />
                    </div>
                )}
                {activeTab === 'first-buyer-promise' && <FirstBuyerPromiseTab />}
                {activeTab === 'coin-idle' && <CoinIdleTab />}
                {activeTab === 'coin-depleted-photo' && <CoinDepletedPhotoTab />}
                {activeTab === 'auto-engagement' && <AutoEngagementTab />}
                {activeTab === 'scheduler' && (
                    <div className="[&>div]:p-0 [&>div]:max-w-none">
                        <FakeScheduler />
                    </div>
                )}
            </section>
        </div>
    );
}
