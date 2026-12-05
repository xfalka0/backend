const db = require('../db');

const TR_TZ = 'Europe/Istanbul';
const MAX_DAILY_INTIMACY_REWARD_CHATS = 2;
const SKIP_CONTENT_TYPES = new Set(['call_stub', 'call_audio', 'call_video', 'system']);
const MEDIA_CONTENT_TYPES = new Set(['image', 'locked_image', 'video', 'locked_video', 'audio', 'location']);
const MANAGEMENT_ROLES = new Set(['operator', 'moderator', 'admin', 'super_admin', 'staff']);

const INTIMACY_LEVELS = [
    { level: 1, key: 'tanisma', title: 'Tanışma', minXp: 0, bonusCoins: 0, claimField: null },
    { level: 2, key: 'samimiyet', title: 'Samimiyet', minXp: 100, bonusCoins: 5, claimField: 'level_2_claimed' },
    { level: 3, key: 'yakinlasma', title: 'Yakınlaşma', minXp: 400, bonusCoins: 15, claimField: 'level_3_claimed' },
    { level: 4, key: 'ozel_bag', title: 'Özel Bağ', minXp: 1200, bonusCoins: 40, claimField: 'level_4_claimed' },
];

let intimacySchemaPromise = null;

async function ensureChatIntimacySchema() {
    if (!intimacySchemaPromise) {
        intimacySchemaPromise = (async () => {
            try {
                await db.query(`
                    CREATE TABLE IF NOT EXISTS chat_intimacy (
                        chat_id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        operator_id TEXT NOT NULL,
                        xp INTEGER NOT NULL DEFAULT 0,
                        precise_xp NUMERIC(12, 2) NOT NULL DEFAULT 0,
                        level INTEGER NOT NULL DEFAULT 1,
                        total_messages INTEGER NOT NULL DEFAULT 0,
                        total_gifts_xp INTEGER NOT NULL DEFAULT 0,
                        total_call_xp INTEGER NOT NULL DEFAULT 0,
                        level_2_claimed BOOLEAN NOT NULL DEFAULT FALSE,
                        level_3_claimed BOOLEAN NOT NULL DEFAULT FALSE,
                        level_4_claimed BOOLEAN NOT NULL DEFAULT FALSE,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
                await db.query(`
                    ALTER TABLE chat_intimacy
                    ADD COLUMN IF NOT EXISTS precise_xp NUMERIC(12, 2) NOT NULL DEFAULT 0
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_chat_intimacy_pair
                    ON chat_intimacy (user_id, operator_id)
                `);
                await db.query(`
                    CREATE TABLE IF NOT EXISTS chat_intimacy_rewards (
                        id SERIAL PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        chat_id TEXT NOT NULL,
                        level INTEGER NOT NULL,
                        reward_coins INTEGER NOT NULL,
                        reward_date TEXT NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        UNIQUE (user_id, chat_id, level)
                    )
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_chat_intimacy_rewards_user_date
                    ON chat_intimacy_rewards (user_id, reward_date)
                `);
            } catch (err) {
                intimacySchemaPromise = null;
                throw err;
            }
        })();
    }
    return intimacySchemaPromise;
}

async function getIstanbulTodayStr(client = db) {
    const res = await client.query(`
        SELECT TO_CHAR((NOW() AT TIME ZONE '${TR_TZ}')::date, 'YYYY-MM-DD') AS today_str
    `);
    return res.rows?.[0]?.today_str || new Date().toISOString().slice(0, 10);
}

function resolveIntimacyTier(xp = 0) {
    const safeXp = Math.max(0, parseInt(xp || 0, 10));
    let current = INTIMACY_LEVELS[0];
    for (const tier of INTIMACY_LEVELS) {
        if (safeXp >= tier.minXp) current = tier;
    }
    return current;
}

function formatIntimacyPayload(row = null) {
    const rawPrecise = row?.precise_xp !== undefined && row?.precise_xp !== null
        ? parseFloat(row.precise_xp)
        : parseFloat(row?.xp || 0);
    const preciseXp = Number(Math.max(0, Number.isFinite(rawPrecise) ? rawPrecise : 0).toFixed(2));
    const xp = Math.max(0, parseInt(row?.xp ?? Math.floor(preciseXp), 10));
    const current = resolveIntimacyTier(Math.max(xp, Math.floor(preciseXp)));
    const nextTier = INTIMACY_LEVELS.find(t => t.level === current.level + 1) || null;

    let progressPercent = 100;
    if (nextTier) {
        const span = Math.max(1, nextTier.minXp - current.minXp);
        const gainedInTier = Math.max(0, preciseXp - current.minXp);
        progressPercent = Math.max(0, Math.min(100, Math.round((gainedInTier / span) * 100)));
    }

    return {
        xp,
        preciseXp,
        level: current.level,
        key: current.key,
        title: current.title,
        progressPercent,
        totalMessages: parseInt(row?.total_messages || 0, 10),
        totalGiftsXp: parseInt(row?.total_gifts_xp || 0, 10),
        totalCallXp: parseInt(row?.total_call_xp || 0, 10),
        nextLevel: nextTier
            ? {
                level: nextTier.level,
                key: nextTier.key,
                title: nextTier.title,
                minXp: nextTier.minXp,
                bonusCoins: nextTier.bonusCoins,
                remainingXp: Math.max(0, Number((nextTier.minXp - preciseXp).toFixed(2))),
            }
            : null,
        levels: INTIMACY_LEVELS.map(t => ({
            level: t.level,
            key: t.key,
            title: t.title,
            minXp: t.minXp,
            bonusCoins: t.bonusCoins,
            unlocked: current.level >= t.level,
        })),
    };
}

function computeMessageIntimacyXp(contentType = 'text', giftCost = 0, contentLength = 0) {
    const type = String(contentType || 'text').trim().toLowerCase();
    if (SKIP_CONTENT_TYPES.has(type)) return 0;
    if (type === 'gift') {
        return Number(Math.max(20, parseFloat(giftCost || 0) || 20).toFixed(2));
    }
    const len = Math.max(0, parseInt(contentLength || 0, 10));
    if (MEDIA_CONTENT_TYPES.has(type)) {
        const frac = len > 0 ? Math.min(89, (len % 77) + 12) / 100 : 0.35;
        return Number((20 + frac).toFixed(2));
    }
    const frac = len > 0 ? Math.min(89, Math.max(5, len)) / 100 : 0;
    return Number((10 + frac).toFixed(2));
}

function computeCallIntimacyXp(durationSeconds = 0) {
    const sec = Math.max(0, parseInt(durationSeconds || 0, 10));
    if (sec < 10) return 0;
    return Number(Math.max(15, (sec / 60) * 30).toFixed(2));
}

async function backfillChatIntimacyFromMessages(chat) {
    try {
        const summaryRes = await db.query(
            `SELECT
                COUNT(*) FILTER (WHERE COALESCE(m.content_type, 'text') NOT IN ('call_stub', 'call_audio', 'call_video', 'system'))::int AS msg_count,
                COALESCE(SUM(
                    CASE
                        WHEN m.content_type = 'gift' THEN GREATEST(20, COALESCE(g.cost, 20))
                        WHEN m.content_type IN ('image', 'locked_image', 'video', 'locked_video', 'audio', 'location') THEN 20.35
                        WHEN COALESCE(m.content_type, 'text') NOT IN ('call_stub', 'call_audio', 'call_video', 'system')
                            THEN 10 + LEAST(89, GREATEST(5, LENGTH(TRIM(COALESCE(m.content, ''))))) / 100.0
                        ELSE 0
                    END
                ), 0) AS total_precise_xp
             FROM messages m
             LEFT JOIN gifts g ON m.gift_id::text = g.id::text
             WHERE m.chat_id::text = $1::text`,
            [String(chat.id)]
        );
        const msgCount = parseInt(summaryRes.rows?.[0]?.msg_count || 0, 10);
        if (msgCount <= 0) return null;

        const preciseXp = Number(Math.max(0, parseFloat(summaryRes.rows?.[0]?.total_precise_xp || 0)).toFixed(2));
        const xp = Math.floor(preciseXp);
        const tier = resolveIntimacyTier(xp);

        const inserted = await db.query(
            `INSERT INTO chat_intimacy (chat_id, user_id, operator_id, xp, precise_xp, level, total_messages)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (chat_id) DO NOTHING
             RETURNING *`,
            [String(chat.id), String(chat.user_id), String(chat.operator_id), xp, preciseXp, tier.level, msgCount]
        );
        if (inserted.rows?.[0]) return inserted.rows[0];

        const existing = await db.query('SELECT * FROM chat_intimacy WHERE chat_id = $1 LIMIT 1', [String(chat.id)]);
        return existing.rows?.[0] || null;
    } catch (_) {
        return null;
    }
}

async function getChatIntimacyForUser(chatId, requestingUserId, requestingRole = 'user') {
    await ensureChatIntimacySchema();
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
        const err = new Error('Bu yakınlık bilgisini görüntüleme yetkiniz yok.');
        err.status = 403;
        throw err;
    }

    const rowRes = await db.query('SELECT * FROM chat_intimacy WHERE chat_id = $1 LIMIT 1', [chatIdStr]);
    let row = rowRes.rows?.[0] || null;
    if (!row) {
        row = await backfillChatIntimacyFromMessages(chat);
    }
    return {
        chatId: chatIdStr,
        ...formatIntimacyPayload(row),
    };
}

async function getPartnerIntimacyForUser(userId, partnerId) {
    await ensureChatIntimacySchema();
    const userIdStr = String(userId);
    const partnerIdStr = String(partnerId);

    const chatRes = await db.query(
        `SELECT id, user_id, operator_id
         FROM chats
         WHERE (user_id::text = $1::text AND operator_id::text = $2::text)
            OR (user_id::text = $2::text AND operator_id::text = $1::text)
         ORDER BY last_message_at DESC NULLS LAST
         LIMIT 1`,
        [userIdStr, partnerIdStr]
    );

    const chat = chatRes.rows?.[0];
    const chatId = chat?.id ? String(chat.id) : null;
    if (!chatId) {
        return {
            chatId: null,
            ...formatIntimacyPayload(null),
        };
    }

    const rowRes = await db.query('SELECT * FROM chat_intimacy WHERE chat_id = $1 LIMIT 1', [chatId]);
    let row = rowRes.rows?.[0] || null;
    if (!row) {
        row = await backfillChatIntimacyFromMessages(chat);
    }
    return {
        chatId,
        ...formatIntimacyPayload(row),
    };
}

async function addIntimacyXp({
    chatId,
    xpToAdd,
    source = 'message', // 'message' | 'gift' | 'call' | 'unlock'
    io = null,
}) {
    const safeAdd = Number(Math.max(0, parseFloat(xpToAdd || 0)).toFixed(2));
    if (!chatId || safeAdd <= 0) return null;
    if (!db.pool || typeof db.pool.connect !== 'function') return null;

    await ensureChatIntimacySchema();

    const chatIdStr = String(chatId);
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
        const todayStr = await getIstanbulTodayStr(client);

        await client.query(
            `INSERT INTO chat_intimacy (chat_id, user_id, operator_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (chat_id) DO NOTHING`,
            [chatIdStr, chatUserId, chatOpId]
        );

        const lockRes = await client.query(
            'SELECT * FROM chat_intimacy WHERE chat_id = $1 FOR UPDATE',
            [chatIdStr]
        );
        const row = lockRes.rows[0];

        const prevPrecise = row.precise_xp !== undefined && row.precise_xp !== null
            ? parseFloat(row.precise_xp)
            : parseFloat(row.xp || 0);
        const safePrevPrecise = Math.max(0, Number.isFinite(prevPrecise) ? prevPrecise : 0);
        const prevLevel = Math.max(1, parseInt(row.level || 1, 10));
        const nextPreciseXp = Number((safePrevPrecise + safeAdd).toFixed(2));
        const nextXp = Math.floor(nextPreciseXp);
        const resolved = resolveIntimacyTier(nextXp);
        const nextLevel = Math.max(prevLevel, resolved.level);

        const claims = {
            level_2_claimed: Boolean(row.level_2_claimed),
            level_3_claimed: Boolean(row.level_3_claimed),
            level_4_claimed: Boolean(row.level_4_claimed),
        };

        let levelUpAwarded = null;
        let levelUpBadgeUnlocked = null;
        let dailyRewardCapReached = false;

        if (nextLevel > prevLevel) {
            // Award newly unlocked levels in ascending order (typically 1 tier at a time; if a big gift jumps tiers, accumulate safely)
            const newlyUnlocked = INTIMACY_LEVELS.filter(
                t => t.level > prevLevel && t.level <= nextLevel && t.claimField && !claims[t.claimField]
            );

            if (newlyUnlocked.length > 0) {
                const highestUnlocked = newlyUnlocked[newlyUnlocked.length - 1];
                levelUpBadgeUnlocked = {
                    level: highestUnlocked.level,
                    key: highestUnlocked.key,
                    title: highestUnlocked.title,
                };

                const customerRes = await client.query(
                    'SELECT id, role FROM users WHERE id::text = $1::text LIMIT 1',
                    [chatUserId]
                );
                const customer = customerRes.rows?.[0];
                const isCustomer = customer && !MANAGEMENT_ROLES.has(String(customer.role || 'user').toLowerCase());

                const capRes = isCustomer
                    ? await client.query(
                        `SELECT COUNT(DISTINCT chat_id)::int AS cnt
                         FROM chat_intimacy_rewards
                         WHERE user_id = $1 AND reward_date = $2`,
                        [chatUserId, todayStr]
                    )
                    : { rows: [{ cnt: 0 }] };
                const rewardedChatsToday = parseInt(capRes.rows?.[0]?.cnt || 0, 10);
                let totalBonusCoins = 0;
                let latestBalance;

                for (const tier of newlyUnlocked) {
                    claims[tier.claimField] = true;
                    if (!isCustomer || tier.bonusCoins <= 0) continue;

                    if (rewardedChatsToday >= MAX_DAILY_INTIMACY_REWARD_CHATS) {
                        dailyRewardCapReached = true;
                        continue;
                    }

                    const rewardIns = await client.query(
                        `INSERT INTO chat_intimacy_rewards (user_id, chat_id, level, reward_coins, reward_date)
                         VALUES ($1, $2, $3, $4, $5)
                         ON CONFLICT (user_id, chat_id, level) DO NOTHING
                         RETURNING id`,
                        [chatUserId, chatIdStr, tier.level, tier.bonusCoins, todayStr]
                    );

                    if (rewardIns.rows.length > 0) {
                        const balRes = await client.query(
                            `UPDATE users
                             SET balance = COALESCE(balance, 0) + $1
                             WHERE id::text = $2::text
                             RETURNING balance`,
                            [tier.bonusCoins, chatUserId]
                        );
                        latestBalance = parseFloat(balRes.rows?.[0]?.balance || 0);
                        totalBonusCoins += tier.bonusCoins;

                        await client.query(
                            'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
                            [
                                customer.id,
                                tier.bonusCoins,
                                'chat_intimacy_bonus',
                                `Sohbet Yakınlık Seviyesi (${tier.title} - Sv.${tier.level})`,
                            ]
                        );
                    }
                }

                if (totalBonusCoins > 0) {
                    levelUpAwarded = {
                        level: highestUnlocked.level,
                        key: highestUnlocked.key,
                        title: highestUnlocked.title,
                        coins: totalBonusCoins,
                        newBalance: latestBalance,
                    };
                }
            }
        }

        const msgDelta = (source === 'message' || source === 'gift') ? 1 : 0;
        const giftDelta = source === 'gift' ? Math.round(safeAdd) : 0;
        const callDelta = source === 'call' ? Math.round(safeAdd) : 0;

        const updatedRes = await client.query(
            `UPDATE chat_intimacy
             SET xp = $2,
                 precise_xp = $3,
                 level = $4,
                 total_messages = total_messages + $5,
                 total_gifts_xp = total_gifts_xp + $6,
                 total_call_xp = total_call_xp + $7,
                 level_2_claimed = $8,
                 level_3_claimed = $9,
                 level_4_claimed = $10,
                 updated_at = NOW()
             WHERE chat_id = $1
             RETURNING *`,
            [
                chatIdStr,
                nextXp,
                nextPreciseXp,
                nextLevel,
                msgDelta,
                giftDelta,
                callDelta,
                claims.level_2_claimed,
                claims.level_3_claimed,
                claims.level_4_claimed,
            ]
        );

        await client.query('COMMIT');

        const payload = {
            chatId: chatIdStr,
            xpGained: safeAdd,
            ...formatIntimacyPayload(updatedRes.rows[0]),
            levelUpAwarded,
            levelUpBadgeUnlocked,
            dailyRewardCapReached,
        };

        if (io) {
            if (levelUpAwarded?.newBalance !== undefined) {
                io.to(chatUserId).emit('balance_update', {
                    userId: chat.user_id,
                    newBalance: levelUpAwarded.newBalance,
                });
                io.emit('admin_balance_update', {
                    userId: chat.user_id,
                    newBalance: levelUpAwarded.newBalance,
                });
            }
            io.to(chatIdStr).emit('chat_intimacy_updated', payload);
            io.to(chatUserId).emit('chat_intimacy_updated', payload);
            io.to(chatOpId).emit('chat_intimacy_updated', payload);
        }

        return payload;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[CHAT_INTIMACY] Update error:', err.message);
        return null;
    } finally {
        client.release();
    }
}

async function recordChatIntimacyOnMessage({ chatId, contentType = 'text', giftCost = 0, contentLength = 0, io = null }) {
    const xp = computeMessageIntimacyXp(contentType, giftCost, contentLength);
    if (xp <= 0) return null;
    const source = String(contentType || '').toLowerCase() === 'gift' ? 'gift' : 'message';
    return addIntimacyXp({ chatId, xpToAdd: xp, source, io });
}

async function recordCallIntimacy({ chatId, durationSeconds = 0, io = null }) {
    const xp = computeCallIntimacyXp(durationSeconds);
    if (xp <= 0) return null;
    return addIntimacyXp({ chatId, xpToAdd: xp, source: 'call', io });
}

module.exports = {
    INTIMACY_LEVELS,
    MAX_DAILY_INTIMACY_REWARD_CHATS,
    ensureChatIntimacySchema,
    resolveIntimacyTier,
    formatIntimacyPayload,
    computeMessageIntimacyXp,
    computeCallIntimacyXp,
    getChatIntimacyForUser,
    getPartnerIntimacyForUser,
    recordChatIntimacyOnMessage,
    recordCallIntimacy,
    addIntimacyXp,
};

