const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { sanitizeUser } = require('../utils/helpers');
const { getRtcProvider } = require('../utils/rtcProvider');
const { listTopBuyers, nudgeBuyer } = require('../services/topBuyersNudgeService');
const { isUserPremiumActive } = require('../utils/vipUtils');
const { getPendingReplyForUser } = require('../services/pendingChatReminderService');
const { getChatStreakForUser } = require('../services/chatStreakService');
const { getChatIntimacyForUser, getPartnerIntimacyForUser } = require('../services/chatIntimacyService');
const { isProfileOnline, getOnlineSocketUserIds } = require('../utils/presenceManager');
const { sendPushNotification } = require('../utils/notificationUtils');
const { ensureMessageAttributionColumns } = require('../utils/paymentAttribution');
const { onChatMessagePersisted } = require('../services/chatEngagementHooks');

let regularCustomersSchemaPromise = null;
async function ensureRegularCustomersSchema() {
    if (!regularCustomersSchemaPromise) {
        regularCustomersSchemaPromise = (async () => {
            const typeRes = await db.query(`
                SELECT
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'users'::regclass AND attname = 'id' AND NOT attisdropped) AS uid_type,
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'chats'::regclass AND attname = 'id' AND NOT attisdropped) AS cid_type
            `);
            const uidType = typeRes.rows[0]?.uid_type || 'UUID';
            const cidType = typeRes.rows[0]?.cid_type || 'UUID';

            await db.query(`
                CREATE TABLE IF NOT EXISTS regular_customer_chats (
                    id BIGSERIAL PRIMARY KEY,
                    chat_id ${cidType} NOT NULL UNIQUE REFERENCES chats(id) ON DELETE CASCADE,
                    user_id ${uidType} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    operator_id ${uidType} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    added_by ${uidType} REFERENCES users(id) ON DELETE SET NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    CONSTRAINT uq_regular_customer_pair UNIQUE (user_id, operator_id)
                )
            `);
            await db.query('CREATE INDEX IF NOT EXISTS idx_regular_customer_chats_created ON regular_customer_chats(created_at DESC)');
        })().catch((err) => {
            regularCustomersSchemaPromise = null;
            throw err;
        });
    }
    return regularCustomersSchemaPromise;
}

const DEFAULT_UNANSWERED_NUDGE_POOL = [
    'selam naberr',
    'konuşalım mı',
    'canım evim boş geleceksen beklerim',
    'nerelerdesin ya unuttun beni',
    'uyumadın di mi bi yazsana',
    'canım sıkıldı gel biraz konuşalım',
    'aklıma geldin napıyosun bakalım',
    'hala buralarda mısın merak ettim',
];

let unansweredNudgeSchemaPromise = null;
async function ensureUnansweredNudgeSchema() {
    if (!unansweredNudgeSchemaPromise) {
        unansweredNudgeSchemaPromise = (async () => {
            await db.query(`
                CREATE TABLE IF NOT EXISTS unanswered_nudge_settings (
                    id INTEGER PRIMARY KEY DEFAULT 1,
                    message_pool JSONB NOT NULL,
                    updated_at TIMESTAMP DEFAULT NOW()
                )
            `);
            await db.query(
                `INSERT INTO unanswered_nudge_settings (id, message_pool)
                 VALUES (1, $1::jsonb)
                 ON CONFLICT (id) DO NOTHING`,
                [JSON.stringify(DEFAULT_UNANSWERED_NUDGE_POOL)]
            );
        })().catch((err) => {
            unansweredNudgeSchemaPromise = null;
            throw err;
        });
    }
    return unansweredNudgeSchemaPromise;
}

function normalizeNudgePool(raw) {
    if (!Array.isArray(raw)) return [...DEFAULT_UNANSWERED_NUDGE_POOL];
    const cleaned = [];
    const seen = new Set();
    for (const item of raw) {
        const text = String(item || '').trim().slice(0, 400);
        if (!text) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cleaned.push(text);
        if (cleaned.length >= 50) break;
    }
    return cleaned.length > 0 ? cleaned : [...DEFAULT_UNANSWERED_NUDGE_POOL];
}

const ADMIN_UNREAD_COUNT_SQL = `
    CASE
        WHEN lm.sender_id = c.user_id THEN (
            SELECT COUNT(*)::int FROM messages um
            WHERE um.chat_id = c.id
              AND um.sender_id = c.user_id
              AND um.is_read = false
              AND um.created_at > COALESCE(
                  (SELECT MAX(om.created_at) FROM messages om WHERE om.chat_id = c.id AND om.sender_id != c.user_id),
                  '-infinity'::timestamptz
              )
        )
        ELSE 0
    END as unread_count
`;

