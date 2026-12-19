const db = require('../db');
const { isFemaleGender, NON_FEMALE_USER_SQL, sanitizeUser } = require('../utils/helpers');
const { sendPushNotification } = require('../utils/notificationUtils');
const { ensureMessageAttributionColumns } = require('../utils/paymentAttribution');
const { onChatMessagePersisted } = require('./chatEngagementHooks');
const { resolveMessageForClient } = require('./r2StorageService');
const { ensureLockedPhotoPromoSchema } = require('./lockedPhotoPromoService');

const TR_TZ = 'Europe/Istanbul';
const DEFAULT_SETTINGS = {
    is_enabled: true,
    delay_seconds: 120,
    unlock_cost: 100,
    follow_up_text: 'beğendin mii',
    cooldown_hours: 24,
    new_user_max_hours: 72,
};

const PAID_USER_EXISTS_SQL = `EXISTS (
    SELECT 1 FROM payments p
    WHERE p.user_id::text = users.id::text
      AND COALESCE(NULLIF(LOWER(BTRIM(p.status)), ''), 'completed') IN ('completed', 'success', 'paid', 'completed_vip')
)`;

let schemaPromise = null;
let sweeperInterval = null;
const pendingTimers = new Map();
const inFlightUsers = new Set();

async function ensureCoinDepletedPhotoSchema() {
    if (!schemaPromise) {
        schemaPromise = (async () => {
            await ensureLockedPhotoPromoSchema();
            await ensureMessageAttributionColumns();

            const uidRes = await db.query(`
                SELECT data_type FROM information_schema.columns
                WHERE table_name = 'users' AND column_name = 'id' LIMIT 1
            `);
            const rawType = (uidRes.rows[0]?.data_type || 'integer').toUpperCase();
            const userIdType = rawType.includes('UUID') ? 'UUID' : (rawType.includes('TEXT') || rawType.includes('CHAR') ? 'TEXT' : 'INTEGER');

            const cidRes = await db.query(`
                SELECT data_type FROM information_schema.columns
                WHERE table_name = 'chats' AND column_name = 'id' LIMIT 1
            `);
            const rawChatType = (cidRes.rows[0]?.data_type || 'integer').toUpperCase();
            const chatIdType = rawChatType.includes('UUID') ? 'UUID' : 'INTEGER';

            await db.query(`
                CREATE TABLE IF NOT EXISTS coin_depleted_photo_settings (
                    id INTEGER PRIMARY KEY DEFAULT 1,
                    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    delay_seconds INTEGER NOT NULL DEFAULT 120,
                    unlock_cost INTEGER NOT NULL DEFAULT 100,
                    follow_up_text TEXT NOT NULL DEFAULT 'beğendin mii',
                    cooldown_hours INTEGER NOT NULL DEFAULT 24,
                    new_user_max_hours INTEGER NOT NULL DEFAULT 72,
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                )
            `);
            await db.query(`ALTER TABLE coin_depleted_photo_settings ADD COLUMN IF NOT EXISTS new_user_max_hours INTEGER NOT NULL DEFAULT 72`);
            await db.query(`
                INSERT INTO coin_depleted_photo_settings (id) VALUES (1)
                ON CONFLICT (id) DO NOTHING
            `);

            await db.query(`
                CREATE TABLE IF NOT EXISTS coin_depleted_photo_deliveries (
                    id SERIAL PRIMARY KEY,
                    user_id ${userIdType} NOT NULL,
                    operator_id ${userIdType} NOT NULL,
                    chat_id ${chatIdType} NOT NULL,
                    photo_id INTEGER,
                    photo_message_id INTEGER,
                    text_message_id INTEGER,
                    unlock_cost INTEGER NOT NULL DEFAULT 100,
                    follow_up_text TEXT NOT NULL DEFAULT 'beğendin mii',
                    trigger_type VARCHAR(32) NOT NULL DEFAULT 'auto',
                    is_unlocked BOOLEAN NOT NULL DEFAULT FALSE,
                    unlocked_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            `);
            await db.query(`CREATE INDEX IF NOT EXISTS idx_cdpd_user_created ON coin_depleted_photo_deliveries (user_id, created_at DESC)`);
            await db.query(`CREATE INDEX IF NOT EXISTS idx_cdpd_photo_msg ON coin_depleted_photo_deliveries (photo_message_id)`);

            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS coin_depleted_photo_due_at TIMESTAMPTZ`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS coin_depleted_photo_last_sent_at TIMESTAMPTZ`);
        })().catch((err) => {
            schemaPromise = null;
            throw err;
        });
    }
    return schemaPromise;
}

