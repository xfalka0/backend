import React, { useEffect, useMemo, useState } from 'react';

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    // Subtle cinema lens dust motes drifting softly in depth (never busy)
    const dustMotes = useMemo(
        () =>
            Array.from({ length: 28 }, (_, i) => ({
                id: i,
                size: (i % 3) + 1.2,
                left: `${(i * 29.3 + (i % 4) * 7.1) % 100}%`,
                top: `${(i * 19.7 + (i % 5) * 8.3) % 100}%`,
                blur: i % 4 === 0 ? '1.5px' : '0px',
                delay: `${-((i * 1.1) % 8)}s`,
                duration: `${8 + (i % 4) * 2.5}s`,
                opacity: 0.14 + (i % 4) * 0.08,
            })),
        []
    );

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 950);
        }, 3500);
        return () => {
            clearTimeout(timer);
            if (fadeTimer) clearTimeout(fadeTimer);
        };
    }, [onComplete]);

    return (
        <div
            className={`fixed inset-0 z-[9999] flex items-center justify-center bg-[#020617] overflow-hidden select-none transition-all duration-1000 ${
                isExiting ? 'opacity-0 scale-[1.015]' : 'opacity-100 scale-100'
            }`}
        >
            {/* Deep Cinema Backdrop & Soft Optical Vignette */}
            <div className="absolute inset-0 pointer-events-none">
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[420px] rounded-full bg-blue-600/[0.06] blur-[150px] anamorphic-halo" />
                <div className="absolute inset-0 shadow-[inset_0_0_200px_rgba(0,0,0,0.95)]" />
            </div>

            {/* Subtle Depth Dust Motes */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
                {dustMotes.map((m) => (
                    <div
                        key={m.id}
                        className="absolute rounded-full bg-blue-200 dust-mote"
                        style={{
                            width: `${m.size}px`,
                            height: `${m.size}px`,
                            left: m.left,
                            top: m.top,
                            filter: m.blur !== '0px' ? `blur(${m.blur})` : undefined,
                            animationDelay: m.delay,
                            animationDuration: m.duration,
                            opacity: m.opacity,
                        }}
                    />
                ))}
            </div>

            {/* Anamorphic Optical Stage */}
            <div className="relative z-20 px-6 text-center flex flex-col items-center">
                {/* Razor-thin horizontal optical flare streak & hotspot */}
                <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-[1050px] flex items-center justify-center">
                    <div className="anamorphic-streak" />
                    <div className="anamorphic-core" />
                </div>

                {/* Focus-Pull Brand Typography */}
                <h1 className="relative text-5xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.10em] text-transparent bg-clip-text bg-gradient-to-b from-white via-blue-100 to-blue-300/80 focus-pull-title">
                    Falka Software
                </h1>

                {/* Subtle Optical Hairline & Subtitle */}
                <div className="mt-6 flex justify-center">
                    <div className="relative h-[1px] w-28 md:w-36 overflow-hidden rounded-full bg-gradient-to-r from-transparent via-blue-400/75 to-transparent optical-divider">
                        <div className="divider-glint" />
                    </div>
                </div>

                <p className="mt-4 text-[10px] md:text-[11px] uppercase tracking-[0.44em] font-black text-slate-400/85 focus-pull-sub">
                    Falka, at the heart of the future.
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes halo-bloom {
                    0% { opacity: 0; transform: translate(-50%, -50%) scale(0.75); }
                    30% { opacity: 1; transform: translate(-50%, -50%) scale(1.04); }
                    100% { opacity: 0.65; transform: translate(-50%, -50%) scale(1); }
                }
                @keyframes streak-ignite {
                    0% {
                        transform: scaleX(0);
                        opacity: 0;
                    }
                    24% {
                        transform: scaleX(1);
                        opacity: 1;
                    }
                    58% {
                        transform: scaleX(0.92);
                        opacity: 0.55;
                    }
                    100% {
                        transform: scaleX(0.55);
                        opacity: 0;
                    }
                }
                @keyframes core-ignite {
                    0% {
                        transform: scale(0.3);
                        opacity: 0;
                    }
                    20% {
                        transform: scale(1.15);
                        opacity: 0.95;
                    }
                    55% {
                        transform: scale(0.9);
                        opacity: 0.35;
                    }
                    100% {
                        transform: scale(0.6);
                        opacity: 0;
                    }
                }
                @keyframes focus-pull {
                    0% {
                        opacity: 0;
                        filter: blur(18px);
                        transform: scale(1.07);
                        letter-spacing: 0.20em;
                    }
                    42% {
                        opacity: 0.88;
                        filter: blur(2.5px);
                    }
                    100% {
                        opacity: 1;
                        filter: blur(0px);
                        transform: scale(1);
                        letter-spacing: 0.10em;
                    }
                }
                @keyframes divider-reveal {
                    0% { transform: scaleX(0); opacity: 0; }
                    100% { transform: scaleX(1); opacity: 1; }
                }
                @keyframes divider-glint-move {
                    0% { transform: translateX(-120%); opacity: 0; }
                    40% { opacity: 1; }
                    100% { transform: translateX(340%); opacity: 0; }
                }
                @keyframes sub-reveal {
                    0% { opacity: 0; filter: blur(6px); transform: translateY(6px); }
                    100% { opacity: 1; filter: blur(0); transform: translateY(0); }
                }
                @keyframes dust-drift {
                    0% { transform: translateY(0) scale(0.9); opacity: 0; }
                    25% { opacity: 0.35; }
                    75% { opacity: 0.25; }
                    100% { transform: translateY(-35px) scale(1.15); opacity: 0; }
                }
                .anamorphic-halo {
                    animation: halo-bloom 3.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
                .anamorphic-streak {
                    width: 100%;
                    height: 1.5px;
                    background: linear-gradient(
                        90deg,
                        transparent 0%,
                        rgba(59, 130, 246, 0.25) 22%,
                        rgba(147, 197, 253, 0.85) 45%,
                        rgba(255, 255, 255, 0.98) 50%,
                        rgba(147, 197, 253, 0.85) 55%,
                        rgba(59, 130, 246, 0.25) 78%,
                        transparent 100%
                    );
                    box-shadow: 0 0 18px rgba(96, 165, 250, 0.65);
                    animation: streak-ignite 2.5s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
                .anamorphic-core {
                    position: absolute;
                    width: 180px;
                    height: 36px;
                    border-radius: 9999px;
                    background: radial-gradient(
                        ellipse at center,
                        rgba(255, 255, 255, 0.72) 0%,
                        rgba(96, 165, 250, 0.32) 45%,
                        transparent 75%
                    );
                    filter: blur(12px);
                    animation: core-ignite 2.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
                .focus-pull-title {
                    filter: drop-shadow(0 20px 50px rgba(0, 0, 0, 0.9));
                    animation: focus-pull 2.1s 0.45s cubic-bezier(0.16, 1, 0.3, 1) both;
                }
                .optical-divider {
                    animation: divider-reveal 1.4s 1.15s cubic-bezier(0.16, 1, 0.3, 1) both;
                }
                .divider-glint {
                    position: absolute;
                    inset: 0 auto 0 0;
                    width: 34%;
                    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.95), transparent);
                    animation: divider-glint-move 1.9s 1.35s ease-in-out both;
                }
                .focus-pull-sub {
                    animation: sub-reveal 1.5s 1.45s cubic-bezier(0.16, 1, 0.3, 1) both;
                }
                .dust-mote {
                    animation: dust-drift 10s linear infinite;
                }
            `}} />
        </div>
    );
};

export default SplashIntro;
