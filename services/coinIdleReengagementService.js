const db = require('../db');
const { sendPushNotification, ensurePushThrottleColumns, PUSH_TOKEN_VALID_SQL, isUninstalledPushResult } = require('../utils/notificationUtils');
const { ensureMessageAttributionColumns } = require('../utils/paymentAttribution');
const { getOnlineSocketUserIds } = require('../utils/presenceManager');
const { onChatMessagePersisted } = require('./chatEngagementHooks');
const { isFemaleGender, NON_FEMALE_USER_SQL } = require('../utils/helpers');
const { COIN_PURCHASE_SQL } = require('./firstBuyerPromiseService');

const TR_TZ = 'Europe/Istanbul';

const DEFAULT_NORMAL_TEMPLATES = [
    'nerdesin neden yazmıyosun',
    'buralarda mısın hiç sesin çıkmıyo',
    'aklıma geldin napıyosun',
    'uzun zamandır yazmadın merak ettim',
    'girmiyosun hiç buralara özledim',
    'müsait değil misin neden sesin çıkmıyo',
    'bi selam bile vermedin bugün',
    'sohbetimiz yarım kaldı nerdesin',
];

const DEFAULT_NUDGE_TEMPLATES = [
    'şşş sana diyorum yaa neden bakmıyosun',
    'halo beni mi unuttun yoksa',
    'bi bakıp çıksana merak ettim seni',
    'mesajıma neden bakmıyosun hala',
    'şşş burdayım hala bi yazmadın',
    'bu kadar mı meşgulsün ya bi ses ver',
    'uyudun mu yoksa neden cevap yok',
    'hala bekliyorum seni bi yazsana',
];

const inFlightUsers = new Set();
let schemaPromise = null;
let sweeperStarted = false;

function getIstanbulClock(dateInput = new Date()) {
    const trNow = new Date(dateInput.toLocaleString('en-US', { timeZone: TR_TZ }));
    return {
        hour: trNow.getHours(),
        minute: trNow.getMinutes(),
        totalMinutes: trNow.getHours() * 60 + trNow.getMinutes(),
    };
}