function normalizeSettings(row) {
    const s = row || {};
    return {
        is_enabled: s.is_enabled !== false,
        delay_seconds: Math.min(3600, Math.max(10, parseInt(s.delay_seconds ?? DEFAULT_SETTINGS.delay_seconds, 10) || 120)),
        unlock_cost: Math.min(5000, Math.max(10, parseInt(s.unlock_cost ?? DEFAULT_SETTINGS.unlock_cost, 10) || 100)),
        follow_up_text: String(s.follow_up_text || DEFAULT_SETTINGS.follow_up_text).trim().slice(0, 200) || DEFAULT_SETTINGS.follow_up_text,
        cooldown_hours: Math.min(720, Math.max(1, parseInt(s.cooldown_hours ?? DEFAULT_SETTINGS.cooldown_hours, 10) || 24)),
        new_user_max_hours: Math.min(720, Math.max(1, parseInt(s.new_user_max_hours ?? DEFAULT_SETTINGS.new_user_max_hours, 10) || 72)),
        updated_at: s.updated_at || null,
    };
}

async function getCoinDepletedPhotoSettings() {
    await ensureCoinDepletedPhotoSchema();
    const res = await db.query('SELECT * FROM coin_depleted_photo_settings WHERE id = 1');
    return normalizeSettings(res.rows[0]);
}

async function selectDifferentOperatorForUser(userId, userGender) {
    const targetGender = isFemaleGender(userGender) ? 'erkek' : 'kadin';

    // Most recent chat operator to strictly exclude ("başka bi profilden")
    const lastOpRes = await db.query(
        `SELECT operator_id FROM chats WHERE user_id = $1 ORDER BY last_message_at DESC NULLS LAST, id DESC LIMIT 1`,
        [userId]
    );
    const excludeOpId = lastOpRes.rows[0]?.operator_id ? String(lastOpRes.rows[0].operator_id) : null;

    // 1. Prefer an active operator the user hasn't chatted with yet (fresh profile!)
    const freshOpRes = await db.query(
        `SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) AS display_name, u.avatar_url
         FROM users u
         JOIN operators o ON o.user_id::text = u.id::text
         WHERE u.account_status = 'active'
           AND u.role = 'operator'
           AND u.gender = $2
           AND u.gender != 'coin_bayisi'
           AND ($3::text IS NULL OR u.id::text <> $3::text)
           AND NOT EXISTS (
               SELECT 1 FROM chats c WHERE c.user_id = $1 AND c.operator_id = u.id
           )
         ORDER BY RANDOM()
         LIMIT 1`,
        [userId, targetGender, excludeOpId]
    );
    if (freshOpRes.rows.length > 0) return freshOpRes.rows[0];

    // 2. Any other active operator different from the latest chat operator
    const otherOpRes = await db.query(
        `SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) AS display_name, u.avatar_url
         FROM users u
         JOIN operators o ON o.user_id::text = u.id::text
         WHERE u.account_status = 'active'
           AND u.role = 'operator'
           AND u.gender = $1
           AND u.gender != 'coin_bayisi'
           AND ($2::text IS NULL OR u.id::text <> $2::text)
         ORDER BY RANDOM()
         LIMIT 1`,
        [targetGender, excludeOpId]
    );
    if (otherOpRes.rows.length > 0) return otherOpRes.rows[0];

    // 3. Absolute fallback if only 1 operator exists in DB
    const anyOpRes = await db.query(
        `SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) AS display_name, u.avatar_url
         FROM users u
         JOIN operators o ON o.user_id::text = u.id::text
         WHERE u.account_status = 'active'
           AND u.role = 'operator'
           AND u.gender = $1
           AND u.gender != 'coin_bayisi'
         ORDER BY RANDOM()
         LIMIT 1`,
        [targetGender]
    );
    return anyOpRes.rows[0] || null;
}

