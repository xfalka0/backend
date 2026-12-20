import React, { useEffect, useId, useRef, useState } from 'react';
import { motion } from 'framer-motion';

/**
 * Smooth ease-out number ticker (tabular-nums) for KPI metrics.
 * Animates from previous value to new target without layout jitter.
 */
export function CountUpNumber({
    value = 0,
    duration = 850,
    prefix = '',
    suffix = '',
    decimals = 0,
    locale = 'tr-TR',
    className = '',
}) {
    const target = Number.isFinite(Number(value)) ? Number(value) : 0;
    const [display, setDisplay] = useState(0);
    const prevRef = useRef(0);

    useEffect(() => {
        const from = prevRef.current;
        const to = target;
        if (from === to) {
            setDisplay(to);
            return undefined;
        }
        let rafId = null;
        const start = performance.now();

        const tick = (now) => {
            const elapsed = now - start;
            const t = Math.min(1, elapsed / duration);
            // Exponential ease-out for crisp landing
            const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
            const current = from + (to - from) * eased;
            setDisplay(current);
            if (t < 1) {
                rafId = requestAnimationFrame(tick);
            } else {
                prevRef.current = to;
                setDisplay(to);
            }
        };

        rafId = requestAnimationFrame(tick);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            prevRef.current = to;
        };
    }, [target, duration]);

    const formatted = decimals > 0
        ? display.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
        : Math.round(display).toLocaleString(locale);

    return (
        <span className={`tabular-nums ${className}`}>
            {prefix}{formatted}{suffix}
        </span>
    );
}

/**
 * Lightweight animated SVG sparkline with gradient stroke + soft area glow.
 */
export function MiniSparkline({
    data = [],
    colorFrom = '#6366f1',
    colorTo = '#22d3ee',
    width = 112,
    height = 34,
    className = '',
}) {
    const uid = useId().replace(/:/g, '');
    const points = Array.isArray(data) && data.length >= 2
        ? data.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
        : [2, 3, 2.5, 4, 3.8, 5, 6];

    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const padY = 4;
    const usableH = height - padY * 2;
    const stepX = width / Math.max(1, points.length - 1);

    const coords = points.map((v, i) => {
        const x = Number((i * stepX).toFixed(2));
        const y = Number((height - padY - ((v - min) / span) * usableH).toFixed(2));
        return [x, y];
    });

    // Smooth quadratic curve path
    let linePath = `M ${coords[0][0]} ${coords[0][1]}`;
    for (let i = 1; i < coords.length; i += 1) {
        const [prevX, prevY] = coords[i - 1];
        const [curX, curY] = coords[i];
        const midX = ((prevX + curX) / 2).toFixed(2);
        const midY = ((prevY + curY) / 2).toFixed(2);
        linePath += ` Q ${prevX} ${prevY}, ${midX} ${midY}`;
    }
    const last = coords[coords.length - 1];
    linePath += ` L ${last[0]} ${last[1]}`;

    const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

    return (
        <svg
            viewBox={`0 0 ${width} ${height}`}
            width={width}
            height={height}
            className={`overflow-visible shrink-0 ${className}`}
            aria-hidden="true"
        >
            <defs>
                <linearGradient id={`spk-stroke-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor={colorFrom} />
                    <stop offset="100%" stopColor={colorTo} />
                </linearGradient>
                <linearGradient id={`spk-fill-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor={colorTo} stopOpacity="0.26" />
                    <stop offset="100%" stopColor={colorFrom} stopOpacity="0" />
                </linearGradient>
            </defs>
            <motion.path
                d={areaPath}
                fill={`url(#spk-fill-${uid})`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.7, delay: 0.25 }}
            />
            <motion.path
                d={linePath}
                fill="none"
                stroke={`url(#spk-stroke-${uid})`}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: 0, opacity: 0.3 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.95, ease: [0.22, 1, 0.36, 1] }}
            />
            <motion.circle
                cx={last[0]}
                cy={last[1]}
                r="2.8"
                fill={colorTo}
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.85, type: 'spring', stiffness: 420, damping: 22 }}
            />
        </svg>
    );
}

/**
 * Animated radial gauge ring (Starloom Today / Goal style).
 */
