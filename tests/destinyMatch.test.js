jest.mock('../db', () => {
    const mockQuery = jest.fn().mockImplementation((sql) => {
        if (sql && sql.includes('FROM users WHERE id') && !sql.includes('interests, relationship, city')) {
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
    sendPushNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { app } = require('../server');
const {
    parseTagList,
    computeCompatibility,
    buildIcebreakers,
} = require('../services/destinyMatchService');

describe('Destiny Match Unit & API Tests', () => {
    let token;

    beforeAll(() => {
        token = jwt.sign(
            { id: 'user-1', email: 'test@example.com', role: 'user', gender: 'erkek' },
            process.env.JWT_SECRET || 'testsecret'
        );
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('parseTagList handles comma strings, JSON arrays, PG arrays, and Turkish duplicates', () => {
        expect(parseTagList('Müzik, Gece Sohbeti, müzik')).toEqual(['Müzik', 'Gece Sohbeti']);
        expect(parseTagList('["Sinema","Oyun","sinema"]')).toEqual(['Sinema', 'Oyun']);
        expect(parseTagList('{Dans,Kitap}')).toEqual(['Dans', 'Kitap']);
        expect(parseTagList('')).toEqual([]);
    });

    test('computeCompatibility scores shared interests, city, relationship, and online status', () => {
        const me = {
            interests: 'Müzik, Gece Sohbeti, Seyahat',
            city: 'İstanbul',
            relationship: 'sohbet',
        };
        const candidate = {
            id: 'op-1',
            name: 'Selin',
            interests: 'müzik, gece sohbeti, Sinema',
            city: 'istanbul',
            relationship: 'sohbet',
            is_online: true,
            avatar_url: 'https://example.com/a.jpg',
        };

        const result = computeCompatibility(me, candidate);

        expect(result.compatibilityScore).toBeGreaterThanOrEqual(85);
        expect(result.compatibilityScore).toBeLessThanOrEqual(98);
        expect(result.sharedInterests).toEqual(['Müzik', 'Gece Sohbeti']);
        expect(result.sharedCity).toBe('istanbul');
        expect(result.summaryText).toContain('Ortak Noktalarınız');
        expect(result.summaryText).toContain('Müzik');
        expect(result.summaryText).toContain('Gece Sohbeti');
        expect(result.icebreakers.length).toBe(3);
    });

    test('buildIcebreakers always returns up to 3 tailored messages', () => {
        const tips = buildIcebreakers(
            { interests: 'Müzik' },
            { name: 'Ada Demir', job: 'Mimar', is_online: true },
            { sharedInterests: ['Müzik'], sharedCity: null, sharedRelationships: [], isOnline: true }
        );
        expect(tips).toHaveLength(3);
        expect(tips[0]).toContain('müzik');
    });

    test('GET /api/destiny-match/status returns free status and profile metadata', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id') && !sql.includes('interests, relationship, city')) {
                return Promise.resolve({
                    rows: [{ id: 'user-1', role: 'user', account_status: 'active', gender: 'erkek' }],
                });
            }
            if (sql.includes("AT TIME ZONE 'Europe/Istanbul'")) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05' }] });
            }
            if (sql.includes('SELECT id, interests, relationship, city FROM users')) {
                return Promise.resolve({
                    rows: [{ id: 'user-1', interests: 'Müzik, Oyun', city: 'Ankara', relationship: 'flort' }],
                });
            }
            if (sql.includes('SELECT COUNT(*)::int AS cnt FROM destiny_match_logs')) {
                return Promise.resolve({ rows: [{ cnt: 2 }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .get('/api/destiny-match/status')
            .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body.isFree).toBe(true);
        expect(res.body.todayMatchCount).toBe(2);
        expect(res.body.hasOwnInterests).toBe(true);
        expect(res.body.ownCity).toBe('Ankara');
    });

    test('POST /api/destiny-match/draw excludes recently seen candidates and picks highest compatibility', async () => {
        db.query.mockImplementation((sql) => {
            if (sql.includes('FROM users WHERE id') && !sql.includes('interests, relationship, city, age')) {
                return Promise.resolve({
                    rows: [{ id: 'user-1', role: 'user', account_status: 'active', gender: 'erkek' }],
                });
            }
            if (sql.includes("AT TIME ZONE 'Europe/Istanbul'")) {
                return Promise.resolve({ rows: [{ today_str: '2026-12-05' }] });
            }
            if (sql.includes('SELECT id, gender, interests, relationship, city, age, zodiac, role FROM users')) {
                return Promise.resolve({
                    rows: [{
                        id: 'user-1',
                        gender: 'erkek',
                        interests: 'Müzik, Gece Sohbeti',
                        relationship: 'sohbet',
                        city: 'İstanbul',
                        role: 'user',
                    }],
                });
            }
            if (sql.includes('SELECT matched_user_id') && sql.includes('FROM destiny_match_logs')) {
                return Promise.resolve({ rows: [{ matched_user_id: 'op-seen' }] });
            }
            if (sql.includes('SELECT COUNT(*)::int AS cnt FROM destiny_match_logs')) {
                return Promise.resolve({ rows: [{ cnt: 0 }] });
            }
            if (sql.includes('FROM users u') && sql.includes('LEFT JOIN operators o')) {
                return Promise.resolve({
                    rows: [
                        {
                            id: 'op-seen',
                            name: 'Görülmüş',
                            gender: 'kadin',
                            interests: 'Müzik, Gece Sohbeti',
                            city: 'İstanbul',
                            relationship: 'sohbet',
                            is_online: true,
                            avatar_url: '/uploads/seen.jpg',
                            photos: [],
                        },
                        {
                            id: 'op-best',
                            name: 'Melis',
                            gender: 'kadin',
                            age: 25,
                            interests: 'Müzik, Gece Sohbeti',
                            city: 'İstanbul',
                            relationship: 'sohbet',
                            is_online: true,
                            avatar_url: '/uploads/melis.jpg',
                            photos: [],
                        },
                        {
                            id: 'op-low',
                            name: 'Uzak',
                            gender: 'kadin',
                            age: 29,
                            interests: 'Motor',
                            city: 'Van',
                            relationship: 'ciddi',
                            is_online: false,
                            avatar_url: null,
                            photos: [],
                        },
                    ],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .post('/api/destiny-match/draw')
            .set('Authorization', `Bearer ${token}`)
            .send({ excludeIds: [] });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.isFree).toBe(true);
        expect(res.body.match.id).toBe('op-best');
        expect(res.body.compatibilityScore).toBeGreaterThanOrEqual(85);
        expect(res.body.summaryText).toContain('Ortak Noktalarınız');
        expect(res.body.icebreakers.length).toBe(3);
        expect(res.body.todayMatchCount).toBe(1);
    });
});

