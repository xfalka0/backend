import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';

const SplashIntro = ({ onComplete }) => {
    const [isExiting, setIsExiting] = useState(false);

    const handleSkip = () => {
        if (isExiting) return;
        setIsExiting(true);
        setTimeout(onComplete, 480);
    };

    useEffect(() => {
        let fadeTimer;
        const timer = setTimeout(() => {
            setIsExiting(true);
            fadeTimer = setTimeout(onComplete, 550);
        }, 2500);
        return () => {
            clearTimeout(timer);
            if (fadeTimer) clearTimeout(fadeTimer);
        };
    }, [onComplete]);

    return (
        <div
            onClick={handleSkip}
            className={`fixed inset-0 z-[9999] flex items-center justify-center bg-[#060918] overflow-hidden cursor-pointer select-none transition-all duration-500 ease-out ${
                isExiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
            }`}
        >
            {/* Starloom Multi-Tone Aurora Mesh */}
            <div className="absolute inset-0 pointer-events-none">
                <div
                    className="absolute inset-0"
                    style={{
                        background:
                            'radial-gradient(58% 52% at 22% 18%, rgba(99, 102, 241, 0.36) 0%, rgba(67, 56, 202, 0.14) 45%, transparent 74%), ' +
                            'radial-gradient(50% 48% at 82% 20%, rgba(45, 212, 191, 0.28) 0%, rgba(13, 148, 136, 0.1) 46%, transparent 74%), ' +
                            'radial-gradient(52% 46% at 50% 90%, rgba(192, 38, 211, 0.24) 0%, rgba(109, 40, 217, 0.1) 46%, transparent 76%), ' +
                            'linear-gradient(150deg, #090d22 0%, #060918 52%, #0a081b 100%)',
                    }}
                />
                {/* Soft Breathing Orbs */}
                <motion.div
                    animate={{ scale: [1, 1.12, 1], opacity: [0.22, 0.34, 0.22] }}
                    transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
                    className="absolute -top-[18%] left-[12%] w-[46vw] h-[46vw] max-w-[680px] max-h-[680px] rounded-full bg-violet-500/30 blur-[140px]"
                />
                <motion.div
                    animate={{ scale: [1.05, 0.96, 1.05], opacity: [0.18, 0.28, 0.18] }}
                    transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut', delay: 1 }}
                    className="absolute -bottom-[20%] right-[8%] w-[42vw] h-[42vw] max-w-[620px] max-h-[620px] rounded-full bg-teal-400/25 blur-[145px]"
                />

                {/* Subtle Modern Grid Overlay */}
                <div
                    className="absolute inset-0 opacity-[0.14]"
                    style={{
                        backgroundImage:
                            'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), ' +
                            'linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
                        backgroundSize: '56px 56px',
                        maskImage: 'radial-gradient(ellipse 68% 62% at 50% 50%, black 18%, transparent 78%)',
                        WebkitMaskImage: 'radial-gradient(ellipse 68% 62% at 50% 50%, black 18%, transparent 78%)',
                    }}
                />
            </div>

            {/* Center Frosted Glass Launch Card */}
            <motion.div
                initial={{ opacity: 0, y: 18, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
                className="relative z-10 w-[calc(100%-32px)] max-w-[580px] rounded-[28px] px-8 py-11 sm:px-12 sm:py-14 text-center overflow-hidden"
                style={{
                    background: 'linear-gradient(155deg, rgba(255, 255, 255, 0.085) 0%, rgba(18, 22, 48, 0.5) 55%, rgba(10, 14, 32, 0.68) 100%)',
                    backdropFilter: 'blur(32px) saturate(160%)',
                    WebkitBackdropFilter: 'blur(32px) saturate(160%)',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    boxShadow:
                        'inset 0 1px 0 0 rgba(255, 255, 255, 0.22), ' +
                        '0 32px 80px -20px rgba(2, 6, 23, 0.85), ' +
                        '0 0 60px -24px rgba(139, 92, 246, 0.45)',
                }}
            >
                {/* Top specular edge */}
                <div className="absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent" />

                {/* Floating Brand Monogram */}
                <motion.div
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                    className="mx-auto mb-6 inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.06] border border-white/[0.14] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                >
                    <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-[0.26em] text-slate-200/90">
                        Premium Console
                    </span>
                </motion.div>

                {/* Main Brand Title */}
                <motion.h1
                    initial={{ opacity: 0, y: 10, filter: 'blur(8px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    transition={{ duration: 0.7, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="text-4xl sm:text-6xl font-extrabold tracking-tight leading-none bg-gradient-to-r from-white via-violet-100 to-cyan-200 bg-clip-text text-transparent drop-shadow-[0_12px_32px_rgba(99,102,241,0.35)]"
                >
                    Falka Software
                </motion.h1>

                {/* Divider */}
                <motion.div
                    initial={{ scaleX: 0, opacity: 0 }}
                    animate={{ scaleX: 1, opacity: 1 }}
                    transition={{ duration: 0.65, delay: 0.38, ease: [0.22, 1, 0.36, 1] }}
                    className="mx-auto my-5 h-px w-28 bg-gradient-to-r from-transparent via-violet-300/70 to-transparent"
                />

                {/* Subtitle */}
                <motion.p
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.6, delay: 0.48, ease: [0.22, 1, 0.36, 1] }}
                    className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.32em] text-slate-300/80"
                >
                    Falka, at the heart of the future.
                </motion.p>

                {/* Modern Sleek Loading Progress Bar */}
                <div className="mx-auto mt-8 w-full max-w-[260px]">
                    <div className="h-[3px] w-full rounded-full bg-white/[0.1] overflow-hidden">
                        <motion.div
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: 1 }}
                            transition={{ duration: 2.3, ease: [0.22, 1, 0.36, 1] }}
                            className="h-full origin-left rounded-full bg-gradient-to-r from-violet-400 via-indigo-300 to-teal-300 shadow-[0_0_16px_rgba(129,140,248,0.85)]"
                        />
                    </div>
                    <motion.p
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 0.65, duration: 0.5 }}
                        className="mt-3 text-[10px] font-medium tracking-[0.2em] uppercase text-slate-400/75"
                    >
                        Panel başlatılıyor • Geçmek için tıklayın
                    </motion.p>
                </div>
            </motion.div>
        </div>
    );
};

export default SplashIntro;
