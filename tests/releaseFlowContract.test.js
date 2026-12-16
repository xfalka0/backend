const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const mockPoolClient = {
    query: jest.fn(),
    release: jest.fn(),
};

jest.mock('../db', () => {
    const mockQuery = jest.fn().mockImplementation(() => Promise.resolve({ rows: [] }));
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

jest.mock('../utils/commissionUtils', () => ({
    recordOperatorCommission: jest.fn().mockResolvedValue(true),
}));

jest.mock('../services/aiChatService', () => ({
    processAiAutoReply: jest.fn().mockResolvedValue(null),
    scheduleAiNumaraHook: jest.fn().mockResolvedValue(null),
}));

jest.mock('../services/chatEngagementHooks', () => ({
    onChatMessagePersisted: jest.fn().mockResolvedValue(null),
}));

jest.mock('../services/chatIntimacyService', () => ({
    addIntimacyXp: jest.fn().mockResolvedValue(null),
}));

jest.mock('../services/lockedPhotoPromoService', () => ({
    recordLockedPhotoInsufficientHit: jest.fn().mockResolvedValue(null),
    recordLockedPhotoUnlock: jest.fn().mockResolvedValue(null),
}));

jest.mock('../services/firstBuyerPromiseService', () => ({
    onUserBalanceDepleted: jest.fn().mockResolvedValue(null),
}));

const request = require('supertest');
const db = require('../db');
const { SECRET_KEY } = require('../middleware/auth');
const { app } = require('../server');
const { sendPushNotification } = require('../utils/notificationUtils');
const { recordOperatorCommission } = require('../utils/commissionUtils');
const { processAiAutoReply, scheduleAiNumaraHook } = require('../services/aiChatService');
const { onChatMessagePersisted } = require('../services/chatEngagementHooks');
const { addIntimacyXp } = require('../services/chatIntimacyService');
const { recordLockedPhotoInsufficientHit, recordLockedPhotoUnlock } = require('../services/lockedPhotoPromoService');
const { onUserBalanceDepleted } = require('../services/firstBuyerPromiseService');

describe('Pre-Release Core Journey Contracts', () => {
    const testUser = {
        id: 9001,
        username: 'qa_release_user',
        display_name: 'QA Release',
        email: 'qa_release@example.com',
        role: 'user',
        gender: 'erkek',
        balance: 50,
        account_status: 'active',
        is_premium: false,
    };

    const userToken = jwt.sign(
        { id: testUser.id, username: testUser.username, role: testUser.role, gender: testUser.gender },
        SECRET_KEY,
        { expiresIn: '1h' }
    );

    beforeEach(() => {
        jest.clearAllMocks();
        db.pool.connect.mockResolvedValue(mockPoolClient);
        sendPushNotification.mockResolvedValue({ success: true });
        recordOperatorCommission.mockResolvedValue(true);
        processAiAutoReply.mockResolvedValue(null);
        scheduleAiNumaraHook.mockResolvedValue(null);
        onChatMessagePersisted.mockResolvedValue(null);
        addIntimacyXp.mockResolvedValue(null);
        recordLockedPhotoInsufficientHit.mockResolvedValue(null);
        recordLockedPhotoUnlock.mockResolvedValue(null);
        onUserBalanceDepleted.mockResolvedValue(null);
        db.query.mockImplementation((sql = '') => {
            if (sql.includes('SELECT id, username') && sql.includes('FROM users WHERE id')) {
                return Promise.resolve({ rows: [testUser] });
            }
            return Promise.resolve({ rows: [] });
        });
        mockPoolClient.query.mockImplementation(() => Promise.resolve({ rows: [] }));
    });

    test('POST /api/auth/register-email creates user with 50 starting coins and token', async () => {
        db.query.mockImplementation((sql = '') => {
            if (sql.includes('INSERT INTO users')) {
                return Promise.resolve({ rows: [{ ...testUser, balance: 50, coin_balance: 50 }] });
            }
            if (sql.includes('SELECT id, username') && sql.includes('operators')) {
                return Promise.resolve({ rows: [] });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .post('/api/auth/register-email')
            .send({
                email: 'qa_new@example.com',
                password: 'Password123!',
                displayName: 'Yeni Test',
                gender: 'erkek',
                age: 24,
            });

        expect(res.status).toBe(201);
        expect(res.body.token).toBeTruthy();
        expect(res.body.user.balance).toBe(50);
    });

    test('POST /api/auth/login-email validates password and issues token', async () => {
        const hash = await bcrypt.hash('SecretPass123!', 10);
        db.query.mockImplementation((sql = '') => {
            if (sql.includes('LOWER(email) = $1')) {
                return Promise.resolve({ rows: [{ ...testUser, password_hash: hash }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const res = await request(app)
            .post('/api/auth/login-email')
            .send({ email: testUser.email, password: 'SecretPass123!' });

        expect(res.status).toBe(200);
        expect(res.body.token).toBeTruthy();
        expect(res.body.user.id).toBe(testUser.id);
    });

    test('PUT /api/users/:id updates profile fields and normalizes gender', async () => {
        db.query.mockImplementation((sql = '') => {
            if (sql.includes('UPDATE users SET display_name')) {
                return Promise.resolve({
                    rows: [{ ...testUser, display_name: 'Hasan Test', age: 25, bio: 'Merhaba', gender: 'erkek' }],
                });
            }
            return Promise.resolve({ rows: [testUser] });
        });

        const res = await request(app)
            .put(`/api/users/${testUser.id}`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ display_name: 'Hasan Test', age: 25, bio: 'Merhaba', gender: 'erkek' });

        expect(res.status).toBe(200);
        expect(res.body.display_name).toBe('Hasan Test');
        expect(res.body.gender).toBe('erkek');
    });

    test('POST /api/social/post & comment endpoints create post and comment', async () => {
        db.query.mockImplementation((sql = '') => {
            if (sql.includes('INSERT INTO posts')) {
                return Promise.resolve({
                    rows: [{ id: 555, operator_id: testUser.id, image_url: 'https://example.com/p.jpg', content: 'QA Post' }],
                });
            }
            if (sql.includes('INSERT INTO post_comments')) {
                return Promise.resolve({
                    rows: [{ id: 777, post_id: 555, user_id: testUser.id, content: 'Harika!', created_at: new Date().toISOString() }],
                });
            }
            if (sql.includes('SELECT display_name as "userName"')) {
                return Promise.resolve({ rows: [{ userName: 'QA Release', avatar: null }] });
            }
            return Promise.resolve({ rows: [testUser] });
        });

        const postRes = await request(app)
            .post('/api/social/post')
            .set('Authorization', `Bearer ${userToken}`)
            .send({ image_url: 'https://example.com/p.jpg', content: 'QA Post' });

        expect(postRes.status).toBe(200);
        expect(postRes.body.id).toBe(555);

        const cmtRes = await request(app)
            .post('/api/social/post/555/comments')
            .set('Authorization', `Bearer ${userToken}`)
            .send({ content: 'Harika!' });

        expect(cmtRes.status).toBe(200);
        expect(cmtRes.body.content).toBe('Harika!');
    });

    test('POST /api/messages enforces coin cost for text (10) & image (50) and blocks insufficient funds', async () => {
        // Text message with 50 balance -> deducts 10 -> 40 left
        mockPoolClient.query.mockImplementation((sql = '') => {
            if (sql.includes('SELECT balance, role')) {
                return Promise.resolve({ rows: [{ balance: 50, role: 'user', is_premium: false }] });
            }
            if (sql.includes('UPDATE users SET balance = balance - $1')) {
                return Promise.resolve({ rows: [{ balance: 40 }] });
            }
            if (sql.includes('INSERT INTO messages')) {
                return Promise.resolve({ rows: [{ id: 888, chat_id: 101, sender_id: testUser.id, content: 'Selam', content_type: 'text' }] });
            }
            if (sql.includes('SELECT user_id, operator_id FROM chats')) {
                return Promise.resolve({ rows: [{ user_id: testUser.id, operator_id: 22 }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const msgRes = await request(app)
            .post('/api/messages')
            .set('Authorization', `Bearer ${userToken}`)
            .send({ chatId: 101, content: 'Selam', type: 'text' });

        expect(msgRes.status).toBe(200);
        expect(msgRes.body.id).toBe(888);
        expect(msgRes.body.content).toBe('Selam');

        // Image message (costs 50) when user only has 40 balance -> rejected 400
        mockPoolClient.query.mockImplementation((sql = '') => {
            if (sql.includes('SELECT balance, role')) {
                return Promise.resolve({ rows: [{ balance: 40, role: 'user', is_premium: false }] });
            }
            return Promise.resolve({ rows: [] });
        });

        const imgBlockedRes = await request(app)
            .post('/api/messages')
            .set('Authorization', `Bearer ${userToken}`)
            .send({ chatId: 101, content: 'https://example.com/pic.jpg', type: 'image' });

        expect(imgBlockedRes.status).toBe(400);
        expect(imgBlockedRes.body.insufficientFunds).toBe(true);
    });

    test('POST /api/messages/:messageId/unlock unlocks locked photo when balance is sufficient', async () => {
        mockPoolClient.query.mockImplementation((sql = '') => {
            if (sql.includes('SELECT * FROM messages WHERE id = $1')) {
                return Promise.resolve({
                    rows: [{
                        id: 999,
                        chat_id: 101,
                        sender_id: 22,
                        content: 'https://example.com/locked.jpg',
                        content_type: 'locked_image',
                        is_unlocked: false,
                        unlock_cost: 60,
                    }],
                });
            }
            if (sql.includes('SELECT balance FROM users WHERE id = $1')) {
                return Promise.resolve({ rows: [{ balance: 100 }] });
            }
            if (sql.includes('UPDATE messages SET is_unlocked = true')) {
                return Promise.resolve({
                    rows: [{ id: 999, chat_id: 101, is_unlocked: true, content: 'https://example.com/locked.jpg', content_type: 'locked_image' }],
                });
            }
            return Promise.resolve({ rows: [] });
        });

        const unlockRes = await request(app)
            .post('/api/messages/999/unlock')
            .set('Authorization', `Bearer ${userToken}`)
            .send({});

        expect(unlockRes.status).toBe(200);
        expect(unlockRes.body.success).toBe(true);
        expect(unlockRes.body.message.is_unlocked).toBe(true);
    });

    test('DELETE /api/users/:id soft-deletes own account', async () => {
        db.query.mockImplementation((sql = '') => {
            if (sql.includes('UPDATE users') && sql.includes("account_status = 'deleted'")) {
                return Promise.resolve({ rows: [{ id: testUser.id }], rowCount: 1 });
            }
            return Promise.resolve({ rows: [testUser] });
        });

        const delRes = await request(app)
            .delete(`/api/users/${testUser.id}`)
            .set('Authorization', `Bearer ${userToken}`);

        expect(delRes.status).toBe(200);
        expect(delRes.body.success).toBe(true);
    });
});

