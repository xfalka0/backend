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
    { id: 'tier-1', label: '1. Kademe', targetNet: 1000, bonus: 50, text: 'text-slate-200' },
    { id: 'tier-2', label: '2. Kademe', targetNet: 2000, bonus: 150, text: 'text-cyan-200' },
    { id: 'tier-3', label: '3. Kademe', targetNet: 3500, bonus: 300, text: 'text-violet-200' },
    { id: 'tier-4', label: '4. Kademe', targetNet: 5000, bonus: 500, text: 'text-emerald-200' },
];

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
            barColor: 'from-emerald-400 to-teal-300',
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
            barColor: 'from-violet-400 to-indigo-300',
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
            barColor: 'from-cyan-400 to-sky-300',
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
            barColor: 'from-sky-400 to-teal-300',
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
                            <span className="text-[9.5px] font-medium text-slate-300/75 block mt-0.5">
                                Her gece 00:00&apos;da otomatik bakiyeye yansır
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* MAIN LIGHT-BEAM BONUS PROGRESS BAR */}
            <div className="relative mt-6 p-4 sm:p-5 rounded-2xl bg-white/[0.04] border border-white/[0.1] backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                <div className="flex items-center justify-between gap-2 text-xs mb-4 flex-wrap">
                    <span className="font-bold text-slate-200">
                        Günlük Net Satış Kademe İlerlemesi
                    </span>
                    <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                        Bugün Net: <strong className="text-emerald-300">₺{Math.round(safeNet).toLocaleString('tr-TR')}</strong>
                        <span className="mx-1.5 text-white/25">•</span>
                        {todayOrders} alım
                    </span>
                </div>

                {/* Sleek Light Beam Track */}
                <div className="relative py-2">
                    <div className="relative h-[6px] rounded-full bg-white/[0.07] border border-white/[0.08]">
                        {overallTrackPct > 0 && (
                            <div
                                className="relative h-full rounded-full light-beam-fill transition-all duration-700 ease-out"
                                style={{ width: `${Math.max(3, overallTrackPct)}%` }}
                            >
                                {/* Flowing specular light sweep clipped inside the beam */}
                                <div className="absolute inset-0 rounded-full overflow-hidden light-beam-sweep" />

                                {/* Soft ambient bloom + bright razor flare at beam tip */}
                                <span
                                    className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-10 h-6 rounded-full blur-md"
                                    style={{ background: 'radial-gradient(circle, rgba(167,243,208,0.9) 0%, rgba(56,189,248,0.45) 50%, transparent 75%)' }}
                                />
                                <span
                                    className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white"
                                    style={{ boxShadow: '0 0 12px 3px rgba(255,255,255,0.95), 0 0 24px 6px rgba(52,211,153,0.75)' }}
                                />
                            </div>
                        )}
                    </div>
                </div>

                {/* 4 Tier Milestone Cards */}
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

            {/* 4 DAILY MISSION CARDS (Clean static bars, no distracting bar animations) */}
            <div className="relative mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
                {missions.map((m) => {
                    const Icon = m.icon;
                    const done = m.pct >= 100;
                    const pctRounded = Math.round(Math.min(100, Math.max(0, m.pct)));
                    return (
                        <div
                            key={m.id}
                            className={`p-4 rounded-2xl border backdrop-blur-xl transition-all flex flex-col justify-between ${
                                done
                                    ? 'bg-emerald-500/[0.11] border-emerald-300/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                                    : 'bg-white/[0.035] border-white/[0.1] hover:border-white/[0.18]'
                            }`}
                        >
                            <div>
                                <div className="flex items-start justify-between gap-2">
                                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${m.iconBg}`}>
                                        <Icon size={16} />
                                    </div>
                                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold tabular-nums shrink-0 ${
                                        done
                                            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-300/40'
                                            : 'bg-white/[0.06] text-slate-300 border-white/[0.12]'
                                    }`}>
                                        {done ? 'Tamamlandı' : `%${pctRounded}`}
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

                                {/* Clean Static Progress Bar */}
                                <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                    <div
                                        className={`h-full rounded-full bg-gradient-to-r ${done ? 'from-emerald-400 to-teal-300' : m.barColor} transition-[width] duration-500`}
                                        style={{ width: `${pctRounded}%` }}
                                    />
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
