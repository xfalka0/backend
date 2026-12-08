import React, { useEffect, useMemo, useState } from 'react';

const EMBER_COLORS = ['#fb7185', '#e11d48', '#c084fc', '#fda4af', '#f59e0b'];

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    const embers = useMemo(
        () =>
            Array.from({ length: 56 }, (_, i) => {
                const color = EMBER_COLORS[i % EMBER_COLORS.length];
                return {
                    id: i,
                    size: (i % 3) + 1.2,
                    left: `${(i * 19.7 + (i % 5) * 3.1) % 100}%`,
                    top: `${65 + ((i * 13.3) % 45)}%`,
                    color,
                    delay: `${-((i * 0.73) % 10)}s`,
                    duration: `${6 + (i % 5) * 1.4}s`,
                    opacity: 0.35 + (i % 4) * 0.14,
                };
            }),
        []
    );

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 950);
        }, 3400);
        return () => {
            clearTimeout(timer);
            if (fadeTimer) clearTimeout(fadeTimer);
        };
    }, [onComplete]);

    return (
        <div
            className={`fixed inset-0 z-[9999] flex items-center justify-center bg-[#06030b] overflow-hidden select-none transition-all duration-1000 ${
                isExiting ? 'opacity-0 scale-[1.02]' : 'opacity-100 scale-100'
            }`}
        >
            {/* Deep Passionate Velvet Backdrop */}
            <div className="absolute inset-0 pointer-events-none">
                <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(190,24,93,0.14)_0%,rgba(88,28,135,0.10)_38%,rgba(6,3,11,0.98)_78%)]" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[520px] bg-rose-600/10 blur-[150px] rounded-full animate-ember-breathe" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[620px] h-[320px] bg-fuchsia-700/10 blur-[120px] rounded-full animate-ember-breathe-slow" />
                {/* Subtle Cinema Vignette */}
                <div className="absolute inset-0 shadow-[inset_0_0_160px_rgba(0,0,0,0.92)]" />
            </div>

            {/* Volumetric Left-to-Right Dim Cinematic Light Beam */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
                <div className="cinematic-dim-beam" />
                <div className="cinematic-dim-beam-soft" />
            </div>

            {/* Rising Warm Embers */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-10">
                {embers.map((p) => (
                    <div
                        key={p.id}
                        className="absolute rounded-full ember-particle"
                        style={{
                            width: `${p.size}px`,
                            height: `${p.size}px`,
                            left: p.left,
                            top: p.top,
                            background: p.color,
                            boxShadow: `0 0 12px ${p.color}`,
                            animationDelay: p.delay,
                            animationDuration: p.duration,
                            opacity: p.opacity,
                        }}
                    />
                ))}
            </div>

            {/* Center Typography Stage */}
            <div className="relative z-20 px-6 text-center animate-cinema-reveal">
                <div className="relative inline-block">
                    {/* Base velvet-dark sculpted title */}
                    <h1 className="text-5xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.12em] text-transparent bg-clip-text bg-gradient-to-b from-rose-100/80 via-slate-300/65 to-rose-950/70 drop-shadow-[0_18px_45px_rgba(0,0,0,0.95)]">
                        Falka Software
                    </h1>

                    {/* Specular dim-warm light sweep passing left -> right over the lettering */}
                    <h1
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 text-5xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.12em] text-transparent bg-clip-text text-light-sweep"
                    >
                        Falka Software
                    </h1>
                </div>

                {/* Horizon line + gliding warm glint */}
                <div className="mt-6 flex justify-center">
                    <div className="relative h-[1.5px] w-44 md:w-64 overflow-hidden rounded-full bg-gradient-to-r from-transparent via-rose-500/45 to-transparent animate-line-reveal">
                        <div className="horizon-glint" />
                    </div>
                </div>

                <p className="mt-5 text-[10px] md:text-[11px] uppercase tracking-[0.48em] font-black text-rose-200/55 animate-subtitle-rise">
                    Falka, at the heart of the future.
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes ember-rise {
                    0% { transform: translateY(0) translateX(0) scale(0.8); opacity: 0; }
                    18% { opacity: 0.85; }
                    82% { opacity: 0.65; }
                    100% { transform: translateY(-95vh) translateX(28px) scale(0.4); opacity: 0; }
                }
                @keyframes ember-breathe {
                    0%, 100% { opacity: 0.42; transform: translate(-50%, -50%) scale(1); }
                    50% { opacity: 0.72; transform: translate(-50%, -50%) scale(1.09); }
                }
                @keyframes beam-pass {
                    0% {
                        transform: translateX(-140%) skewX(-22deg);
                        opacity: 0;
                    }
                    18% { opacity: 0.9; }
                    55% { opacity: 1; }
                    85% { opacity: 0.55; }
                    100% {
                        transform: translateX(220%) skewX(-22deg);
                        opacity: 0;
                    }
                }
                @keyframes text-sheen-pass {
                    0% { background-position: 140% center; opacity: 0; }
                    14% { opacity: 1; }
                    80% { opacity: 1; }
                    100% { background-position: -60% center; opacity: 0.35; }
                }
                @keyframes glint-pass {
                    0% { transform: translateX(-120%); opacity: 0; }
                    25% { opacity: 1; }
                    100% { transform: translateX(360%); opacity: 0; }
                }
                @keyframes cinema-reveal {
                    0% { transform: scale(0.93); opacity: 0; filter: blur(14px); }
                    100% { transform: scale(1); opacity: 1; filter: blur(0); }
                }
                @keyframes line-reveal {
                    0% { transform: scaleX(0); opacity: 0; }
                    100% { transform: scaleX(1); opacity: 1; }
                }
                @keyframes subtitle-rise {
                    0% { transform: translateY(10px); opacity: 0; letter-spacing: 0.62em; }
                    100% { transform: translateY(0); opacity: 1; letter-spacing: 0.48em; }
                }
                .cinematic-dim-beam {
                    position: absolute;
                    top: -20%;
                    bottom: -20%;
                    left: 0;
                    width: 42%;
                    background: linear-gradient(
                        90deg,
                        transparent 0%,
                        rgba(225, 29, 72, 0.05) 28%,
                        rgba(253, 164, 175, 0.16) 50%,
                        rgba(192, 132, 252, 0.08) 72%,
                        transparent 100%
                    );
                    filter: blur(42px);
                    animation: beam-pass 3.1s cubic-bezier(0.25, 0.8, 0.25, 1) 0.25s forwards;
                }
                .cinematic-dim-beam-soft {
                    position: absolute;
                    top: -15%;
                    bottom: -15%;
                    left: 0;
                    width: 18%;
                    background: linear-gradient(
                        90deg,
                        transparent 0%,
                        rgba(255, 228, 230, 0.14) 50%,
                        transparent 100%
                    );
                    filter: blur(22px);
                    animation: beam-pass 2.85s cubic-bezier(0.22, 1, 0.36, 1) 0.4s forwards;
                }
                .text-light-sweep {
                    background-image: linear-gradient(
                        110deg,
                        transparent 0%,
                        transparent 34%,
                        rgba(225, 29, 72, 0.55) 43%,
                        rgba(255, 241, 242, 0.96) 50%,
                        rgba(251, 191, 36, 0.55) 57%,
                        transparent 66%,
                        transparent 100%
                    );
                    background-size: 260% 100%;
                    filter: drop-shadow(0 0 18px rgba(244, 63, 94, 0.35));
                    animation: text-sheen-pass 2.9s cubic-bezier(0.22, 1, 0.36, 1) 0.35s forwards;
                }
                .horizon-glint {
                    position: absolute;
                    top: 0;
                    bottom: 0;
                    left: 0;
                    width: 35%;
                    background: linear-gradient(90deg, transparent, rgba(255, 228, 230, 0.95), transparent);
                    animation: glint-pass 2.4s ease-in-out 0.65s forwards;
                }
                .animate-ember-breathe { animation: ember-breathe 6s ease-in-out infinite; }
                .animate-ember-breathe-slow { animation: ember-breathe 9s ease-in-out infinite reverse; }
                .ember-particle { animation: ember-rise 9s linear infinite; }
                .animate-cinema-reveal { animation: cinema-reveal 1.8s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
                .animate-line-reveal { animation: line-reveal 1.6s 0.45s cubic-bezier(0.16, 1, 0.3, 1) forwards; opacity: 0; }
                .animate-subtitle-rise { animation: subtitle-rise 1.6s 0.95s ease-out forwards; opacity: 0; }
            `}} />
        </div>
    );
};

export default SplashIntro;
