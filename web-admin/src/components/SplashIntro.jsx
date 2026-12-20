import React, { useEffect, useMemo, useState } from 'react';

const SPARK_COLORS = ['#a78bfa', '#38bdf8', '#e879f9', '#e0e7ff'];

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    const handleSkip = () => {
        if (isExiting) return;
        setIsExiting(true);
        setTimeout(onComplete, 550);
    };

    const sparks = useMemo(
        () =>
            Array.from({ length: 65 }, (_, i) => {
                const color = SPARK_COLORS[i % SPARK_COLORS.length];
                return {
                    id: i,
                    size: ((i * 7) % 3) + 1,
                    left: `${(i * 17.3 + (i % 5) * 4.7) % 100}%`,
                    top: `${((i * 23.1) % 100) + 10}%`,
                    background: color,
                    delay: `${-((i * 0.61) % 15)}s`,
                    duration: `${7 + (i % 6)}s`,
                };
            }),
        []
    );

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 850);
        }, 3200);
        return () => {
            clearTimeout(timer);
            if (fadeTimer) clearTimeout(fadeTimer);
        };
    }, [onComplete]);

    return (
        <div
            onClick={handleSkip}
            className={`fixed inset-0 z-[9999] flex items-center justify-center bg-[#050714] overflow-hidden cursor-pointer select-none transition-all duration-700 ease-out ${
                isExiting ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
            }`}
        >
            {/* Deep Cinematic Starloom Atmosphere (dark & refined, no boxy card) */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
                <div
                    className="absolute inset-0"
                    style={{
                        background:
                            'radial-gradient(52% 46% at 24% 22%, rgba(99, 102, 241, 0.22) 0%, rgba(67, 56, 202, 0.06) 46%, transparent 74%), ' +
                            'radial-gradient(46% 44% at 78% 26%, rgba(45, 212, 191, 0.16) 0%, transparent 72%), ' +
                            'radial-gradient(50% 42% at 50% 84%, rgba(192, 38, 211, 0.14) 0%, transparent 74%), ' +
                            'linear-gradient(155deg, #070a1a 0%, #050714 55%, #070615 100%)',
                    }}
                />
                {/* Soft central radial halo behind typography */}
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[920px] h-[420px] bg-violet-500/[0.11] blur-[150px] rounded-full animate-glow-pulse" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[180px] bg-cyan-400/[0.08] blur-[110px] rounded-full animate-glow-pulse" />
            </div>

            {/* Subtle Floating Star Particles */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-10">
                {sparks.map((s) => (
                    <div
                        key={s.id}
                        className="absolute rounded-full spark-particle"
                        style={{
                            width: `${s.size}px`,
                            height: `${s.size}px`,
                            left: s.left,
                            top: s.top,
                            background: s.background,
                            boxShadow: `0 0 12px ${s.background}`,
                            animationDelay: s.delay,
                            animationDuration: s.duration,
                            opacity: 0.7,
                        }}
                    />
                ))}
            </div>

            {/* Full-bleed Cinematic Typography */}
            <div className="relative z-20 px-6 text-center animate-zoom-in">
                <div className="relative inline-block">
                    <h1 className="text-5xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.08em] text-transparent bg-clip-text bg-gradient-to-r from-white via-violet-100 to-cyan-200 bg-[length:200%_auto] animate-gradient-text animate-write-wipe drop-shadow-[0_18px_48px_rgba(99,102,241,0.38)]">
                        Falka Software
                    </h1>

                    {/* Sleek Modern Light Beam Tracing the Writing Edge */}
                    <div className="pointer-events-none absolute top-[12%] bottom-[12%] left-0 w-14 md:w-20 animate-beam-tracer">
                        <div className="w-full h-full bg-gradient-to-r from-transparent via-violet-400/40 to-transparent blur-md" />
                        <div className="absolute inset-y-1 left-1/2 -translate-x-1/2 w-[2px] bg-gradient-to-b from-transparent via-cyan-200 to-transparent shadow-[0_0_24px_rgba(129,140,248,0.95)]" />
                    </div>
                </div>

                {/* Glowing Thin Hairline Divider */}
                <div className="mt-6 flex justify-center">
                    <div className="h-[1.5px] w-36 bg-gradient-to-r from-transparent via-violet-400/80 to-transparent animate-width-expand shadow-[0_0_16px_rgba(139,92,246,0.75)]" />
                </div>

                {/* Cinematic Expanding Subtitle */}
                <p className="mt-4 text-[10px] sm:text-[11px] uppercase font-bold text-transparent bg-clip-text subtitle-cinema-gradient animate-subtitle-cinema">
                    Falka, at the heart of the future.
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes spark-float-anim {
                    0% { transform: translateY(0) translateX(0) scale(1); opacity: 0; }
                    20% { opacity: 0.9; }
                    80% { opacity: 0.9; }
                    100% { transform: translateY(-120vh) translateX(32px) scale(0.5); opacity: 0; }
                }
                @keyframes spark-flicker-anim {
                    0%, 100% { opacity: 0.85; filter: brightness(1.15); }
                    50% { opacity: 0.45; filter: brightness(1.7); }
                }
                @keyframes gradient-text-anim {
                    0% { background-position: 0% center; }
                    50% { background-position: 100% center; }
                    100% { background-position: 0% center; }
                }
                @keyframes zoom-in-anim {
                    0% { transform: scale(0.88); opacity: 0; filter: blur(14px); }
                    35% { opacity: 1; filter: blur(3px); }
                    70% { filter: blur(0px); }
                    100% { transform: scale(1.02); opacity: 1; filter: blur(0); }
                }
                @keyframes write-wipe-anim {
                    0% { clip-path: inset(0 100% 0 0); }
                    100% { clip-path: inset(0 0% 0 0); }
                }
                @keyframes beam-tracer-anim {
                    0% { left: -4%; opacity: 0; }
                    10% { opacity: 1; }
                    88% { opacity: 0.95; }
                    100% { left: 102%; opacity: 0; }
                }
                @keyframes width-expand {
                    0% { width: 0; opacity: 0; }
                    100% { width: 144px; opacity: 1; }
                }
                @keyframes subtitle-cinema-anim {
                    0% {
                        opacity: 0;
                        letter-spacing: 0.85em;
                        filter: blur(6px);
                        transform: translateY(8px);
                        background-position: 120% center;
                    }
                    55% {
                        opacity: 1;
                        filter: blur(0px);
                        transform: translateY(0);
                    }
                    100% {
                        opacity: 1;
                        letter-spacing: 0.38em;
                        filter: blur(0px);
                        transform: translateY(0);
                        background-position: 0% center;
                    }
                }
                @keyframes glow-pulse-anim {
                    0% { opacity: 0.35; transform: translate(-50%, -50%) scale(1); }
                    50% { opacity: 0.6; transform: translate(-50%, -50%) scale(1.08); }
                    100% { opacity: 0.35; transform: translate(-50%, -50%) scale(1); }
                }
                .spark-particle {
                    animation: spark-float-anim linear infinite, spark-flicker-anim 2.6s ease-in-out infinite;
                }
                .animate-gradient-text {
                    animation: gradient-text-anim 5s ease infinite;
                }
                .animate-zoom-in {
                    animation: zoom-in-anim 2.8s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
                .animate-write-wipe {
                    animation: write-wipe-anim 1.55s cubic-bezier(0.22, 1, 0.36, 1) 0.15s both;
                }
                .animate-beam-tracer {
                    animation: beam-tracer-anim 1.55s cubic-bezier(0.22, 1, 0.36, 1) 0.15s both;
                }
                .animate-width-expand {
                    animation: width-expand 1.2s cubic-bezier(0.22, 1, 0.36, 1) 0.7s both;
                }
                .subtitle-cinema-gradient {
                    background-image: linear-gradient(90deg, #94a3b8 0%, #e0e7ff 45%, #a5f3fc 65%, #94a3b8 100%);
                    background-size: 220% auto;
                }
                .animate-subtitle-cinema {
                    animation: subtitle-cinema-anim 1.6s cubic-bezier(0.16, 1, 0.3, 1) 0.85s both;
                }
                .animate-glow-pulse {
                    animation: glow-pulse-anim 5s ease-in-out infinite;
                }
            ` }} />
        </div>
    );
};

export default SplashIntro;