const ADMIN_CHAT_SELECT = `
    SELECT c.*, 
        COALESCE(c.user_notes, c.notes, '') as user_notes,
        COALESCE(c.notes, c.user_notes, '') as notes,
        COALESCE(c.operator_notes, op.admin_notes, '') as operator_notes,
        COALESCE(u.display_name, u.username, 'Bilinmeyen Kullanıcı') as user_name,
        u.email as user_email,
        u.avatar_url as user_avatar,
        u.balance as user_balance,
        u.is_premium as user_is_premium_flag,
        u.premium_expire_date as user_premium_expire_date,
        u.vip_expire_date as user_vip_expire_date,
        u.role as user_role,
        COALESCE(u.ai_messages_count, 0) as user_ai_messages_count,
        COALESCE(u.ai_hook_sent, false) as user_ai_hook_sent,
        EXISTS (
            SELECT 1 FROM payments p
            WHERE p.user_id::text = u.id::text
              AND COALESCE(p.status, 'completed') = 'completed'
        ) as user_has_real_payment,
        u.vip_level, u.age, u.gender, u.job,
        u.interests as user_interests,
        u.bio as user_bio,
        u.city as user_city,
        COALESCE(op.display_name, op.username, 'Bilinmeyen Operatör') as operator_name,
        COALESCE(NULLIF(TRIM(op.avatar_url), ''), NULLIF(TRIM(to_jsonb(oper.photos)->>0), '')) as operator_avatar,
        op.city as operator_city,
        op.age as operator_age,
        op.gender as operator_gender,
        op.job as operator_job,
        op.bio as operator_bio,
        op.interests as operator_interests,
        op.managed_by as managed_by_id,
        lm.content as last_message,
        lm.content_type as last_message_type,
        lm.sender_id as last_message_sender_id,
        lm.created_at as last_message_time,
        ${ADMIN_UNREAD_COUNT_SQL},
        EXISTS (SELECT 1 FROM regular_customer_chats rc WHERE rc.chat_id = c.id) as is_regular_customer
    FROM chats c
    LEFT JOIN users u ON c.user_id = u.id
    LEFT JOIN users op ON c.operator_id = op.id
    LEFT JOIN operators oper ON oper.user_id::text = op.id::text
    LEFT JOIN LATERAL (
        SELECT content, content_type, sender_id, created_at
        FROM messages
        WHERE chat_id = c.id
        ORDER BY created_at DESC
        LIMIT 1
    ) lm ON true
`;

function sanitizeAdminChatRow(row, req) {
    const userPart = sanitizeUser({ avatar_url: row.user_avatar }, req);
    const opPart = sanitizeUser({ avatar_url: row.operator_avatar }, req);
    return {
        ...row,
        user_is_premium: isUserPremiumActive({
            role: row.user_role,
            is_premium: row.user_is_premium_flag,
            premium_expire_date: row.user_premium_expire_date,
            vip_expire_date: row.user_vip_expire_date,
        }),
        user_avatar: userPart?.avatar_url || row.user_avatar,
        operator_avatar: opPart?.avatar_url || row.operator_avatar,
    };
}

