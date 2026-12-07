import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Lock, MessageCircleHeart, Sparkles } from 'lucide-react';
import LockedPhotos from './LockedPhotos';
import FirstBuyerPromiseTab from '../components/FirstBuyerPromiseTab';

const TABS = [
    {
        id: 'locked-photos',
        label: 'Kilitli Foto Havuzu',
        icon: Lock,
        accent: 'from-rose-500 to-pink-600',
    },
    {
        id: 'first-buyer-promise',
        label: 'İlk Alım Vaatleri',
        icon: MessageCircleHeart,
        accent: 'from-amber-500 to-rose-600',
    },
];

export default function Automations({ initialTab = 'locked-photos' }) {
    const [searchParams, setSearchParams] = useSearchParams();
    const urlTab = searchParams.get('tab');
    const resolvedInitial = TABS.some((t) => t.id === urlTab) ? urlTab : initialTab;
    const [activeTab, setActiveTab] = useState(resolvedInitial);

    useEffect(() => {
        if (urlTab && TABS.some((t) => t.id === urlTab) && urlTab !== activeTab) {
            setActiveTab(urlTab);
        }
    }, [urlTab]);

    const handleSelectTab = (tabId) => {
        setActiveTab(tabId);
        setSearchParams({ tab: tabId }, { replace: true });
    };

    return (
        <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-6">
            {/* Unified Automations Navigation Header */}
            <div className="bg-slate-900/70 border border-white/10 rounded-3xl p-4 md:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 backdrop-blur-xl">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-600/20">
                        <Sparkles size={20} className="text-white" />
                    </div>
                    <div>
                        <h1 className="text-xl md:text-2xl font-black text-white tracking-tight">Otomasyonlar</h1>
                        <p className="text-xs text-slate-400">Satış, elde tutma ve otomatik tetiklenen sistemleri buradan yönetin.</p>
                    </div>
                </div>

                <div className="flex flex-wrap gap-2 bg-slate-950/80 p-1.5 rounded-2xl border border-white/5">
                    {TABS.map((tab) => {
                        const Icon = tab.icon;
                        const active = activeTab === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => handleSelectTab(tab.id)}
                                className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                                    active
                                        ? `bg-gradient-to-r ${tab.accent} text-white shadow-lg`
                                        : 'text-slate-400 hover:text-white hover:bg-white/5'
                                }`}
                            >
                                <Icon size={15} />
                                {tab.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            {activeTab === 'locked-photos' ? (
                <div className="[&>div]:p-0 [&>div]:max-w-none">
                    <LockedPhotos />
                </div>
            ) : (
                <FirstBuyerPromiseTab />
            )}
        </div>
    );
}

