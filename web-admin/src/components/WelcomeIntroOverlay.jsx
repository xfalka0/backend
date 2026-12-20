import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';

const PARTICLE_COLORS = ['#a78bfa', '#38bdf8', '#e879f9', '#e0e7ff'];

export default function WelcomeIntroOverlay({
    show = false,
    fading = false,
    onDismiss,
    eyebrow = 'Yönetim Özeti',
    title = 'Hoş geldiniz',
    subtitle = '',
    accent = 'violet', // 'violet' | 'cyan' | 'emerald'
}) {
    const particles = useMemo(
        () =>
            Array.from({ length: 42 }, (_, i) => ({
                id: i,
                size: ((i * 5) % 2) + 1.5,
                left: `${(i * 19.7 + (i % 4) * 5.3) % 100}%`,
                top: `${((i * 27.1) % 100) + 8}%`,
                color: PARTICLE_COLORS[i % PARTICLE_COLORS.length],
                delay: `${-((i * 0.73) % 14)}s`,
                duration: `${8 + (i % 5)}s`,
            })),
        []
    );

    if (!show || typeof document === 'undefined') return null;

    const accentConfig = accent === 'emerald'
        ? {
            dot: 'bg-emerald-400',
            textGrad: 'from-white via-emerald-100 to-cyan-200',
            line: 'via-emerald-400/80',
            lineGlow: 'rgba(52,211,153,0.75)',
            beam: 'via-emerald-300/45',
            haloA: 'bg-emerald-500/[0.12]',
            haloB: 'bg-violet-500/[0.10]',
        }
        : accent === 'cyan'
            ? {
                dot: 'bg-cyan-400',
                textGrad: 'from-white via-cyan-100 to-violet-200',
                line: 'via-cyan-400/80',
                lineGlow: 'rgba(56,189,248,0.75)',
                beam: 'via-cyan-300/45',
                haloA: 'bg-cyan-500/[0.12]',
                haloB: 'bg-violet-500/[0.11]',
            }
            : {
                dot: 'bg-violet-400',
                textGrad: 'from-white via-violet-100 to-cyan-200',
                line: 'via-violet-400/80',
                lineGlow: 'rgba(139,92,246,0.78)',
                beam: 'via-violet-300/45',
                haloA: 'bg-violet-500/[0.13]',
                haloB: 'bg-cyan-400/[0.09]',
            };

    return createPortal(
        <div
            onClick={onDismiss}
            className={`fixed inset-0 z-[9998] flex items-center justify-center bg-[#050714] overflow-hidden cursor-pointer select-none transition-all duration-700 ease-out ${
                fading ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
            }`}
        >
            {/* Deep Modern Aurora Atmosphere */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
                <div
                    className="absolute inset-0"
                    style={{
                        background:
                            'radial-gradient(52% 46% at 22% 20%, rgba(99, 102, 241, 0.22) 0%, rgba(67, 56, 202, 0.06) 46%, transparent 74%), ' +
                            'radial-gradient(46% 44% at 80% 24%, rgba(45, 212, 191, 0.16) 0%, transparent 72%), ' +
                            'radial-gradient(50% 42% at 50% 86%, rgba(192, 38, 211, 0.14) 0%, transparent 74%), ' +
                            'linear-gradient(155deg, #070a1a 0%, #050714 55%, #070615 100%)',
                    }}
                />
                <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[820px] h-[360px] ${accentConfig.haloA} blur-[140px] rounded-full animate-welcome-pulse`} />
                <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[460px] h-[180px] ${accentConfig.haloB} blur-[100px] rounded-full animate-welcome-pulse`} />
            </div>

            {/* Subtle Floating Particles */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-10">
                {particles.map((p) => (
                    <div
                        key={p.id}
                        className="absolute rounded-full welcome-spark"
                        style={{
                            width: `${p.size}px`,
                            height: `${p.size}px`,
                            left: p.left,
                            top: p.top,
                            background: p.color,
                            boxShadow: `0 0 10px ${p.color}`,
                            animationDelay: p.delay,
                            animationDuration: p.duration,
                            opacity: 0.65,
                        }}
                    />
                ))}
            </div>

            {/* Clean Full-bleed Cinematic Typography */}
            <div className="relative z-20 px-6 text-center max-w-4xl welcome-stage-in">
                {/* Sleek Eyebrow Pill */}
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.05] border border-white/[0.12] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] welcome-eyebrow-in">
                    <span className="relative flex h-1.5 w-1.5">
                        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${accentConfig.dot} opacity-75`} />
                        <span className={`relative inline-flex rounded-full h-1.5 w-1.5 ${accentConfig.dot}`} />
                    </span>
                    <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.34em] text-slate-200/90">
                        {eyebrow}
                    </span>
                </div>

                {/* Main Greeting with Light-Beam Sweep */}
                <div className="relative inline-block mt-6 max-w-full">
                    <h1 className={`py-1.5 text-3xl sm:text-5xl md:text-6xl font-black tracking-tight leading-[1.15] text-transparent bg-clip-text bg-gradient-to-r ${accentConfig.textGrad} drop-shadow-[0_14px_40px_rgba(99,102,241,0.34)] welcome-title-wipe`}>
                        {title}
                    </h1>
                    <div className="pointer-events-none absolute top-[10%] bottom-[10%] left-0 w-12 md:w-16 welcome-beam-sweep">
                        <div className={`w-full h-full bg-gradient-to-r from-transparent ${accentConfig.beam} to-transparent blur-md`} />
                        <div className="absolute inset-y-1 left-1/2 -translate-x-1/2 w-[2px] bg-gradient-to-b from-transparent via-white to-transparent shadow-[0_0_20px_rgba(255,255,255,0.9)]" />
                    </div>
                </div>

                {/* Glowing Hairline Divider */}
                <div className="mt-5 flex justify-center">
                    <div
                        className={`h-[1.5px] w-40 bg-gradient-to-r from-transparent ${accentConfig.line} to-transparent welcome-line-in`}
                        style={{ boxShadow: `0 0 16px ${accentConfig.lineGlow}` }}
                    />
                </div>

                {/* Subtitle */}
                {subtitle && (
                    <p className="mt-4 text-sm sm:text-base font-medium text-slate-300/80 welcome-sub-in">
                        {subtitle}
                    </p>
                )}

                <p className="mt-8 text-[10px] font-semibold uppercase tracking-[0.28em] text-slate-500/85 welcome-hint-in">
                    Geçmek için tıklayın
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes welcome-spark-float {
                    0% { transform: translateY(0) translateX(0); opacity: 0; }
                    20% { opacity: 0.85; }
                    80% { opacity: 0.85; }
                    100% { transform: translateY(-115vh) translateX(26px); opacity: 0; }
                }
                @keyframes welcome-stage {
                    0% { opacity: 0; transform: scale(0.95); }
                    100% { opacity: 1; transform: scale(1); }
                }
                @keyframes welcome-fade-up {
                    0% { opacity: 0; transform: translateY(10px); filter: blur(6px); }
                    100% { opacity: 1; transform: translateY(0); filter: blur(0); }
                }
                @keyframes welcome-wipe {
                    0% { clip-path: inset(0 100% 0 0); opacity: 0.7; }
                    100% { clip-path: inset(0 0% 0 0); opacity: 1; }
                }
                @keyframes welcome-beam {
                    0% { left: -4%; opacity: 0; }
                    12% { opacity: 1; }
                    88% { opacity: 0.95; }
                    100% { left: 102%; opacity: 0; }
                }
                @keyframes welcome-line {
                    0% { transform: scaleX(0); opacity: 0; }
                    100% { transform: scaleX(1); opacity: 1; }
                }
                @keyframes welcome-pulse {
                    0%, 100% { opacity: 0.4; transform: translate(-50%, -50%) scale(1); }
                    50% { opacity: 0.65; transform: translate(-50%, -50%) scale(1.07); }
                }
                .welcome-spark {
                    animation: welcome-spark-float linear infinite;
                }
                .welcome-stage-in {
                    animation: welcome-stage 0.8s cubic-bezier(0.22, 1, 0.36, 1) both;
                }
                .welcome-eyebrow-in {
                    animation: welcome-fade-up 0.7s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both;
                }
                .welcome-title-wipe {
                    animation: welcome-wipe 1.25s cubic-bezier(0.22, 1, 0.36, 1) 0.22s both;
                }
                .welcome-beam-sweep {
                    animation: welcome-beam 1.25s cubic-bezier(0.22, 1, 0.36, 1) 0.22s both;
                }
                .welcome-line-in {
                    animation: welcome-line 0.9s cubic-bezier(0.22, 1, 0.36, 1) 0.65s both;
                }
                .welcome-sub-in {
                    animation: welcome-fade-up 0.85s cubic-bezier(0.22, 1, 0.36, 1) 0.85s both;
                }
                .welcome-hint-in {
                    animation: welcome-fade-up 0.7s cubic-bezier(0.22, 1, 0.36, 1) 1.25s both;
                }
                .animate-welcome-pulse {
                    animation: welcome-pulse 5s ease-in-out infinite;
                }
            ` }} />
        </div>,
        document.body
    );
}

