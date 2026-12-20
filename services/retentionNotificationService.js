const db = require('../db');
const { sendPushNotification } = require('../utils/notificationUtils');
const { getActiveCustomerIds } = require('../utils/autoMessageSystem');
const { ensureChatStreakSchema } = require('./chatStreakService');
const { NON_FEMALE_USER_SQL } = require('../utils/helpers');

const TR_TZ = 'Europe/Istanbul';
const MAX_DAILY_RETENTION_PUSHES = 2;

const RETENTION_PUSH_TYPES = {
    DAILY_STREAK_RESCUE: 'daily_streak_rescue',
    CHAT_STREAK_RESCUE: 'chat_streak_rescue',
    VIP_BOOST_REMINDER: 'vip_boost_reminder',
    FAVORITE_ONLINE: 'favorite_online',
};

let retentionSchemaPromise = null;
let sweeperTimer = null;
let isSweepRunning = false;
const PUSH_BATCH_CONCURRENCY = 10;

async function ensureRetentionNotificationSchema() {
    if (!retentionSchemaPromise) {
        retentionSchemaPromise = (async () => {
            try {
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS notification_preferences JSONB');
                await db.query(`
                    CREATE TABLE IF NOT EXISTS retention_push_logs (
                        id SERIAL PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        push_type TEXT NOT NULL,
                        target_key TEXT NOT NULL DEFAULT '',
                        push_date TEXT NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_retention_push_logs_user_date
                    ON retention_push_logs (user_id, push_date)
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_retention_push_logs_dedup
                    ON retention_push_logs (user_id, push_type, target_key, created_at DESC)
                `);
            } catch (err) {
                retentionSchemaPromise = null;
                throw err;
            }
        })();
    }
    return retentionSchemaPromise;
}

function getIstanbulClock(dateInput = new Date()) {
    const trNow = new Date(dateInput.toLocaleString('en-US', { timeZone: TR_TZ }));
    const y = trNow.getFullYear();
    const m = String(trNow.getMonth() + 1).padStart(2, '0');
    const d = String(trNow.getDate()).padStart(2, '0');
    const todayStr = `${y}-${m}-${d}`;

    const yest = new Date(trNow.getTime() - 24 * 60 * 60 * 1000);
    const yy = yest.getFullYear();
    const ym = String(yest.getMonth() + 1).padStart(2, '0');
    const yd = String(yest.getDate()).padStart(2, '0');
    const yesterdayStr = `${yy}-${ym}-${yd}`;

    return {
        hour: trNow.getHours(),
        minute: trNow.getMinutes(),
        todayStr,
        yesterdayStr,
    };
}

function isQuietHours(clock) {
    return clock.hour >= 0 && clock.hour < 9;
}

function isTypeInTimeWindow(pushType, clock) {
    if (isQuietHours(clock)) return false;
    const totalMinutes = clock.hour * 60 + clock.minute;

    if (pushType === RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE) {
        return totalMinutes >= (21 * 60 + 30); // 21:30 - 23:59 TR (~2.5h before reset)
    }
    if (pushType === RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE) {
        return totalMinutes >= (21 * 60); // 21:00 - 23:59 TR
    }
    if (pushType === RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER) {
        return totalMinutes >= (19 * 60); // 19:00 - 23:59 TR
    }
    if (pushType === RETENTION_PUSH_TYPES.FAVORITE_ONLINE) {
        return totalMinutes >= (9 * 60); // 09:00 - 23:59 TR
    }
    return false;
}

function isRetentionAllowedForUser(rawPrefs, pushType) {
    if (!rawPrefs || typeof rawPrefs !== 'object') return true;
    if (rawPrefs.all === false) return false;
    if (rawPrefs.reminders === false) return false;
    if (pushType === RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE && rawPrefs.messages === false) return false;
    if (pushType === RETENTION_PUSH_TYPES.FAVORITE_ONLINE && rawPrefs.matching === false) return false;
    return true;
}

