const MANAGEMENT_ROLES = new Set(['admin', 'super_admin', 'moderator', 'staff', 'operator']);
const PANEL_FALLBACK_ROLES = new Set(['admin', 'super_admin', 'moderator', 'staff']);
const PANEL_HEARTBEAT_TTL_MS = 120 * 1000;
const ROTATION_SLOT_MS = 30 * 60 * 1000;
const OPERATOR_LIST_CACHE_TTL_MS = 60 * 1000;

const onlineUserSockets = new Map(); // userIdStr -> Set<socketId>
const onlineCustomerSockets = new Map(); // customer (role === 'user') userIdStr -> Set<socketId>
const panelSockets = new Map(); // socketId -> { userId: string, role: string, lastSeenAt: number }
let activeOperatorCache = { list: [], expiresAt: 0, inFlight: null };

function normalizeRole(role) {
    return String(role || '').trim().toLowerCase();
}

function isManagementRole(role) {
    return MANAGEMENT_ROLES.has(normalizeRole(role));
}

function isOperatorLike(profile) {
    if (!profile || typeof profile !== 'object') return false;
    const role = normalizeRole(profile.role);
    const gender = normalizeRole(profile.gender);
    return (
        isManagementRole(role) ||
        Boolean(profile.is_operator) ||
        gender === 'coin_bayisi'
    );
}

function pruneStalePanelSockets(now = Date.now()) {
    for (const [sockId, entry] of panelSockets.entries()) {
        if (!entry || now - entry.lastSeenAt > PANEL_HEARTBEAT_TTL_MS) {
            panelSockets.delete(sockId);
        }
    }
}

function isPanelActive() {
    pruneStalePanelSockets();
    return panelSockets.size > 0;
}

function isUserSocketOnline(userId) {
    if (userId === null || userId === undefined) return false;
    const set = onlineUserSockets.get(String(userId));
    return Boolean(set && set.size > 0);
}

function getOnlineSocketUserIds() {
    const ids = [];
    for (const [uid, set] of onlineUserSockets.entries()) {
        if (set && set.size > 0) ids.push(uid);
    }
    return ids;
}

function getOnlineCustomerSocketUserIds() {
    const ids = [];
    for (const [uid, set] of onlineCustomerSockets.entries()) {
        if (set && set.size > 0) ids.push(uid);
    }
    return ids;
}

