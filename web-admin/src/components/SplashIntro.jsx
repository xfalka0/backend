import React, { useEffect, useMemo, useState } from 'react';

const SPARK_COLORS = ['#3b82f6', '#6366f1', '#e2e8f0'];

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    const sparks = useMemo(
        () =>
            Array.from({ length: 55 }, (_, i) => {
                const color = SPARK_COLORS[i % SPARK_COLORS.length];
                return {
                    id: i,
                    size: (i % 3) + 1,
                    left: `${(i * 23.7 + (i % 7) * 4.3) % 100}%`,
                    top: `${65 + ((i * 17.1) % 45)}%`,
                    color,
                    delay: `${-((i * 0.91) % 12)}s`,
                    duration: `${7 + (i % 5) * 1.5}s`,
                    opacity: 0.4 + (i % 4) * 0.12,
                };
            }),
        []
    );

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 950);
        }, 3300);
        return () => {
            clearTimeout(timer);
            if (fadeTimer) clearTimeout(fadeTimer);
        };
    }, [onComplete]);

    return (
        <div
            className={`fixed inset-0 z-[9999] flex items-center justify-center bg-[#020617] overflow-hidden select-none transition-opacity duration-1000 ${
                isExiting ? 'opacity-0' : 'opacity-100'
            }`}
        >
            {/* Deep Navy Backdrop + Soft Organic Dim Radial Light Drifting Left to Right */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1000px] h-[600px] bg-blue-600/[0.06] blur-[160px] rounded-full" />
                <div className="dim-ambient-orb" />
                <div className="absolute inset-0 shadow-[inset_0_0_180px_rgba(0,0,0,0.9)]" />
            </div>

            {/* Subtle Floating Particles (Original Falka Palette) */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-10">
                {sparks.map((p) => (
                    <div
                        key={p.id}
                        className="absolute rounded-full spark-dot"
                        style={{
                            width: `${p.size}px`,
                            height: `${p.size}px`,
                            left: p.left,
                            top: p.top,
                            background: p.color,
                            boxShadow: `0 0 10px ${p.color}`,
                            animationDelay: p.delay,
                            animationDuration: p.duration,
                            opacity: p.opacity,
                        }}
                    />
                ))}
            </div>

            {/* Center Brand Stage */}
            <div className="relative z-20 px-6 text-center animate-stage-in">
                <h1 className="text-5xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.1em] text-transparent bg-clip-text falka-title-sheen drop-shadow-[0_20px_50px_rgba(0,0,0,0.85)]">
                    Falka Software
                </h1>

                <div className="mt-6 flex justify-center">
                    <div className="h-[1.5px] w-24 bg-gradient-to-r from-transparent via-blue-500/80 to-transparent animate-line-grow" />
                </div>

                <p className="mt-4 text-[10px] uppercase tracking-[0.42em] font-black text-slate-400/80 animate-tag-in">
                    Falka, at the heart of the future.
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes ambient-orb-drift {
                    0% {
                        transform: translate(-110%, -50%) scale(0.95);
                        opacity: 0;
                    }
                    22% { opacity: 1; }
                    78% { opacity: 1; }
                    100% {
                        transform: translate(110%, -50%) scale(1.05);
                        opacity: 0;
                    }
                }
                @keyframes title-sheen {
                    0% { background-position: 120% center; }
                    100% { background-position: -20% center; }
                }
                @keyframes spark-rise {
                    0% { transform: translateY(0) translateX(0); opacity: 0; }
                    20% { opacity: 0.75; }
                    80% { opacity: 0.65; }
                    100% { transform: translateY(-105vh) translateX(26px); opacity: 0; }
                }
                @keyframes stage-in {
                    0% { transform: scale(0.94); opacity: 0; filter: blur(12px); }
                    100% { transform: scale(1); opacity: 1; filter: blur(0); }
                }
                @keyframes line-grow {
                    0% { width: 0; opacity: 0; }
                    100% { width: 96px; opacity: 1; }
                }
                @keyframes tag-in {
                    0% { transform: translateY(8px); opacity: 0; }
                    100% { transform: translateY(0); opacity: 1; }
                }
                .dim-ambient-orb {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    width: 680px;
                    height: 460px;
                    border-radius: 9999px;
                    background: radial-gradient(
                        circle,
                        rgba(147, 197, 253, 0.14) 0%,
                        rgba(59, 130, 246, 0.08) 42%,
                        transparent 72%
                    );
                    filter: blur(70px);
                    animation: ambient-orb-drift 3.4s cubic-bezier(0.35, 0.15, 0.25, 1) forwards;
                }
                .falka-title-sheen {
                    background-image: linear-gradient(
                        105deg,
                        rgba(148, 163, 184, 0.72) 0%,
                        rgba(191, 219, 254, 0.85) 36%,
                        rgba(255, 255, 255, 1) 50%,
                        rgba(191, 219, 254, 0.85) 64%,
                        rgba(148, 163, 184, 0.72) 100%
                    );
                    background-size: 240% 100%;
                    animation: title-sheen 2.9s cubic-bezier(0.25, 0.8, 0.25, 1) 0.25s forwards;
                }
                .spark-dot { animation: spark-rise 10s linear infinite; }
                .animate-stage-in { animation: stage-in 1.9s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
                .animate-line-grow { animation: line-grow 1.8s 0.6s ease-out forwards; opacity: 0; }
                .animate-tag-in { animation: tag-in 1.6s 1.0s ease-out forwards; opacity: 0; }
            `}} />
        </div>
    );
};

export default SplashIntro;