function buildRetentionPayload(candidate) {
    const type = candidate.pushType;
    if (type === RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE) {
        const streak = parseInt(candidate.current_streak || 1, 10);
        return {
            title: 'Serin sıfırlanmadan yakala! 🔥',
            body: `${streak} günlük giriş serin yakında sıfırlanacak, hemen girip coinini al!`,
            data: {
                type,
                streak: String(streak),
            },
        };
    }

    if (type === RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE) {
        const opName = candidate.operator_name || 'Arkadaşın';
        const streak = parseInt(candidate.current_streak || 2, 10);
        return {
            title: `${opName} ile sohbet serin tehlikede 🔥`,
            body: `${streak} günlük seriniz gece sıfırlanacak, bir mesaj atıp koru!`,
            data: {
                type,
                chatId: String(candidate.chat_id),
                senderId: String(candidate.operator_id),
                senderName: opName,
                senderAvatar: candidate.operator_avatar || '',
            },
        };
    }

    if (type === RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER) {
        return {
            title: 'Ücretsiz VIP Boost hakkın seni bekliyor 🚀',
            body: 'Bugünkü ücretsiz VIP öne çıkarma hakkını gün bitmeden kullan, daha fazla eşleşme al!',
            data: {
                type,
                vipLevel: String(candidate.vip_level || 1),
            },
        };
    }

    if (type === RETENTION_PUSH_TYPES.FAVORITE_ONLINE) {
        const opName = candidate.operator_name || 'Favorin';
        return {
            title: `Favorin ${opName} şu an çevrimiçi ✨`,
            body: 'Şimdi sohbet başlatmak için harika bir an!',
            data: {
                type,
                operatorId: String(candidate.operator_id),
                operatorName: opName,
                operatorAvatar: candidate.operator_avatar || '',
            },
        };
    }

    return null;
}

async function queryDailyStreakRescueCandidates({ todayStr, yesterdayStr, activeIds }) {
    try {
        const res = await db.query(
            `SELECT
                u.id AS user_id,
                u.notification_preferences,
                dls.current_streak
             FROM users u
             JOIN daily_login_streaks dls ON dls.user_id = u.id::text
             WHERE u.role = 'user'
               AND ${NON_FEMALE_USER_SQL('u')}
               AND COALESCE(u.account_status, 'active') = 'active'
               AND COALESCE(u.last_login_at, u.created_at) >= NOW() - INTERVAL '14 days'
               AND u.push_token IS NOT NULL
               AND TRIM(u.push_token) <> ''
               AND NOT (u.id::text = ANY($1::text[]))
               AND dls.last_claim_date = $2
               AND dls.current_streak >= 1
               AND NOT EXISTS (
                   SELECT 1 FROM retention_push_logs r
                   WHERE r.user_id = u.id::text
                     AND r.push_type = $3
                     AND r.push_date = $4
               )
             ORDER BY dls.current_streak DESC
             LIMIT 150`,
            [activeIds, yesterdayStr, RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE, todayStr]
        );
        return res.rows.map(row => ({
            ...row,
            pushType: RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE,
            targetKey: 'daily_streak',
        }));
    } catch (_) {
        return [];
    }
}

async function queryChatStreakRescueCandidates({ todayStr, yesterdayStr, activeIds }) {
    try {
        await ensureChatStreakSchema();
        const res = await db.query(
            `SELECT DISTINCT ON (u.id)
                u.id AS user_id,
                u.notification_preferences,
                cs.chat_id,
                cs.operator_id,
                cs.current_streak,
                COALESCE(op.display_name, op.username, 'Fiora') AS operator_name,
                op.avatar_url AS operator_avatar
             FROM chat_streaks cs
             JOIN users u ON u.id::text = cs.user_id
             JOIN users op ON op.id::text = cs.operator_id
             WHERE u.role = 'user'
               AND ${NON_FEMALE_USER_SQL('u')}
               AND COALESCE(u.account_status, 'active') = 'active'
               AND COALESCE(u.last_login_at, u.created_at) >= NOW() - INTERVAL '14 days'
               AND u.push_token IS NOT NULL
               AND TRIM(u.push_token) <> ''
               AND NOT (u.id::text = ANY($1::text[]))
               AND cs.last_streak_date = $2
               AND cs.current_streak >= 2
               AND COALESCE(cs.last_user_msg_date, '') <> $3
               AND NOT EXISTS (
                   SELECT 1 FROM retention_push_logs r
                   WHERE r.user_id = u.id::text
                     AND r.push_type = $4
                     AND r.push_date = $3
               )
             ORDER BY u.id, cs.current_streak DESC
             LIMIT 150`,
            [activeIds, yesterdayStr, todayStr, RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE]
        );
        return res.rows.map(row => ({
            ...row,
            pushType: RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE,
            targetKey: String(row.chat_id),
        }));
    } catch (_) {
        return [];
    }
}

