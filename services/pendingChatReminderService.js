const db = require('../db');
const { sanitizeUser } = require('../utils/helpers');
const { sendPushNotification, PUSH_TOKEN_VALID_SQL, isUninstalledPushResult } = require('../utils/notificationUtils');
const { getActiveCustomerIds } = require('../utils/autoMessageSystem');
const { isProfileOnline } = require('../utils/presenceManager');
const { NON_FEMALE_USER_SQL } = require('../utils/helpers');

let reminderSchemaPromise = null;
let sweeperTimer = null;

async function ensurePendingChatReminderSchema() {
    if (!reminderSchemaPromise) {
        reminderSchemaPromise = (async () => {
            try {
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_pending_chat_push_at TIMESTAMPTZ');
            } catch (err) {
                reminderSchemaPromise = null;
                throw err;
            }
        })();
    }
    return reminderSchemaPromise;
}

function formatReminderPreview(type, content) {
    const t = String(type || 'text').toLowerCase();
    const text = String(content || '').trim();
    if (t === 'locked_image') return '🔒 Sana özel kilitli bir fotoğraf gönderdi';
    if (t === 'locked_video') return '🔒 Sana özel kilitli bir video gönderdi';
    if (t === 'image' || text.includes('{"assetId"')) return '📷 Sana bir fotoğraf gönderdi';
    if (t === 'video' || text.includes('{"type":"video"')) return '🎥 Sana bir video gönderdi';
    if (t === 'audio' || text.includes('{"duration"')) return '🎤 Sana sesli mesaj gönderdi';
    if (t === 'gift') return '🎁 Sana bir hediye gönderdi';
    if (!text) return 'Sohbete dönüp hemen cevap ver';
    return text.length > 70 ? `${text.slice(0, 67)}...` : text;
}

async function getPendingReplyForUser(userId, req = null) {
    if (!userId) return null;
    const res = await db.query(
        `SELECT
            c.id AS chat_id,
            c.operator_id,
            COALESCE(op.display_name, op.username, 'Fiora') AS operator_name,
            op.avatar_url AS operator_avatar,
            op.role AS operator_role,
            op.gender AS operator_gender,
            lm.id AS message_id,
            lm.content AS last_message,
            lm.content_type AS last_message_type,
            lm.created_at AS last_message_at,
            (
                SELECT COUNT(*)::int
                FROM messages um
                WHERE um.chat_id = c.id
                  AND um.sender_id::text <> $1::text
                  AND um.is_read = false
            ) AS unread_count
         FROM chats c
         JOIN users op ON c.operator_id = op.id
         CROSS JOIN LATERAL (
             SELECT m.id, m.sender_id, m.content, m.content_type, m.created_at, m.is_read
             FROM messages m
             WHERE m.chat_id = c.id
             ORDER BY m.created_at DESC
             LIMIT 1
         ) lm
         WHERE c.user_id::text = $1::text
           AND lm.sender_id::text <> $1::text
           AND COALESCE(lm.is_read, false) = false
           AND lm.created_at BETWEEN NOW() - INTERVAL '24 hours' AND NOW() - INTERVAL '2 minutes'
         ORDER BY lm.created_at DESC
         LIMIT 1`,
        [String(userId)]
    );

    const row = res.rows[0];
    if (!row) return null;

    const cleanedAvatar = req
        ? sanitizeUser({ avatar_url: row.operator_avatar }, req)?.avatar_url
        : row.operator_avatar;

    return {
        chat_id: row.chat_id,
        operator_id: row.operator_id,
        operator_name: row.operator_name,
        operator_avatar: cleanedAvatar || row.operator_avatar || null,
        is_online: isProfileOnline({
            id: row.operator_id,
            role: row.operator_role,
            gender: row.operator_gender,
            is_operator: true,
        }),
        message_id: row.message_id,
        last_message: row.last_message,
        last_message_type: row.last_message_type || 'text',
        last_message_preview: formatReminderPreview(row.last_message_type, row.last_message),
        last_message_at: row.last_message_at,
        unread_count: parseInt(row.unread_count || 0, 10),
    };
}

async function runPendingChatReminderSweep() {
    try {
        await ensurePendingChatReminderSchema();
        const activeIds = getActiveCustomerIds().map(String);

        const candidatesRes = await db.query(
            `SELECT DISTINCT ON (u.id)
                u.id AS user_id,
                c.id AS chat_id,
                c.operator_id,
                COALESCE(op.display_name, op.username, 'Fiora') AS operator_name,
                op.avatar_url AS operator_avatar,
                lm.content AS last_message,
                lm.content_type AS last_message_type,
                lm.created_at AS last_message_at
             FROM users u
             JOIN chats c ON c.user_id = u.id
             JOIN users op ON c.operator_id = op.id
             CROSS JOIN LATERAL (
                 SELECT m.sender_id, m.content, m.content_type, m.created_at
                 FROM messages m
                 WHERE m.chat_id = c.id
                 ORDER BY m.created_at DESC
                 LIMIT 1
             ) lm
             WHERE u.role = 'user'
               AND ${NON_FEMALE_USER_SQL('u')}
               AND COALESCE(u.account_status, 'active') = 'active'
               AND COALESCE(u.last_login_at, u.created_at) >= NOW() - INTERVAL '14 days'
               AND ${PUSH_TOKEN_VALID_SQL('u')}
               AND NOT (u.id::text = ANY($1::text[]))
               AND (u.last_pending_chat_push_at IS NULL OR u.last_pending_chat_push_at < NOW() - INTERVAL '12 hours')
               AND lm.sender_id::text <> u.id::text
               AND lm.created_at BETWEEN NOW() - INTERVAL '24 hours' AND NOW() - INTERVAL '30 minutes'
             ORDER BY u.id, lm.created_at DESC
             LIMIT 25`,
            [activeIds]
        );

        for (const row of candidatesRes.rows) {
            const preview = formatReminderPreview(row.last_message_type, row.last_message);
            const pushResult = await sendPushNotification(row.user_id, {
                title: `${row.operator_name} cevabını bekliyor 💬`,
                body: preview,
                data: {
                    type: 'message',
                    chatId: String(row.chat_id),
                    senderId: String(row.operator_id),
                    senderName: row.operator_name,
                    senderAvatar: row.operator_avatar || undefined,
                },
            }).catch(() => ({ sent: false }));

            if (!isUninstalledPushResult(pushResult)) {
                await db.query('UPDATE users SET last_pending_chat_push_at = NOW() WHERE id = $1', [row.user_id]).catch(() => {});
            }
        }
    } catch (err) {
        console.warn('[PENDING_CHAT_REMINDER] Sweep error:', err.message);
    }
}

function startPendingChatReminderSweeper() {
    if (sweeperTimer) return;
    sweeperTimer = setInterval(runPendingChatReminderSweep, 10 * 60 * 1000);
    sweeperTimer.unref?.();
    const initialTimer = setTimeout(runPendingChatReminderSweep, 90 * 1000);
    initialTimer.unref?.();
}

module.exports = {
    getPendingReplyForUser,
    startPendingChatReminderSweeper,
};
