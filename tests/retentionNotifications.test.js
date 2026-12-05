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
        pool: { end: jest.fn().mockResolvedValue(true) },
    };
});

jest.mock('../utils/notificationUtils', () => ({
    sendPushNotification: jest.fn().mockResolvedValue({ sent: true }),
}));

jest.mock('../utils/autoMessageSystem', () => ({
    startUserAutoEngagement: jest.fn(),
    stopUserAutoEngagement: jest.fn(),
    onUserCompletedOnboarding: jest.fn(),
    runOfflineHookNotifications: jest.fn(),
    getActiveCustomerIds: jest.fn(() => []),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { app } = require('../server');
const { sendPushNotification } = require('../utils/notificationUtils');
const {
    RETENTION_PUSH_TYPES,
    isQuietHours,
    isTypeInTimeWindow,
    isRetentionAllowedForUser,
    runRetentionNotificationSweep,
} = require('../services/retentionNotificationService');

describe('Retention Notifications Unit & API Tests', () => {
    let token;

    beforeAll(() => {
        token = jwt.sign(
            { id: 'user-1', email: 'test@example.com', role: 'user' },
            process.env.JWT_SECRET || 'testsecret'
        );
    });

    beforeEach(() => {
        jest.clearAllMocks();
        sendPushNotification.mockResolvedValue({ sent: true });
    });

    test('quiet hours and active time windows work accurately for TR clock', () => {
        const night = { hour: 3, minute: 30, todayStr: '2026-12-05', yesterdayStr: '2026-12-04' };
        expect(isQuietHours(night)).toBe(true);
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.FAVORITE_ONLINE, night)).toBe(false);

        const afternoon = { hour: 14, minute: 0, todayStr: '2026-12-05', yesterdayStr: '2026-12-04' };
        expect(isQuietHours(afternoon)).toBe(false);
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.FAVORITE_ONLINE, afternoon)).toBe(true);
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE, afternoon)).toBe(false);

        const lateEvening = { hour: 21, minute: 45, todayStr: '2026-12-05', yesterdayStr: '2026-12-04' };
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE, lateEvening)).toBe(true);
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE, lateEvening)).toBe(true);
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER, lateEvening)).toBe(true);
        expect(isTypeInTimeWindow(RETENTION_PUSH_TYPES.FAVORITE_ONLINE, lateEvening)).toBe(true);
    });

    test('isRetentionAllowedForUser respects master, reminders, messages, and matching flags', () => {
        expect(isRetentionAllowedForUser(null, RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE)).toBe(true);
        expect(isRetentionAllowedForUser({ all: false }, RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE)).toBe(false);
        expect(isRetentionAllowedForUser({ all: true, reminders: false }, RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER)).toBe(false);
        expect(isRetentionAllowedForUser({ all: true, reminders: true, matching: false }, RETENTION_PUSH_TYPES.FAVORITE_ONLINE)).toBe(false);
        expect(isRetentionAllowedForUser({ all: true, reminders: true, messages: false }, RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE)).toBe(false);
    });

    test('runRetentionNotificationSweep skips during quiet hours without querying candidates', async () => {
        const res = await runRetentionNotificationSweep({
            clock: { hour: 2, minute: 15, todayStr: '2026-12-05', yesterdayStr: '2026-12-04' },
        });
        expect(res.skipped).toBe('quiet_hours');
        expect(res.sentCount).toBe(0);
        expect(sendPushNotification).not.toHaveBeenCalled();
    });

    test('runRetentionNotificationSweep enforces max 2 pushes per user per day and logs deliveries', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('JOIN daily_login_streaks')) {
                return Promise.resolve({
                    rows: [{ user_id: 'user-1', notification_preferences: null, current_streak: 7 }],
                });
            }
            if (sql.includes('FROM chat_streaks cs')) {
                return Promise.resolve({
                    rows: [{
                        user_id: 'user-1',
                        notification_preferences: null,
                        chat_id: 'chat-1',
                        operator_id: 'op-1',
                        current_streak: 5,
                        operator_name: 'Selin',
                        operator_avatar: '/uploads/selin.jpg',
                    }],
                });
            }
            if (sql.includes('daily_vip_boost_claims')) {
                return Promise.resolve({
                    rows: [{ user_id: 'user-1', notification_preferences: null, vip_level: 2 }],
                });
            }
            if (sql.includes('FROM favorites f')) {
                return Promise.resolve({
                    rows: [{
                        user_id: 'user-1',
                        notification_preferences: { all: true, reminders: true, matching: true },
                        operator_id: 'op-2',
                        operator_name: 'Melis',
                        operator_avatar: '/uploads/melis.jpg',
                    }],
                });
            }
            if (sql.includes('FROM retention_push_logs') && sql.includes('GROUP BY user_id')) {
                return Promise.resolve({ rows: [] });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await runRetentionNotificationSweep({
            clock: { hour: 21, minute: 45, todayStr: '2026-12-05', yesterdayStr: '2026-12-04' },
            activeIds: [],
        });

        expect(res.sentCount).toBe(2);
        expect(sendPushNotification).toHaveBeenCalledTimes(2);
        expect(sendPushNotification).toHaveBeenNthCalledWith(1, 'user-1', expect.objectContaining({
            title: 'Serin sıfırlanmadan yakala! 🔥',
            bypassThrottle: true,
        }));
        expect(sendPushNotification).toHaveBeenNthCalledWith(2, 'user-1', expect.objectContaining({
            title: 'Selin ile sohbet serin tehlikede 🔥',
            bypassThrottle: true,
        }));
    });

    test('PUT /api/users/me/notification-preferences persists toggles', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id')) {
                return Promise.resolve({ rows: [{ id: 'user-1', role: 'user', account_status: 'active' }] });
            }
            if (sql.includes('SET notification_preferences')) {
                return Promise.resolve({
                    rows: [{
                        notification_preferences: {
                            all: true,
                            messages: true,
                            voiceCalls: true,
                            matching: true,
                            reminders: false,
                        },
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .put('/api/users/me/notification-preferences')
            .set('Authorization', `Bearer ${token}`)
            .send({ all: true, messages: true, voiceCalls: true, matching: true, reminders: false });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.preferences.reminders).toBe(false);
    });
});

