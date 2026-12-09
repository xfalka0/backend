import React from 'react';

export default function HeartLoader({ size = 56, label = '', className = '' }) {
    return (
        <div className={`flex flex-col items-center justify-center gap-3 select-none ${className}`}>
            <div className="relative flex items-center justify-center" style={{ width: size * 1.4, height: size * 1.4 }}>
                {/* Soft expanding pulse ripples */}
                <span className="heart-loader-ripple" />
                <span className="heart-loader-ripple heart-loader-ripple-delay" />

                {/* Ambient soft pink-lavender glow */}
                <span className="absolute inset-2 rounded-full bg-gradient-to-tr from-fuchsia-600/35 via-pink-500/30 to-purple-500/35 blur-xl animate-pulse" />

                {/* Beating glossy SVG heart */}
                <svg
                    width={size}
                    height={size}
                    viewBox="0 0 64 64"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="relative z-10 heart-loader-beat drop-shadow-[0_0_16px_rgba(236,72,153,0.55)]"
                >
                    <defs>
                        <linearGradient id="falkaHeartGrad" x1="8" y1="10" x2="56" y2="56" gradientUnits="userSpaceOnUse">
                            <stop offset="0%" stopColor="#fdf2f8" />
                            <stop offset="35%" stopColor="#f472b6" />
                            <stop offset="75%" stopColor="#c084fc" />
                            <stop offset="100%" stopColor="#a855f7" />
                        </linearGradient>
                        <linearGradient id="falkaHeartInner" x1="18" y1="14" x2="42" y2="44" gradientUnits="userSpaceOnUse">
                            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
                            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <path
                        d="M32 54.5C30.9 54.5 29.8 54.1 28.9 53.3C17.4 43.2 9.5 35.9 9.5 25.1C9.5 17.5 15.4 11.5 22.8 11.5C26.9 11.5 30.1 13.4 32 16.2C33.9 13.4 37.1 11.5 41.2 11.5C48.6 11.5 54.5 17.5 54.5 25.1C54.5 35.9 46.6 43.2 35.1 53.3C34.2 54.1 33.1 54.5 32 54.5Z"
                        fill="url(#falkaHeartGrad)"
                    />
                    <path
                        d="M22.8 14.5C17.1 14.5 12.6 19.1 12.6 25.1C12.6 33.5 18.8 39.7 28.2 48.1C24.2 42.1 21.8 35.8 21.8 29.2C21.8 22.7 25.2 17.7 29.3 15.8C27.4 14.9 25.2 14.5 22.8 14.5Z"
                        fill="url(#falkaHeartInner)"
                    />
                </svg>
            </div>

            {label ? (
                <span className="text-[11px] font-black uppercase tracking-[0.22em] text-fuchsia-200/75 animate-pulse">
                    {label}
                </span>
            ) : null}

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes heart-lubdub {
                    0%, 100% { transform: scale(0.92); }
                    14% { transform: scale(1.12); }
                    28% { transform: scale(0.96); }
                    42% { transform: scale(1.07); }
                    60% { transform: scale(0.94); }
                }
                @keyframes heart-ripple-out {
                    0% {
                        transform: scale(0.55);
                        opacity: 0.65;
                    }
                    100% {
                        transform: scale(1.45);
                        opacity: 0;
                    }
                }
                .heart-loader-beat {
                    animation: heart-lubdub 1.35s cubic-bezier(0.25, 0.8, 0.25, 1) infinite;
                }
                .heart-loader-ripple {
                    position: absolute;
                    inset: 12%;
                    border-radius: 9999px;
                    border: 1.5px solid rgba(232, 121, 249, 0.55);
                    animation: heart-ripple-out 1.8s cubic-bezier(0.16, 1, 0.3, 1) infinite;
                }
                .heart-loader-ripple-delay {
                    animation-delay: 0.9s;
                }
            `}} />
        </div>
    );
}