async function selectPoolPhotoForUser(userId) {
    const unseen = await db.query(
        `SELECT p.*
         FROM locked_photo_pool p
         WHERE p.is_active = TRUE
           AND NOT EXISTS (
               SELECT 1 FROM locked_photo_deliveries d WHERE d.photo_id = p.id AND d.user_id = $1
           )
           AND NOT EXISTS (
               SELECT 1 FROM coin_depleted_photo_deliveries cdp WHERE cdp.photo_id = p.id AND cdp.user_id = $1
           )
         ORDER BY RANDOM()
         LIMIT 1`,
        [userId]
    );
    if (unseen.rows.length > 0) return unseen.rows[0];

    const anyActive = await db.query(
        `SELECT * FROM locked_photo_pool WHERE is_active = TRUE ORDER BY RANDOM() LIMIT 1`
    );
    return anyActive.rows[0] || null;
}

/**
 * Schedules a locked photo + "beğendin mii" from a different operator after 2 minutes when user coins deplete.
 */
async function onUserCoinDepleted({ io = null, userId }) {
    if (!userId) return { scheduled: false, reason: 'missing_user_id' };
    const userIdStr = String(userId);

    try {
        const settings = await getCoinDepletedPhotoSettings();
        if (!settings.is_enabled) return { scheduled: false, reason: 'disabled' };

        if (pendingTimers.has(userIdStr)) return { scheduled: false, reason: 'already_scheduled' };

        const delayMs = settings.delay_seconds * 1000;
        const dueAt = new Date(Date.now() + delayMs);

        const claimRes = await db.query(
            `UPDATE users
             SET coin_depleted_photo_due_at = $2
             WHERE id = $1
               AND role IN ('user', 'customer')
               AND COALESCE(account_status, 'active') = 'active'
               AND COALESCE(onboarding_completed, TRUE) = TRUE
               AND ${NON_FEMALE_USER_SQL('')}
               AND COALESCE(balance, 0) <= 0
               AND created_at >= NOW() - ($3 || ' hours')::interval
               AND NOT ${PAID_USER_EXISTS_SQL}
               AND coin_depleted_photo_due_at IS NULL
               AND coin_depleted_photo_last_sent_at IS NULL
             RETURNING id`,
            [userId, dueAt, String(settings.new_user_max_hours)]
        );

        if (claimRes.rows.length === 0) {
            return { scheduled: false, reason: 'not_eligible_or_cooldown' };
        }

        const timer = setTimeout(() => {
            pendingTimers.delete(userIdStr);
            deliverCoinDepletedPhoto({ io, userId, triggerType: 'auto' }).catch(() => {});
        }, delayMs);
        timer.unref?.();
        pendingTimers.set(userIdStr, timer);

        console.log(`[COIN_DEPLETED_PHOTO] Kullanıcı #${userIdStr} için ${settings.delay_seconds}sn sonraya kilitli foto planlandı.`);
        return { scheduled: true, delayMs, dueAt };
    } catch (err) {
        console.error('[COIN_DEPLETED_PHOTO] onUserCoinDepleted error:', err.message);
        return { scheduled: false, reason: 'error' };
    }
}