function hashPresenceKey(input) {
    let hash = 2166136261;
    const str = String(input || '');
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function getRotationTargetPct(nowMs = Date.now()) {
    const trHour = (Math.floor((nowMs + 3 * 3600 * 1000) / 3600000) % 24 + 24) % 24;
    if (trHour >= 19 || trHour <= 1) return 52;
    if (trHour >= 10 && trHour <= 18) return 46;
    return 38;
}

function isRotatedSlotActive(uid, nowMs = Date.now()) {
    if (uid === null || uid === undefined) return false;
    const idStr = String(uid);
    const phaseOffsetMs = (hashPresenceKey(`${idStr}:phase`) % 30) * 60 * 1000;
    const personalSlot = Math.floor((nowMs + phaseOffsetMs) / ROTATION_SLOT_MS);
    const score = hashPresenceKey(`${idStr}:${personalSlot}:rot`) % 100;
    return score < getRotationTargetPct(nowMs);
}

function isProfileOnline(profile, nowMs = Date.now()) {
    if (!profile || typeof profile !== 'object') return false;
    const uid = profile.id ?? profile.user_id ?? profile.operator_id;
    if (isUserSocketOnline(uid)) return true;

    if (isOperatorLike(profile)) {
        if (!isPanelActive()) return false;
        if (normalizeRole(profile.gender) === 'coin_bayisi') return true;
        if (profile.has_active_user_chat) return true;
        return isRotatedSlotActive(uid, nowMs);
    }
    return false;
}

async function getRotatedOnlineOperatorIds(db, nowMs = Date.now()) {
    if (!isPanelActive() || !db) return [];
    if (nowMs >= activeOperatorCache.expiresAt) {
        if (!activeOperatorCache.inFlight) {
            activeOperatorCache.inFlight = db.query(`
                SELECT DISTINCT u.id::text AS id, u.gender
                FROM users u
                LEFT JOIN operators o ON u.id::text = o.user_id::text
                WHERE (u.role = 'operator' OR o.user_id IS NOT NULL OR u.gender = 'coin_bayisi')
                  AND COALESCE(u.account_status, 'active') = 'active'
            `).then((res) => {
                activeOperatorCache = {
                    list: res.rows || [],
                    expiresAt: Date.now() + OPERATOR_LIST_CACHE_TTL_MS,
                    inFlight: null,
                };
                return activeOperatorCache.list;
            }).catch(() => {
                activeOperatorCache.inFlight = null;
                return activeOperatorCache.list;
            });
        }
        await activeOperatorCache.inFlight;
    }

    return activeOperatorCache.list
        .filter((op) => isProfileOnline({
            id: op.id,
            role: 'operator',
            gender: op.gender,
            is_operator: true,
        }, nowMs))
        .map((op) => op.id);
}

function isPanelClientSocket(socket) {
    const role = normalizeRole(socket?.user?.role);
    if (!isManagementRole(role)) return false;

    const authClient = String(
        socket?.handshake?.auth?.client ||
        socket?.handshake?.query?.client ||
        ''
    ).trim().toLowerCase();

    if (authClient === 'web-admin') return true;
    if (PANEL_FALLBACK_ROLES.has(role) && Boolean(socket?.handshake?.headers?.origin)) {
        return true;
    }
    return false;
}

function emitPanelStateIfChanged(io, wasActive) {
    const nowActive = isPanelActive();
    if (io && wasActive !== nowActive) {
        io.emit('panel_presence_changed', { isPanelActive: nowActive });
    }
}

function markPanelSocketActive(io, socket) {
    if (!socket?.id || !socket?.user?.id) return;
    if (!isManagementRole(socket.user.role)) return;

    const wasActive = isPanelActive();
    panelSockets.set(socket.id, {
        userId: String(socket.user.id),
        role: normalizeRole(socket.user.role),
        lastSeenAt: Date.now(),
    });
    emitPanelStateIfChanged(io, wasActive);
}

function markPanelSocketInactive(io, socketId) {
    if (!socketId || !panelSockets.has(socketId)) return;
    const wasActive = isPanelActive();
    panelSockets.delete(socketId);
    emitPanelStateIfChanged(io, wasActive);
}

function registerSocketConnection(io, socket) {
    if (!socket) return;

    const userId = socket.user?.id ? String(socket.user.id) : null;
    const isCustomer = normalizeRole(socket.user?.role) === 'user';
    if (userId) {
        let userSet = onlineUserSockets.get(userId);
        const wasOnline = Boolean(userSet && userSet.size > 0);
        if (!userSet) {
            userSet = new Set();
            onlineUserSockets.set(userId, userSet);
        }
        userSet.add(socket.id);
        if (isCustomer) {
            let custSet = onlineCustomerSockets.get(userId);
            if (!custSet) {
                custSet = new Set();
                onlineCustomerSockets.set(userId, custSet);
            }
            custSet.add(socket.id);
        }
        if (io && !wasOnline) {
            io.emit('user_presence_changed', { userId, is_online: true, role: normalizeRole(socket.user?.role) });
        }
    }

    if (isPanelClientSocket(socket)) {
        markPanelSocketActive(io, socket);
    }

    socket.on('panel_active', () => {
        markPanelSocketActive(io, socket);
    });

    socket.on('panel_heartbeat', () => {
        markPanelSocketActive(io, socket);
    });

    socket.on('panel_inactive', () => {
        markPanelSocketInactive(io, socket.id);
    });

    socket.on('disconnect', () => {
        markPanelSocketInactive(io, socket.id);

        if (userId) {
            if (isCustomer) {
                const custSet = onlineCustomerSockets.get(userId);
                if (custSet) {
                    custSet.delete(socket.id);
                    if (custSet.size === 0) onlineCustomerSockets.delete(userId);
                }
            }
            const userSet = onlineUserSockets.get(userId);
            if (userSet) {
                userSet.delete(socket.id);
                if (userSet.size === 0) {
                    onlineUserSockets.delete(userId);
                    if (io) {
                        io.emit('user_presence_changed', { userId, is_online: false, role: normalizeRole(socket.user?.role) });
                    }
                }
            }
        }
    });
}

function _resetPresenceForTests() {
    onlineUserSockets.clear();
    onlineCustomerSockets.clear();
    panelSockets.clear();
}

module.exports = {
    MANAGEMENT_ROLES,
    isManagementRole,
    isOperatorLike,
    isPanelActive,
    isUserSocketOnline,
    getOnlineSocketUserIds,
    getOnlineCustomerSocketUserIds,
    isProfileOnline,
    isRotatedSlotActive,
    getRotatedOnlineOperatorIds,
    registerSocketConnection,
    markPanelSocketActive,
    markPanelSocketInactive,
    _resetPresenceForTests,
};
