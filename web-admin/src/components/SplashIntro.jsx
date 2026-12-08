import React, { useEffect, useMemo, useState } from 'react';

const BRAND_LETTERS = Array.from('Falka Software');

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    const sparks = useMemo(
        () =>
            Array.from({ length: 36 }, (_, i) => ({
                id: i,
                size: (i % 3) + 1,
                left: `${(i * 23.7 + (i % 5) * 4.1) % 100}%`,
                top: `${(i * 19.3 + (i % 7) * 5.7) % 100}%`,
                delay: `${-((i * 0.9) % 8)}s`,
                duration: `${8 + (i % 4) * 2}s`,
                opacity: 0.16 + (i % 4) * 0.08,
            })),
        []
    );

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 950);
        }, 3800);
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
            {/* Deep Navy Atmosphere */}
            <div className="absolute inset-0 pointer-events-none">
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[820px] h-[360px] rounded-full bg-blue-600/[0.07] blur-[140px]" />
                <div className="absolute inset-0 shadow-[inset_0_0_190px_rgba(0,0,0,0.94)]" />
            </div>

            {/* Subtle Ambient Particles */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
                {sparks.map((m) => (
                    <div
                        key={m.id}
                        className="absolute rounded-full bg-blue-300 splash-dust"
                        style={{
                            width: `${m.size}px`,
                            height: `${m.size}px`,
                            left: m.left,
                            top: m.top,
                            animationDelay: m.delay,
                            animationDuration: m.duration,
                            opacity: m.opacity,
                        }}
                    />
                ))}
            </div>

            {/* Center Brand Stage */}
            <div className="relative z-20 px-6 text-center flex flex-col items-center">
                <h1
                    aria-label="Falka Software"
                    className="text-4xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.08em] inline-flex items-center justify-center flex-wrap"
                >
                    {BRAND_LETTERS.map((ch, idx) => {
                        if (ch === ' ') {
                            return <span key={idx} className="inline-block w-3 sm:w-5 md:w-7" />;
                        }
                        const delaySec = (0.25 + idx * 0.13).toFixed(2);
                        return (
                            <span
                                key={idx}
                                className="inline-block letter-write-in text-transparent bg-clip-text bg-gradient-to-b from-white via-blue-100 to-blue-300/85"
                                style={{ animationDelay: `${delaySec}s` }}
                            >
                                {ch}
                            </span>
                        );
                    })}
                </h1>

                <div className="mt-6 flex justify-center">
                    <div className="h-[1.5px] w-28 md:w-36 rounded-full bg-gradient-to-r from-transparent via-blue-500/80 to-transparent line-write-in" />
                </div>

                <p className="mt-4 text-[10px] md:text-[11px] uppercase tracking-[0.42em] font-black text-slate-400/85 sub-write-in">
                    Falka, at the heart of the future.
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes letter-write {
                    0% {
                        opacity: 0;
                        transform: translateY(10px) scale(0.88);
                        filter: blur(8px) brightness(1.6);
                    }
                    55% {
                        opacity: 1;
                        transform: translateY(-1px) scale(1.03);
                        filter: blur(0px) brightness(1.35) drop-shadow(0 0 18px rgba(96, 165, 250, 0.75));
                    }
                    100% {
                        opacity: 1;
                        transform: translateY(0) scale(1);
                        filter: blur(0px) brightness(1) drop-shadow(0 12px 30px rgba(0, 0, 0, 0.75));
                    }
                }
                @keyframes line-write {
                    0% { transform: scaleX(0); opacity: 0; }
                    100% { transform: scaleX(1); opacity: 1; }
                }
                @keyframes sub-write {
                    0% { opacity: 0; transform: translateY(6px); }
                    100% { opacity: 1; transform: translateY(0); }
                }
                @keyframes splash-dust-rise {
                    0% { transform: translateY(0); opacity: 0; }
                    25% { opacity: 0.35; }
                    75% { opacity: 0.25; }
                    100% { transform: translateY(-40px); opacity: 0; }
                }
                .letter-write-in {
                    animation: letter-write 0.72s cubic-bezier(0.22, 1, 0.36, 1) both;
                }
                .line-write-in {
                    animation: line-write 1.1s 2.05s cubic-bezier(0.16, 1, 0.3, 1) both;
                }
                .sub-write-in {
                    animation: sub-write 1.1s 2.25s ease-out both;
                }
                .splash-dust {
                    animation: splash-dust-rise 10s linear infinite;
                }
            `}} />
        </div>
    );
};

export default SplashIntro;
