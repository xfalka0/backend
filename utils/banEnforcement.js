const { sendPushNotification } = require('./notificationUtils');

function formatBanDateTR(dateVal) {
    if (!dateVal) return null;
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return null;
    try {
        return d.toLocaleString('tr-TR', {
            timeZone: 'Europe/Istanbul',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch (_) {
        return d.toISOString();
    }
}

function formatBanMessage(banExpiresAt = null, reason = null) {
    const formattedDate = formatBanDateTR(banExpiresAt);
    const base = formattedDate
        ? `Hesabınız ${formattedDate} tarihine kadar yasaklandı.`
        : 'Hesabınız yasaklandı.';
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    return cleanReason ? `${base} Sebep: ${cleanReason}` : base;
}

/**
 * Checks whether a user is currently banned. If a temporary ban has expired,
 * automatically reactivates the account in the database.
 */
async function checkAndResolveBanStatus(db, user) {
    if (!user) return { banned: false };
    const status = String(user.account_status || user.status || 'active').toLowerCase();
    if (status !== 'banned' && status !== 'suspended') {
        return { banned: false };
    }

    if (user.ban_expires_at) {
        const exp = new Date(user.ban_expires_at);
        if (!Number.isNaN(exp.getTime()) && exp.getTime() <= Date.now()) {
            try {
                await db.query(
                    "UPDATE users SET account_status = 'active', ban_expires_at = NULL WHERE id::text = $1::text",
                    [String(user.id)]
                );
                user.account_status = 'active';
                user.ban_expires_at = null;
                return { banned: false, autoUnbanned: true };
            } catch (err) {
                console.warn('[BAN] Auto-unban failed:', err.message);
            }
        }
    }

    return {
        banned: true,
        code: 'ACCOUNT_BANNED',
        ban_expires_at: user.ban_expires_at || null,
        message: formatBanMessage(user.ban_expires_at),
    };
}

/**
 * Immediately notifies and forcibly disconnects all active Socket.IO sessions
 * belonging to a banned user, and sends a push notification explaining the ban.
 */
async function enforceUserBanRealtime(io, userId, { banExpiresAt = null, reason = null } = {}) {
    if (!userId) return { disconnectedSockets: 0 };
    const uidStr = String(userId);
    const message = formatBanMessage(banExpiresAt, reason);
    const payload = {
        code: 'ACCOUNT_BANNED',
        account_status: 'banned',
        userId: uidStr,
        ban_expires_at: banExpiresAt ? new Date(banExpiresAt).toISOString() : null,
        reason: reason || null,
        message,
        error: message,
    };

    let disconnectedSockets = 0;

    if (io) {
        try {
            // Emit directly to personal rooms first
            io.to(uidStr).emit('account_banned', payload);
            io.to(uidStr).emit('force_logout', payload);
            io.to(`user_${uidStr}`).emit('account_banned', payload);
            io.to(`user_${uidStr}`).emit('force_logout', payload);

            // Find every connected socket for this user and forcibly disconnect them
            const sockets = typeof io.fetchSockets === 'function'
                ? await io.fetchSockets()
                : Array.from(io.sockets?.sockets?.values?.() || []);

            const targetSockets = [];
            for (const sock of sockets) {
                const sockUserId = sock?.user?.id != null ? String(sock.user.id) : null;
                const inPersonalRoom = sock?.rooms && (sock.rooms.has(uidStr) || sock.rooms.has(`user_${uidStr}`));
                if (sockUserId === uidStr || inPersonalRoom) {
                    targetSockets.push(sock);
                }
            }

            for (const sock of targetSockets) {
                try {
                    sock.emit('account_banned', payload);
                    sock.emit('force_logout', payload);
                    sock.emit('message_error', { code: 'ACCOUNT_BANNED', message });
                } catch (_) {}
            }

            if (targetSockets.length > 0) {
                setTimeout(() => {
                    for (const sock of targetSockets) {
                        try {
                            if (typeof sock.disconnect === 'function') {
                                sock.disconnect(true);
                            }
                        } catch (_) {}
                    }
                }, 150);
                disconnectedSockets = targetSockets.length;
            }
        } catch (err) {
            console.warn('[BAN] Realtime socket disconnect warning:', err.message);
        }
    }

    // Best-effort push notification so user sees "Hesabınız yasaklandı" even if app is open/backgrounded
    sendPushNotification(uidStr, {
        title: 'Hesabınız Yasaklandı',
        body: message,
        data: {
            type: 'account_banned',
            code: 'ACCOUNT_BANNED',
            ban_expires_at: payload.ban_expires_at,
        },
    }).catch(() => {});

    console.log(`[BAN] Enforced realtime ban for user=${uidStr} disconnectedSockets=${disconnectedSockets} expires=${payload.ban_expires_at || 'permanent'}`);
    return { disconnectedSockets, payload };
}

module.exports = {
    formatBanMessage,
    checkAndResolveBanStatus,
    enforceUserBanRealtime,
};

