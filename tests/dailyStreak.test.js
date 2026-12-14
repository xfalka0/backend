const mockPoolClient = {
    query: jest.fn(),
    release: jest.fn(),
};

jest.mock('../db', () => ({
    query: jest.fn(),
    pool: {
        connect: jest.fn().mockResolvedValue(mockPoolClient),
    },
}));

jest.mock('../middleware/auth', () => ({
    authenticateToken: (req, _res, next) => {
        req.user = { id: 'user-1', role: 'user' };
        next();
    },
}));

const express = require('express');
const request = require('supertest');
const db = require('../db');
const dailyStreakRoutes = require('../routes/dailyStreakRoutes');

describe('Daily Streak Premium-Only & Broken Streak Zero-Coin Rules', () => {
    const app = express();
    app.use(express.json());
    app.set('io', { to: jest.fn(() => ({ emit: jest.fn() })), emit: jest.fn() });
    app.use('/api/daily-streak', dailyStreakRoutes);

    beforeEach(() => {
        jest.clearAllMocks();
        mockPoolClient.query.mockReset();
        db.pool.connect.mockResolvedValue(mockPoolClient);
        app.set('io', { to: jest.fn(() => ({ emit: jest.fn() })), emit: jest.fn() });
    });

    test('blocks daily reward for non-premium users with HTTP 403', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('TO_CHAR((NOW()')) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-12', yesterday_str: '2026-12-11' }] });
            }
            if (sql.includes('FROM users u')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        is_premium: false,
                        premium_expire_date: null,
                        vip_expire_date: null,
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const statusRes = await request(app).get('/api/daily-streak/status');
        expect(statusRes.status).toBe(200);
        expect(statusRes.body.premiumRequired).toBe(true);
        expect(statusRes.body.canClaim).toBe(false);
        expect(statusRes.body.todayRewardCoins).toBe(0);

        mockPoolClient.query.mockImplementation((sql) => {
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return Promise.resolve({ rows: [] });
            if (sql.includes('TO_CHAR((NOW()')) return Promise.resolve({ rows: [{ today_str: '2026-12-12', yesterday_str: '2026-12-11' }] });
            if (sql.includes('FROM users u')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        is_premium: false,
                        premium_expire_date: null,
                        vip_expire_date: null,
                    }],
                });
            }
            return Promise.resolve({ rows: [{ last_claim_date: null, current_streak: 0 }] });
        });

        const claimRes = await request(app).post('/api/daily-streak/claim');
        expect(claimRes.status).toBe(403);
        expect(claimRes.body.premiumRequired).toBe(true);
    });

    test('blocks daily reward when user premium has expired', async () => {
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

        db.query.mockImplementation((sql) => {
            if (sql.includes('TO_CHAR((NOW()')) return Promise.resolve({ rows: [{ today_str: '2026-12-12', yesterday_str: '2026-12-11' }] });
            if (sql.includes('FROM users u')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        is_premium: true,
                        premium_expire_date: yesterday,
                        vip_expire_date: null,
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const statusRes = await request(app).get('/api/daily-streak/status');
        expect(statusRes.status).toBe(200);
        expect(statusRes.body.premiumRequired).toBe(true);
        expect(statusRes.body.canClaim).toBe(false);
    });

    test('resets streak in DB and grants 0 coins for active premium user when a day was missed', async () => {
        const futureExpire = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
        let resetDbCalled = false;

        db.query.mockImplementation((sql) => {
            if (sql.includes('TO_CHAR((NOW()')) return Promise.resolve({ rows: [{ today_str: '2026-12-12', yesterday_str: '2026-12-11' }] });
            if (sql.includes('FROM users u')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        is_premium: true,
                        premium_expire_date: futureExpire,
                        vip_expire_date: futureExpire,
                    }],
                });
            }
            if (sql.includes('SELECT * FROM daily_login_streaks')) {
                return Promise.resolve({ rows: [{ user_id: 'user-1', current_streak: 4, longest_streak: 4, last_claim_date: '2026-12-10', total_claims: 4, total_coins_earned: 40 }] });
            }
            if (sql.includes('SET current_streak = 0')) {
                resetDbCalled = true;
                return Promise.resolve({ rows: [{ user_id: 'user-1', current_streak: 0, longest_streak: 4, last_claim_date: '2026-12-10', total_claims: 4, total_coins_earned: 40 }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const statusRes = await request(app).get('/api/daily-streak/status');
        expect(statusRes.status).toBe(200);
        expect(resetDbCalled).toBe(true);
        expect(statusRes.body.streakBroken).toBe(true);
        expect(statusRes.body.currentStreak).toBe(0);
        expect(statusRes.body.todayRewardCoins).toBe(0);

        let userBalanceUpdated = false;
        mockPoolClient.query.mockImplementation((sql) => {
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return Promise.resolve({ rows: [] });
            if (sql.includes('TO_CHAR((NOW()')) return Promise.resolve({ rows: [{ today_str: '2026-12-12', yesterday_str: '2026-12-11' }] });
            if (sql.includes('FROM users u')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        is_premium: true,
                        premium_expire_date: futureExpire,
                        vip_expire_date: futureExpire,
                    }],
                });
            }
            if (sql.includes('FOR UPDATE')) {
                return Promise.resolve({ rows: [{ user_id: 'user-1', current_streak: 0, longest_streak: 4, last_claim_date: '2026-12-10', total_claims: 4, total_coins_earned: 40 }] });
            }
            if (sql.includes('UPDATE daily_login_streaks')) {
                return Promise.resolve({ rows: [{ user_id: 'user-1', current_streak: 1, longest_streak: 4, last_claim_date: '2026-12-12', total_claims: 5, total_coins_earned: 40 }] });
            }
            if (sql.includes('UPDATE users')) {
                userBalanceUpdated = true;
            }
            if (sql.includes('SELECT balance FROM users')) {
                return Promise.resolve({ rows: [{ balance: 0 }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const claimRes = await request(app).post('/api/daily-streak/claim');
        expect(claimRes.status).toBe(200);
        expect(claimRes.body.coinsAwarded).toBe(0);
        expect(claimRes.body.newBalance).toBe(0);
        expect(userBalanceUpdated).toBe(false);
    });

    test('awards +10 Coin cleanly for active premium user logging in consecutively', async () => {
        const futureExpire = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
        mockPoolClient.query.mockImplementation((sql) => {
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return Promise.resolve({ rows: [] });
            if (sql.includes('TO_CHAR((NOW()')) return Promise.resolve({ rows: [{ today_str: '2026-12-12', yesterday_str: '2026-12-11' }] });
            if (sql.includes('FROM users u')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        is_premium: true,
                        premium_expire_date: futureExpire,
                        vip_expire_date: futureExpire,
                    }],
                });
            }
            if (sql.includes('FOR UPDATE')) {
                return Promise.resolve({ rows: [{ user_id: 'user-1', current_streak: 1, longest_streak: 1, last_claim_date: '2026-12-11', total_claims: 1, total_coins_earned: 10 }] });
            }
            if (sql.includes('UPDATE daily_login_streaks')) {
                return Promise.resolve({ rows: [{ user_id: 'user-1', current_streak: 2, longest_streak: 2, last_claim_date: '2026-12-12', total_claims: 2, total_coins_earned: 20 }] });
            }
            if (sql.includes('UPDATE users') && sql.includes('balance = COALESCE')) {
                return Promise.resolve({ rows: [{ balance: 10 }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const claimRes = await request(app).post('/api/daily-streak/claim');
        expect(claimRes.status).toBe(200);
        expect(claimRes.body.coinsAwarded).toBe(10);
        expect(claimRes.body.newBalance).toBe(10);
        expect(claimRes.body.premiumRequired).toBe(false);
    });
});
