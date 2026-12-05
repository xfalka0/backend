const MANAGEMENT_ROLES = new Set(['admin', 'super_admin', 'moderator', 'staff', 'operator']);
const PANEL_FALLBACK_ROLES = new Set(['admin', 'super_admin', 'moderator', 'staff']);
const PANEL_HEARTBEAT_TTL_MS = 120 * 1000;

const onlineUserSockets = new Map(); // userIdStr -> Set<socketId>
const panelSockets = new Map(); // socketId -> { userId: string, role: string, lastSeenAt: number }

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

function isProfileOnline(profile) {
    if (!profile || typeof profile !== 'object') return false;
    const uid = profile.id ?? profile.user_id ?? profile.operator_id;
    if (isOperatorLike(profile)) {
        return isPanelActive() || isUserSocketOnline(uid);
    }
    return isUserSocketOnline(uid);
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
    if (userId) {
        let userSet = onlineUserSockets.get(userId);
        const wasOnline = Boolean(userSet && userSet.size > 0);
        if (!userSet) {
            userSet = new Set();
            onlineUserSockets.set(userId, userSet);
        }
        userSet.add(socket.id);
        if (io && !wasOnline) {
            io.emit('user_presence_changed', { userId, is_online: true });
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
            const userSet = onlineUserSockets.get(userId);
            if (userSet) {
                userSet.delete(socket.id);
                if (userSet.size === 0) {
                    onlineUserSockets.delete(userId);
                    if (io) {
                        io.emit('user_presence_changed', { userId, is_online: false });
                    }
                }
            }
        }
    });
}

function _resetPresenceForTests() {
    onlineUserSockets.clear();
    panelSockets.clear();
}

module.exports = {
    MANAGEMENT_ROLES,
    isManagementRole,
    isOperatorLike,
    isPanelActive,
    isUserSocketOnline,
    getOnlineSocketUserIds,
    isProfileOnline,
    registerSocketConnection,
    markPanelSocketActive,
    markPanelSocketInactive,
    _resetPresenceForTests,
};
