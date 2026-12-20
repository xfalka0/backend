import React from 'react';
import {
    Award,
    CheckCircle2,
    MessageSquare,
    Users,
    Clock,
    Lock,
    Target,
    TrendingUp,
} from 'lucide-react';

const BONUS_TIERS = [
    { id: 'tier-1', label: '1. Kademe', targetNet: 500, bonus: 50, text: 'text-slate-200' },
    { id: 'tier-2', label: '2. Kademe', targetNet: 1000, bonus: 125, text: 'text-cyan-200' },
    { id: 'tier-3', label: '3. Kademe', targetNet: 2000, bonus: 300, text: 'text-violet-200' },
    { id: 'tier-4', label: '4. Kademe', targetNet: 3500, bonus: 600, text: 'text-emerald-200' },
];

function getBarIntensity(pct) {
    if (pct >= 100) {
        return {
            barClass: 'mission-bar-done',
            glow: '0 0 22px rgba(52, 211, 153, 0.7)',
            badge: 'Tamamlandı',
            badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-300/40',
            tipClass: 'bg-emerald-200 shadow-[0_0_14px_rgba(52,211,153,0.9)]',
        };
    }
    if (pct >= 80) {
        return {
            barClass: 'mission-bar-hot',
            glow: '0 0 24px rgba(251, 191, 36, 0.78)',
            badge: `%${Math.round(pct)}`,
            badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-300/45',
            tipClass: 'bg-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.95)] mission-tip-pulse',
        };
    }
    if (pct >= 50) {
        return {
            barClass: 'mission-bar-warm',
            glow: '0 0 18px rgba(139, 92, 246, 0.6)',
            badge: `%${Math.round(pct)}`,
            badgeClass: 'bg-violet-500/20 text-violet-200 border-violet-300/35',
            tipClass: 'bg-violet-200 shadow-[0_0_14px_rgba(167,139,250,0.85)]',
        };
    }
    return {
        barClass: 'mission-bar-calm',
        glow: '0 0 12px rgba(56, 189, 248, 0.4)',
        badge: `%${Math.round(pct)}`,
        badgeClass: 'bg-white/[0.06] text-slate-300 border-white/[0.12]',
        tipClass: 'bg-cyan-200 shadow-[0_0_10px_rgba(56,189,248,0.8)]',
    };
}

