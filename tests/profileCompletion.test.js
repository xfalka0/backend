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
    evaluateProfileCompletion,
    isRealAvatarUrl,
} = require('../services/profileCompletionService');

describe('Profile Completion Unit & API Tests', () => {
    let userToken;
    let operatorToken;

    beforeAll(() => {
        userToken = jwt.sign(
            { id: 'user-1', email: 'test@example.com', role: 'user' },
            process.env.JWT_SECRET || 'testsecret'
        );
        operatorToken = jwt.sign(
            { id: 'op-1', email: 'op@example.com', role: 'operator' },
            process.env.JWT_SECRET || 'testsecret'
        );
    });

    beforeEach(() => {
        jest.clearAllMocks();
        db.pool.connect.mockResolvedValue(mockPoolClient);
    });

    test('isRealAvatarUrl rejects placeholders and accepts real URLs', () => {
        expect(isRealAvatarUrl('')).toBe(false);
        expect(isRealAvatarUrl('https://via.placeholder.com/150')).toBe(false);
        expect(isRealAvatarUrl('https://ui-avatars.com/api/?name=A')).toBe(false);
        expect(isRealAvatarUrl('/uploads/avatar.jpg')).toBe(true);
    });

    test('evaluateProfileCompletion computes partial album progress and missing summary', () => {
        const result = evaluateProfileCompletion({
            avatar_url: '/uploads/me.jpg',
            photos: ['/uploads/p1.jpg'],
            bio: '',
            city: 'İstanbul',
            interests: 'Müzik, Spor',
            job: 'Mühendis',
            relationship: 'Sohbet',
        }, 0);

        // avatar (15) + 1/2 album (10) + city (15) + interests (15) + job_edu (10) + relationship (10) = 75
        expect(result.percentage).toBe(75);
        expect(result.isComplete).toBe(false);
        expect(result.missingItems.map(i => i.key)).toEqual(['album', 'bio']);
        expect(result.summaryMessage).toContain('2. fotoğraf');
        expect(result.summaryMessage).toContain('biyografi');
        expect(result.summaryMessage).not.toContain('Coin');
    });

    test('GET /api/profile-completion/status hides card for operator role', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id') && !sql.includes('avatar_url, photos, bio')) {
                return Promise.resolve({
                    rows: [{ id: 'op-1', role: 'operator', account_status: 'active' }],
                });
            }
            if (sql.includes('avatar_url, photos, bio')) {
                return Promise.resolve({
                    rows: [{ id: 'op-1', role: 'operator', avatar_url: '/uploads/op.jpg', photos: [] }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/profile-completion/status')
            .set('Authorization', `Bearer ${operatorToken}`);

        expect(res.status).toBe(200);
        expect(res.body.visible).toBe(false);
    });

    test('POST /api/profile-completion/claim returns 410 because profile completion coin reward is disabled', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id') && !sql.includes('avatar_url, photos, bio')) {
                return Promise.resolve({
                    rows: [{ id: 'user-1', role: 'user', account_status: 'active' }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .post('/api/profile-completion/claim')
            .set('Authorization', `Bearer ${userToken}`);

        expect(res.status).toBe(410);
        expect(res.body.disabled).toBe(true);
        expect(res.body.rewardCoins).toBe(0);
        expect(res.body.visible).toBe(false);
    });

    test('GET /api/profile-completion/status hides card and returns 0 rewardCoins for standard users', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id') && !sql.includes('avatar_url, photos, bio')) {
                return Promise.resolve({
                    rows: [{ id: 'user-1', role: 'user', account_status: 'active' }],
                });
            }
            if (sql.includes('SELECT id, role, avatar_url, photos')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        role: 'user',
                        avatar_url: '/uploads/me.jpg',
                        photos: ['/uploads/1.jpg', '/uploads/2.jpg'],
                        bio: 'Merhaba, müzik ve kahve severim.',
                        city: 'İstanbul',
                        interests: 'Müzik',
                        job: 'Tasarımcı',
                        relationship: 'Sohbet',
                    }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/profile-completion/status')
            .set('Authorization', `Bearer ${userToken}`);

        expect(res.status).toBe(200);
        expect(res.body.visible).toBe(false);
        expect(res.body.disabled).toBe(true);
        expect(res.body.rewardCoins).toBe(0);
        expect(res.body.canClaim).toBe(false);
    });
});

