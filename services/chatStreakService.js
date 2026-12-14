const db = require('../db');

const TR_TZ = 'Europe/Istanbul';
const MAX_DAILY_REWARD_CHATS = 3;
const SKIP_CONTENT_TYPES = new Set(['call_stub', 'call_audio', 'call_video', 'system']);
const MANAGEMENT_ROLES = new Set(['operator', 'moderator', 'admin', 'super_admin', 'staff']);

const STREAK_MILESTONES = [
    { days: 3, coins: 0, badgeKey: 'fire', badgeTitle: 'Ateş Seri', emoji: '🔥', field: 'milestone_3_claimed' },
    { days: 7, coins: 0, badgeKey: 'gold', badgeTitle: 'Altın Seri', emoji: '🔥', field: 'milestone_7_claimed' },
    { days: 14, coins: 0, badgeKey: 'diamond', badgeTitle: 'Elmas Seri', emoji: '💎', field: 'milestone_14_claimed' },
];

let streakSchemaPromise = null;

async function ensureChatStreakSchema() {
    if (!streakSchemaPromise) {
        streakSchemaPromise = (async () => {
            try {
                await db.query(`
                    CREATE TABLE IF NOT EXISTS chat_streaks (
                        chat_id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        operator_id TEXT NOT NULL,
                        current_streak INTEGER NOT NULL DEFAULT 0,
                        longest_streak INTEGER NOT NULL DEFAULT 0,
                        last_user_msg_date TEXT,
                        last_operator_msg_date TEXT,
                        last_streak_date TEXT,
                        milestone_3_claimed BOOLEAN NOT NULL DEFAULT FALSE,
                        milestone_7_claimed BOOLEAN NOT NULL DEFAULT FALSE,
                        milestone_14_claimed BOOLEAN NOT NULL DEFAULT FALSE,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_chat_streaks_user
                    ON chat_streaks (user_id, last_streak_date)
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_chat_streaks_operator
                    ON chat_streaks (operator_id, last_streak_date)
                `);
                await db.query(`
                    CREATE TABLE IF NOT EXISTS chat_streak_milestone_rewards (
                        id SERIAL PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        chat_id TEXT NOT NULL,
                        milestone_days INTEGER NOT NULL,
                        reward_coins INTEGER NOT NULL,
                        reward_date TEXT NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        UNIQUE (user_id, chat_id, milestone_days)
                    )
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_chat_streak_rewards_user_date
                    ON chat_streak_milestone_rewards (user_id, reward_date)
                `);
            } catch (err) {
                streakSchemaPromise = null;
                throw err;
            }
        })();
    }
    return streakSchemaPromise;
}

async function getIstanbulDates(client = db) {
    const res = await client.query(`
        SELECT
            TO_CHAR((NOW() AT TIME ZONE '${TR_TZ}')::date, 'YYYY-MM-DD') AS today_str,
            TO_CHAR(((NOW() AT TIME ZONE '${TR_TZ}')::date - 1), 'YYYY-MM-DD') AS yesterday_str
    `);
    const row = res.rows?.[0] || {};
    if (row.today_str && row.yesterday_str) {
        return { todayStr: row.today_str, yesterdayStr: row.yesterday_str };
    }
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const yesterdayStr = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    return { todayStr, yesterdayStr };
}

function getStreakTier(streak) {
    if (streak >= 14) return 'diamond';
    if (streak >= 7) return 'gold';
    if (streak >= 3) return 'fire';
    if (streak >= 1) return 'spark';
    return null;
}

function getBadgeLabel(streak, tier) {
    if (!streak || streak < 1) return null;
    if (tier === 'diamond') return `${streak} Günlük Elmas Seri`;
    if (tier === 'gold') return `${streak} Günlük Altın Seri`;
    if (tier === 'fire') return `${streak} Günlük Ateş Seri`;
    return `${streak} Günlük Seri`;
}

