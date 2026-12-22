import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import io from 'socket.io-client';
import { Trophy, Sparkles, Coins, X, MessageSquare, Flame } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { normalizeRole } from '../utils/mobile';
import { playTrinkkSound, unlockPaymentAudio } from '../utils/paymentSound';

const SOCKET_URL =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? 'http://localhost:5000'
        : window.location.origin;

const CONFETTI_COLORS = [
    '#34d399', // emerald
    '#fbbf24', // amber gold
    '#a78bfa', // violet
    '#38bdf8', // cyan
    '#f472b6', // pink
    '#fde047', // bright yellow
    '#ffffff',
];

const MOTIVATION_LINES = [
    'Harika iş çıkardın! Satış geldi, tempo böyle devam!',
    'Mükemmel gidiyorsun! Kazancın anlık olarak hesabına yansıdı.',
    'Süper performans! Bir sonraki satış çok yakın!',
    'Eline sağlık! Bugünkü hedefine bir adım daha yaklaştın.',
];

const formatTry = (val) =>
    Number(val || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Strict ownership matcher: for staff/operator roles, returns true ONLY when
 * the sale is directly attributed to this staff member's own message/account.
 */
export function isSaleAttributedToStaff(data, identity) {
    if (!data || !identity) return false;
    const myId = String(identity.id || '').trim().toLowerCase();
    const myEmail = String(identity.email || '').trim().toLowerCase();
    const myUsername = String(identity.username || '').trim().toLowerCase();

    const attrStaffId = String(data.attr_staff_id || '').trim().toLowerCase();
    const attrStaffEmail = String(data.attr_staff_email || '').trim().toLowerCase();
    const attrStaffUsername = String(data.attr_staff_username || '').trim().toLowerCase();

    return Boolean(
        (myId && attrStaffId && attrStaffId === myId) ||
        (myEmail && attrStaffEmail && attrStaffEmail === myEmail) ||
        (myUsername && attrStaffUsername && attrStaffUsername === myUsername)
    );
}

export default function StaffSaleCelebration() {
    const { user, token } = useAuth();
    const navigate = useNavigate();
    const userId = user?.id ? String(user.id) : '';
    const userEmail = user?.email ? String(user.email) : '';
    const userUsername = user?.username ? String(user.username) : '';
    const userCommissionRate = user?.commission_rate;
    const role = normalizeRole(user?.role);
    const isAdmin = role === 'admin' || role === 'super_admin';
    const isAdminOrMod = isAdmin || role === 'moderator';
    const isStaffRole = role === 'staff' || role === 'operator';
    const isEligibleRole = isStaffRole || isAdminOrMod;

    const [celebration, setCelebration] = useState(null);
    const [closing, setClosing] = useState(false);
    const seenKeysRef = useRef(new Map());
    const queueRef = useRef([]);
    const activeCelebrationRef = useRef(false);
    const hideTimerRef = useRef(null);
    const dismissTimerRef = useRef(null);
    const baselineDoneRef = useRef(false);

    const confettiPieces = useMemo(
        () =>
            Array.from({ length: 48 }, (_, i) => {
                const angle = (i / 48) * Math.PI * 2 + (i % 3) * 0.14;
                const dist = 160 + ((i * 37) % 240);
                const tx = Math.round(Math.cos(angle) * dist);
                const ty = Math.round(Math.sin(angle) * dist - 40);
                const rot = ((i * 73) % 540) - 270;
                const isRibbon = i % 3 === 0;
                return {
                    id: i,
                    tx,
                    ty,
                    rot,
                    color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                    w: isRibbon ? 11 : 7 + (i % 4),
                    h: isRibbon ? 5 : 7 + (i % 4),
                    round: i % 4 === 1,
                    delay: `${(i % 8) * 35}ms`,
                    duration: `${1350 + (i % 5) * 180}ms`,
                };
            }),
        []
    );

    const buildCelebrationModel = useCallback((payload) => {
        const gross = Number(payload.amount || 0);
        const net = payload.netAmount !== undefined ? Number(payload.netAmount) : Number((gross * 0.65).toFixed(2));
        const sharePct = Number(payload.sharePct || userCommissionRate || 35);
        const estimatedShare = Number(((net * sharePct) / 100).toFixed(2));
        const quote = MOTIVATION_LINES[Math.floor(Math.random() * MOTIVATION_LINES.length)];
        const staffName = payload.attr_staff_name || payload.attr_staff_username || payload.attr_staff_email || null;

        return {
            id: payload.transaction_id || payload.payment_id || Date.now(),
            gross,
            net,
            sharePct,
            estimatedShare,
            isVip: payload.status === 'completed_vip' || Boolean(payload.isVip),
            userName: payload.user_name || payload.userName || 'Üye',
            operatorName: payload.attr_operator_name || payload.operatorName || null,
            staffName,
            chatId: payload.attr_chat_id || payload.chatId || null,
            packageName: payload.package_name || payload.packageName || null,
            quote,
        };
    }, [userCommissionRate]);

    const showNextFromQueue = useCallback(() => {
        if (queueRef.current.length === 0) {
            activeCelebrationRef.current = false;
            setCelebration(null);
            setClosing(false);
            return;
        }
        const nextPayload = queueRef.current.shift();
        activeCelebrationRef.current = true;

        if (!isAdmin) {
            try {
                playTrinkkSound();
            } catch (_) {}
        }

        setClosing(false);
        setCelebration(buildCelebrationModel(nextPayload));

        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        hideTimerRef.current = setTimeout(() => {
            setClosing(true);
            if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
            dismissTimerRef.current = setTimeout(() => {
                showNextFromQueue();
            }, 320);
        }, 7200);
    }, [buildCelebrationModel, isAdmin]);

    const dismiss = useCallback(() => {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
        setClosing(true);
        dismissTimerRef.current = setTimeout(() => {
            showNextFromQueue();
        }, 260);
    }, [showNextFromQueue]);

    const markSeenKeys = useCallback((data) => {
        if (!data) return false;
        const now = Date.now();
        // Prune dedupe keys older than 10 minutes
        for (const [k, ts] of seenKeysRef.current.entries()) {
            if (now - ts > 10 * 60 * 1000) seenKeysRef.current.delete(k);
        }

        const txId = data.transaction_id ? `tx:${String(data.transaction_id).trim()}` : null;
        const payId = data.payment_id ? `pid:${String(data.payment_id).trim()}` : null;
        const tsBucket = Math.floor(
            (data.created_at ? new Date(data.created_at).getTime() : now) / 30000
        );
        const fuzzyKey = data.user_id && data.amount != null
            ? `f:${String(data.user_id)}:${Number(data.amount).toFixed(2)}:${tsBucket}`
            : null;

        const alreadySeen = Boolean(
            (txId && seenKeysRef.current.has(txId)) ||
            (payId && seenKeysRef.current.has(payId)) ||
            (fuzzyKey && seenKeysRef.current.has(fuzzyKey))
        );

        if (txId) seenKeysRef.current.set(txId, now);
        if (payId) seenKeysRef.current.set(payId, now);
        if (fuzzyKey) seenKeysRef.current.set(fuzzyKey, now);
        return alreadySeen;
    }, []);

    const enqueueIfEligible = useCallback((data, { trustedServerOwner = false } = {}) => {
        if (!data) return false;

        if (!isAdminOrMod && !trustedServerOwner && !data._verifiedOwner) {
            const isMine = isSaleAttributedToStaff(data, {
                id: userId,
                email: userEmail,
                username: userUsername,
            });
            if (!isMine) return false;
        }

        if (markSeenKeys(data)) {
            return false;
        }

        queueRef.current.push(data);
        if (!activeCelebrationRef.current) {
            showNextFromQueue();
        }
        return true;
    }, [isAdminOrMod, userId, userEmail, userUsername, markSeenKeys, showNextFromQueue]);

    // Unlock audio on user interaction
    useEffect(() => {
        if (!isEligibleRole) return;
        const unlock = () => unlockPaymentAudio();
        window.addEventListener('pointerdown', unlock, { passive: true });
        window.addEventListener('keydown', unlock, { passive: true });
        return () => {
            window.removeEventListener('pointerdown', unlock);
            window.removeEventListener('keydown', unlock);
        };
    }, [isEligibleRole]);

    // Real-time Socket.IO + DB-backed live-sales safety net
    // Staff strictly receives ONLY their own attributed sales; Admin/Moderator receives all sales.
    useEffect(() => {
        if (!isEligibleRole || !token || !userId) return;

        let disposed = false;
        let pollInFlight = false;
        let paymentUpdateTimer = null;
        baselineDoneRef.current = false;

        const pollLiveSales = async (isBaseline = false) => {
            if (disposed || pollInFlight) return;
            pollInFlight = true;
            try {
                const res = await axios.get('/api/admin/staff/live-sales', {
                    headers: { Authorization: `Bearer ${token}` },
                    timeout: 10000,
                });
                if (disposed || !res.data) return;
                const list = Array.isArray(res.data.sales) ? res.data.sales : [];
                if (isBaseline || !baselineDoneRef.current) {
                    // Record recent historical sales silently so they do not fire on page load
                    for (const sale of list) {
                        markSeenKeys(sale);
                    }
                    baselineDoneRef.current = true;
                } else {
                    for (const sale of list) {
                        enqueueIfEligible(sale, { trustedServerOwner: true });
                    }
                }
            } catch (_) {
                // Silent retry on next cycle
            } finally {
                pollInFlight = false;
            }
        };

        // Immediately establish baseline on mount (client clock independent!)
        pollLiveSales(true);

        const socket = io(SOCKET_URL, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1500,
            auth: { token, client: 'web-admin' },
            query: { token, client: 'web-admin' },
        });

        socket.on('new_payment', (data) => {
            enqueueIfEligible(data, { trustedServerOwner: false });
        });

        // Emitted strictly to this staff member's personal socket room(s)
        socket.on('staff_sale_celebration', (data) => {
            enqueueIfEligible(data, { trustedServerOwner: true });
        });

        // Any payment committed anywhere triggers an immediate DB-verified check
        // (guaranteed to catch the sale even if new_payment attribution lagged or missed)
        socket.on('admin_payment_update', () => {
            if (paymentUpdateTimer) clearTimeout(paymentUpdateTimer);
            paymentUpdateTimer = setTimeout(() => {
                pollLiveSales(false);
            }, 600);
        });

        socket.on('reconnect', () => {
            pollLiveSales(false);
        });

        const pollInterval = setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                pollLiveSales(false);
            }
        }, 8000);

        const handleVisibilityOrFocus = () => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                pollLiveSales(false);
            }
        };
        window.addEventListener('focus', handleVisibilityOrFocus);
        document.addEventListener('visibilitychange', handleVisibilityOrFocus);

        return () => {
            disposed = true;
            clearInterval(pollInterval);
            if (paymentUpdateTimer) clearTimeout(paymentUpdateTimer);
            window.removeEventListener('focus', handleVisibilityOrFocus);
            document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
            socket.off('new_payment');
            socket.off('staff_sale_celebration');
            socket.off('admin_payment_update');
            socket.disconnect();
            if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
            if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
        };
    }, [isEligibleRole, token, userId, markSeenKeys, enqueueIfEligible]);

    if (!celebration || typeof document === 'undefined') return null;

    return createPortal(
        <div
            className={`fixed inset-0 z-[9999] flex items-center justify-center p-4 transition-opacity duration-300 ${
                closing ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
        >
            {/* Soft dark glass backdrop */}
            <div
                onClick={dismiss}
                className="absolute inset-0 bg-[#040612]/65 backdrop-blur-md"
            />

            {/* Shockwave Glow Rings */}
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                <div className="w-40 h-40 rounded-full border-2 border-emerald-400/70 sale-shockwave-1" />
                <div className="absolute inset-0 w-40 h-40 rounded-full border-2 border-amber-300/60 sale-shockwave-2" />
            </div>

            {/* 360° Confetti Burst */}
            <div className="pointer-events-none absolute left-1/2 top-1/2">
                {confettiPieces.map((c) => (
                    <span
                        key={`${celebration.id}-${c.id}`}
                        className="absolute block sale-confetti-piece"
                        style={{
                            width: `${c.w}px`,
                            height: `${c.h}px`,
                            borderRadius: c.round ? '9999px' : '2px',
                            background: c.color,
                            boxShadow: `0 0 10px ${c.color}`,
                            '--tx': `${c.tx}px`,
                            '--ty': `${c.ty}px`,
                            '--rot': `${c.rot}deg`,
                            animationDelay: c.delay,
                            animationDuration: c.duration,
                        }}
                    />
                ))}
            </div>

            {/* Center Frosted Glass Celebration Card */}
            <div
                className={`relative w-full max-w-md rounded-[28px] p-6 sm:p-7 text-center overflow-hidden sale-card-spring ${
                    closing ? 'scale-95 opacity-0' : ''
                }`}
                style={{
                    background:
                        'linear-gradient(155deg, rgba(255, 255, 255, 0.11) 0%, rgba(18, 24, 54, 0.82) 52%, rgba(9, 13, 30, 0.92) 100%)',
                    backdropFilter: 'blur(34px) saturate(170%)',
                    WebkitBackdropFilter: 'blur(34px) saturate(170%)',
                    border: '1px solid rgba(52, 211, 153, 0.38)',
                    boxShadow:
                        'inset 0 1px 0 0 rgba(255, 255, 255, 0.28), ' +
                        '0 32px 80px -16px rgba(2, 6, 23, 0.9), ' +
                        '0 0 70px -18px rgba(16, 185, 129, 0.55)',
                }}
            >
                {/* Ambient internal glows */}
                <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-40 bg-emerald-400/25 blur-[70px] rounded-full" />
                <div className="pointer-events-none absolute -bottom-20 right-0 w-52 h-40 bg-amber-400/20 blur-[70px] rounded-full" />

                {/* Close button */}
                <button
                    type="button"
                    onClick={dismiss}
                    className="absolute top-4 right-4 w-8 h-8 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.12] text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
                    aria-label="Kapat"
                >
                    <X size={15} />
                </button>

                {/* Animated Trophy Emblem */}
                <div className="relative mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-300 via-emerald-400 to-teal-500 p-[1.5px] shadow-[0_12px_36px_-6px_rgba(52,211,153,0.75)] sale-trophy-pop">
                    <div className="w-full h-full rounded-[15px] bg-[#091224]/90 flex items-center justify-center">
                        <Trophy size={30} className="text-amber-300 drop-shadow-[0_0_14px_rgba(251,191,36,0.85)]" />
                    </div>
                </div>

                {/* Badge */}
                <div className="relative mt-4 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-300/40 text-emerald-200 text-[11px] font-black uppercase tracking-[0.22em]">
                    <Sparkles size={12} className="text-amber-300" />
                    <span>Yeni Alım Geldi!</span>
                </div>

                {/* Big Glowing Price (Staff: own share | Admin & Moderator: net revenue) */}
                <p className="relative mt-4 text-5xl sm:text-[54px] font-black tracking-tight leading-none bg-gradient-to-r from-white via-emerald-200 to-amber-200 bg-clip-text text-transparent tabular-nums">
                    +₺{formatTry(isAdminOrMod ? celebration.net : celebration.estimatedShare)}
                </p>
                <p className="relative mt-1.5 text-[11px] font-bold uppercase tracking-[0.22em] text-emerald-300/85">
                    {isAdminOrMod ? `Net Gelir • Brüt ₺${formatTry(celebration.gross)}` : 'Senin Kazancın'}
                </p>

                {/* Buyer / Package Info */}
                <div className="relative mt-3.5 flex items-center justify-center gap-2 flex-wrap text-xs font-semibold text-slate-200/90">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.06] border border-white/[0.1]">
                        <Coins size={13} className="text-amber-300" />
                        {celebration.packageName || (celebration.isVip ? 'VIP Abonelik' : 'Coin Satışı')}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/[0.06] border border-white/[0.1]">
                        👤 {celebration.userName}
                    </span>
                    {celebration.operatorName && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-violet-500/20 border border-violet-300/30 text-violet-100">
                            🎭 {celebration.operatorName}
                        </span>
                    )}
                    {isAdminOrMod && celebration.staffName && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sky-500/20 border border-sky-300/30 text-sky-100">
                            Satış: {celebration.staffName}
                        </span>
                    )}
                </div>

                {/* Motivating Quote */}
                <p className="relative mt-4 text-xs font-medium text-emerald-200/90 flex items-center justify-center gap-1.5">
                    <Flame size={14} className="text-amber-300 shrink-0" />
                    <span>{celebration.quote}</span>
                </p>

                {/* Action Buttons */}
                <div className="relative mt-5 flex items-center gap-2.5">
                    {celebration.chatId && (
                        <button
                            type="button"
                            onClick={() => {
                                const target = `/chats?chatId=${celebration.chatId}`;
                                dismiss();
                                navigate(target);
                            }}
                            className="flex-1 py-2.5 px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.14] text-xs font-bold text-white flex items-center justify-center gap-1.5 transition cursor-pointer"
                        >
                            <MessageSquare size={14} />
                            Sohbete Git
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={dismiss}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-xs font-black text-slate-950 shadow-lg shadow-emerald-500/30 transition cursor-pointer"
                    >
                        Harika! Devam Et
                    </button>
                </div>

                {/* Auto-dismiss countdown progress bar */}
                <div className="relative mt-4 h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                        key={celebration.id}
                        className="h-full origin-left rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-violet-400 sale-countdown-bar"
                    />
                </div>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @keyframes sale-card-spring-anim {
                    0% { opacity: 0; transform: scale(0.72) translateY(28px); }
                    55% { opacity: 1; transform: scale(1.04) translateY(-4px); }
                    78% { transform: scale(0.985) translateY(2px); }
                    100% { opacity: 1; transform: scale(1) translateY(0); }
                }
                @keyframes sale-trophy-pop-anim {
                    0% { transform: scale(0.4) rotate(-18deg); }
                    60% { transform: scale(1.16) rotate(8deg); }
                    82% { transform: scale(0.95) rotate(-3deg); }
                    100% { transform: scale(1) rotate(0deg); }
                }
                @keyframes sale-confetti-burst {
                    0% {
                        opacity: 1;
                        transform: translate(-50%, -50%) translate3d(0, 0, 0) rotate(0deg) scale(0.7);
                    }
                    25% {
                        opacity: 1;
                    }
                    100% {
                        opacity: 0;
                        transform: translate(-50%, -50%) translate3d(var(--tx), var(--ty), 0) rotate(var(--rot)) scale(1.05);
                    }
                }
                @keyframes sale-shockwave-anim {
                    0% { opacity: 0.9; transform: scale(0.5); }
                    100% { opacity: 0; transform: scale(3.4); }
                }
                @keyframes sale-countdown-anim {
                    0% { transform: scaleX(1); }
                    100% { transform: scaleX(0); }
                }
                .sale-card-spring {
                    animation: sale-card-spring-anim 560ms cubic-bezier(0.22, 1, 0.36, 1) both;
                }
                .sale-trophy-pop {
                    animation: sale-trophy-pop-anim 680ms cubic-bezier(0.22, 1, 0.36, 1) 120ms both;
                }
                .sale-confetti-piece {
                    animation: sale-confetti-burst cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
                .sale-shockwave-1 {
                    animation: sale-shockwave-anim 900ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
                .sale-shockwave-2 {
                    animation: sale-shockwave-anim 1100ms cubic-bezier(0.16, 1, 0.3, 1) 160ms forwards;
                }
                .sale-countdown-bar {
                    animation: sale-countdown-anim 7.2s linear forwards;
                }
            ` }} />
        </div>,
        document.body
    );
}