async function deliverCoinDepletedPhoto({ io = null, userId, triggerType = 'auto', bypassChecks = false }) {
    if (!userId) return { sent: false, reason: 'missing_user_id' };
    const userIdStr = String(userId);
    if (inFlightUsers.has(userIdStr)) return { sent: false, reason: 'in_flight' };
    inFlightUsers.add(userIdStr);

    try {
        const settings = await getCoinDepletedPhotoSettings();
        if (!bypassChecks && !settings.is_enabled) {
            await db.query('UPDATE users SET coin_depleted_photo_due_at = NULL WHERE id = $1', [userId]).catch(() => {});
            return { sent: false, reason: 'disabled' };
        }

        const uRes = await db.query(
            `SELECT id, username, display_name, gender, role, account_status, onboarding_completed, balance,
                    created_at, coin_depleted_photo_last_sent_at,
                    ${PAID_USER_EXISTS_SQL} AS has_real_payment
             FROM users WHERE id = $1 LIMIT 1`,
            [userId]
        );
        const userRow = uRes.rows[0];
        if (!userRow) return { sent: false, reason: 'user_not_found' };

        if (!bypassChecks) {
            if (!['user', 'customer'].includes(userRow.role) || isFemaleGender(userRow.gender) || userRow.account_status !== 'active') {
                await db.query('UPDATE users SET coin_depleted_photo_due_at = NULL WHERE id = $1', [userId]).catch(() => {});
                return { sent: false, reason: 'ineligible_user' };
            }
            if (Number(userRow.balance || 0) > 0) {
                // User recharged during the 2-minute wait
                await db.query('UPDATE users SET coin_depleted_photo_due_at = NULL WHERE id = $1', [userId]).catch(() => {});
                return { sent: false, reason: 'balance_replenished' };
            }
            const createdAtMs = userRow.created_at ? new Date(userRow.created_at).getTime() : 0;
            const maxAgeMs = settings.new_user_max_hours * 3600 * 1000;
            if (userRow.has_real_payment || userRow.coin_depleted_photo_last_sent_at || (createdAtMs && Date.now() - createdAtMs > maxAgeMs)) {
                await db.query('UPDATE users SET coin_depleted_photo_due_at = NULL WHERE id = $1', [userId]).catch(() => {});
                return { sent: false, reason: 'not_eligible_new_user' };
            }
        }

        const photo = await selectPoolPhotoForUser(userId);
        if (!photo) {
            await db.query('UPDATE users SET coin_depleted_photo_due_at = NULL WHERE id = $1', [userId]).catch(() => {});
            return { sent: false, reason: 'no_active_photo_in_pool' };
        }

        const operator = await selectDifferentOperatorForUser(userId, userRow.gender);
        if (!operator) {
            await db.query('UPDATE users SET coin_depleted_photo_due_at = NULL WHERE id = $1', [userId]).catch(() => {});
            return { sent: false, reason: 'no_eligible_operator' };
        }

        const opIdStr = String(operator.id);
        const opName = operator.display_name || operator.username || 'Biri';
        const opAvatarSanitized = sanitizeUser({ avatar_url: operator.avatar_url }).avatar_url;

        // Reuse or create chat with this DIFFERENT operator
        let chatId;
        const chatCheck = await db.query(
            `SELECT id FROM chats
             WHERE (user_id = $1 AND operator_id = $2)
                OR (user_id = $2 AND operator_id = $1)
             LIMIT 1`,
            [userId, operator.id]
        );
        if (chatCheck.rows.length > 0) {
            chatId = chatCheck.rows[0].id;
        } else {
            const insChat = await db.query(
                'INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING id',
                [userId, operator.id]
            );
            chatId = insChat.rows[0].id;
        }
        const chatIdStr = String(chatId);

        const unlockCost = Math.max(10, Number(settings.unlock_cost || photo.unlock_cost || 100));
        const followUpText = settings.follow_up_text || 'beğendin mii';

        // 1. Send ONLY locked photo first
        const photoMsgRes = await db.query(
            `INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, unlock_cost, is_unlocked, is_read, created_at)
             VALUES ($1, $2, $3, 'locked_image', 'coin_depleted_photo', $4, false, false, NOW())
             RETURNING *`,
            [chatId, operator.id, photo.image_url, unlockCost]
        );
        const savedPhotoMsg = photoMsgRes.rows[0];

        await db.query(
            "UPDATE chats SET last_message = '🔒 Kilitli Resim', last_message_at = NOW() WHERE id = $1",
            [chatId]
        );
        await db.query('UPDATE locked_photo_pool SET sent_count = sent_count + 1, updated_at = NOW() WHERE id = $1', [photo.id]).catch(() => {});

        await db.query(
            `INSERT INTO locked_photo_deliveries
                (photo_id, user_id, operator_id, chat_id, message_id, trigger_type, unlock_cost)
             VALUES ($1, $2, $3, $4, $5, 'coin_depleted_photo', $6)`,
            [photo.id, userId, operator.id, chatId, savedPhotoMsg.id, unlockCost]
        ).catch(() => {});

        const photoEmit = await resolveMessageForClient({
            ...savedPhotoMsg,
            chat_id: chatIdStr,
            type: 'locked_image',
            unlock_cost: unlockCost,
            is_unlocked: false,
            sender_id: opIdStr,
            sender_name: opName,
            sender_username: operator.username,
            sender_avatar: opAvatarSanitized,
            created_at: savedPhotoMsg.created_at || new Date().toISOString(),
        });

        if (io) {
            io.to(chatIdStr).emit('receive_message', photoEmit);
            io.to(userIdStr).emit('new_message', photoEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: '🔒 Kilitli Resim',
                last_message_at: new Date(),
            });
            io.emit('admin_notification', photoEmit);
        }
        onChatMessagePersisted({ chatId, senderId: operator.id, contentType: 'locked_image', io }).catch(() => {});

        // 2. Short natural delay (2s) then send "beğendin mii" right underneath
        await new Promise((r) => setTimeout(r, 2000));

        const textMsgRes = await db.query(
            `INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at)
             VALUES ($1, $2, $3, 'text', 'coin_depleted_photo', false, NOW())
             RETURNING *`,
            [chatId, operator.id, followUpText]
        );
        const savedTextMsg = textMsgRes.rows[0];

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [followUpText, chatId]
        );

        await db.query(
            `UPDATE users
             SET coin_depleted_photo_due_at = NULL,
                 coin_depleted_photo_last_sent_at = CASE WHEN $2 = 'manual_test' THEN coin_depleted_photo_last_sent_at ELSE NOW() END
             WHERE id = $1`,
            [userId, triggerType]
        );

        await db.query(
            `INSERT INTO coin_depleted_photo_deliveries
                (user_id, operator_id, chat_id, photo_id, photo_message_id, text_message_id, unlock_cost, follow_up_text, trigger_type)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [userId, operator.id, chatId, photo.id, savedPhotoMsg.id, savedTextMsg.id, unlockCost, followUpText, triggerType]
        );

        const textEmit = {
            ...savedTextMsg,
            chat_id: chatIdStr,
            type: 'text',
            sender_id: opIdStr,
            sender_name: opName,
            sender_username: operator.username,
            sender_avatar: opAvatarSanitized,
            created_at: savedTextMsg.created_at || new Date().toISOString(),
        };

        if (io) {
            io.to(chatIdStr).emit('receive_message', textEmit);
            io.to(userIdStr).emit('new_message', textEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: followUpText,
                last_message_at: new Date(),
            });
            io.emit('admin_notification', textEmit);
        }
        onChatMessagePersisted({ chatId, senderId: operator.id, contentType: 'text', contentLength: followUpText.length, io }).catch(() => {});

        sendPushNotification(userId, {
            title: opName,
            body: `🔒 Sana özel fotoğraf gönderdi: ${followUpText}`,
            data: {
                chatId: chatIdStr,
                senderId: opIdStr,
                senderName: opName,
                senderAvatar: opAvatarSanitized,
                type: 'message',
            },
        }).catch(() => {});

        console.log(`[COIN_DEPLETED_PHOTO] Gönderildi (${triggerType}): [${opName} -> ${userRow.username}] foto=#${photo.id}, mesaj="${followUpText}"`);
        return { sent: true, chatId, operatorId: operator.id, operatorName: opName, photoId: photo.id };
    } catch (err) {
        console.error('[COIN_DEPLETED_PHOTO] deliverCoinDepletedPhoto error:', err.message);
        return { sent: false, reason: err.message };
    } finally {
        inFlightUsers.delete(userIdStr);
    }
}