async function queryVipBoostReminderCandidates({ todayStr, activeIds }) {
    try {
        const res = await db.query(
            `SELECT
                u.id AS user_id,
                u.notification_preferences,
                u.vip_level
             FROM users u
             WHERE u.role = 'user'
               AND ${NON_FEMALE_USER_SQL('u')}
               AND COALESCE(u.account_status, 'active') = 'active'
               AND COALESCE(u.last_login_at, u.created_at) >= NOW() - INTERVAL '14 days'
               AND u.push_token IS NOT NULL
               AND TRIM(u.push_token) <> ''
               AND NOT (u.id::text = ANY($1::text[]))
               AND COALESCE(u.vip_level, 0) >= 1
               AND NOT EXISTS (
                   SELECT 1 FROM daily_vip_boost_claims c
                   WHERE c.user_id::text = u.id::text
                     AND c.claimed_at >= (NOW() AT TIME ZONE '${TR_TZ}')::date
               )
               AND NOT EXISTS (
                   SELECT 1 FROM retention_push_logs r
                   WHERE r.user_id = u.id::text
                     AND r.push_type = $2
                     AND r.push_date = $3
               )
             ORDER BY u.vip_level DESC
             LIMIT 150`,
            [activeIds, RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER, todayStr]
        );
        return res.rows.map(row => ({
            ...row,
            pushType: RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER,
            targetKey: 'vip_boost',
        }));
    } catch (_) {
        return [];
    }
}

async function queryFavoriteOnlineCandidates({ todayStr, activeIds }) {
    try {
        const res = await db.query(
            `SELECT DISTINCT ON (u.id)
                u.id AS user_id,
                u.notification_preferences,
                op.id AS operator_id,
                COALESCE(op.display_name, op.username, 'Favorin') AS operator_name,
                op.avatar_url AS operator_avatar
             FROM favorites f
             JOIN users u ON u.id::text = f.user_id::text
             JOIN users op ON op.id::text = f.target_user_id::text
             JOIN operators o ON o.user_id::text = op.id::text
             WHERE u.role = 'user'
               AND ${NON_FEMALE_USER_SQL('u')}
               AND COALESCE(u.account_status, 'active') = 'active'
               AND COALESCE(u.last_login_at, u.created_at) >= NOW() - INTERVAL '14 days'
               AND u.push_token IS NOT NULL
               AND TRIM(u.push_token) <> ''
               AND NOT (u.id::text = ANY($1::text[]))
               AND o.is_online = TRUE
               AND COALESCE(op.account_status, 'active') = 'active'
               AND NOT EXISTS (
                   SELECT 1 FROM retention_push_logs r
                   WHERE r.user_id = u.id::text
                     AND r.push_type = $2
                     AND r.push_date = $3
               )
               AND NOT EXISTS (
                   SELECT 1 FROM retention_push_logs r2
                   WHERE r2.user_id = u.id::text
                     AND r2.push_type = $2
                     AND r2.target_key = op.id::text
                     AND r2.created_at >= NOW() - INTERVAL '24 hours'
               )
             ORDER BY u.id, o.last_active_at DESC NULLS LAST
             LIMIT 150`,
            [activeIds, RETENTION_PUSH_TYPES.FAVORITE_ONLINE, todayStr]
        );
        return res.rows.map(row => ({
            ...row,
            pushType: RETENTION_PUSH_TYPES.FAVORITE_ONLINE,
            targetKey: String(row.operator_id),
        }));
    } catch (_) {
        return [];
    }
}