function formatChatStreak(row, todayStr, yesterdayStr) {
    const lastStreakDate = row?.last_streak_date || null;
    const lastUserDate = row?.last_user_msg_date || null;
    const lastOperatorDate = row?.last_operator_msg_date || null;
    const rawStreak = parseInt(row?.current_streak || 0, 10);
    const longestStreak = parseInt(row?.longest_streak || 0, 10);

    const isAlive = Boolean(lastStreakDate && (lastStreakDate === todayStr || lastStreakDate === yesterdayStr));
    const streak = isAlive ? rawStreak : 0;
    const completedToday = lastStreakDate === todayStr;
    const userSentToday = lastUserDate === todayStr;
    const operatorSentToday = lastOperatorDate === todayStr;
    const atRisk = streak > 0 && !completedToday;
    const tier = getStreakTier(streak);

    const nextMilestoneObj = STREAK_MILESTONES.find(m => m.days > streak) || null;
    const nextMilestone = nextMilestoneObj
        ? {
            days: nextMilestoneObj.days,
            coins: nextMilestoneObj.coins,
            badgeTitle: nextMilestoneObj.badgeTitle,
            remainingDays: nextMilestoneObj.days - streak,
        }
        : null;

    return {
        streak,
        longestStreak: Math.max(longestStreak, streak),
        completedToday,
        userSentToday,
        operatorSentToday,
        atRisk,
        tier,
        badgeLabel: getBadgeLabel(streak, tier),
        shortLabel: streak > 0 ? `${streak}g` : null,
        nextMilestone,
    };
}

function shiftIsoDate(dateStr, deltaDays) {
    const parts = String(dateStr || '').split('-').map(n => parseInt(n, 10));
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
    return d.toISOString().slice(0, 10);
}

async function backfillChatStreakFromMessages(chat, todayStr, yesterdayStr) {
    try {
        const msgRes = await db.query(
            `SELECT
                TO_CHAR((created_at AT TIME ZONE '${TR_TZ}')::date, 'YYYY-MM-DD') AS msg_date,
                BOOL_OR(sender_id::text = $2::text) AS has_user,
                BOOL_OR(sender_id::text = $3::text) AS has_op
             FROM messages
             WHERE chat_id::text = $1::text
               AND COALESCE(content_type, 'text') NOT IN ('call_stub', 'call_audio', 'call_video', 'system')
               AND created_at >= NOW() - INTERVAL '30 days'
             GROUP BY msg_date
             ORDER BY msg_date DESC`,
            [String(chat.id), String(chat.user_id), String(chat.operator_id)]
        );
        const rows = msgRes.rows || [];
        if (rows.length === 0) return null;

        let lastUserMsgDate = null;
        let lastOpMsgDate = null;
        const mutualSet = new Set();
        let lastStreakDate = null;

        for (const r of rows) {
            const d = r.msg_date;
            if (!d) continue;
            if (r.has_user && !lastUserMsgDate) lastUserMsgDate = d;
            if (r.has_op && !lastOpMsgDate) lastOpMsgDate = d;
            if (r.has_user && r.has_op) {
                mutualSet.add(d);
                if (!lastStreakDate) lastStreakDate = d;
            }
        }

        let currentStreak = 0;
        let cursor = mutualSet.has(todayStr)
            ? todayStr
            : (mutualSet.has(yesterdayStr) ? yesterdayStr : null);
        while (cursor && mutualSet.has(cursor)) {
            currentStreak += 1;
            cursor = shiftIsoDate(cursor, -1);
        }

        const inserted = await db.query(
            `INSERT INTO chat_streaks (
                chat_id, user_id, operator_id, current_streak, longest_streak,
                last_user_msg_date, last_operator_msg_date, last_streak_date
             )
             VALUES ($1, $2, $3, $4, $4, $5, $6, $7)
             ON CONFLICT (chat_id) DO NOTHING
             RETURNING *`,
            [
                String(chat.id),
                String(chat.user_id),
                String(chat.operator_id),
                currentStreak,
                lastUserMsgDate,
                lastOpMsgDate,
                lastStreakDate,
            ]
        );
        if (inserted.rows?.[0]) return inserted.rows[0];

        const fallback = await db.query('SELECT * FROM chat_streaks WHERE chat_id = $1 LIMIT 1', [String(chat.id)]);
        return fallback.rows?.[0] || null;
    } catch (_) {
        return null;
    }
}