function sanitizeCasualText(text) {
    if (!text) return '';
    const lower = String(text).toLocaleLowerCase('tr-TR');
    const noApostrophes = lower.replace(/['’‘"“”`]/g, '');
    const stripped = noApostrophes.replace(/[^\p{L}\p{N}\s]/gu, ' ');
    return stripped.replace(/\s+/g, ' ').trim();
}

function normalizeTemplateList(list, fallbackList) {
    if (!Array.isArray(list)) return [...fallbackList];
    const cleaned = [...new Set(list.map((t) => sanitizeCasualText(t)).filter(Boolean))];
    return cleaned.length > 0 ? cleaned : [...fallbackList];
}

function isInActiveWindow(settings, clock = getIstanbulClock()) {
    const startMin = Number(settings.active_start_minute ?? 18 * 60);
    const endMin = Number(settings.active_end_minute ?? (23 * 60 + 30));
    const cur = clock.totalMinutes;
    if (startMin <= endMin) {
        return cur >= startMin && cur <= endMin;
    }
    return cur >= startMin || cur <= endMin;
}

function snapToWindowTR(targetDate, startMinute = 18 * 60, endMinute = 23 * 60 + 30) {
    const d = new Date(targetDate.getTime());
    const clock = getIstanbulClock(d);
    const cur = clock.totalMinutes;

    const inWindow = startMinute <= endMinute
        ? (cur >= startMinute && cur <= endMinute)
        : (cur >= startMinute || cur <= endMinute);

    if (inWindow) {
        return d;
    }

    let addMinutes;
    if (cur < startMinute) {
        addMinutes = startMinute - cur;
    } else {
        addMinutes = (1440 - cur) + startMinute;
    }
    const jitterMin = Math.floor(Math.random() * 16);
    return new Date(d.getTime() + (addMinutes + jitterMin) * 60 * 1000);
}

async function ensureCoinIdleSchema() {
    if (!schemaPromise) {
        schemaPromise = (async () => {
            await ensurePushThrottleColumns();
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS coin_idle_stage INTEGER NOT NULL DEFAULT 0');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS coin_idle_last_sent_at TIMESTAMPTZ');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS coin_idle_next_due_at TIMESTAMPTZ');

            await db.query(`
                CREATE TABLE IF NOT EXISTS admin_coin_idle_settings (
                    id INTEGER PRIMARY KEY DEFAULT 1,
                    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    min_coin_balance INTEGER NOT NULL DEFAULT 10,
                    min_inactive_hours INTEGER NOT NULL DEFAULT 24,
                    max_inactive_days INTEGER NOT NULL DEFAULT 0,
                    active_start_minute INTEGER NOT NULL DEFAULT 1080,
                    active_end_minute INTEGER NOT NULL DEFAULT 1410,
                    wave2_delay_minutes INTEGER NOT NULL DEFAULT 180,
                    wave3_delay_days INTEGER NOT NULL DEFAULT 3,
                    wave4_delay_days INTEGER NOT NULL DEFAULT 7,
                    normal_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
                    nudge_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    CONSTRAINT uq_admin_coin_idle_settings_singleton CHECK (id = 1)
                )
            `);

            await db.query(`
                INSERT INTO admin_coin_idle_settings (id, normal_templates, nudge_templates)
                VALUES (1, $1::jsonb, $2::jsonb)
                ON CONFLICT (id) DO NOTHING
            `, [JSON.stringify(DEFAULT_NORMAL_TEMPLATES), JSON.stringify(DEFAULT_NUDGE_TEMPLATES)]);

            const typeRes = await db.query(`
                SELECT
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'users'::regclass AND attname = 'id' AND NOT attisdropped) AS uid_type,
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'chats'::regclass AND attname = 'id' AND NOT attisdropped) AS cid_type,
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'messages'::regclass AND attname = 'id' AND NOT attisdropped) AS mid_type
            `);
            const uidType = typeRes.rows[0]?.uid_type || 'UUID';
            const cidType = typeRes.rows[0]?.cid_type || 'UUID';
            const midType = typeRes.rows[0]?.mid_type || 'UUID';

            await db.query(`
                CREATE TABLE IF NOT EXISTS coin_idle_deliveries (
                    id SERIAL PRIMARY KEY,
                    user_id ${uidType} NOT NULL,
                    operator_id ${uidType} NOT NULL,
                    chat_id ${cidType} NOT NULL,
                    message_id ${midType} NOT NULL,
                    wave INTEGER NOT NULL,
                    trigger_type VARCHAR(32) NOT NULL DEFAULT 'auto',
                    message_text TEXT NOT NULL,
                    user_balance_at_send NUMERIC(12, 2) NOT NULL DEFAULT 0,
                    push_sent BOOLEAN NOT NULL DEFAULT FALSE,
                    returned_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            `);

            await db.query('CREATE INDEX IF NOT EXISTS idx_coin_idle_deliveries_user ON coin_idle_deliveries (user_id, created_at DESC)');
            await db.query('CREATE INDEX IF NOT EXISTS idx_coin_idle_deliveries_created ON coin_idle_deliveries (created_at DESC)');
            await db.query('CREATE INDEX IF NOT EXISTS idx_users_coin_idle_stage ON users (coin_idle_stage, coin_idle_next_due_at)');
        })().catch((err) => {
            schemaPromise = null;
            throw err;
        });
    }
    return schemaPromise;
}

async function getCoinIdleSettings() {
    await ensureCoinIdleSchema();
    const res = await db.query('SELECT * FROM admin_coin_idle_settings WHERE id = 1');
    const row = res.rows[0] || {};
    return {
        id: 1,
        is_enabled: row.is_enabled !== false,
        min_coin_balance: Number(row.min_coin_balance ?? 10),
        min_inactive_hours: Number(row.min_inactive_hours ?? 24),
        max_inactive_days: Number(row.max_inactive_days ?? 0),
        active_start_minute: Number(row.active_start_minute ?? 1080),
        active_end_minute: Number(row.active_end_minute ?? 1410),
        wave2_delay_minutes: Number(row.wave2_delay_minutes ?? 180),
        wave3_delay_days: Number(row.wave3_delay_days ?? 3),
        wave4_delay_days: Number(row.wave4_delay_days ?? 7),
        normal_templates: normalizeTemplateList(row.normal_templates, DEFAULT_NORMAL_TEMPLATES),
        nudge_templates: normalizeTemplateList(row.nudge_templates, DEFAULT_NUDGE_TEMPLATES),
        updated_at: row.updated_at || null,
    };
}

function resolveTargetOperatorGender(userGenderRaw) {
    const g = String(userGenderRaw || 'erkek').toLocaleLowerCase('tr-TR');
    return (g === 'kadin' || g === 'kadın' || g === 'female') ? 'erkek' : 'kadin';
}

/**
 * Selects the last active opposite-gender operator the user chatted with (or falls back to an active operator if none).
 */
async function selectLastChattedOperator(userId, userGenderRaw) {
    const targetGender = resolveTargetOperatorGender(userGenderRaw);

    const lastChatRes = await db.query(`
        SELECT
            op.id,
            op.username,
            COALESCE(op.display_name, op.name, op.username) AS display_name,
            op.avatar_url,
            c.id AS existing_chat_id
        FROM chats c
        JOIN users op ON c.operator_id = op.id
        JOIN operators o ON o.user_id = op.id
        WHERE c.user_id = $1
          AND op.role = 'operator'
          AND op.account_status = 'active'
          AND LOWER(COALESCE(op.gender, '')) = $2
          AND COALESCE(op.gender, '') != 'coin_bayisi'
        ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC NULLS LAST
        LIMIT 1
    `, [userId, targetGender]);

    if (lastChatRes.rows.length > 0) {
        return lastChatRes.rows[0];
    }

    const fallbackRes = await db.query(`
        SELECT
            op.id,
            op.username,
            COALESCE(op.display_name, op.name, op.username) AS display_name,
            op.avatar_url,
            NULL AS existing_chat_id
        FROM users op
        JOIN operators o ON o.user_id = op.id
        WHERE op.role = 'operator'
          AND op.account_status = 'active'
          AND LOWER(COALESCE(op.gender, '')) = $1
          AND COALESCE(op.gender, '') != 'coin_bayisi'
        ORDER BY RANDOM()
        LIMIT 1
    `, [targetGender]);

    return fallbackRes.rows[0] || null;
}

async function pickMessageForWave(userId, wave, settings) {
    const rawPool = wave <= 1 ? settings.normal_templates : settings.nudge_templates;
    const pool = normalizeTemplateList(rawPool, wave <= 1 ? DEFAULT_NORMAL_TEMPLATES : DEFAULT_NUDGE_TEMPLATES);

    const recentRes = await db.query(
        'SELECT message_text FROM coin_idle_deliveries WHERE user_id = $1 ORDER BY created_at DESC LIMIT 12',
        [userId]
    );
    const usedSet = new Set(recentRes.rows.map((r) => String(r.message_text || '').trim().toLowerCase()));
    const fresh = pool.filter((msg) => !usedSet.has(msg.toLowerCase()));
    const finalPool = fresh.length > 0 ? fresh : pool;
    return finalPool[Math.floor(Math.random() * finalPool.length)];
}

function computeNextDueAt(completedWave, settings) {
    const now = Date.now();
    const startMin = Number(settings.active_start_minute ?? 1080);
    const endMin = Number(settings.active_end_minute ?? 1410);

    if (completedWave === 1) {
        const delayMin = Math.max(60, Number(settings.wave2_delay_minutes ?? 180));
        return snapToWindowTR(new Date(now + delayMin * 60 * 1000), startMin, endMin);
    }
    if (completedWave === 2) {
        const delayDays = Math.max(1, Number(settings.wave3_delay_days ?? 3));
        return snapToWindowTR(new Date(now + delayDays * 24 * 60 * 60 * 1000), startMin, endMin);
    }
    if (completedWave === 3) {
        const delayDays = Math.max(1, Number(settings.wave4_delay_days ?? 7));
        return snapToWindowTR(new Date(now + delayDays * 24 * 60 * 60 * 1000), startMin, endMin);
    }
    return null;
}

/**
 * Resets passive cycle and records return timestamp whenever a previously targeted user reconnects / logs in.
 */
async function onUserReconnectedOrLogin({ userId }) {
    if (!userId) return;
    try {
        await ensureCoinIdleSchema();
        await db.query(`
            UPDATE coin_idle_deliveries
            SET returned_at = NOW()
            WHERE user_id::text = $1::text
              AND returned_at IS NULL
              AND trigger_type != 'manual_test'
              AND created_at > NOW() - INTERVAL '30 days'
        `, [String(userId)]);

        await db.query(`
            UPDATE users
            SET coin_idle_stage = 0,
                coin_idle_last_sent_at = NULL,
                coin_idle_next_due_at = NULL
            WHERE id::text = $1::text
              AND (
                  COALESCE(coin_idle_stage, 0) <> 0
                  OR coin_idle_last_sent_at IS NOT NULL
                  OR coin_idle_next_due_at IS NOT NULL
              )
        `, [String(userId)]);
    } catch (err) {
        console.warn('[COIN_IDLE] onUserReconnectedOrLogin warn:', err.message);
    }
}

async function deliverCoinIdleWave({ io = null, userId, targetWave = null, triggerType = 'auto', bypassChecks = false }) {
    if (!userId) return { sent: false, reason: 'missing_user_id' };
    const userIdStr = String(userId);
    if (inFlightUsers.has(userIdStr)) return { sent: false, reason: 'in_flight' };
    inFlightUsers.add(userIdStr);

    try {
        const settings = await getCoinIdleSettings();
        if (!bypassChecks && !settings.is_enabled) {
            return { sent: false, reason: 'disabled' };
        }

        const userRes = await db.query(`
            SELECT
                u.id, u.username, u.display_name, u.gender, u.balance, u.push_token,
                u.role, u.account_status, u.onboarding_completed, u.last_login_at, u.created_at,
                COALESCE(u.coin_idle_stage, 0)::int AS coin_idle_stage,
                u.coin_idle_last_sent_at, u.coin_idle_next_due_at,
                EXISTS (
                    SELECT 1 FROM payments p
                    WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
                ) AS has_purchase
            FROM users u
            WHERE u.id = $1
            LIMIT 1
        `, [userId]);

        if (userRes.rows.length === 0) return { sent: false, reason: 'user_not_found' };
        const userRow = userRes.rows[0];

        let effectiveStage = Number(userRow.coin_idle_stage || 0);
        const lastActivityMs = new Date(userRow.last_login_at || userRow.created_at || 0).getTime();
        const lastIdleSentMs = userRow.coin_idle_last_sent_at ? new Date(userRow.coin_idle_last_sent_at).getTime() : 0;

        // If user logged in after the last passive message, record return & reset stage
        if (!bypassChecks && lastIdleSentMs > 0 && lastActivityMs > lastIdleSentMs) {
            await onUserReconnectedOrLogin({ userId });
            effectiveStage = 0;
        }

        const isOnline = getOnlineSocketUserIds().includes(userIdStr);

        if (!bypassChecks) {
            if (!['user', 'customer'].includes(String(userRow.role || '').toLowerCase()) || userRow.account_status !== 'active') {
                return { sent: false, reason: 'inactive_or_non_customer' };
            }
            if (isFemaleGender(userRow.gender)) {
                return { sent: false, reason: 'female_excluded' };
            }
            if (!userRow.has_purchase) {
                return { sent: false, reason: 'no_purchase_history' };
            }
            const bal = parseFloat(userRow.balance || 0);
            if (bal <= Number(settings.min_coin_balance || 10)) {
                return { sent: false, reason: 'insufficient_coin_balance' };
            }
            if (isOnline) {
                return { sent: false, reason: 'user_currently_online' };
            }
            if (!userRow.push_token || !String(userRow.push_token).trim()) {
                return { sent: false, reason: 'invalid_or_missing_token' };
            }

            const minInactiveMs = Math.max(1, Number(settings.min_inactive_hours || 24)) * 60 * 60 * 1000;
            if ((Date.now() - lastActivityMs) < minInactiveMs) {
                return { sent: false, reason: 'recently_active' };
            }
            if (Number(settings.max_inactive_days || 0) > 0) {
                const maxInactiveMs = Number(settings.max_inactive_days) * 24 * 60 * 60 * 1000;
                if ((Date.now() - lastActivityMs) > maxInactiveMs) {
                    return { sent: false, reason: 'too_old_inactive' };
                }
            }
            if (effectiveStage >= 4) {
                return { sent: false, reason: 'cycle_completed' };
            }
            if (effectiveStage > 0 && userRow.coin_idle_next_due_at && new Date(userRow.coin_idle_next_due_at).getTime() > Date.now()) {
                return { sent: false, reason: 'not_due_yet' };
            }
        }

        const wave = targetWave || Math.min(4, Math.max(1, effectiveStage + 1));
        const operator = await selectLastChattedOperator(userId, userRow.gender);
        if (!operator) {
            return { sent: false, reason: 'no_eligible_operator' };
        }

        const messageText = await pickMessageForWave(userId, wave, settings);

        // Resolve or create chat
        let chatId = operator.existing_chat_id;
        let createdNewChat = false;
        if (!chatId) {
            const existingChat = await db.query(
                'SELECT id FROM chats WHERE (user_id = $1 AND operator_id = $2) OR (user_id = $2 AND operator_id = $1) LIMIT 1',
                [userId, operator.id]
            );
            if (existingChat.rows.length > 0) {
                chatId = existingChat.rows[0].id;
            } else {
                const createdChat = await db.query(
                    'INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING id',
                    [userId, operator.id]
                );
                chatId = createdChat.rows[0].id;
                createdNewChat = true;
            }
        }

        const opIdStr = String(operator.id);
        const chatIdStr = String(chatId);
        const opDisplayName = operator.display_name || operator.username || 'Fiora';

        // CRITICAL: Send push BEFORE inserting chat message or advancing stage so uninstalled apps are aborted cleanly
        const pushResult = await sendPushNotification(userId, {
            title: opDisplayName,
            body: messageText,
            rawContent: true,
            bypassThrottle: true,
            data: {
                chatId: chatIdStr,
                senderId: opIdStr,
                senderName: opDisplayName,
                senderAvatar: operator.avatar_url,
                type: 'message',
            },
        }).catch((err) => ({ sent: false, error: err.message }));

        if (!bypassChecks && isUninstalledPushResult(pushResult)) {
            if (createdNewChat) {
                await db.query('DELETE FROM chats WHERE id = $1', [chatId]).catch(() => {});
            }
            console.log(`[COIN_IDLE] Atlandı (uygulama silinmiş/token geçersiz): ${userRow.username} (${userIdStr})`);
            return { sent: false, reason: 'app_uninstalled' };
        }

        if (!bypassChecks) {
            const nextDueAt = computeNextDueAt(wave, settings);
            const claimRes = await db.query(`
                UPDATE users
                SET coin_idle_stage = $2,
                    coin_idle_last_sent_at = NOW(),
                    coin_idle_next_due_at = $3
                WHERE id = $1
                  AND COALESCE(coin_idle_stage, 0) = $4
                RETURNING id
            `, [userId, wave, nextDueAt, wave - 1]);

            if (claimRes.rows.length === 0) {
                if (createdNewChat) {
                    await db.query('DELETE FROM chats WHERE id = $1', [chatId]).catch(() => {});
                }
                return { sent: false, reason: 'already_claimed' };
            }
        }

        await ensureMessageAttributionColumns();
        const msgRes = await db.query(
            'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
            [chatId, operator.id, messageText, 'text', 'coin_idle']
        );
        const savedMsg = msgRes.rows[0];

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [messageText, chatId]
        );

        await db.query(`
            INSERT INTO coin_idle_deliveries
                (user_id, operator_id, chat_id, message_id, wave, trigger_type, message_text, user_balance_at_send, push_sent)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [
            userId,
            operator.id,
            chatId,
            savedMsg.id,
            wave,
            triggerType,
            messageText,
            parseFloat(userRow.balance || 0),
            Boolean(pushResult?.sent),
        ]);

        const msgToEmit = {
            ...savedMsg,
            chat_id: chatIdStr,
            type: 'text',
            sender_id: opIdStr,
            sender_name: opDisplayName,
            sender_username: operator.username,
            sender_avatar: operator.avatar_url,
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
        onChatMessagePersisted({ chatId, senderId: operator.id, contentType: 'text', io }).catch(() => {});

        console.log(`[COIN_IDLE] Dalga ${wave} (${triggerType}) [${opDisplayName} -> ${userRow.username} | ${userRow.balance} coin]: "${messageText}"`);

        return {
            sent: true,
            wave,
            operatorId: operator.id,
            operatorName: opDisplayName,
            chatId,
            messageText,
            pushSent: Boolean(pushResult?.sent),
            pushReason: pushResult?.reason || pushResult?.error || null,
        };
    } catch (err) {
        console.error('[COIN_IDLE] deliverCoinIdleWave error:', err.message);
        return { sent: false, reason: 'error', error: err.message };
    } finally {
        inFlightUsers.delete(userIdStr);
    }
}

async function runCoinIdleSweep(io = null, { ignoreWindow = false, triggerType = 'auto' } = {}) {
    try {
        const settings = await getCoinIdleSettings();
        if (!ignoreWindow && !settings.is_enabled) {
            return { skipped: 'disabled', sentCount: 0, waveCounts: { 1: 0, 2: 0, 3: 0, 4: 0 } };
        }
        if (!ignoreWindow && !isInActiveWindow(settings)) {
            return { skipped: 'outside_time_window', sentCount: 0, waveCounts: { 1: 0, 2: 0, 3: 0, 4: 0 } };
        }

        // First mark returns & reset stage for anyone who logged in after a previous idle message
        await db.query(`
            UPDATE coin_idle_deliveries d
            SET returned_at = COALESCE(u.last_login_at, NOW())
            FROM users u
            WHERE d.user_id = u.id
              AND d.returned_at IS NULL
              AND d.trigger_type != 'manual_test'
              AND u.last_login_at IS NOT NULL
              AND u.last_login_at > d.created_at
        `).catch(() => {});

        await db.query(`
            UPDATE users
            SET coin_idle_stage = 0,
                coin_idle_last_sent_at = NULL,
                coin_idle_next_due_at = NULL
            WHERE COALESCE(coin_idle_stage, 0) > 0
              AND coin_idle_last_sent_at IS NOT NULL
              AND last_login_at IS NOT NULL
              AND last_login_at > coin_idle_last_sent_at
        `).catch(() => {});

        const minCoin = Math.max(0, Number(settings.min_coin_balance ?? 10));
        const minHours = Math.max(1, Number(settings.min_inactive_hours ?? 24));
        const maxDays = Math.max(0, Number(settings.max_inactive_days ?? 0));
        const activeOnlineIds = getOnlineSocketUserIds().map(String);

        const maxDaysClause = maxDays > 0
            ? `AND COALESCE(u.last_login_at, u.created_at) > NOW() - ($4 || ' days')::interval`
            : '';
        const params = maxDays > 0
            ? [minCoin, String(minHours), activeOnlineIds, String(maxDays)]
            : [minCoin, String(minHours), activeOnlineIds];

        const candidates = await db.query(`
            SELECT u.id, COALESCE(u.coin_idle_stage, 0)::int AS stage
            FROM users u
            WHERE u.role IN ('user', 'customer')
              AND ${NON_FEMALE_USER_SQL('u')}
              AND COALESCE(u.account_status, 'active') = 'active'
              AND COALESCE(u.onboarding_completed, TRUE) = TRUE
              AND ${PUSH_TOKEN_VALID_SQL('u')}
              AND NOT (u.id::text = ANY($3::text[]))
              AND COALESCE(u.balance, 0) > $1
              AND COALESCE(u.last_login_at, u.created_at) < NOW() - ($2 || ' hours')::interval
              ${maxDaysClause}
              AND EXISTS (
                  SELECT 1 FROM payments p
                  WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
              )
              AND COALESCE(u.coin_idle_stage, 0) < 4
              AND (
                  COALESCE(u.coin_idle_stage, 0) = 0
                  OR (u.coin_idle_next_due_at IS NOT NULL AND u.coin_idle_next_due_at <= NOW())
              )
            ORDER BY COALESCE(u.coin_idle_next_due_at, u.last_login_at, u.created_at) ASC
            LIMIT 40
        `, params);

        const waveCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
        let sentCount = 0;
        let uninstalledSkipped = 0;

        for (const row of candidates.rows) {
            const targetWave = row.stage + 1;
            const res = await deliverCoinIdleWave({
                io,
                userId: row.id,
                targetWave,
                triggerType,
            });
            if (res.sent) {
                sentCount++;
                waveCounts[targetWave] = (waveCounts[targetWave] || 0) + 1;
            } else if (res.reason === 'app_uninstalled') {
                uninstalledSkipped++;
            }
        }

        return { sentCount, waveCounts, uninstalledSkipped };
    } catch (err) {
        console.error('[COIN_IDLE] Sweeper error:', err.message);
        return { sentCount: 0, waveCounts: { 1: 0, 2: 0, 3: 0, 4: 0 }, error: err.message };
    }
}

function startCoinIdleSweeper(io) {
    if (sweeperStarted) return;
    sweeperStarted = true;

    ensureCoinIdleSchema().catch((err) => {
        console.error('[COIN_IDLE] Initial schema init error:', err.message);
    });

    const interval = setInterval(() => {
        runCoinIdleSweep(io).catch(() => {});
    }, 5 * 60 * 1000);
    interval.unref?.();

    const bootTimer = setTimeout(() => {
        runCoinIdleSweep(io).catch(() => {});
    }, 30000);
    bootTimer.unref?.();
}

module.exports = {
    DEFAULT_NORMAL_TEMPLATES,
    DEFAULT_NUDGE_TEMPLATES,
    ensureCoinIdleSchema,
    sanitizeCasualText,
    normalizeTemplateList,
    isInActiveWindow,
    snapToWindowTR,
    getCoinIdleSettings,
    onUserReconnectedOrLogin,
    deliverCoinIdleWave,
    runCoinIdleSweep,
    startCoinIdleSweeper,
};
