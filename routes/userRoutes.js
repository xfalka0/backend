const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { sanitizeUser, logActivity, logFreeMessagesExhausted } = require('../utils/helpers');
const { withTransaction } = require('../utils/dbUtils');
const { isUserPremiumActive } = require('../utils/vipUtils');
const { checkProfileText, checkPhotoSecurity } = require('../utils/moderationFilter');
const { autoClaimPendingWebhookPurchase } = require('../utils/revenuecatUtils');
const { ensureChatStreakSchema, getIstanbulDates, formatChatStreak } = require('../services/chatStreakService');
const { ensureRetentionNotificationSchema } = require('../services/retentionNotificationService');
const { isProfileOnline, isPanelActive, isOperatorLike } = require('../utils/presenceManager');

const normalizeGenderValue = (gender) => {
    const raw = (gender || '').toString().trim().toLowerCase();
    const value = raw
        .replace(/ı/g, 'i')
        .replace(/İ/g, 'i')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    if (value === 'coin_bayisi') return 'coin_bayisi';
    if (value === 'erkek' || value === 'male' || value === 'man') return 'erkek';
    if (value === 'kadin' || value === 'female' || value === 'woman') return 'kadin';
    return null;
};

// GET USER BALANCE (with atomic auto-claim for pending anonymous purchases)
router.get('/balance', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        try {
            await autoClaimPendingWebhookPurchase(db, userId, req.app.get('io'));
        } catch (claimErr) {
            console.error('[AUTO-CLAIM ERROR]', claimErr.message);
        }
        const result = await db.query('SELECT balance, vip_level, vip_xp, is_vip FROM users WHERE id::text = $1::text', [userId]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
        res.json({
            balance: result.rows[0].balance || 0,
            vip_level: result.rows[0].vip_level || 0,
            vip_xp: result.rows[0].vip_xp || 0,
            is_vip: !!result.rows[0].is_vip
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET USER BALANCE BY ID
router.get('/:userId/balance', authenticateToken, async (req, res) => {
    const { userId } = req.params;
    // Authorization check: User can only read their own balance, Admin/super_admin can read any
    if (req.user.id.toString() !== userId.toString() && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem. Başka bir kullanıcının bakiyesini görüntüleyemezsiniz.' });
    }
    try {
        const result = await db.query('SELECT balance FROM users WHERE id::text = $1::text', [userId]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
        res.json({ balance: result.rows[0].balance || 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DEDUCT COINS (FOR CALLS, LOCATION, ETC.)
router.post('/deduct-coins', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const { amount, reason, feature } = req.body;
        const requestedAmount = parseInt(amount, 10);
        const reasonStr = String(reason || '').toLowerCase();
        const featureStr = String(feature || '').toLowerCase();

        let requiresPremium = false;
        let enforcedAmount = requestedAmount;
        let resolvedFeature = featureStr || 'feature';

        if (featureStr === 'video_call' || reasonStr.includes('görüntülü') || reasonStr.includes('goruntulu')) {
            requiresPremium = true;
            enforcedAmount = 300;
            resolvedFeature = 'video_call';
        } else if (featureStr === 'voice_call' || reasonStr.includes('sesli')) {
            requiresPremium = true;
            enforcedAmount = 200;
            resolvedFeature = 'voice_call';
        } else if (featureStr === 'location' || reasonStr.includes('konum')) {
            requiresPremium = true;
            enforcedAmount = Math.max(requestedAmount || 400, 400);
            resolvedFeature = 'location';
        }

        if (!enforcedAmount || enforcedAmount <= 0) {
            return res.status(400).json({ error: 'Geçersiz coin miktarı' });
        }

        const outcome = await withTransaction(db, async (client) => {
            const userRes = await client.query(
                `SELECT balance, role, gender, is_premium, premium_expire_date, vip_expire_date
                 FROM users WHERE id = $1 FOR UPDATE`,
                [userId]
            );
            if (userRes.rows.length === 0) {
                return { status: 404, body: { error: 'Kullanıcı bulunamadı' } };
            }

            const userRow = userRes.rows[0];
            if (requiresPremium && !isUserPremiumActive(userRow)) {
                return {
                    status: 403,
                    body: {
                        error: 'Bu özellik için aktif Premium üyelik gereklidir.',
                        requiresPremium: true
                    }
                };
            }

            const currentBalance = parseInt(userRow.balance || 0, 10);
            if (currentBalance < enforcedAmount) {
                return {
                    status: 400,
                    insufficient: true,
                    currentBalance,
                    body: {
                        error: 'Yetersiz bakiye',
                        insufficientFunds: true,
                        currentBalance,
                        required: enforcedAmount
                    }
                };
            }

            const updateRes = await client.query(
                'UPDATE users SET balance = balance - $1, total_spent = COALESCE(total_spent, 0) + $1 WHERE id = $2 AND balance >= $1 RETURNING balance',
                [enforcedAmount, userId]
            );

            if (updateRes.rows.length === 0) {
                return {
                    status: 400,
                    insufficient: true,
                    currentBalance,
                    body: {
                        error: 'Yetersiz bakiye',
                        insufficientFunds: true,
                        required: enforcedAmount
                    }
                };
            }

            const newBalance = parseInt(updateRes.rows[0].balance, 10);
            await client.query(
                `INSERT INTO transactions (user_id, amount, type, description)
                 VALUES ($1, $2, 'spend_feature', $3)`,
                [userId, -Math.round(enforcedAmount), reason || resolvedFeature]
            );

            return { status: 200, body: { success: true, balance: newBalance, deducted: enforcedAmount } };
        });

        if (outcome.insufficient) {
            logFreeMessagesExhausted(req.app.get('io'), userId, {
                channel: resolvedFeature,
                balance: outcome.currentBalance,
                required: enforcedAmount
            }).catch(() => {});
            if (Number(outcome.currentBalance || 0) <= 0) {
                require('../services/coinDepletedPhotoService').onUserCoinDepleted({ io: req.app.get('io'), userId }).catch(() => {});
            }
        }

        if (outcome.status === 200) {
            console.log(`[DEDUCT-COINS] User ${userId} deducted ${enforcedAmount} coins for "${reason || resolvedFeature}". New balance: ${outcome.body.balance}`);
            if (Number(outcome.body.balance || 0) <= 0) {
                require('../services/coinDepletedPhotoService').onUserCoinDepleted({ io: req.app.get('io'), userId }).catch(() => {});
            }
        }

        return res.status(outcome.status).json(outcome.body);
    } catch (err) {
        console.error('[DEDUCT-COINS] Error:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET USER PROFILE
router.get('/:id', async (req, res) => {
    try {
        const targetUserId = req.params.id;
        const result = await db.query(`
            SELECT u.*, 
                   (o.user_id IS NOT NULL) as is_operator,
                   un.expires_at as nobility_expires_at, 
                   nt.key as nobility_key, 
                   nt.name as nobility_name, 
                   nt.level as nobility_level, 
                   nt.badge_url as nobility_badge_url, 
                   nt.name_color as nobility_name_color
            FROM users u
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            LEFT JOIN user_nobility un ON u.id = un.user_id AND un.is_active = TRUE AND un.expires_at > NOW()
            LEFT JOIN nobility_titles nt ON un.title_id = nt.id
            WHERE u.id::text = $1::text
        `, [targetUserId]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });

        // Fetch follow and gift counts
        const [followingRes, followersRes, giftsRes] = await Promise.all([
            db.query('SELECT COUNT(*) FROM favorites WHERE user_id::text = $1::text', [targetUserId]).catch(() => ({ rows: [{ count: 0 }] })),
            db.query('SELECT COUNT(*) FROM favorites WHERE target_user_id::text = $1::text', [targetUserId]).catch(() => ({ rows: [{ count: 0 }] })),
            db.query(`
                SELECT COUNT(*) FROM messages m 
                JOIN chats c ON m.chat_id = c.id 
                WHERE ((c.user_id::text = $1::text AND m.sender_id::text <> c.user_id::text) 
                    OR (c.operator_id::text = $1::text AND m.sender_id::text <> c.operator_id::text)) 
                  AND m.gift_id IS NOT NULL
            `, [targetUserId]).catch(() => ({ rows: [{ count: 0 }] }))
        ]);

        let userData = result.rows[0];
        userData.following_count = parseInt(followingRes.rows[0]?.count || 0, 10);
        userData.followers_count = parseInt(followersRes.rows[0]?.count || 0, 10);
        userData.gifts_count = parseInt(giftsRes.rows[0]?.count || 0, 10);

        const authHeader = req.headers['authorization'];
        let viewerId = null;
        let decodedViewer = null;
        if (authHeader) {
            try {
                const jwt = require('jsonwebtoken');
                const { SECRET_KEY } = require('../middleware/auth');
                const token = authHeader.split(' ')[1];
                const decoded = jwt.verify(token, SECRET_KEY);
                if (decoded?.id) {
                    decodedViewer = decoded;
                    viewerId = decoded.id;
                }
            } catch (_) {}
        }

        let hasActiveUserChat = false;
        if (viewerId && String(viewerId) !== String(targetUserId) && isPanelActive() && isOperatorLike(userData) && !isProfileOnline(userData)) {
            const activeChatRes = await db.query(`
                SELECT 1
                FROM chats c
                JOIN messages m ON m.chat_id = c.id
                WHERE c.user_id::text = $1::text
                  AND c.operator_id::text = $2::text
                  AND m.sender_id::text = $1::text
                  AND m.created_at >= NOW() - INTERVAL '12 hours'
                LIMIT 1
            `, [viewerId, targetUserId]).catch(() => ({ rows: [] }));
            hasActiveUserChat = activeChatRes.rows.length > 0;
        }
        userData.is_online = isProfileOnline({ ...userData, has_active_user_chat: hasActiveUserChat });

        // Push notification on profile view (non-blocking)
        let isOwnerOrAdmin = false;
        if (decodedViewer?.id) {
            try {
                if (decodedViewer.id.toString() !== targetUserId.toString()) {
                    const { sendPushNotification } = require('../utils/notificationUtils');
                    sendPushNotification(targetUserId, {
                        title: '👀 Profiline Bakan Biri Var!',
                        body: 'Biri senin profilini inceledi. Hemen tıkla ve kim olduğuna bak!',
                        data: { type: 'profile_view', viewerId: decodedViewer.id }
                    }).catch(() => {});
                }
                if (decodedViewer.id.toString() === targetUserId.toString() || decodedViewer.role === 'admin' || decodedViewer.role === 'super_admin') {
                    isOwnerOrAdmin = true;
                }
            } catch (e) {}
        }

        const sanitized = sanitizeUser(userData, req);
        if (!isOwnerOrAdmin) {
            delete sanitized.email;
            delete sanitized.phone;
            delete sanitized.fcm_token;
            delete sanitized.device_token;
            delete sanitized.balance;
            delete sanitized.coin_balance;
            delete sanitized.diamond_balance;
        }

        res.json(sanitized);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET USER ALBUM
router.get('/:id/album', async (req, res) => {
    try {
        const { id } = req.params;
        const result = await db.query('SELECT photos FROM users WHERE id::text = $1::text', [id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        const photos = result.rows[0].photos || [];
        const sanitized = sanitizeUser({ photos }, req);
        res.json(sanitized.photos);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE USER PROFILE (Simple)
router.put('/:id', authenticateToken, async (req, res) => {
    const { id } = req.params;

    // Authorization check
    if (req.user.id.toString() !== id.toString() && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem. Başkasının profilini güncelleyemezsiniz.' });
    }

    const { name, display_name, age, gender, bio, job, edu } = req.body;

    // Security & Moderation Check (Phone / Link / Prohibited Content)
    if (bio) {
        const bioCheck = checkProfileText(bio);
        if (!bioCheck.safe) {
            return res.status(400).json({ error: bioCheck.reason });
        }
    }
    const nameToCheck = display_name || name;
    if (nameToCheck) {
        const nameCheck = checkProfileText(nameToCheck);
        if (!nameCheck.safe) {
            return res.status(400).json({ error: `Adınızda uygunsuz içerik tespit edildi: ${nameCheck.reason}` });
        }
    }

    const normalizedGender = normalizeGenderValue(gender);
    const finalDisplayName = display_name || name;
    const finalName = name || display_name;
    try {
        const result = await db.query(
            `UPDATE users SET display_name = COALESCE($1, display_name), name = COALESCE($2, name),
             age = COALESCE($3::INTEGER, age), gender = COALESCE($4, gender), bio = COALESCE($5, bio),
             job = COALESCE($6, job), edu = COALESCE($7, edu) WHERE id::text = $8::text RETURNING *`,
            [finalDisplayName || null, finalName || null, age ? parseInt(age) : null, normalizedGender || null, bio || null, job || null, edu || null, id]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
        res.json(sanitizeUser(result.rows[0], req));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/*
// UPDATE USER PROFILE (Detailed / Onboarding)
router.put('/:id/profile', authenticateToken, async (req, res) => {
    const { id } = req.params;

    // Authorization check
    if (req.user.id.toString() !== id.toString() && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem.' });
    }

    try {
        const result = await db.query(
            `UPDATE users SET
                display_name = COALESCE($1, display_name), name = COALESCE($2, name),
                bio = COALESCE($3, bio), avatar_url = COALESCE($4, avatar_url), gender = COALESCE($5, gender),
                interests = COALESCE($6, interests), onboarding_completed = COALESCE($7, onboarding_completed),
                age = COALESCE($8::INTEGER, age), relationship = COALESCE($9, relationship), zodiac = COALESCE($10, zodiac),
                job = COALESCE($11, job), edu = COALESCE($12, edu), boy = COALESCE($13, boy), kilo = COALESCE($14, kilo)
             WHERE id = $15 RETURNING *`,
            [
                req.body.display_name || req.body.name || null,
                req.body.name || req.body.display_name || null,
                req.body.bio || null,
                req.body.avatar_url || null,
                req.body.gender || null,
                req.body.interests || null,
                req.body.onboarding_completed !== undefined ? req.body.onboarding_completed : null,
                (req.body.age && !isNaN(parseInt(req.body.age))) ? parseInt(req.body.age) : null,
                req.body.relationship || null,
                req.body.zodiac || null,
                req.body.job || null,
                req.body.edu || null,
                req.body.boy || null,
                req.body.kilo || null,
                id
            ]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        if (req.user.role === 'operator') {
            await db.query('UPDATE operators SET bio = COALESCE($1, bio) WHERE user_id = $2', [req.body.bio, id]);
        }
        res.json(sanitizeUser(result.rows[0], req));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
*/

// DELETE USER (Self or Admin) — purges chats, messages, interactions, and hides/removes user completely
router.delete('/:id', authenticateToken, async (req, res) => {
    const id = req.params.id === 'me' ? req.user.id : req.params.id;
    if (req.user.id.toString() !== id.toString() && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem.' });
    }
    try {
        await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP');
        await db.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(50) DEFAULT 'active'");
        await db.query('BEGIN');

        const existsRes = await db.query('SELECT id FROM users WHERE id = $1 LIMIT 1', [id]);
        if (existsRes.rowCount === 0) {
            await db.query('ROLLBACK');
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        // Helper: run optional table cleanup safely inside transaction without aborting on missing tables
        const safeDelete = async (sql, params) => {
            await db.query('SAVEPOINT sp_del_step');
            try {
                await db.query(sql, params);
                await db.query('RELEASE SAVEPOINT sp_del_step');
            } catch (_) {
                await db.query('ROLLBACK TO SAVEPOINT sp_del_step');
            }
        };

        // 1. Delete all chat-dependent records, messages, and chats completely
        await safeDelete(
            'DELETE FROM regular_customer_chats WHERE chat_id IN (SELECT id FROM chats WHERE user_id = $1 OR operator_id = $1)',
            [id]
        );
        await safeDelete(
            'DELETE FROM chat_streaks WHERE user_id::text = $1::text OR operator_id::text = $1::text',
            [id]
        );
        await safeDelete(
            'DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_id = $1 OR operator_id = $1) OR sender_id = $1',
            [id]
        );
        await safeDelete('DELETE FROM chats WHERE user_id = $1 OR operator_id = $1', [id]);

        // 2. Delete all user social/activity/session records
        await safeDelete('DELETE FROM favorites WHERE user_id = $1 OR target_user_id = $1', [id]);
        await safeDelete('DELETE FROM blocks WHERE blocker_id = $1 OR blocked_id = $1', [id]);
        await safeDelete('DELETE FROM likes WHERE user_id = $1 OR target_user_id = $1', [id]);
        await safeDelete('DELETE FROM swipes WHERE swiper_id = $1 OR swiped_id = $1', [id]);
        await safeDelete('DELETE FROM notifications WHERE user_id = $1', [id]);
        await safeDelete('DELETE FROM daily_login_streaks WHERE user_id::text = $1::text', [id]);
        await safeDelete('DELETE FROM stories WHERE user_id = $1', [id]);
        await safeDelete('DELETE FROM posts WHERE user_id = $1', [id]);
        await safeDelete('DELETE FROM comments WHERE user_id = $1', [id]);
        await safeDelete('DELETE FROM mines_game_sessions WHERE user_id::text = $1::text', [id]);
        await safeDelete('DELETE FROM retention_push_logs WHERE user_id::text = $1::text', [id]);

        // 3. Check if user has real completed payments (preserve revenue history if so; otherwise hard-delete user row)
        let hasPayments = false;
        await db.query('SAVEPOINT sp_pay_check');
        try {
            const payCheck = await db.query(
                "SELECT 1 FROM payments WHERE user_id::text = $1::text AND COALESCE(status, 'completed') IN ('completed', 'completed_vip') LIMIT 1",
                [id]
            );
            hasPayments = payCheck.rowCount > 0;
            await db.query('RELEASE SAVEPOINT sp_pay_check');
        } catch (_) {
            await db.query('ROLLBACK TO SAVEPOINT sp_pay_check');
        }

        let hardDeleted = false;
        if (!hasPayments) {
            await db.query('SAVEPOINT sp_hard_delete');
            try {
                await db.query('DELETE FROM payments WHERE user_id::text = $1::text', [id]);
                await db.query('DELETE FROM transactions WHERE user_id::text = $1::text', [id]);
                await db.query('DELETE FROM users WHERE id = $1', [id]);
                await db.query('RELEASE SAVEPOINT sp_hard_delete');
                hardDeleted = true;
            } catch (_) {
                await db.query('ROLLBACK TO SAVEPOINT sp_hard_delete');
            }
        }

        if (!hardDeleted) {
            // Anonymize & mark deleted (hidden across all admin lists, revenue totals preserved)
            await db.query(
                `UPDATE users
                 SET account_status = 'deleted',
                     username = LEFT('del_' || REPLACE(id::text, '-', '') || '_' || EXTRACT(EPOCH FROM NOW())::bigint, 50),
                     display_name = 'Silinmiş Hesap',
                     name = 'Silinmiş Hesap',
                     bio = NULL,
                     email = NULL,
                     phone = NULL,
                     avatar_url = NULL,
                     device_id = NULL,
                     push_token = NULL,
                     deleted_at = NOW()
                 WHERE id = $1`,
                [id]
            );
        }

        await db.query('COMMIT');
        res.json({ success: true, hardDeleted, message: 'Hesap ve tüm mesajlar kalıcı olarak silindi.' });
    } catch (err) {
        try { await db.query('ROLLBACK'); } catch (_) {}
        console.error('Delete User Error in userRoutes:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET USER CHATS
router.get('/:userId/chats', async (req, res) => {
    const { userId } = req.params;
    const limit = parseInt(req.query.limit) || 15;
    const offset = parseInt(req.query.offset) || 0;
    try {
        const userRes = await db.query('SELECT role, gender FROM users WHERE id = $1', [userId]);
        const requestingUser = userRes.rows[0];
        
        let isOperator = false;
        if (requestingUser) {
            isOperator = requestingUser.gender === 'kadin' || ['operator', 'staff', 'moderator', 'admin', 'super_admin'].includes(requestingUser.role);
        }

        try {
            await ensureChatStreakSchema();
        } catch (_) {}

        const { todayStr, yesterdayStr } = await getIstanbulDates().catch(() => {
            const now = new Date();
            return {
                todayStr: now.toISOString().slice(0, 10),
                yesterdayStr: new Date(now.getTime() - 86400000).toISOString().slice(0, 10),
            };
        });

        const query = `
            SELECT c.id, c.operator_id, c.user_id, c.last_message_at,
                COALESCE(
                    (SELECT 
                        CASE 
                            WHEN content_type = 'audio' THEN '🎤 Ses Mesajı'
                            WHEN content_type = 'image' THEN '📷 Fotoğraf'
                            WHEN content_type = 'locked_image' THEN '🔒 Kilitli Resim'
                            WHEN content_type = 'video' THEN '🎥 Video'
                            WHEN content_type = 'gift' THEN '🎁 Hediye'
                            WHEN content_type = 'location' THEN '📍 Konum'
                            ELSE content 
                        END
                     FROM messages WHERE chat_id = c.id ORDER BY created_at DESC LIMIT 1),
                    c.last_message,
                    'Sohbet Başladı 💬'
                ) as last_message,
                (SELECT content_type FROM messages WHERE chat_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message_type,
                (SELECT COUNT(*)::int FROM messages WHERE chat_id = c.id AND sender_id::text != $1::text AND is_read = false) as unread_count,
                COALESCE(u.display_name, u.username, 'Bilinmeyen Kullanıcı') as name,
                COALESCE(u.avatar_url, 'https://via.placeholder.com/150') as avatar_url,
                u.vip_level, u.is_verified, u.gender,
                u.id as partner_id, u.role as partner_role,
                (o.user_id IS NOT NULL) as is_operator,
                EXISTS (
                    SELECT 1 FROM messages m
                    WHERE m.chat_id = c.id
                      AND m.sender_id::text = $1::text
                      AND m.created_at >= NOW() - INTERVAL '12 hours'
                ) as has_active_user_chat,
                un.expires_at as nobility_expires_at, 
                nt.key as nobility_key, 
                nt.name as nobility_name, 
                nt.level as nobility_level, 
                nt.badge_url as nobility_badge_url, 
                nt.name_color as nobility_name_color,
                cs.current_streak AS streak_raw_count,
                cs.longest_streak AS streak_longest,
                cs.last_user_msg_date AS streak_last_user_msg_date,
                cs.last_operator_msg_date AS streak_last_operator_msg_date,
                cs.last_streak_date AS streak_last_streak_date
            FROM chats c
            LEFT JOIN users u ON u.id = CASE WHEN c.user_id::text = $1::text THEN c.operator_id ELSE c.user_id END
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            LEFT JOIN user_nobility un ON u.id = un.user_id AND un.is_active = TRUE AND un.expires_at > NOW()
            LEFT JOIN nobility_titles nt ON un.title_id = nt.id
            LEFT JOIN chat_streaks cs ON cs.chat_id = c.id::text
            WHERE c.user_id::text = $1::text OR c.operator_id::text = $1::text
            ORDER BY c.last_message_at DESC
            LIMIT $2 OFFSET $3
        `;

        const result = await db.query(query, [userId, limit, offset]);
        const enrichedRows = result.rows.map(row => {
            const streakInfo = formatChatStreak({
                current_streak: row.streak_raw_count ?? row.streak_count ?? 0,
                longest_streak: row.streak_longest ?? 0,
                last_user_msg_date: row.streak_last_user_msg_date,
                last_operator_msg_date: row.streak_last_operator_msg_date,
                last_streak_date: row.streak_last_streak_date,
            }, todayStr, yesterdayStr);

            const sanitized = sanitizeUser(row, req);
            return {
                ...sanitized,
                is_online: isProfileOnline({
                    id: row.partner_id,
                    role: row.partner_role,
                    gender: row.gender,
                    is_operator: row.is_operator,
                    has_active_user_chat: Boolean(row.has_active_user_chat),
                }),
                streak_count: streakInfo.streak,
                streak_longest: streakInfo.longestStreak,
                streak_completed_today: streakInfo.completedToday,
                streak_user_sent_today: streakInfo.userSentToday,
                streak_operator_sent_today: streakInfo.operatorSentToday,
                streak_at_risk: streakInfo.atRisk,
                streak_tier: streakInfo.tier,
                streak_badge_label: streakInfo.badgeLabel,
            };
        });
        res.json(enrichedRows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET TOTAL UNREAD COUNT
router.get('/:userId/unread-count', async (req, res) => {
    const { userId } = req.params;
    try {
        const userRes = await db.query('SELECT role, gender FROM users WHERE id = $1', [userId]);
        const requestingUser = userRes.rows[0];
        
        let isOperator = false;
        if (requestingUser) {
            isOperator = requestingUser.gender === 'kadin' || ['operator', 'staff', 'moderator', 'admin', 'super_admin'].includes(requestingUser.role);
        }

        const query = `
            SELECT COUNT(*)::int as total_unread FROM messages m
            JOIN chats c ON m.chat_id = c.id
            WHERE (c.operator_id::text = $1::text OR c.user_id::text = $1::text) 
            AND m.sender_id::text != $1::text 
            AND m.is_read = false
        `;
        const result = await db.query(query, [userId]);
        res.json({ count: result.rows[0].total_unread || 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// USER BALANCE (CURRENT USER) - must be BEFORE /:userId/balance to avoid route conflict
router.get('/balance', authenticateToken, async (req, res) => {
    try {
        const result = await db.query('SELECT balance, vip_level, vip_xp, is_vip FROM users WHERE id::text = $1::text', [req.user.id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
        res.json({
            balance: result.rows[0].balance || 0,
            vip_level: result.rows[0].vip_level || 0,
            vip_xp: result.rows[0].vip_xp || 0,
            is_vip: !!result.rows[0].is_vip
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// USER BALANCE BY ID
router.get('/:userId/balance', async (req, res) => {
    const { userId } = req.params;
    try {
        const result = await db.query('SELECT balance FROM users WHERE id::text = $1::text', [userId]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
        res.json({ balance: result.rows[0].balance || 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET USER PENDING PHOTOS (IN MODERATION)
router.get('/:userId/pending-photos', async (req, res) => {
    const { userId } = req.params;
    try {
        const result = await db.query(
            'SELECT * FROM pending_photos WHERE user_id::text = $1::text AND status = \'pending\' AND type = \'album\'',
            [userId]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REMOVE ALBUM PHOTO
router.post('/:userId/remove-photo', authenticateToken, async (req, res) => {
    const { userId } = req.params;
    const { url, isPending, photoId } = req.body;

    if (req.user.id.toString() !== userId.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem.' });
    }

    try {
        console.log(`[REMOVE_PHOTO] User: ${userId}, Pending: ${isPending}, PhotoId: ${photoId}, URL: ${url}`);
        
        if (isPending && photoId) {
            const result = await db.query('UPDATE pending_photos SET status = \'cancelled\' WHERE id = $1 RETURNING *', [photoId]);
            console.log(`[REMOVE_PHOTO] Pending photo update result: ${result.rowCount} rows`);
            if (result.rowCount === 0) {
                return res.status(404).json({ error: 'İncelemedeki fotoğraf bulunamadı.' });
            }
        } else {
            // Remove from array in users and operators
            const userRes = await db.query(
                'UPDATE users SET photos = array_remove(photos, $1) WHERE id::text = $2::text RETURNING photos',
                [url, userId]
            );
            console.log(`[REMOVE_PHOTO] Users table update result: ${userRes.rowCount} rows`);
            
            const opRes = await db.query(
                'UPDATE operators SET photos = array_remove(photos, $1) WHERE user_id::text = $2::text RETURNING photos',
                [url, userId]
            );
            console.log(`[REMOVE_PHOTO] Operators table update result: ${opRes.rowCount} rows`);

            // Return success even if 0 rows updated (idempotent)
            // This handles cases where photos might be stuck in state but missing from DB
            res.json({ success: true, warning: userRes.rowCount === 0 ? 'Photo not found in DB' : undefined });
        }
    } catch (err) {
        console.error('[REMOVE_PHOTO] Error:', err.message);
        try {
            const fs = require('fs');
            const logPath = require('path').join(__dirname, '../scratch/remove_photo_error.log');
            fs.appendFileSync(logPath, `${new Date().toISOString()} - Error: ${err.message}\nStack: ${err.stack}\nData: ${JSON.stringify({ userId, url, isPending, photoId })}\n\n`);
        } catch (e) {}
        res.status(500).json({ error: err.message });
    }
});


const { ensurePushThrottleColumns } = require('../utils/notificationUtils');

// UPDATE PUSH TOKEN & PERMISSION STATUS
router.post('/push-token', authenticateToken, async (req, res) => {
    const { pushToken, permissionStatus } = req.body || {};
    const cleanToken = typeof pushToken === 'string' && pushToken.trim() ? pushToken.trim() : null;
    const rawPerm = typeof permissionStatus === 'string' ? permissionStatus.trim().toLowerCase() : null;
    const normalizedPerm = ['granted', 'denied', 'undetermined', 'blocked'].includes(rawPerm)
        ? rawPerm
        : (cleanToken ? 'granted' : null);

    try {
        await ensurePushThrottleColumns();
        if (cleanToken) {
            await db.query(
                `UPDATE users
                 SET push_token = $1,
                     push_unregistered_at = NULL,
                     push_permission_status = COALESCE($2, 'granted'),
                     push_permission_updated_at = NOW()
                 WHERE id = $3`,
                [cleanToken, normalizedPerm, req.user.id]
            );
        } else if (normalizedPerm) {
            await db.query(
                `UPDATE users
                 SET push_unregistered_at = NULL,
                     push_permission_status = $1,
                     push_permission_updated_at = NOW()
                 WHERE id = $2`,
                [normalizedPerm, req.user.id]
            );
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET USER AGENCY
router.get('/:id/agency', authenticateToken, async (req, res) => {
    try {
        const result = await db.query(`
            SELECT a.name, a.id, a.status FROM users u
            JOIN agencies a ON u.agency_id = a.id WHERE u.id = $1
        `, [req.params.id]);
        if (result.rows.length === 0) return res.json({ name: null });
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// BLOCK USER
router.post('/block', authenticateToken, async (req, res) => {
    const { blockedId } = req.body;
    try {
        await db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)', [req.user.id, blockedId]);
        res.json({ success: true, message: 'Kullanıcı engellendi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REPORT USER
router.post('/report', authenticateToken, async (req, res) => {
    const { reportedId, reportedUserId, targetUserId, reason, details, description } = req.body;
    const targetId = targetUserId || reportedUserId || reportedId;
    const desc = details || description || '';

    if (!targetId || !reason) {
        return res.status(400).json({ error: 'Eksik bilgi (reportedId veya reason).' });
    }

    try {
        await db.query(
            `INSERT INTO reports (reporter_id, reported_id, reporter_user_id, target_user_id, reason, details, description, status) 
             VALUES ($1, $2, $1, $2, $3, $4, $4, 'pending')`,
            [req.user.id, targetId, reason, desc]
        );
        await db.query("UPDATE users SET account_status = 'under_review' WHERE id = $1", [targetId]).catch(() => {});
        res.json({ success: true, message: 'Kullanıcı raporlandı.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /me/notification-preferences - Persist notification switches for retention push filtering
router.put('/me/notification-preferences', authenticateToken, async (req, res) => {
    try {
        await ensureRetentionNotificationSchema();
        const raw = req.body && typeof req.body === 'object' ? req.body : {};
        const prefs = {
            all: raw.all !== false,
            messages: raw.messages !== false,
            voiceCalls: raw.voiceCalls !== false,
            matching: raw.matching !== false,
            reminders: raw.reminders !== false,
        };
        const result = await db.query(
            `UPDATE users
             SET notification_preferences = $1::jsonb,
                 updated_at = NOW()
             WHERE id::text = $2::text
             RETURNING notification_preferences`,
            [JSON.stringify(prefs), String(req.user.id)]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }
        res.json({ success: true, preferences: result.rows[0].notification_preferences || prefs });
    } catch (err) {
        console.error('[USER_NOTIFY_PREFS] Update error:', err.message);
        res.status(500).json({ error: 'Bildirim tercihleri kaydedilemedi.' });
    }
});

// PATCH /me - Update current user profile
router.patch('/me', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    const { displayName, bio, avatarUrl, gender, country } = req.body;

    // Security & Moderation Check
    const bioCheck = checkProfileText(bio);
    if (!bioCheck.safe) {
        return res.status(400).json({ error: bioCheck.reason });
    }
    const nameCheck = checkProfileText(displayName);
    if (!nameCheck.safe) {
        return res.status(400).json({ error: nameCheck.reason });
    }
    if (avatarUrl && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        const imgCheck = await checkPhotoSecurity(avatarUrl);
        if (!imgCheck.safe) {
            return res.status(400).json({ error: imgCheck.reason });
        }
    }
    
    try {
        const result = await db.query(
            `UPDATE users SET
                display_name = COALESCE($1, display_name),
                bio = COALESCE($2, bio),
                avatar_url = COALESCE($3, avatar_url),
                gender = COALESCE($4, gender),
                country = COALESCE($5, country),
                updated_at = NOW()
             WHERE id::text = $6::text RETURNING *`,
            [displayName || null, bio || null, avatarUrl || null, gender || null, country || null, userId]
        );
        
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }
        
        res.json(sanitizeUser(result.rows[0], req));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET / - List all users with pagination
router.get('/', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 50;
        const offset = parseInt(req.query.offset) || 0;
        const result = await db.query(
            'SELECT * FROM users ORDER BY created_at DESC LIMIT $1 OFFSET $2',
            [limit, offset]
        );
        res.json(result.rows.map(row => sanitizeUser(row, req)));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