export function CircularGoalGauge({
    percent = 0,
    size = 128,
    strokeWidth = 10,
    label = 'günlük hedef',
    colorFrom = '#818cf8',
    colorMid = '#38bdf8',
    colorTo = '#34d399',
}) {
    const uid = useId().replace(/:/g, '');
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const targetOffset = circumference - (clamped / 100) * circumference;

    // Position of glowing tip dot (starting at 12 o'clock)
    const angleRad = ((clamped / 100) * 360 - 90) * (Math.PI / 180);
    const tipX = size / 2 + radius * Math.cos(angleRad);
    const tipY = size / 2 + radius * Math.sin(angleRad);

    return (
        <div className="relative flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
            <svg width={size} height={size} className="overflow-visible">
                <defs>
                    <linearGradient id={`gauge-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor={colorFrom} />
                        <stop offset="55%" stopColor={colorMid} />
                        <stop offset="100%" stopColor={colorTo} />
                    </linearGradient>
                </defs>
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.08)"
                    strokeWidth={strokeWidth}
                />
                <motion.circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={`url(#gauge-${uid})`}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    initial={{ strokeDashoffset: circumference }}
                    animate={{ strokeDashoffset: targetOffset }}
                    transition={{ duration: 1.05, ease: [0.22, 1, 0.36, 1] }}
                    style={{ filter: 'drop-shadow(0 0 10px rgba(129, 140, 248, 0.55))' }}
                />
                <circle
                    cx={tipX}
                    cy={tipY}
                    r={strokeWidth * 0.48}
                    fill="#c4b5fd"
                    style={{ filter: 'drop-shadow(0 0 8px rgba(196, 181, 253, 0.95))' }}
                />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                <span className="text-2xl font-bold text-white tracking-tight leading-none">
                    <CountUpNumber value={clamped} suffix="%" duration={900} />
                </span>
                <span className="text-[10px] font-medium text-slate-300/75 mt-1.5 leading-tight">{label}</span>
            </div>
        </div>
    );
}

/**
 * Glassmorphic bento card with mouse-follow spotlight & staggered spring reveal.
 */
export function SpotlightGlassCard({
    children,
    className = '',
    onClick = null,
    delay = 0,
    spotlightColor = 'rgba(56, 189, 248, 0.14)',
    as = 'div',
    ...rest
}) {
    const [spot, setSpot] = useState({ x: 50, y: 0, active: false });

    const handleMouseMove = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        setSpot({ x, y, active: true });
    };

    const handleMouseLeave = () => {
        setSpot((prev) => ({ ...prev, active: false }));
    };

    const MotionTag = as === 'button' ? motion.button : motion.div;

    return (
        <MotionTag
            type={as === 'button' ? 'button' : undefined}
            onClick={onClick}
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            initial={{ opacity: 0, y: 14, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.48, delay, ease: [0.22, 1, 0.36, 1] }}
            className={`starloom-card relative overflow-hidden ${className}`}
            {...rest}
        >
            {/* Mouse-follow ambient spotlight */}
            <div
                className="pointer-events-none absolute inset-0 transition-opacity duration-300"
                style={{
                    opacity: spot.active ? 1 : 0,
                    background: `radial-gradient(280px circle at ${spot.x}% ${spot.y}%, ${spotlightColor}, transparent 72%)`,
                }}
            />
            {/* Top specular sheen line */}
            <div className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent" />
            <div className="relative z-10 h-full w-full">{children}</div>
        </MotionTag>
    );
}

/**
 * Spring-sliding segmented tab bar using Framer Motion layoutId.
 */
export function SlidingTabGroup({
    items = [],
    activeId,
    onChange,
    layoutId = 'sliding-tab',
    pillClassName = 'bg-white/[0.16] border border-white/[0.18] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]',
    className = '',
}) {
    return (
        <div className={`inline-flex items-center gap-1 bg-white/[0.05] p-1 rounded-xl border border-white/[0.1] backdrop-blur-xl flex-wrap ${className}`}>
            {items.map((item) => {
                const isActive = item.id === activeId;
                return (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => onChange(item.id)}
                        className={`relative px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                            isActive ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                        }`}
                    >
                        {isActive && (
                            <motion.span
                                layoutId={layoutId}
                                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                                className={`absolute inset-0 rounded-lg ${item.activeClass || pillClassName}`}
                            />
                        )}
                        <span className="relative z-10 flex items-center gap-1.5">
                            {item.icon}
                            {item.label}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