async function getChatStreakForUser(chatId, requestingUserId, requestingRole = 'user') {
    await ensureChatStreakSchema();
    const chatIdStr = String(chatId);
    const reqUserStr = String(requestingUserId);
    const roleLower = String(requestingRole || 'user').toLowerCase();

    const chatRes = await db.query(
        'SELECT id, user_id, operator_id FROM chats WHERE id::text = $1::text LIMIT 1',
        [chatIdStr]
    );
    const chat = chatRes.rows?.[0];
    if (!chat) {
        const err = new Error('Sohbet bulunamadı.');
        err.status = 404;
        throw err;
    }

    const isParticipant = String(chat.user_id) === reqUserStr || String(chat.operator_id) === reqUserStr;
    const isAdmin = ['admin', 'super_admin', 'moderator', 'staff'].includes(roleLower);
    if (!isParticipant && !isAdmin) {
        const err = new Error('Bu sohbet serisini görüntüleme yetkiniz yok.');
        err.status = 403;
        throw err;
    }

    const [{ todayStr, yesterdayStr }, streakRes] = await Promise.all([
        getIstanbulDates(),
        db.query('SELECT * FROM chat_streaks WHERE chat_id = $1 LIMIT 1', [chatIdStr]),
    ]);

    let row = streakRes.rows?.[0] || null;
    if (!row) {
        row = await backfillChatStreakFromMessages(chat, todayStr, yesterdayStr);
    }

    return {
        chatId: chatIdStr,
        ...formatChatStreak(row, todayStr, yesterdayStr),
    };
}

