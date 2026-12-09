import React, { useEffect, useMemo, useState } from 'react';

const SPARK_COLORS = ['#f43f5e', '#d946ef', '#fce7f3'];

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    const sparks = useMemo(
        () =>
            Array.from({ length: 80 }, (_, i) => {
                const color = SPARK_COLORS[i % SPARK_COLORS.length];
                return {
                    id: i,
                    size: ((i * 7) % 3) + 1,
                    left: `${(i * 17.3 + (i % 5) * 4.7) % 100}%`,
                    top: `${((i * 23.1) % 100) + 10}%`,
                    background: color,
                    delay: `${-((i * 0.61) % 15)}s`,
                    duration: `${6 + (i % 5)}s`,
                };
            }),
        []
    );

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 1000);
        }, 3900);
        return () => {
            clearTimeout(timer);
            if (fadeTimer) clearTimeout(fadeTimer);
        };
    }, [onComplete]);

    return (
        <div
            className={`fixed inset-0 z-[9999] flex items-center justify-center bg-[#05060f] transition-opacity duration-1000 ${
                isExiting ? 'opacity-0' : 'opacity-100'
            }`}
        >
            {/* Background Atmosphere (FalkaSoft Obsidian & Rose Glow) */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1200px] h-[1200px] bg-rose-600/[0.06] blur-[180px] rounded-full animate-glow-pulse" />
            </div>

            {/* Original 80 Spark Particles */}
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
                            boxShadow: `0 0 15px ${s.background}`,
                            animationDelay: s.delay,
                            animationDuration: s.duration,
                            opacity: 0.8,
                        }}
                    />
                ))}
            </div>

            <div className="relative z-20 px-6 text-center animate-zoom-in">
                {/* Main Title: Smoothly Written Left-to-Right Behind a Glowing Light Beam */}
                <div className="relative inline-block">
                    <h1 className="text-5xl sm:text-6xl md:text-8xl font-sans font-black tracking-[0.1em] text-transparent bg-clip-text bg-gradient-to-r from-white via-rose-200 to-fuchsia-200 bg-[length:200%_auto] animate-gradient-text animate-write-wipe drop-shadow-[0_20px_50px_rgba(0,0,0,0.8)]">
                        Falka Software
                    </h1>

                    {/* Leading Light Beam ("Işık Hüzmesi") Tracing the Writing Edge */}
                    <div className="pointer-events-none absolute top-[14%] bottom-[14%] left-0 w-12 md:w-16 animate-beam-tracer">
                        <div className="w-full h-full bg-gradient-to-r from-transparent via-rose-400/35 to-transparent blur-md" />
                        <div className="absolute inset-y-1 left-1/2 -translate-x-1/2 w-[2px] bg-gradient-to-b from-transparent via-white to-transparent shadow-[0_0_20px_rgba(244,63,94,0.85)]" />
                    </div>
                </div>

                <div className="mt-6 flex justify-center gap-2">
                    <div className="h-[2px] w-24 bg-gradient-to-r from-transparent via-rose-500 to-transparent animate-width-expand" />
                </div>

                {/* Distinct Cinematic Animation for Subtitle (Image 2 Text) */}
                <p className="mt-4 text-[10px] uppercase font-black text-transparent bg-clip-text subtitle-cinema-gradient animate-subtitle-cinema">
                    Falka, at the heart of the future.
                </p>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes spark-float-anim {
                    0% { transform: translateY(0) translateX(0) scale(1); opacity: 0; }
                    20% { opacity: 1; }
                    80% { opacity: 1; }
                    100% { transform: translateY(-120vh) translateX(40px) scale(0.5); opacity: 0; }
                }
                @keyframes spark-flicker-anim {
                    0%, 100% { opacity: 1; filter: brightness(1.2); }
                    50% { opacity: 0.6; filter: brightness(1.8); }
                }
                @keyframes gradient-text-anim {
                    0% { background-position: 0% center; }
                    50% { background-position: 100% center; }
                    100% { background-position: 0% center; }
                }
                @keyframes zoom-in-anim {
                    0% { transform: scale(0.84); opacity: 0; filter: blur(18px); }
                    35% { opacity: 1; filter: blur(4px); }
                    70% { filter: blur(0px); }
                    100% { transform: scale(1.03); opacity: 1; filter: blur(0); }
                }
                @keyframes write-wipe-anim {
                    0% { clip-path: inset(0 100% 0 0); }
                    100% { clip-path: inset(0 0% 0 0); }
                }
                @keyframes beam-tracer-anim {
                    0% {
                        left: -4%;
                        opacity: 0;
                    }
                    10% { opacity: 1; }
                    88% { opacity: 0.95; }
                    100% {
                        left: 102%;
                        opacity: 0;
                    }
                }
                @keyframes width-expand {
                    0% { width: 0; opacity: 0; }
                    100% { width: 96px; opacity: 1; }
                }
                @keyframes subtitle-cinema-anim {
                    0% {
                        opacity: 0;
                        letter-spacing: 0.92em;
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
                        letter-spacing: 0.4em;
                        filter: blur(0px);
                        transform: translateY(0);
                        background-position: 0% center;
                    }
                }
                @keyframes glow-pulse-anim {
                    0% { opacity: 0.3; transform: translate(-50%, -50%) scale(1); }
                    50% { opacity: 0.5; transform: translate(-50%, -50%) scale(1.1); }
                    100% { opacity: 0.3; transform: translate(-50%, -50%) scale(1); }
                }
                .animate-glow-pulse { animation: glow-pulse-anim 8s ease-in-out infinite; }
                .spark-particle { animation: spark-float-anim 12s linear infinite, spark-flicker-anim 0.2s infinite; }
                .animate-gradient-text { animation: gradient-text-anim 5s ease infinite; }
                .animate-zoom-in { animation: zoom-in-anim 3.8s cubic-bezier(0.22, 0.61, 0.36, 1) forwards; }
                .animate-write-wipe { animation: write-wipe-anim 1.9s 0.15s cubic-bezier(0.25, 0.8, 0.25, 1) both; }
                .animate-beam-tracer { animation: beam-tracer-anim 1.9s 0.15s cubic-bezier(0.25, 0.8, 0.25, 1) both; }
                .animate-width-expand { animation: width-expand 2.0s 1.1s ease-out forwards; opacity: 0; }
                .subtitle-cinema-gradient {
                    background-image: linear-gradient(
                        90deg,
                        #64748b 0%,
                        #64748b 38%,
                        #fbcfe8 50%,
                        #64748b 62%,
                        #64748b 100%
                    );
                    background-size: 240% 100%;
                }
                .animate-subtitle-cinema { animation: subtitle-cinema-anim 1.9s 1.55s cubic-bezier(0.16, 1, 0.3, 1) both; }
            `}} />
        </div>
    );
};

export default SplashIntro;