export default function StaffMissionsPanel({
    todayNet = 0,
    todayOrders = 0,
    messagesToday = 0,
    chatsRepliedToday = 0,
    avgReplySec = 0,
    dailyTargetMessages = 80,
}) {
    const safeNet = Math.max(0, Number(todayNet || 0));
    const maxTierNet = BONUS_TIERS[BONUS_TIERS.length - 1].targetNet;

    const unlockedTiers = BONUS_TIERS.filter((t) => safeNet >= t.targetNet);
    const currentTier = unlockedTiers.length > 0 ? unlockedTiers[unlockedTiers.length - 1] : null;
    const nextTier = BONUS_TIERS.find((t) => safeNet < t.targetNet) || null;
    const unlockedBonus = currentTier ? currentTier.bonus : 0;

    const prevTierNet = currentTier ? currentTier.targetNet : 0;
    const nextTierPct = nextTier
        ? Math.min(100, Math.max(0, ((safeNet - prevTierNet) / Math.max(1, nextTier.targetNet - prevTierNet)) * 100))
        : 100;

    const overallTrackPct = (() => {
        if (safeNet <= 0) return 0;
        if (safeNet >= maxTierNet) return 100;
        const segment = 100 / BONUS_TIERS.length;
        for (let i = 0; i < BONUS_TIERS.length; i += 1) {
            const start = i === 0 ? 0 : BONUS_TIERS[i - 1].targetNet;
            const end = BONUS_TIERS[i].targetNet;
            if (safeNet <= end) {
                const ratio = (safeNet - start) / Math.max(1, end - start);
                return Math.min(100, i * segment + ratio * segment);
            }
        }
        return 100;
    })();

    const mainIntensity = getBarIntensity(nextTier ? nextTierPct : 100);
    const remainingToNext = nextTier ? Math.max(0, Math.ceil(nextTier.targetNet - safeNet)) : 0;

    const msgTarget = Math.max(20, Number(dailyTargetMessages || 80));
    const chatTarget = 25;
    const speedMet = avgReplySec > 0 && avgReplySec <= 60;
    const speedPct = avgReplySec <= 0 ? 0 : speedMet ? 100 : Math.max(15, Math.min(95, Math.round((60 / avgReplySec) * 100)));

    const missions = [
        {
            id: 'bonus-tier',
            title: nextTier ? `${nextTier.label} Satış Primi` : 'Günlük Satış Primi',
            desc: nextTier
                ? `₺${nextTier.targetNet.toLocaleString('tr-TR')} net satışa ulaşıldığında ek prim hak edilir.`
                : 'Bugünkü en yüksek satış primi kademesine ulaşıldı.',
            reward: nextTier ? `+₺${nextTier.bonus} Prim` : `+₺${unlockedBonus} Hak Edildi`,
            currentLabel: `₺${Math.round(safeNet).toLocaleString('tr-TR')}`,
            targetLabel: `₺${(nextTier ? nextTier.targetNet : maxTierNet).toLocaleString('tr-TR')}`,
            pct: nextTier ? Math.min(100, (safeNet / nextTier.targetNet) * 100) : 100,
            icon: Award,
            iconBg: 'bg-emerald-500/20 border-emerald-300/35 text-emerald-200',
        },
        {
            id: 'messages',
            title: 'Günlük Mesaj Hedefi',
            desc: `Gün içinde toplam ${msgTarget} mesaj gönderimini tamamla.`,
            reward: 'Aktiflik',
            currentLabel: `${messagesToday}`,
            targetLabel: `${msgTarget} mesaj`,
            pct: Math.min(100, (messagesToday / msgTarget) * 100),
            icon: MessageSquare,
            iconBg: 'bg-violet-500/20 border-violet-300/35 text-violet-200',
        },
        {
            id: 'chats',
            title: 'Aktif Sohbet Hedefi',
            desc: `Bugün en az ${chatTarget} farklı sohbete yanıt ver.`,
            reward: 'Kapsama',
            currentLabel: `${chatsRepliedToday}`,
            targetLabel: `${chatTarget} sohbet`,
            pct: Math.min(100, (chatsRepliedToday / chatTarget) * 100),
            icon: Users,
            iconBg: 'bg-cyan-500/20 border-cyan-300/35 text-cyan-200',
        },
        {
            id: 'speed',
            title: 'Yanıt Süresi Hedefi',
            desc: 'Ortalama yanıt süresini 60 saniyenin altında tut.',
            reward: 'Hız',
            currentLabel: avgReplySec > 0 ? `${avgReplySec} sn` : '-',
            targetLabel: '≤ 60 sn',
            pct: speedPct,
            icon: Clock,
            iconBg: 'bg-sky-500/20 border-sky-300/35 text-sky-200',
        },
    ];

    const completedCount = missions.filter((m) => m.pct >= 100).length;

    return (
        <div className="premium-card animate-card-in p-5 sm:p-6 relative overflow-hidden">
            {/* Ambient glows */}
            <div className="pointer-events-none absolute -top-24 -left-16 w-72 h-48 bg-emerald-500/[0.09] blur-[95px] rounded-full" />
            <div className="pointer-events-none absolute -bottom-24 right-0 w-80 h-52 bg-violet-500/[0.12] blur-[100px] rounded-full" />

            {/* Header */}
            <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500/25 via-teal-500/20 to-violet-500/25 border border-emerald-300/30 text-emerald-200 flex items-center justify-center shrink-0">
                        <Target size={20} />
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base sm:text-lg font-black text-white tracking-tight">
                                Günlük Görevler &amp; Prim Kademeleri
                            </h3>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white/[0.07] border border-white/[0.14] text-slate-200 tabular-nums">
                                {completedCount}/{missions.length} Tamamlandı
                            </span>
                        </div>
                        <p className="text-xs text-slate-300/80 mt-0.5">
                            {nextTier ? (
                                <>
                                    <strong className="text-white">{nextTier.label} (+₺{nextTier.bonus} prim)</strong> için{' '}
                                    <strong className="text-emerald-300 tabular-nums">₺{remainingToNext.toLocaleString('tr-TR')}</strong> net satış kaldı.
                                </>
                            ) : (
                                <span className="text-emerald-300 font-semibold">
                                    Bugünkü tüm prim kademeleri tamamlandı.
                                </span>
                            )}
                        </p>
                    </div>
                </div>

                {/* Unlocked Bonus Pill */}
                <div className="flex items-center gap-2.5 flex-wrap shrink-0">
                    <div className="px-4 py-2 rounded-2xl bg-emerald-500/[0.14] border border-emerald-300/30 flex items-center gap-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
                        <TrendingUp size={15} className="text-emerald-300" />
                        <div className="leading-tight">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-200/85 block">
                                Hak Edilen Ek Prim
                            </span>
                            <span className="text-base font-black text-white tabular-nums">
                                +₺{unlockedBonus.toLocaleString('tr-TR')}
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* MAIN REACTIVE BONUS PROGRESS BAR */}
            <div className="relative mt-6 p-4 sm:p-5 rounded-2xl bg-white/[0.04] border border-white/[0.1] backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                <div className="flex items-center justify-between gap-2 text-xs mb-3 flex-wrap">
                    <span className="font-bold text-slate-200">
                        Günlük Net Satış Kademe İlerlemesi
                    </span>
                    <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                        Bugün Net: <strong className="text-emerald-300">₺{Math.round(safeNet).toLocaleString('tr-TR')}</strong>
                        <span className="mx-1.5 text-white/25">•</span>
                        {todayOrders} alım
                    </span>
                </div>

                {/* Reactive Animated Track */}
                <div className="relative h-4 rounded-full bg-slate-950/75 border border-white/[0.1] overflow-hidden p-[2px]">
                    <div
                        className={`relative h-full rounded-full transition-all duration-700 ease-out ${mainIntensity.barClass}`}
                        style={{
                            width: `${Math.max(overallTrackPct > 0 ? 4 : 0, overallTrackPct)}%`,
                            boxShadow: overallTrackPct > 0 ? mainIntensity.glow : 'none',
                        }}
                    >
                        {overallTrackPct > 0 && overallTrackPct < 100 && (
                            <span
                                className={`absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full ${mainIntensity.tipClass}`}
                            />
                        )}
                    </div>
                </div>

                {/* 4 Tier Milestone Pins */}
                <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {BONUS_TIERS.map((tier) => {
                        const unlocked = safeNet >= tier.targetNet;
                        const isNext = nextTier?.id === tier.id;
                        const tierPct = Math.min(100, Math.round((safeNet / tier.targetNet) * 100));
                        return (
                            <div
                                key={tier.id}
                                className={`relative p-3 rounded-xl border transition-all ${
                                    unlocked
                                        ? 'bg-emerald-500/[0.14] border-emerald-300/40 shadow-[0_8px_24px_-12px_rgba(52,211,153,0.55)]'
                                        : isNext
                                            ? 'bg-violet-500/[0.14] border-violet-300/40 shadow-[0_8px_24px_-12px_rgba(139,92,246,0.45)]'
                                            : 'bg-white/[0.03] border-white/[0.08] opacity-80'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-1">
                                    <span className={`text-[11px] font-bold uppercase tracking-wider ${unlocked ? 'text-emerald-200' : tier.text}`}>
                                        {tier.label}
                                    </span>
                                    {unlocked ? (
                                        <CheckCircle2 size={14} className="text-emerald-300 shrink-0" />
                                    ) : isNext ? (
                                        <span className="px-1.5 py-0.5 rounded-md bg-violet-500/30 text-violet-100 text-[9px] font-bold uppercase">
                                            Sıradaki
                                        </span>
                                    ) : (
                                        <Lock size={12} className="text-slate-500 shrink-0" />
                                    )}
                                </div>
                                <p className="text-lg font-black text-white tabular-nums mt-1 leading-none">
                                    +₺{tier.bonus}
                                </p>
                                <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-slate-300/75 tabular-nums">
                                    <span>₺{tier.targetNet.toLocaleString('tr-TR')} Net</span>
                                    <span className={unlocked ? 'text-emerald-300 font-bold' : ''}>
                                        %{tierPct}
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* 4 DAILY MISSION CARDS */}
            <div className="relative mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
                {missions.map((m) => {
                    const Icon = m.icon;
                    const intensity = getBarIntensity(m.pct);
                    const done = m.pct >= 100;
                    return (
                        <div
                            key={m.id}
                            className={`p-4 rounded-2xl border backdrop-blur-xl transition-all flex flex-col justify-between ${
                                done
                                    ? 'bg-emerald-500/[0.11] border-emerald-300/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                                    : m.pct >= 80
                                        ? 'bg-amber-500/[0.08] border-amber-300/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                                        : 'bg-white/[0.035] border-white/[0.1] hover:border-white/[0.18]'
                            }`}
                        >
                            <div>
                                <div className="flex items-start justify-between gap-2">
                                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${m.iconBg}`}>
                                        <Icon size={16} />
                                    </div>
                                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold tabular-nums shrink-0 ${intensity.badgeClass}`}>
                                        {intensity.badge}
                                    </span>
                                </div>

                                <h4 className="text-sm font-bold text-white mt-3 tracking-tight">
                                    {m.title}
                                </h4>
                                <p className="text-[11px] text-slate-300/75 mt-1 leading-relaxed">
                                    {m.desc}
                                </p>
                            </div>

                            <div className="mt-4">
                                <div className="flex items-center justify-between text-[11px] font-bold mb-1.5 tabular-nums">
                                    <span className="text-white">{m.currentLabel}</span>
                                    <span className="text-slate-400">{m.targetLabel}</span>
                                </div>

                                {/* Reactive Progress Bar */}
                                <div className="relative h-2.5 rounded-full bg-slate-950/75 border border-white/[0.09] overflow-hidden p-[1.5px]">
                                    <div
                                        className={`relative h-full rounded-full transition-all duration-700 ease-out ${intensity.barClass}`}
                                        style={{
                                            width: `${Math.max(m.pct > 0 ? 6 : 0, Math.min(100, m.pct))}%`,
                                            boxShadow: m.pct > 0 ? intensity.glow : 'none',
                                        }}
                                    >
                                        {m.pct > 0 && m.pct < 100 && (
                                            <span
                                                className={`absolute right-0 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full ${intensity.tipClass}`}
                                            />
                                        )}
                                    </div>
                                </div>

                                <div className="mt-2.5 flex items-center justify-between text-[10.5px]">
                                    <span className="text-slate-400 font-semibold">Kategori / Ödül</span>
                                    <span className={`font-bold ${done ? 'text-emerald-300' : 'text-slate-200'}`}>
                                        {m.reward}
                                    </span>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
