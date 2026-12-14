const mockPoolClient = {
    query: jest.fn(),
    release: jest.fn(),
};

jest.mock('../db', () => {
    const mockQuery = jest.fn().mockImplementation((sql) => {
        if (sql && sql.includes('FROM users WHERE id')) {
            return Promise.resolve({
                rows: [{
                    id: 'user-1',
                    username: 'testuser',
                    email: 'test@example.com',
                    role: 'user',
                    account_status: 'active',
                    display_name: 'Test User',
                    avatar_url: 'https://via.placeholder.com/150',
                    gender: 'erkek',
                    onboarding_completed: true,
                }],
            });
        }
        return Promise.resolve({ rows: [] });
    });

    return {
        query: mockQuery,
        pool: {
            connect: jest.fn().mockResolvedValue(mockPoolClient),
            end: jest.fn().mockResolvedValue(true),
        },
    };
});

jest.mock('../utils/notificationUtils', () => ({
    sendPushNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { app } = require('../server');
const {
    formatIntimacyPayload,
    computeMessageIntimacyXp,
    computeCallIntimacyXp,
    recordChatIntimacyOnMessage,
} = require('../services/chatIntimacyService');

describe('Chat Intimacy Unit & API Tests', () => {
    let token;

    beforeAll(() => {
        token = jwt.sign(
            { id: 'user-1', email: 'test@example.com', role: 'user' },
            process.env.JWT_SECRET || 'testsecret'
        );
    });

    beforeEach(() => {
        jest.clearAllMocks();
        db.pool.connect.mockResolvedValue(mockPoolClient);
    });

    test('computeMessageIntimacyXp & computeCallIntimacyXp compute expected decimal XP values', () => {
        expect(computeMessageIntimacyXp('text')).toBe(10);
        expect(computeMessageIntimacyXp('text', 0, 42)).toBe(10.42);
        expect(computeMessageIntimacyXp('audio')).toBe(20.35);
        expect(computeMessageIntimacyXp('locked_image')).toBe(20.35);
        expect(computeMessageIntimacyXp('gift', 250)).toBe(250);
        expect(computeMessageIntimacyXp('call_stub')).toBe(0);
        expect(computeCallIntimacyXp(5)).toBe(0);
        expect(computeCallIntimacyXp(47)).toBe(23.5);
        expect(computeCallIntimacyXp(60)).toBe(30);
    });

    test('formatIntimacyPayload computes tier and progress toward next level', () => {
        const lvl2 = formatIntimacyPayload({ xp: 250, level: 2 });
        expect(lvl2.level).toBe(2);
        expect(lvl2.title).toBe('Samimiyet');
        expect(lvl2.progressPercent).toBe(50);
        expect(lvl2.nextLevel).toEqual(expect.objectContaining({
            level: 3,
            title: 'Yakınlaşma',
            remainingXp: 150,
            bonusCoins: 0,
        }));

        const maxLvl = formatIntimacyPayload({ xp: 1500, level: 4 });
        expect(maxLvl.level).toBe(4);
        expect(maxLvl.title).toBe('Özel Bağ');
        expect(maxLvl.progressPercent).toBe(100);
        expect(maxLvl.nextLevel).toBeNull();
    });

    test('recordChatIntimacyOnMessage advances tier and unlocks badge without awarding free coins', async () => {
        const mockRoomEmit = jest.fn();
        const mockIo = {
            to: jest.fn(() => ({ emit: mockRoomEmit })),
            emit: jest.fn(),
        };

        mockPoolClient.query.mockImplementation((sql) => {
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
                return Promise.resolve({ rows: [] });
            }
            if (sql.includes('FROM chats WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'chat-1', user_id: 'user-1', operator_id: 'op-1' }] });
            }
            if (sql.includes('TO_CHAR((NOW() AT TIME ZONE')) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05' }] });
            }
            if (sql.includes('SELECT * FROM chat_intimacy WHERE chat_id')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-1',
                        user_id: 'user-1',
                        operator_id: 'op-1',
                        xp: 90,
                        level: 1,
                        level_2_claimed: false,
                        level_3_claimed: false,
                        level_4_claimed: false,
                    }],
                });
            }
            if (sql.includes('SELECT id, role FROM users WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user' }] });
            }
            if (sql.includes('COUNT(DISTINCT chat_id)::int')) {
                return Promise.resolve({ rows: [{ cnt: 0 }] });
            }
            if (sql.includes('INSERT INTO chat_intimacy_rewards')) {
                return Promise.resolve({ rows: [{ id: 1 }] });
            }
            if (sql.includes('UPDATE users') && sql.includes('balance = COALESCE')) {
                return Promise.resolve({ rows: [{ balance: 105 }] });
            }
            if (sql.includes('UPDATE chat_intimacy')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-1',
                        xp: 100,
                        level: 2,
                        total_messages: 10,
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await recordChatIntimacyOnMessage({
            chatId: 'chat-1',
            contentType: 'text',
            io: mockIo,
        });

        expect(res).not.toBeNull();
        expect(res.level).toBe(2);
        expect(res.title).toBe('Samimiyet');
        expect(res.levelUpAwarded).toBeNull();
        expect(res.levelUpBadgeUnlocked).toEqual(expect.objectContaining({
            level: 2,
            title: 'Samimiyet',
        }));
        expect(mockIo.to).toHaveBeenCalledWith('chat-1');
    });

    test('GET /api/chats/intimacy/partner/:partnerId returns partner intimacy status', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user', account_status: 'active' }] });
            }
            if (sql.includes('FROM chats') && sql.includes('ORDER BY last_message_at')) {
                return Promise.resolve({ rows: [{ id: 'chat-9' }] });
            }
            if (sql.includes('FROM chat_intimacy WHERE chat_id')) {
                return Promise.resolve({ rows: [{ chat_id: 'chat-9', xp: 450, level: 3 }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/chats/intimacy/partner/op-9')
            .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body.chatId).toBe('chat-9');
        expect(res.body.level).toBe(3);
        expect(res.body.title).toBe('Yakınlaşma');
    });

    test('GET /api/chats/:chatId/intimacy backfills decimal preciseXp from existing messages', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user', account_status: 'active' }] });
            }
            if (sql.includes('FROM chats WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'chat-5', user_id: 'user-1', operator_id: 'op-5' }] });
            }
            if (sql.includes('FROM chat_intimacy WHERE chat_id')) {
                return Promise.resolve({ rows: [] });
            }
            if (sql.includes('FROM messages m')) {
                return Promise.resolve({ rows: [{ msg_count: 3, total_precise_xp: '32.47' }] });
            }
            if (sql.includes('INSERT INTO chat_intimacy')) {
                return Promise.resolve({
                    rows: [{ chat_id: 'chat-5', xp: 32, precise_xp: '32.47', level: 1, total_messages: 3 }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/chats/chat-5/intimacy')
            .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body.preciseXp).toBe(32.47);
        expect(res.body.level).toBe(1);
    });
});