async function runCoinDepletedPhotoSweep(io = null) {
    try {
        const settings = await getCoinDepletedPhotoSettings();
        if (!settings.is_enabled) return { processed: 0, disabled: true };

        const dueRes = await db.query(
            `SELECT id FROM users
             WHERE coin_depleted_photo_due_at IS NOT NULL
               AND coin_depleted_photo_due_at <= NOW()
               AND COALESCE(account_status, 'active') = 'active'
             ORDER BY coin_depleted_photo_due_at ASC
             LIMIT 25`
        );

        let sentCount = 0;
        for (const row of dueRes.rows) {
            const res = await deliverCoinDepletedPhoto({ io, userId: row.id, triggerType: 'auto' });
            if (res.sent) sentCount += 1;
        }
        return { processed: dueRes.rows.length, sentCount };
    } catch (err) {
        console.error('[COIN_DEPLETED_PHOTO] sweep error:', err.message);
        return { processed: 0, error: err.message };
    }
}

function startCoinDepletedPhotoSweeper(io) {
    if (sweeperInterval) return;
    ensureCoinDepletedPhotoSchema().catch(() => {});
    sweeperInterval = setInterval(() => {
        runCoinDepletedPhotoSweep(io).catch(() => {});
    }, 20000);
    sweeperInterval.unref?.();
    setTimeout(() => runCoinDepletedPhotoSweep(io).catch(() => {}), 8000).unref?.();
}

module.exports = {
    DEFAULT_SETTINGS,
    ensureCoinDepletedPhotoSchema,
    normalizeSettings,
    getCoinDepletedPhotoSettings,
    onUserCoinDepleted,
    deliverCoinDepletedPhoto,
    runCoinDepletedPhotoSweep,
    startCoinDepletedPhotoSweeper,
};