// TOP BUYERS LIST (Admin, Super Admin & Moderator only)
router.get('/top-buyers', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const data = await listTopBuyers({
            filter: req.query.filter || 'all',
            sort: req.query.sort || 'spent',
            search: req.query.search || '',
            limit: req.query.limit || 50,
            offset: req.query.offset || 0,
            includeOperators: req.query.includeOperators !== '0',
        }, req);
        res.json(data);
    } catch (err) {
        console.error('GET /api/chats/top-buyers ERROR:', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

// NUDGE TOP BUYER (Admin, Super Admin & Moderator only)
router.post('/top-buyers/:userId/nudge', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const result = await nudgeBuyer({
            userId: req.params.userId,
            operatorId: req.body.operatorId,
            message: req.body.message,
            bonusCoins: req.body.bonusCoins,
            pushTitle: req.body.pushTitle,
            sendMessage: req.body.sendMessage !== false,
            sendPush: req.body.sendPush !== false,
            adminId: req.user.id,
            io: req.app.get('io'),
            req,
        });
        res.json(result);
    } catch (err) {
        console.error('POST /api/chats/top-buyers/:userId/nudge ERROR:', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

// GET SINGLE CHAT (Admin)
router.get('/admin/by-id/:chatId', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        await ensureRegularCustomersSchema();
        const result = await db.query(
            `${ADMIN_CHAT_SELECT} WHERE c.id::text = $1::text LIMIT 1`,
            [String(req.params.chatId)]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Sohbet bulunamadı.' });
        }
        res.json(sanitizeAdminChatRow(result.rows[0], req));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REGULAR CUSTOMERS LIST (Admin / Moderator / Operator / Staff)
router.get('/admin/regulars', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        await ensureRegularCustomersSchema();
        const result = await db.query(`
            SELECT rc.created_at AS regular_added_at, c.*,
                COALESCE(c.user_notes, c.notes, '') as user_notes,
                COALESCE(c.notes, c.user_notes, '') as notes,
                COALESCE(c.operator_notes, op.admin_notes, '') as operator_notes,
                COALESCE(u.display_name, u.username, 'Bilinmeyen Kullanıcı') as user_name,
                u.email as user_email,
                u.avatar_url as user_avatar,
                u.balance as user_balance,
                u.is_premium as user_is_premium_flag,
                u.premium_expire_date as user_premium_expire_date,
                u.vip_expire_date as user_vip_expire_date,
                u.role as user_role,
                COALESCE(u.ai_messages_count, 0) as user_ai_messages_count,
                COALESCE(u.ai_hook_sent, false) as user_ai_hook_sent,
                EXISTS (
                    SELECT 1 FROM payments p
                    WHERE p.user_id::text = u.id::text
                      AND COALESCE(p.status, 'completed') = 'completed'
                ) as user_has_real_payment,
                u.vip_level, u.age, u.gender, u.job,
                u.interests as user_interests,
                u.bio as user_bio,
                u.city as user_city,
                COALESCE(op.display_name, op.username, 'Bilinmeyen Operatör') as operator_name,
                op.avatar_url as operator_avatar,
                op.city as operator_city,
                op.age as operator_age,
                op.gender as operator_gender,
                op.job as operator_job,
                op.bio as operator_bio,
                op.interests as operator_interests,
                op.managed_by as managed_by_id,
                lm.content as last_message,
                lm.content_type as last_message_type,
                lm.sender_id as last_message_sender_id,
                lm.created_at as last_message_time,
                ${ADMIN_UNREAD_COUNT_SQL},
                TRUE as is_regular_customer
            FROM regular_customer_chats rc
            JOIN chats c ON c.id = rc.chat_id
            JOIN users u ON c.user_id = u.id AND COALESCE(u.account_status, 'active') <> 'deleted'
            LEFT JOIN users op ON c.operator_id = op.id
            LEFT JOIN LATERAL (
                SELECT content, content_type, sender_id, created_at
                FROM messages
                WHERE chat_id = c.id
                ORDER BY created_at DESC
                LIMIT 1
            ) lm ON true
            ORDER BY COALESCE(lm.created_at, c.last_message_at, rc.created_at) DESC NULLS LAST
        `);
        res.json(result.rows.map((row) => sanitizeAdminChatRow(row, req)));
    } catch (err) {
        console.error('GET /api/chats/admin/regulars ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET UNANSWERED CHATS (Last message sent by customer - includes seen/read messages awaiting reply)
router.get('/admin/unanswered', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    const limit = Math.min(300, Math.max(1, parseInt(req.query.limit, 10) || 200));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    try {
        await ensureRegularCustomersSchema();
        const result = await db.query(
            `WITH unanswered_targets AS (
                SELECT c.id,
                       lm.content AS last_message,
                       lm.content_type AS last_message_type,
                       lm.sender_id AS sender_id,
                       lm.sender_id AS last_message_sender_id,
                       lm.created_at AS last_message_time
                FROM chats c
                JOIN users cu ON cu.id = c.user_id AND COALESCE(cu.account_status, 'active') <> 'deleted'
                JOIN LATERAL (
                    SELECT m.content, m.content_type, m.sender_id, m.created_at
                    FROM messages m
                    WHERE m.chat_id = c.id
                    ORDER BY m.created_at DESC, m.id DESC
                    LIMIT 1
                ) lm ON true
                WHERE lm.sender_id::text = c.user_id::text
                ORDER BY COALESCE(lm.created_at, c.last_message_at) DESC NULLS LAST
                LIMIT $1 OFFSET $2
            )
            SELECT c.*,
                COALESCE(c.user_notes, c.notes, '') as user_notes,
                COALESCE(c.notes, c.user_notes, '') as notes,
                COALESCE(c.operator_notes, op.admin_notes, '') as operator_notes,
                COALESCE(u.display_name, u.username, 'Bilinmeyen Kullanıcı') as user_name,
                u.email as user_email,
                u.avatar_url as user_avatar,
                u.balance as user_balance,
                u.is_premium as user_is_premium_flag,
                u.premium_expire_date as user_premium_expire_date,
                u.vip_expire_date as user_vip_expire_date,
                u.role as user_role,
                COALESCE(u.ai_messages_count, 0) as user_ai_messages_count,
                COALESCE(u.ai_hook_sent, false) as user_ai_hook_sent,
                EXISTS (
                    SELECT 1 FROM payments p
                    WHERE p.user_id::text = u.id::text
                      AND COALESCE(p.status, 'completed') = 'completed'
                ) as user_has_real_payment,
                u.vip_level, u.age, u.gender, u.job,
                u.interests as user_interests,
                u.bio as user_bio,
                u.city as user_city,
                COALESCE(op.display_name, op.username, 'Bilinmeyen Operatör') as operator_name,
                COALESCE(NULLIF(TRIM(op.avatar_url), ''), NULLIF(TRIM(to_jsonb(oper.photos)->>0), '')) as operator_avatar,
                op.city as operator_city,
                op.age as operator_age,
                op.gender as operator_gender,
                op.job as operator_job,
                op.bio as operator_bio,
                op.interests as operator_interests,
                op.managed_by as managed_by_id,
                lm.last_message,
                lm.last_message_type,
                lm.last_message_sender_id,
                lm.last_message_time,
                ${ADMIN_UNREAD_COUNT_SQL},
                EXISTS (SELECT 1 FROM regular_customer_chats rc WHERE rc.chat_id = c.id) as is_regular_customer
            FROM unanswered_targets lm
            JOIN chats c ON c.id = lm.id
            LEFT JOIN users u ON c.user_id = u.id
            LEFT JOIN users op ON c.operator_id = op.id
            LEFT JOIN operators oper ON oper.user_id::text = op.id::text
            ORDER BY COALESCE(lm.last_message_time, c.last_message_at) DESC NULLS LAST`,
            [limit, offset]
        );
        res.json(result.rows.map((row) => sanitizeAdminChatRow(row, req)));
    } catch (err) {
        console.error('GET /api/chats/admin/unanswered ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ADMIN-ONLY: GET UNANSWERED NUDGE MESSAGE POOL
router.get('/admin/unanswered/nudge-pool', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await ensureUnansweredNudgeSchema();
        const r = await db.query('SELECT message_pool, updated_at FROM unanswered_nudge_settings WHERE id = 1');
        const pool = normalizeNudgePool(r.rows[0]?.message_pool);
        res.json({ pool, updated_at: r.rows[0]?.updated_at || null });
    } catch (err) {
        console.error('GET /api/chats/admin/unanswered/nudge-pool ERROR:', err.message);
        res.status(500).json({ error: 'Mesaj havuzu yüklenemedi.' });
    }
});

// ADMIN-ONLY: UPDATE UNANSWERED NUDGE MESSAGE POOL
router.put('/admin/unanswered/nudge-pool', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await ensureUnansweredNudgeSchema();
        const rawPool = Array.isArray(req.body?.pool) ? req.body.pool : [];
        const cleaned = [];
        const seen = new Set();
        for (const item of rawPool) {
            const text = String(item || '').trim().slice(0, 400);
            if (!text) continue;
            const key = text.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            cleaned.push(text);
            if (cleaned.length >= 50) break;
        }
        if (cleaned.length === 0) {
            return res.status(400).json({ error: 'Havuzda en az 1 mesaj bulunmalıdır.' });
        }
        await db.query(
            `INSERT INTO unanswered_nudge_settings (id, message_pool, updated_at)
             VALUES (1, $1::jsonb, NOW())
             ON CONFLICT (id) DO UPDATE SET message_pool = EXCLUDED.message_pool, updated_at = NOW()`,
            [JSON.stringify(cleaned)]
        );
        res.json({ success: true, pool: cleaned });
    } catch (err) {
        console.error('PUT /api/chats/admin/unanswered/nudge-pool ERROR:', err.message);
        res.status(500).json({ error: 'Mesaj havuzu kaydedilemedi.' });
    }
});

// ADMIN-ONLY: SEND NUDGE MESSAGE TO ALL UNANSWERED CHATS
router.post('/admin/unanswered/nudge', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await ensureUnansweredNudgeSchema();
        await ensureMessageAttributionColumns();

        const mode = req.body?.mode === 'single' ? 'single' : 'random';
        const singleText = String(req.body?.messageText || '').trim().slice(0, 400);
        const minWaitMinutes = Math.max(0, Math.min(10080, parseInt(req.body?.minWaitMinutes ?? 0, 10) || 0));
        const limit = Math.min(300, Math.max(1, parseInt(req.body?.limit ?? 300, 10) || 300));

        const poolRes = await db.query('SELECT message_pool FROM unanswered_nudge_settings WHERE id = 1');
        const pool = normalizeNudgePool(poolRes.rows[0]?.message_pool);

        if (mode === 'single' && !singleText) {
            return res.status(400).json({ error: 'Lütfen havuzdan bir mesaj seçin veya yazın.' });
        }

        const targetsRes = await db.query(
            `SELECT c.id AS chat_id,
                    c.user_id,
                    c.operator_id,
                    lm.content AS last_message,
                    COALESCE(op.display_name, op.name, op.username, 'Operatör') AS op_name,
                    op.username AS op_username,
                    op.avatar_url AS op_avatar
             FROM chats c
             JOIN LATERAL (
                 SELECT m.content, m.sender_id, m.created_at
                 FROM messages m
                 WHERE m.chat_id = c.id
                 ORDER BY m.created_at DESC, m.id DESC
                 LIMIT 1
             ) lm ON true
             JOIN users u ON u.id::text = c.user_id::text
             JOIN users op ON op.id::text = c.operator_id::text
             WHERE lm.sender_id::text = c.user_id::text
               AND COALESCE(u.account_status, 'active') = 'active'
               AND ($1::int <= 0 OR lm.created_at <= NOW() - ($1::int * INTERVAL '1 minute'))
             ORDER BY COALESCE(lm.created_at, c.last_message_at) DESC NULLS LAST
             LIMIT $2`,
            [minWaitMinutes, limit]
        );

        const targets = targetsRes.rows || [];
        if (targets.length === 0) {
            return res.json({ success: true, sentCount: 0, totalMatched: 0, message: 'Kriterlere uyan cevapsız sohbet bulunamadı.' });
        }

        const io = req.app.get('io');
        const onlineSet = new Set(getOnlineSocketUserIds().map((id) => String(id)));
        const staffIdStr = String(req.user.id);
        let sentCount = 0;

        for (const t of targets) {
            let chosenText = singleText;
            if (mode !== 'single') {
                const candidates = pool.length > 1
                    ? pool.filter((p) => p.toLowerCase() !== String(t.last_message || '').trim().toLowerCase())
                    : pool;
                const pickFrom = candidates.length > 0 ? candidates : pool;
                chosenText = pickFrom[Math.floor(Math.random() * pickFrom.length)];
            }

            const msgRes = await db.query(
                `INSERT INTO messages (chat_id, sender_id, content, content_type, sent_by_staff_id, sender_source, is_read, created_at)
                 VALUES ($1, $2, $3, 'text', $4, 'admin_nudge', false, NOW())
                 RETURNING *`,
                [t.chat_id, t.operator_id, chosenText, staffIdStr]
            );
            const savedMsg = msgRes.rows[0];

            await db.query(
                'UPDATE messages SET is_read = true WHERE chat_id = $1 AND sender_id = $2 AND is_read = false',
                [t.chat_id, t.user_id]
            );
            await db.query(
                'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
                [chosenText, t.chat_id]
            );

            const opAvatarSanitized = sanitizeUser({ avatar_url: t.op_avatar }, req)?.avatar_url || t.op_avatar;
            const chatIdStr = String(t.chat_id);
            const userIdStr = String(t.user_id);
            const opIdStr = String(t.operator_id);

            const msgToEmit = {
                ...savedMsg,
                chat_id: chatIdStr,
                type: 'text',
                sender_id: opIdStr,
                sender_name: t.op_name,
                sender_username: t.op_username,
                sender_avatar: opAvatarSanitized,
                created_at: savedMsg.created_at || new Date().toISOString(),
            };

            if (io) {
                io.to(chatIdStr).emit('receive_message', msgToEmit);
                io.to(userIdStr).emit('new_message', msgToEmit);
                io.to(userIdStr).emit('chat_updated', {
                    chatId: chatIdStr,
                    last_message: chosenText,
                    last_message_at: new Date(),
                });
                io.emit('admin_notification', msgToEmit);
            }

            onChatMessagePersisted({
                chatId: t.chat_id,
                senderId: t.operator_id,
                contentType: 'text',
                contentLength: chosenText.length,
                io,
            }).catch(() => {});

            if (!onlineSet.has(userIdStr)) {
                sendPushNotification(t.user_id, {
                    title: t.op_name,
                    body: chosenText,
                    data: {
                        chatId: chatIdStr,
                        senderId: opIdStr,
                        senderName: t.op_name,
                        senderAvatar: opAvatarSanitized,
                        type: 'message',
                    },
                }).catch(() => {});
            }

            sentCount += 1;
        }

        res.json({
            success: true,
            sentCount,
            totalMatched: targets.length,
            message: `${sentCount} cevapsız sohbete dürtme mesajı gönderildi.`,
        });
    } catch (err) {
        console.error('POST /api/chats/admin/unanswered/nudge ERROR:', err.message);
        res.status(500).json({ error: err.message || 'Dürtme mesajları gönderilemedi.' });
    }
});

// ADD CHAT (USER + OPERATOR PAIR) TO REGULAR CUSTOMERS
router.post('/admin/:chatId/regular', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        await ensureRegularCustomersSchema();
        const chatRes = await db.query('SELECT id, user_id, operator_id FROM chats WHERE id::text = $1::text LIMIT 1', [String(req.params.chatId)]);
        if (chatRes.rows.length === 0) {
            return res.status(404).json({ error: 'Sohbet bulunamadı.' });
        }
        const { id: chatId, user_id: userId, operator_id: operatorId } = chatRes.rows[0];

        await db.query(
            `INSERT INTO regular_customer_chats (chat_id, user_id, operator_id, added_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (chat_id) DO NOTHING`,
            [chatId, userId, operatorId, req.user.id]
        );

        const fullRes = await db.query(`${ADMIN_CHAT_SELECT} WHERE c.id = $1 LIMIT 1`, [chatId]);
        const chat = fullRes.rows[0] ? sanitizeAdminChatRow(fullRes.rows[0], req) : null;

        const io = req.app.get('io');
        if (io) io.emit('regular_customers_updated', { chatId: String(chatId), action: 'added' });

        res.json({ success: true, chat });
    } catch (err) {
        console.error('POST /api/chats/admin/:chatId/regular ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// REMOVE CHAT FROM REGULAR CUSTOMERS
router.delete('/admin/:chatId/regular', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        await ensureRegularCustomersSchema();
        const chatIdStr = String(req.params.chatId);
        await db.query('DELETE FROM regular_customer_chats WHERE chat_id::text = $1::text', [chatIdStr]);

        const io = req.app.get('io');
        if (io) io.emit('regular_customers_updated', { chatId: chatIdStr, action: 'removed' });

        res.json({ success: true });
    } catch (err) {
        console.error('DELETE /api/chats/admin/:chatId/regular ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// LIST ACTIVE OPERATORS FOR ADMIN COMPOSE (Admin, Super Admin & Moderator only)
router.get('/admin/compose/operators', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        const params = [];
        let searchSql = '';
        if (q) {
            params.push(`%${q}%`);
            searchSql = `AND (
                u.display_name ILIKE $1
                OR u.username ILIKE $1
                OR u.city ILIKE $1
                OR u.id::text ILIKE $1
            )`;
        }

        const result = await db.query(`
            SELECT
                u.id,
                COALESCE(u.display_name, u.name, u.username, 'Operatör') AS display_name,
                u.username,
                u.avatar_url,
                u.gender,
                u.city,
                u.age,
                COALESCE(o.is_online, false) AS op_is_online,
                (o.user_id IS NOT NULL) AS is_operator
            FROM users u
            LEFT JOIN operators o ON o.user_id::text = u.id::text
            WHERE u.role = 'operator'
              AND COALESCE(u.account_status, 'active') = 'active'
              ${searchSql}
            ORDER BY o.is_online DESC NULLS LAST, u.display_name ASC NULLS LAST, u.id DESC
            LIMIT 100
        `, params);

        const rows = result.rows.map((row) => {
            const sanitized = sanitizeUser({ avatar_url: row.avatar_url }, req);
            return {
                ...row,
                avatar_url: sanitized?.avatar_url || row.avatar_url,
                is_online: isProfileOnline({
                    id: row.id,
                    role: 'operator',
                    gender: row.gender,
                    is_operator: true,
                    is_online: row.op_is_online,
                }),
            };
        });
        res.json({ operators: rows });
    } catch (err) {
        console.error('GET /api/chats/admin/compose/operators ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// SEARCH / FILTER TARGET CUSTOMERS FOR ADMIN COMPOSE (Admin, Super Admin & Moderator only)
router.get('/admin/compose/users', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        const filter = String(req.query.filter || 'all').trim();
        const onlineIds = getOnlineSocketUserIds().map(String);
        const onlineSet = new Set(onlineIds);

        const params = [];
        const conditions = [
            `COALESCE(NULLIF(LOWER(BTRIM(u.role)), ''), 'user') IN ('user', 'customer')`,
            `COALESCE(u.account_status, 'active') = 'active'`,
        ];

        if (q) {
            params.push(`%${q}%`);
            const idx = params.length;
            conditions.push(`(
                u.display_name ILIKE $${idx}
                OR u.name ILIKE $${idx}
                OR u.username ILIKE $${idx}
                OR u.email ILIKE $${idx}
                OR u.city ILIKE $${idx}
                OR u.id::text ILIKE $${idx}
            )`);
        }

        if (filter === 'online') {
            if (onlineIds.length === 0) {
                return res.json({ users: [] });
            }
            params.push(onlineIds);
            conditions.push(`u.id::text = ANY($${params.length}::text[])`);
        } else if (filter === 'has_coins') {
            conditions.push(`COALESCE(u.balance, 0) > 0`);
        } else if (filter === 'non_payer') {
            conditions.push(`NOT EXISTS (
                SELECT 1 FROM payments p
                WHERE p.user_id::text = u.id::text
                  AND COALESCE(NULLIF(LOWER(BTRIM(p.status)), ''), 'completed') IN ('completed', 'completed_vip', 'success', 'paid')
            )`);
        }

        const result = await db.query(`
            SELECT
                u.id,
                COALESCE(u.display_name, u.name, u.username, 'Kullanıcı') AS display_name,
                u.username,
                u.email,
                u.city,
                u.gender,
                u.avatar_url,
                COALESCE(u.balance, 0)::int AS balance,
                COALESCE(u.vip_level, 0)::int AS vip_level,
                u.last_login_at,
                u.created_at,
                EXISTS (
                    SELECT 1 FROM payments p
                    WHERE p.user_id::text = u.id::text
                      AND COALESCE(NULLIF(LOWER(BTRIM(p.status)), ''), 'completed') IN ('completed', 'completed_vip', 'success', 'paid')
                ) AS has_real_payment
            FROM users u
            WHERE ${conditions.join(' AND ')}
            ORDER BY u.last_login_at DESC NULLS LAST, u.created_at DESC
            LIMIT 50
        `, params);

        const users = result.rows.map((row) => {
            const sanitized = sanitizeUser({ avatar_url: row.avatar_url }, req);
            return {
                ...row,
                avatar_url: sanitized?.avatar_url || row.avatar_url,
                is_online: onlineSet.has(String(row.id)),
            };
        });

        users.sort((a, b) => Number(b.is_online) - Number(a.is_online));
        res.json({ users });
    } catch (err) {
        console.error('GET /api/chats/admin/compose/users ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// SEND MESSAGE FROM SELECTED OPERATOR PROFILE TO SELECTED USER (Admin, Super Admin & Moderator only)
router.post('/admin/compose/send', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        await ensureRegularCustomersSchema();
        await ensureMessageAttributionColumns();

        const { operatorId, userId, content } = req.body || {};
        const messageText = String(content || '').trim();
        if (!operatorId || !userId || !messageText) {
            return res.status(400).json({ error: 'Operatör, hedef kullanıcı ve mesaj içeriği zorunludur.' });
        }

        const [opRes, userRes] = await Promise.all([
            db.query(
                `SELECT id, username, COALESCE(display_name, name, username, 'Operatör') AS display_name, avatar_url, role
                 FROM users WHERE id::text = $1::text AND role = 'operator' LIMIT 1`,
                [String(operatorId)]
            ),
            db.query(
                `SELECT id, username, COALESCE(display_name, name, username, 'Kullanıcı') AS display_name, account_status
                 FROM users WHERE id::text = $1::text LIMIT 1`,
                [String(userId)]
            ),
        ]);

        if (opRes.rows.length === 0) {
            return res.status(404).json({ error: 'Seçilen operatör profili bulunamadı.' });
        }
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: 'Seçilen hedef kullanıcı bulunamadı.' });
        }

        const op = opRes.rows[0];
        const targetUser = userRes.rows[0];

        // Reuse existing chat between this user + operator pair if present, else create a new one
        let chatId;
        const existingChatRes = await db.query(
            `SELECT id FROM chats
             WHERE (user_id::text = $1::text AND operator_id::text = $2::text)
                OR (user_id::text = $2::text AND operator_id::text = $1::text)
             LIMIT 1`,
            [String(targetUser.id), String(op.id)]
        );
        if (existingChatRes.rows.length > 0) {
            chatId = existingChatRes.rows[0].id;
        } else {
            const createdChat = await db.query(
                'INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING id',
                [targetUser.id, op.id]
            );
            chatId = createdChat.rows[0].id;
        }

        const msgRes = await db.query(
            `INSERT INTO messages (chat_id, sender_id, content, content_type, sent_by_staff_id, sender_source, is_read, created_at)
             VALUES ($1, $2, $3, 'text', $4, 'staff', false, NOW())
             RETURNING *`,
            [chatId, op.id, messageText, String(req.user.id)]
        );
        const savedMsg = msgRes.rows[0];

        await db.query(
            'UPDATE messages SET is_read = true WHERE chat_id = $1 AND sender_id = $2 AND is_read = false',
            [chatId, targetUser.id]
        );
        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [messageText, chatId]
        );

        const fullChatRes = await db.query(`${ADMIN_CHAT_SELECT} WHERE c.id = $1 LIMIT 1`, [chatId]);
        const fullChat = fullChatRes.rows[0] ? sanitizeAdminChatRow(fullChatRes.rows[0], req) : null;

        const io = req.app.get('io');
        const opAvatarSanitized = sanitizeUser({ avatar_url: op.avatar_url }, req)?.avatar_url || op.avatar_url;
        const chatIdStr = String(chatId);
        const userIdStr = String(targetUser.id);
        const opIdStr = String(op.id);

        const msgToEmit = {
            ...savedMsg,
            chat_id: chatIdStr,
            type: 'text',
            sender_id: opIdStr,
            sender_name: op.display_name,
            sender_username: op.username,
            sender_avatar: opAvatarSanitized,
            created_at: savedMsg.created_at || new Date().toISOString(),
        };

        if (io) {
            io.to(chatIdStr).emit('receive_message', msgToEmit);
            io.to(userIdStr).emit('new_message', msgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: messageText,
                last_message_at: new Date(),
            });
            io.emit('admin_notification', msgToEmit);
        }

        onChatMessagePersisted({
            chatId,
            senderId: op.id,
            contentType: 'text',
            contentLength: messageText.length,
            io,
        }).catch(() => {});

        const isOnline = getOnlineSocketUserIds().includes(userIdStr);
        if (!isOnline) {
            await sendPushNotification(targetUser.id, {
                title: op.display_name,
                body: messageText,
                data: {
                    chatId: chatIdStr,
                    senderId: opIdStr,
                    senderName: op.display_name,
                    senderAvatar: opAvatarSanitized,
                    type: 'message',
                },
            }).catch(() => {});
        }

        res.json({
            success: true,
            chat: fullChat,
            message: msgToEmit,
        });
    } catch (err) {
        console.error('POST /api/chats/admin/compose/send ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET ALL CHATS (Admin)
router.get('/admin', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const search = String(req.query.search || '').trim();

    try {
        await ensureRegularCustomersSchema();
        let query = ADMIN_CHAT_SELECT;
        const params = [];
        // Keep newest messages strictly at the top across all active (non-deleted) user chats
        query += ` WHERE u.id IS NOT NULL AND COALESCE(u.account_status, 'active') <> 'deleted' AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id) `;
        if (search) {
            params.push(`%${search}%`);
            const idx = params.length;
            query += ` AND (
                COALESCE(u.display_name, '') ILIKE $${idx}
                OR COALESCE(u.username, '') ILIKE $${idx}
                OR COALESCE(u.email, '') ILIKE $${idx}
                OR COALESCE(op.display_name, '') ILIKE $${idx}
                OR COALESCE(op.username, '') ILIKE $${idx}
            ) `;
        }
        query += ` ORDER BY COALESCE(lm.created_at, c.last_message_at) DESC NULLS LAST
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        params.push(limit, offset);

        const result = await db.query(query, params);
        res.json(result.rows.map((row) => sanitizeAdminChatRow(row, req)));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET PENDING UNANSWERED CHAT REMINDER FOR CURRENT USER
router.get('/pending-reply', authenticateToken, async (req, res) => {
    try {
        const pending = await getPendingReplyForUser(req.user.id, req);
        res.json({ pending });
    } catch (err) {
        console.error('Pending reply fetch error:', err.message);
        res.status(500).json({ error: 'Hatırlatma bilgisi alınamadı.' });
    }
});

// GET USER CHATS (Mobile App / General Client)
router.get('/', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit) || 20;
    const offset = parseInt(req.query.offset) || 0;
    try {
        const query = `
            SELECT c.id, c.operator_id, c.user_id, c.last_message_at,
                COALESCE(
                    (SELECT 
                        CASE 
                            WHEN content_type = 'audio' THEN '🎤 Ses Mesajı'
                            WHEN content_type = 'image' THEN '📷 Fotoğraf'
                            WHEN content_type = 'locked_image' THEN '🔒 Kilitli Resim'
                            WHEN content_type = 'video' THEN '🎥 Video'
                            WHEN content_type = 'locked_video' THEN '🔒 Kilitli Video'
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
                ) as has_active_user_chat
            FROM chats c
            JOIN users u ON (CASE WHEN c.user_id::text = $1::text THEN c.operator_id = u.id ELSE c.user_id = u.id END)
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            WHERE c.user_id::text = $1::text OR c.operator_id::text = $1::text
            ORDER BY c.last_message_at DESC NULLS LAST
            LIMIT $2 OFFSET $3
        `;
        const result = await db.query(query, [userId, limit, offset]);
        const rows = result.rows.map(row => ({
            ...row,
            is_online: isProfileOnline({
                id: row.partner_id,
                role: row.partner_role,
                gender: row.gender,
                is_operator: row.is_operator,
                has_active_user_chat: Boolean(row.has_active_user_chat),
            }),
        }));
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE OR GET CHAT
router.post('/', async (req, res) => {
    const { userId, operatorId } = req.body;
    try {
        const existing = await db.query('SELECT * FROM chats WHERE user_id = $1 AND operator_id = $2', [userId, operatorId]);
        if (existing.rows.length > 0) return res.json(existing.rows[0]);
        const newChat = await db.query('INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING *', [userId, operatorId]);
        res.json(newChat.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// MARK AS READ
router.put('/:chatId/read', async (req, res) => {
    const { chatId } = req.params;
    const { userId } = req.body || {};
    try {
        if (userId !== undefined && userId !== null && String(userId).trim() !== '') {
            await db.query('UPDATE messages SET is_read = true WHERE chat_id = $1 AND sender_id != $2 AND is_read = false', [chatId, userId]);
        } else {
            // Fallback when operator_id is null on legacy chats: mark incoming customer messages as read
            await db.query(
                `UPDATE messages m SET is_read = true
                 FROM chats c
                 WHERE m.chat_id = c.id AND m.chat_id = $1 AND m.sender_id = c.user_id AND m.is_read = false`,
                [chatId]
            );
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/chats/:chatId/rtc-token - Generate Agora RTC token for 1-to-1 voice calling
router.post('/:chatId/rtc-token', authenticateToken, async (req, res) => {
    const { chatId } = req.params;
    const userId = req.user.id;
    const { callId } = req.body;

    try {
        // Verify user belongs to this chat
        const chatRes = await db.query('SELECT user_id, operator_id FROM chats WHERE id = $1', [chatId]);
        if (chatRes.rows.length === 0) {
            return res.status(404).json({ error: 'Sohbet bulunamadı.' });
        }

        const chat = chatRes.rows[0];
        if (chat.user_id.toString() !== userId.toString() && chat.operator_id.toString() !== userId.toString()) {
            return res.status(403).json({ error: 'Bu sohbete erişim izniniz yok.' });
        }

        // Generate Token using factory provider
        // Channel name: call_callId or call_chatId
        const roomId = callId ? `call_${callId}` : `call_${chatId}`;
        const provider = getRtcProvider();
        const token = await provider.createJoinToken(userId, roomId, 'publisher');

        let providerName = process.env.RTC_PROVIDER;
        if (!providerName) {
            providerName = process.env.NODE_ENV === 'production' ? 'agora' : 'mock';
        }

        res.json({
            provider: providerName,
            token,
            channelName: `room_${roomId}`,
            appId: process.env.AGORA_APP_ID || null
        });
    } catch (err) {
        console.error('[Call RTC Token API] Error:', err.message);
        res.status(500).json({ error: 'Arama RTC token üretilemedi.' });
    }
});


// GET CHAT NOTES (Per-chat, user-operator isolated)
router.get('/:chatId/notes', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        const { chatId } = req.params;
        const result = await db.query(
            `SELECT c.id, 
                    COALESCE(c.user_notes, c.notes, '') as user_notes,
                    COALESCE(c.notes, c.user_notes, '') as notes,
                    COALESCE(c.operator_notes, '') as operator_notes
             FROM chats c WHERE c.id = $1`,
            [chatId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Sohbet bulunamadı.' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('GET /api/chats/:chatId/notes ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET CHAT STREAK STATUS
router.get('/:chatId/streak', authenticateToken, async (req, res) => {
    try {
        const data = await getChatStreakForUser(req.params.chatId, req.user.id, req.user.role);
        res.json(data);
    } catch (err) {
        console.error('GET /api/chats/:chatId/streak ERROR:', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Sohbet serisi alınamadı.' });
    }
});

// GET PARTNER INTIMACY LEVEL (For OperatorProfileScreen)
router.get('/intimacy/partner/:partnerId', authenticateToken, async (req, res) => {
    try {
        const data = await getPartnerIntimacyForUser(req.user.id, req.params.partnerId);
        res.json(data);
    } catch (err) {
        console.error('GET /api/chats/intimacy/partner/:partnerId ERROR:', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Yakınlık seviyesi alınamadı.' });
    }
});

// GET CHAT INTIMACY LEVEL
router.get('/:chatId/intimacy', authenticateToken, async (req, res) => {
    try {
        const data = await getChatIntimacyForUser(req.params.chatId, req.user.id, req.user.role);
        res.json(data);
    } catch (err) {
        console.error('GET /api/chats/:chatId/intimacy ERROR:', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Yakınlık seviyesi alınamadı.' });
    }
});

// SAVE CHAT NOTES (Per-chat, user-operator isolated)
router.post('/:chatId/notes', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        const { chatId } = req.params;
        const { notes, type } = req.body;
        const notesVal = typeof notes === 'string' ? notes : (req.body.userNotes || req.body.operatorNotes || '');

        if (type === 'operator') {
            await db.query(
                "UPDATE chats SET operator_notes = $1 WHERE id = $2",
                [notesVal, chatId]
            );
            return res.json({ success: true, operator_notes: notesVal });
        } else {
            await db.query(
                "UPDATE chats SET notes = $1, user_notes = $1 WHERE id = $2",
                [notesVal, chatId]
            );
            return res.json({ success: true, user_notes: notesVal, notes: notesVal });
        }
    } catch (err) {
        console.error('POST /api/chats/:chatId/notes ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ADMIN/STAFF DELETE SINGLE MESSAGE FROM CHAT
router.delete('/admin/messages/:messageId', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        const messageIdStr = String(req.params.messageId || '').trim();
        if (!messageIdStr) {
            return res.status(400).json({ error: 'Mesaj ID gerekli.' });
        }

        const delRes = await db.query(
            'DELETE FROM messages WHERE id::text = $1::text RETURNING id, chat_id',
            [messageIdStr]
        );
        if (delRes.rows.length === 0) {
            return res.status(404).json({ error: 'Mesaj bulunamadı.' });
        }

        const deleted = delRes.rows[0];
        const chatIdStr = String(deleted.chat_id);

        const latestRes = await db.query(
            `SELECT id, content, sender_id, created_at
             FROM messages
             WHERE chat_id::text = $1::text
             ORDER BY created_at DESC, id DESC
             LIMIT 1`,
            [chatIdStr]
        );
        const latestMsg = latestRes.rows[0] || null;
        const lastMessage = latestMsg?.content ?? '';
        const lastMessageAt = latestMsg?.created_at || null;
        const lastMessageSenderId = latestMsg?.sender_id || null;

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = COALESCE($2, last_message_at) WHERE id::text = $3::text',
            [lastMessage, lastMessageAt, chatIdStr]
        );

        const io = req.app.get('io');
        if (io) {
            io.to(chatIdStr).emit('message_deleted', { messageId: deleted.id, chatId: chatIdStr });
            io.emit('admin_message_deleted', {
                messageId: deleted.id,
                chatId: chatIdStr,
                lastMessage,
                lastMessageAt,
                lastMessageSenderId,
            });
        }

        res.json({
            success: true,
            messageId: deleted.id,
            chatId: chatIdStr,
            lastMessage,
            lastMessageAt,
            lastMessageSenderId,
        });
    } catch (err) {
        console.error('DELETE /api/chats/admin/messages/:messageId ERROR:', err.message);
        res.status(500).json({ error: err.message || 'Mesaj silinemedi.' });
    }
});

module.exports = router;