async function runRetentionNotificationSweep(options = {}) {
    if (isSweepRunning) {
        return { skipped: 'already_running', sentCount: 0 };
    }
    isSweepRunning = true;
    try {
        await ensureRetentionNotificationSchema();
        const clock = options.clock || getIstanbulClock();
        const ignoreTimeWindow = Boolean(options.ignoreTimeWindow);

        if (!ignoreTimeWindow && isQuietHours(clock)) {
            return { skipped: 'quiet_hours', sentCount: 0 };
        }

        const activeIds = (options.activeIds || getActiveCustomerIds()).map(String);
        const { todayStr, yesterdayStr } = clock;

        const tasks = [];
        if (ignoreTimeWindow || isTypeInTimeWindow(RETENTION_PUSH_TYPES.DAILY_STREAK_RESCUE, clock)) {
            tasks.push(queryDailyStreakRescueCandidates({ todayStr, yesterdayStr, activeIds }));
        }
        if (ignoreTimeWindow || isTypeInTimeWindow(RETENTION_PUSH_TYPES.CHAT_STREAK_RESCUE, clock)) {
            tasks.push(queryChatStreakRescueCandidates({ todayStr, yesterdayStr, activeIds }));
        }
        if (ignoreTimeWindow || isTypeInTimeWindow(RETENTION_PUSH_TYPES.VIP_BOOST_REMINDER, clock)) {
            tasks.push(queryVipBoostReminderCandidates({ todayStr, activeIds }));
        }
        if (ignoreTimeWindow || isTypeInTimeWindow(RETENTION_PUSH_TYPES.FAVORITE_ONLINE, clock)) {
            tasks.push(queryFavoriteOnlineCandidates({ todayStr, activeIds }));
        }

        if (tasks.length === 0) {
            return { skipped: 'no_active_window', sentCount: 0 };
        }

        const candidateGroups = await Promise.all(tasks);
        const allCandidates = candidateGroups.flat();
        if (allCandidates.length === 0) {
            return { sentCount: 0 };
        }

        const candidateUserIds = [...new Set(allCandidates.map(c => String(c.user_id)))];
        const countRes = await db.query(
            `SELECT user_id, COUNT(*)::int AS cnt
             FROM retention_push_logs
             WHERE user_id = ANY($1::text[]) AND push_date = $2
             GROUP BY user_id`,
            [candidateUserIds, todayStr]
        );
        const dailyCounts = new Map(
            (countRes.rows || []).map(r => [String(r.user_id), parseInt(r.cnt || 0, 10)])
        );

        const dispatchQueue = [];
        const reservedPerUserType = new Set();
        for (const candidate of allCandidates) {
            const uid = String(candidate.user_id);
            const dedupKey = `${uid}:${candidate.pushType}`;
            if (reservedPerUserType.has(dedupKey)) continue;
            const usedToday = dailyCounts.get(uid) || 0;
            if (usedToday >= MAX_DAILY_RETENTION_PUSHES) continue;
            if (!isRetentionAllowedForUser(candidate.notification_preferences, candidate.pushType)) continue;

            const payload = buildRetentionPayload(candidate);
            if (!payload) continue;

            reservedPerUserType.add(dedupKey);
            dailyCounts.set(uid, usedToday + 1);
            dispatchQueue.push({ candidate, uid, payload });
        }

        let sentCount = 0;
        for (let i = 0; i < dispatchQueue.length; i += PUSH_BATCH_CONCURRENCY) {
            const chunk = dispatchQueue.slice(i, i + PUSH_BATCH_CONCURRENCY);
            const results = await Promise.allSettled(
                chunk.map(async ({ candidate, uid, payload }) => {
                    const pushResult = await sendPushNotification(candidate.user_id, {
                        ...payload,
                        bypassThrottle: true,
                    }).catch(() => ({ sent: false }));

                    if (pushResult?.sent) {
                        await db.query(
                            `INSERT INTO retention_push_logs (user_id, push_type, target_key, push_date)
                             VALUES ($1, $2, $3, $4)`,
                            [uid, candidate.pushType, candidate.targetKey || '', todayStr]
                        ).catch(() => {});
                        return true;
                    }
                    return false;
                })
            );
            for (const r of results) {
                if (r.status === 'fulfilled' && r.value === true) sentCount += 1;
            }
        }

        return { sentCount };
    } catch (err) {
        console.warn('[RETENTION_PUSH] Sweep error:', err.message);
        return { sentCount: 0, error: err.message };
    } finally {
        isSweepRunning = false;
    }
}

function startRetentionNotificationSweeper() {
    if (sweeperTimer) return;
    sweeperTimer = setInterval(() => {
        runRetentionNotificationSweep().catch(() => {});
    }, 15 * 60 * 1000);
    sweeperTimer.unref?.();
    const initialTimer = setTimeout(() => {
        runRetentionNotificationSweep().catch(() => {});
    }, 2 * 60 * 1000);
    initialTimer.unref?.();
}

module.exports = {
    RETENTION_PUSH_TYPES,
    MAX_DAILY_RETENTION_PUSHES,
    ensureRetentionNotificationSchema,
    getIstanbulClock,
    isQuietHours,
    isTypeInTimeWindow,
    isRetentionAllowedForUser,
    buildRetentionPayload,
    runRetentionNotificationSweep,
    startRetentionNotificationSweeper,
};

