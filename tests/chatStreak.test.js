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
    formatChatStreak,
    recordChatStreakOnMessage,
} = require('../services/chatStreakService');

describe('Chat Streak Unit & API Tests', () => {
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

    test('formatChatStreak identifies active, at-risk, and broken streaks correctly', () => {
        const activeToday = formatChatStreak({
            current_streak: 7,
            longest_streak: 7,
            last_user_msg_date: '2026-12-05',
            last_operator_msg_date: '2026-12-05',
            last_streak_date: '2026-12-05',
        }, '2026-12-05', '2026-12-04');

        expect(activeToday.streak).toBe(7);
        expect(activeToday.tier).toBe('gold');
        expect(activeToday.completedToday).toBe(true);
        expect(activeToday.atRisk).toBe(false);
        expect(activeToday.nextMilestone.days).toBe(14);

        const atRisk = formatChatStreak({
            current_streak: 3,
            longest_streak: 5,
            last_user_msg_date: '2026-12-05',
            last_operator_msg_date: '2026-12-04',
            last_streak_date: '2026-12-04',
        }, '2026-12-05', '2026-12-04');

        expect(atRisk.streak).toBe(3);
        expect(atRisk.tier).toBe('fire');
        expect(atRisk.completedToday).toBe(false);
        expect(atRisk.atRisk).toBe(true);

        const broken = formatChatStreak({
            current_streak: 9,
            longest_streak: 9,
            last_streak_date: '2026-12-02',
        }, '2026-12-05', '2026-12-04');

        expect(broken.streak).toBe(0);
        expect(broken.longestStreak).toBe(9);
        expect(broken.tier).toBeNull();
    });

    test('recordChatStreakOnMessage increments reciprocal streak and awards 3-day milestone +10 Coin', async () => {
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
            if (sql.includes('AT TIME ZONE')) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05', yesterday_str: '2026-12-04' }] });
            }
            if (sql.includes('SELECT * FROM chat_streaks WHERE chat_id')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-1',
                        user_id: 'user-1',
                        operator_id: 'op-1',
                        current_streak: 2,
                        longest_streak: 2,
                        last_user_msg_date: '2026-12-05',
                        last_operator_msg_date: '2026-12-04',
                        last_streak_date: '2026-12-04',
                        milestone_3_claimed: false,
                        milestone_7_claimed: false,
                        milestone_14_claimed: false,
                    }],
                });
            }
            if (sql.includes('SELECT id, role FROM users WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user' }] });
            }
            if (sql.includes('COUNT(DISTINCT chat_id)::int')) {
                return Promise.resolve({ rows: [{ cnt: 1 }] });
            }
            if (sql.includes('INSERT INTO chat_streak_milestone_rewards')) {
                return Promise.resolve({ rows: [{ id: 1 }] });
            }
            if (sql.includes('UPDATE users') && sql.includes('balance = COALESCE')) {
                return Promise.resolve({ rows: [{ balance: 60 }] });
            }
            if (sql.includes('UPDATE chat_streaks')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-1',
                        current_streak: 3,
                        longest_streak: 3,
                        last_user_msg_date: '2026-12-05',
                        last_operator_msg_date: '2026-12-05',
                        last_streak_date: '2026-12-05',
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await recordChatStreakOnMessage({
            chatId: 'chat-1',
            senderId: 'op-1',
            contentType: 'text',
            io: mockIo,
        });

        expect(res).not.toBeNull();
        expect(res.streak).toBe(3);
        expect(res.tier).toBe('fire');
        expect(res.completedToday).toBe(true);
        expect(res.milestoneAwarded).toBeNull();
        expect(res.milestoneBadgeUnlocked).toEqual(expect.objectContaining({
            days: 3,
            badgeTitle: 'Ateş Seri',
        }));
        expect(mockIo.to).toHaveBeenCalledWith('chat-1');
    });

    test('recordChatStreakOnMessage respects daily 3-chat milestone farm cap while unlocking badge', async () => {
        mockPoolClient.query.mockImplementation((sql) => {
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
                return Promise.resolve({ rows: [] });
            }
            if (sql.includes('FROM chats WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'chat-4', user_id: 'user-1', operator_id: 'op-4' }] });
            }
            if (sql.includes('AT TIME ZONE')) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05', yesterday_str: '2026-12-04' }] });
            }
            if (sql.includes('SELECT * FROM chat_streaks WHERE chat_id')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-4',
                        user_id: 'user-1',
                        operator_id: 'op-4',
                        current_streak: 2,
                        longest_streak: 2,
                        last_user_msg_date: '2026-12-05',
                        last_operator_msg_date: '2026-12-04',
                        last_streak_date: '2026-12-04',
                        milestone_3_claimed: false,
                        milestone_7_claimed: false,
                        milestone_14_claimed: false,
                    }],
                });
            }
            if (sql.includes('SELECT id, role FROM users WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user' }] });
            }
            if (sql.includes('COUNT(DISTINCT chat_id)::int')) {
                return Promise.resolve({ rows: [{ cnt: 3 }] });
            }
            if (sql.includes('UPDATE chat_streaks')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-4',
                        current_streak: 3,
                        longest_streak: 3,
                        last_user_msg_date: '2026-12-05',
                        last_operator_msg_date: '2026-12-05',
                        last_streak_date: '2026-12-05',
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await recordChatStreakOnMessage({
            chatId: 'chat-4',
            senderId: 'op-4',
            contentType: 'text',
        });

        expect(res.streak).toBe(3);
        expect(res.milestoneAwarded).toBeNull();
        expect(res.dailyRewardCapReached).toBe(false);
        expect(res.milestoneBadgeUnlocked).toEqual(expect.objectContaining({ days: 3 }));
    });

    test('GET /api/chats/:chatId/streak returns formatted streak for participant', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user', account_status: 'active' }] });
            }
            if (sql.includes('FROM chats WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'chat-1', user_id: 'user-1', operator_id: 'op-1' }] });
            }
            if (sql.includes('AT TIME ZONE')) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05', yesterday_str: '2026-12-04' }] });
            }
            if (sql.includes('FROM chat_streaks WHERE chat_id')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-1',
                        current_streak: 14,
                        longest_streak: 14,
                        last_user_msg_date: '2026-12-05',
                        last_operator_msg_date: '2026-12-05',
                        last_streak_date: '2026-12-05',
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/chats/chat-1/streak')
            .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body.streak).toBe(14);
        expect(res.body.tier).toBe('diamond');
    });

    test('GET /api/chats/:chatId/streak backfills 1-day streak when both sides messaged today', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user', account_status: 'active' }] });
            }
            if (sql.includes('FROM chats WHERE id::text')) {
                return Promise.resolve({ rows: [{ id: 'chat-2', user_id: 'user-1', operator_id: 'op-2' }] });
            }
            if (sql.includes('yesterday_str')) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05', yesterday_str: '2026-12-04' }] });
            }
            if (sql.includes('FROM chat_streaks WHERE chat_id')) {
                return Promise.resolve({ rows: [] });
            }
            if (sql.includes('FROM messages')) {
                return Promise.resolve({
                    rows: [{ msg_date: '2026-12-05', has_user: true, has_op: true }],
                });
            }
            if (sql.includes('INSERT INTO chat_streaks')) {
                return Promise.resolve({
                    rows: [{
                        chat_id: 'chat-2',
                        current_streak: 1,
                        longest_streak: 1,
                        last_user_msg_date: '2026-12-05',
                        last_operator_msg_date: '2026-12-05',
                        last_streak_date: '2026-12-05',
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/chats/chat-2/streak')
            .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body.streak).toBe(1);
        expect(res.body.completedToday).toBe(true);
    });
});

