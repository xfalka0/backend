const EventEmitter = require('events');
const {
    isPanelActive,
    isUserSocketOnline,
    getOnlineSocketUserIds,
    isProfileOnline,
    registerSocketConnection,
    _resetPresenceForTests,
} = require('../utils/presenceManager');

function createMockSocket({ id, user, client, origin } = {}) {
    const socket = new EventEmitter();
    socket.id = id;
    socket.user = user;
    socket.handshake = {
        auth: client ? { client } : {},
        query: {},
        headers: origin ? { origin } : {},
    };
    return socket;
}

describe('presenceManager', () => {
    beforeEach(() => {
        _resetPresenceForTests();
    });

    test('operators are offline when panel is inactive and no mobile socket is connected', () => {
        expect(isPanelActive()).toBe(false);
        expect(isProfileOnline({ id: 'op-1', role: 'operator', is_operator: true })).toBe(false);
        expect(isProfileOnline({ id: 'user-1', role: 'user', is_operator: false })).toBe(false);
    });

    test('operators rotate online naturally when a management user connects from web-admin panel and go offline on disconnect', () => {
        const io = { emit: jest.fn() };
        const adminSocket = createMockSocket({
            id: 'sock-admin-1',
            user: { id: 'admin-1', role: 'admin' },
            client: 'web-admin',
        });

        registerSocketConnection(io, adminSocket);

        expect(isPanelActive()).toBe(true);
        expect(io.emit).toHaveBeenCalledWith('panel_presence_changed', { isPanelActive: true });

        // Smart rotation: across a realistic pool of operators, some are online and some offline (not 0%, not 100%)
        const poolOnline = [];
        for (let i = 1; i <= 40; i++) {
            if (isProfileOnline({ id: `op-${i}`, role: 'operator', is_operator: true })) {
                poolOnline.push(`op-${i}`);
            }
        }
        expect(poolOnline.length).toBeGreaterThan(5);
        expect(poolOnline.length).toBeLessThan(35);

        // Coin dealer and active user chat partner remain online while panel is active
        expect(isProfileOnline({ id: 'dealer-1', role: 'operator', gender: 'coin_bayisi', is_operator: true })).toBe(true);
        expect(isProfileOnline({ id: 'op-chat-1', role: 'operator', is_operator: true, has_active_user_chat: true })).toBe(true);
        expect(isProfileOnline({ id: 'user-1', role: 'user', is_operator: false })).toBe(false);

        adminSocket.emit('disconnect');

        expect(isPanelActive()).toBe(false);
        expect(io.emit).toHaveBeenCalledWith('panel_presence_changed', { isPanelActive: false });
        expect(isProfileOnline({ id: 'op-chat-1', role: 'operator', is_operator: true, has_active_user_chat: true })).toBe(false);
        expect(isProfileOnline({ id: 'dealer-1', role: 'operator', gender: 'coin_bayisi', is_operator: true })).toBe(false);
    });

    test('staff/operator panel_active and panel_inactive events toggle panel presence', () => {
        const io = { emit: jest.fn() };
        const staffSocket = createMockSocket({
            id: 'sock-staff-1',
            user: { id: 'staff-1', role: 'staff' },
        });

        registerSocketConnection(io, staffSocket);
        expect(isPanelActive()).toBe(false);

        staffSocket.emit('panel_active');
        expect(isPanelActive()).toBe(true);
        expect(isProfileOnline({ id: 'op-2', role: 'operator', is_operator: true, has_active_user_chat: true })).toBe(true);

        staffSocket.emit('panel_inactive');
        expect(isPanelActive()).toBe(false);
        expect(isProfileOnline({ id: 'op-2', role: 'operator', is_operator: true, has_active_user_chat: true })).toBe(false);
    });

    test('mobile customer socket marks only that user online and does not activate panel', () => {
        const io = { emit: jest.fn() };
        const userSocket = createMockSocket({
            id: 'sock-user-1',
            user: { id: 'user-42', role: 'user' },
        });

        registerSocketConnection(io, userSocket);

        expect(isPanelActive()).toBe(false);
        expect(isUserSocketOnline('user-42')).toBe(true);
        expect(getOnlineSocketUserIds()).toEqual(['user-42']);
        expect(isProfileOnline({ id: 'user-42', role: 'user', is_operator: false })).toBe(true);
        expect(isProfileOnline({ id: 'op-1', role: 'operator', is_operator: true })).toBe(false);

        userSocket.emit('disconnect');

        expect(isUserSocketOnline('user-42')).toBe(false);
        expect(isProfileOnline({ id: 'user-42', role: 'user', is_operator: false })).toBe(false);
    });
});