async function recordChatStreakOnMessage({ chatId, senderId, contentType = 'text', io = null }) {
    if (!chatId || !senderId) return null;
    const normalizedType = String(contentType || 'text').trim().toLowerCase();
    if (SKIP_CONTENT_TYPES.has(normalizedType)) return null;
    if (!db.pool || typeof db.pool.connect !== 'function') return null;

    await ensureChatStreakSchema();

    const chatIdStr = String(chatId);
    const senderStr = String(senderId);
    const client = await db.pool.connect();

    try {
        await client.query('BEGIN');

        const chatRes = await client.query(
            'SELECT id, user_id, operator_id FROM chats WHERE id::text = $1::text LIMIT 1',
            [chatIdStr]
        );
        const chat = chatRes.rows?.[0];
        if (!chat) {
            await client.query('ROLLBACK');
            return null;
        }

        const chatUserId = String(chat.user_id);
        const chatOpId = String(chat.operator_id);
        let senderSide = null;
        if (senderStr === chatUserId) senderSide = 'user';
        else if (senderStr === chatOpId) senderSide = 'operator';

        if (!senderSide) {
            await client.query('ROLLBACK');
            return null;
        }

        const { todayStr, yesterdayStr } = await getIstanbulDates(client);

        await client.query(
            `INSERT INTO chat_streaks (chat_id, user_id, operator_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (chat_id) DO NOTHING`,
            [chatIdStr, chatUserId, chatOpId]
        );

        const lockRes = await client.query(
            'SELECT * FROM chat_streaks WHERE chat_id = $1 FOR UPDATE',
            [chatIdStr]
        );
        const row = lockRes.rows[0];

        const nextUserDate = senderSide === 'user' ? todayStr : (row.last_user_msg_date || null);
        const nextOpDate = senderSide === 'operator' ? todayStr : (row.last_operator_msg_date || null);

        const prevLastStreakDate = row.last_streak_date || null;
        const prevStreak = parseInt(row.current_streak || 0, 10);
        const prevLongest = parseInt(row.longest_streak || 0, 10);

        const bothSentToday = nextUserDate === todayStr && nextOpDate === todayStr;
        const alreadyCompletedToday = prevLastStreakDate === todayStr;

        let nextStreak = prevStreak;
        let nextLastStreakDate = prevLastStreakDate;

        if (bothSentToday && !alreadyCompletedToday) {
            nextStreak = prevLastStreakDate === yesterdayStr ? prevStreak + 1 : 1;
            nextLastStreakDate = todayStr;
        } else if (prevLastStreakDate !== todayStr && prevLastStreakDate !== yesterdayStr) {
            nextStreak = 0;
        }

        const nextLongest = Math.max(prevLongest, nextStreak);
        const milestoneFlags = {
            milestone_3_claimed: Boolean(row.milestone_3_claimed),
            milestone_7_claimed: Boolean(row.milestone_7_claimed),
            milestone_14_claimed: Boolean(row.milestone_14_claimed),
        };

        let milestoneAwarded = null;
        let milestoneBadgeUnlocked = null;
        let dailyRewardCapReached = false;

        if (bothSentToday && !alreadyCompletedToday) {
            const reachedMilestone = STREAK_MILESTONES.find(
                m => nextStreak >= m.days && !milestoneFlags[m.field]
            );

            if (reachedMilestone) {
                milestoneFlags[reachedMilestone.field] = true;
                milestoneBadgeUnlocked = {
                    days: reachedMilestone.days,
                    badgeKey: reachedMilestone.badgeKey,
                    badgeTitle: reachedMilestone.badgeTitle,
                    emoji: reachedMilestone.emoji,
                };

                const customerRes = await client.query(
                    'SELECT id, role FROM users WHERE id::text = $1::text LIMIT 1',
                    [chatUserId]
                );
                const customer = customerRes.rows?.[0];
                const isCustomer = customer && !MANAGEMENT_ROLES.has(String(customer.role || 'user').toLowerCase());

                if (isCustomer && reachedMilestone.coins > 0) {
                    const capRes = await client.query(
                        `SELECT COUNT(DISTINCT chat_id)::int AS cnt
                         FROM chat_streak_milestone_rewards
                         WHERE user_id = $1 AND reward_date = $2`,
                        [chatUserId, todayStr]
                    );
                    const rewardedChatsToday = parseInt(capRes.rows?.[0]?.cnt || 0, 10);

                    if (rewardedChatsToday < MAX_DAILY_REWARD_CHATS) {
                        const rewardIns = await client.query(
                            `INSERT INTO chat_streak_milestone_rewards (user_id, chat_id, milestone_days, reward_coins, reward_date)
                             VALUES ($1, $2, $3, $4, $5)
                             ON CONFLICT (user_id, chat_id, milestone_days) DO NOTHING
                             RETURNING id`,
                            [chatUserId, chatIdStr, reachedMilestone.days, reachedMilestone.coins, todayStr]
                        );

                        if (rewardIns.rows.length > 0) {
                            const balRes = await client.query(
                                `UPDATE users
                                 SET balance = COALESCE(balance, 0) + $1
                                 WHERE id::text = $2::text
                                 RETURNING balance`,
                                [reachedMilestone.coins, chatUserId]
                            );
                            const newBalance = parseFloat(balRes.rows?.[0]?.balance || 0);

                            await client.query(
                                'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
                                [
                                    customer.id,
                                    reachedMilestone.coins,
                                    'chat_streak_milestone',
                                    `Sohbet Serisi (${reachedMilestone.days} Günlük ${reachedMilestone.badgeTitle})`,
                                ]
                            );

                            milestoneAwarded = {
                                days: reachedMilestone.days,
                                coins: reachedMilestone.coins,
                                badgeKey: reachedMilestone.badgeKey,
                                badgeTitle: reachedMilestone.badgeTitle,
                                emoji: reachedMilestone.emoji,
                                newBalance,
                            };
                        }
                    } else {
                        dailyRewardCapReached = true;
                    }
                }
            }
        }

        const updatedRes = await client.query(
            `UPDATE chat_streaks
             SET current_streak = $2,
                 longest_streak = $3,
                 last_user_msg_date = $4,
                 last_operator_msg_date = $5,
                 last_streak_date = $6,
                 milestone_3_claimed = $7,
                 milestone_7_claimed = $8,
                 milestone_14_claimed = $9,
                 updated_at = NOW()
             WHERE chat_id = $1
             RETURNING *`,
            [
                chatIdStr,
                nextStreak,
                nextLongest,
                nextUserDate,
                nextOpDate,
                nextLastStreakDate,
                milestoneFlags.milestone_3_claimed,
                milestoneFlags.milestone_7_claimed,
                milestoneFlags.milestone_14_claimed,
            ]
        );

        await client.query('COMMIT');

        const formatted = formatChatStreak(updatedRes.rows[0], todayStr, yesterdayStr);
        const payload = {
            chatId: chatIdStr,
            ...formatted,
            milestoneAwarded,
            milestoneBadgeUnlocked,
            dailyRewardCapReached,
        };

        if (io) {
            if (milestoneAwarded?.newBalance !== undefined) {
                io.to(chatUserId).emit('balance_update', {
                    userId: chat.user_id,
                    newBalance: milestoneAwarded.newBalance,
                });
                io.emit('admin_balance_update', {
                    userId: chat.user_id,
                    newBalance: milestoneAwarded.newBalance,
                });
            }
            io.to(chatIdStr).emit('chat_streak_updated', payload);
            io.to(chatUserId).emit('chat_streak_updated', payload);
            io.to(chatOpId).emit('chat_streak_updated', payload);
        }

        return payload;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[CHAT_STREAK] Record error:', err.message);
        return null;
    } finally {
        client.release();
    }
}

module.exports = {
    STREAK_MILESTONES,
    MAX_DAILY_REWARD_CHATS,
    ensureChatStreakSchema,
    getIstanbulDates,
    formatChatStreak,
    getChatStreakForUser,
    recordChatStreakOnMessage,
};

