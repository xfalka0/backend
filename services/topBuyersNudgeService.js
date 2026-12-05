const db = require('../db');
const { sanitizeUser } = require('../utils/helpers');
const { sendPushNotification } = require('../utils/notificationUtils');
const { ensureMessageAttributionColumns } = require('../utils/paymentAttribution');

let nudgesTablePromise = null;

/**
 * Ensures the user_nudges tracking table exists (runs once per process).
 */
async function ensureUserNudgesTable() {
    if (!nudgesTablePromise) {
        nudgesTablePromise = (async () => {
            await db.query(`
                CREATE TABLE IF NOT EXISTS user_nudges (
                    id SERIAL PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    operator_id TEXT,
                    chat_id TEXT,
                    admin_id TEXT,
                    message_text TEXT NOT NULL,
                    bonus_coins INTEGER DEFAULT 0,
                    push_sent BOOLEAN DEFAULT false,
                    created_at TIMESTAMP DEFAULT NOW()
                )
            `);
            await db.query(`
                CREATE INDEX IF NOT EXISTS idx_user_nudges_user_created
                ON user_nudges (user_id, created_at DESC)
            `);
        })().catch((err) => {
            nudgesTablePromise = null;
            throw err;
        });
    }
    return nudgesTablePromise;
}

/**
 * Normalizes avatar URLs using the existing sanitizeUser helper.
 */
function sanitizeAvatar(avatarUrl, req) {
    if (!avatarUrl) return avatarUrl;
    const sanitized = sanitizeUser({ avatar_url: avatarUrl }, req);
    return sanitized?.avatar_url || avatarUrl;
}

/**
 * Lists top paying users with purchase totals, activity status, last chat/operator,
 * and last nudge metadata for admin/moderator retention workflows.
 */
async function listTopBuyers({ filter = 'all', sort = 'spent', search = '', limit = 50, offset = 0, includeOperators = true }, req) {
    await ensureUserNudgesTable();
    await ensureMessageAttributionColumns();

    const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const parsedOffset = Math.max(0, parseInt(offset, 10) || 0);
    const params = [];
    const whereClauses = [
        `COALESCE(NULLIF(LOWER(BTRIM(u.role)), ''), 'user') = 'user'`,
        `(COALESCE(pa.total_spent_amount, 0) > 0 OR COALESCE(pa.purchase_count, 0) > 0)`,
    ];

    if (search && search.trim()) {
        params.push(`%${search.trim()}%`);
        const idx = params.length;
        whereClauses.push(
            `(u.username ILIKE $${idx} OR u.display_name ILIKE $${idx} OR u.email ILIKE $${idx} OR u.id::text ILIKE $${idx})`
        );
    }

    if (filter === 'inactive_3d') {
        whereClauses.push(`COALESCE(u.last_login_at, u.created_at) < NOW() - INTERVAL '3 days'`);
    } else if (filter === 'inactive_7d') {
        whereClauses.push(`COALESCE(u.last_login_at, u.created_at) < NOW() - INTERVAL '7 days'`);
    } else if (filter === 'never_nudged') {
        whereClauses.push(`ln.last_nudge_at IS NULL`);
    }

    const baseWhere = whereClauses.join(' AND ');
    const cteSql = `
        WITH payment_agg AS (
            SELECT
                p.user_id::text AS uid,
                COUNT(*)::int AS purchase_count,
                COALESCE(SUM(
                    CASE
                        WHEN COALESCE(NULLIF(LOWER(BTRIM(p.status)), ''), 'completed') = 'completed_vip' AND COALESCE(p.amount, 0) <= 12 THEN
                            CASE
                                WHEN LOWER(COALESCE(p.package_name_snapshot, '')) LIKE '%6%' OR COALESCE(p.amount, 0) = 6 THEN 1499.99
                                WHEN LOWER(COALESCE(p.package_name_snapshot, '')) LIKE '%3%' OR COALESCE(p.amount, 0) = 3 THEN 969.99
                                ELSE 449.99
                            END
                        ELSE COALESCE(
                            NULLIF(p.amount, 0),
                            cp.price,
                            (SELECT cp2.price FROM coin_packages cp2 WHERE p.coin_amount > 0 AND cp2.coins = p.coin_amount ORDER BY cp2.is_active DESC, cp2.id ASC LIMIT 1),
                            0
                        )
                    END
                ), 0) AS total_spent_amount,
                COALESCE(SUM(COALESCE(p.coin_amount, cp.coins, 0)), 0)::int AS purchased_coins,
                MAX(p.created_at) AS last_purchase_at,
                (ARRAY_AGG(
                    COALESCE(p.package_name_snapshot, cp.name, CONCAT(COALESCE(p.coin_amount, cp.coins, 0), ' Coin'))
                    ORDER BY p.created_at DESC
                ))[1] AS last_package_name
            FROM payments p
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            WHERE COALESCE(NULLIF(LOWER(BTRIM(p.status)), ''), 'completed') IN ('completed', 'completed_vip', 'success', 'paid')
            GROUP BY p.user_id::text
        ),
        last_chat AS (
            SELECT DISTINCT ON (c.user_id::text)
                c.user_id::text AS uid,
                c.id AS last_chat_id,
                c.operator_id AS last_operator_id,
                c.last_message_at AS last_chat_message_at,
                COALESCE(op.display_name, op.username) AS last_operator_name,
                op.avatar_url AS last_operator_avatar
            FROM chats c
            LEFT JOIN users op ON op.id::text = c.operator_id::text
            ORDER BY c.user_id::text, c.last_message_at DESC NULLS LAST, c.id DESC
        ),
        last_nudge AS (
            SELECT DISTINCT ON (n.user_id)
                n.user_id AS uid,
                n.created_at AS last_nudge_at,
                n.message_text AS last_nudge_message,
                n.bonus_coins AS last_nudge_bonus,
                n.push_sent AS last_nudge_push_sent,
                n.operator_id AS last_nudge_operator_id
            FROM user_nudges n
            ORDER BY n.user_id, n.created_at DESC, n.id DESC
        ),
        nudge_counts AS (
            SELECT user_id AS uid, COUNT(*)::int AS nudge_count
            FROM user_nudges
            GROUP BY user_id
        )
    `;

    const dataParams = [...params, parsedLimit, parsedOffset];
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;

    const countQuery = `
        ${cteSql}
        SELECT COUNT(*)::int AS total
        FROM users u
        JOIN payment_agg pa ON pa.uid = u.id::text
        LEFT JOIN last_nudge ln ON ln.uid = u.id::text
        WHERE ${baseWhere}
    `;

    const orderByClause = sort === 'recent'
        ? `pa.last_purchase_at DESC NULLS LAST, pa.total_spent_amount DESC, pa.purchase_count DESC`
        : `pa.total_spent_amount DESC, pa.purchase_count DESC, pa.last_purchase_at DESC NULLS LAST`;

    const dataQuery = `
        ${cteSql}
        SELECT
            u.id,
            u.username,
            COALESCE(u.display_name, u.name, u.username, 'Bilinmeyen Kullanıcı') AS display_name,
            u.email,
            u.avatar_url,
            COALESCE(u.balance, 0)::int AS balance,
            COALESCE(u.vip_level, 0)::int AS vip_level,
            COALESCE(u.is_premium, false) AS is_premium,
            COALESCE(u.account_status, 'active') AS account_status,
            u.created_at,
            u.last_login_at,
            (u.push_token IS NOT NULL AND BTRIM(u.push_token) <> '') AS has_push_token,
            pa.purchase_count,
            pa.total_spent_amount,
            pa.purchased_coins,
            pa.last_purchase_at,
            pa.last_package_name,
            lc.last_chat_id,
            lc.last_operator_id,
            lc.last_operator_name,
            lc.last_operator_avatar,
            lc.last_chat_message_at,
            ln.last_nudge_at,
            ln.last_nudge_message,
            COALESCE(ln.last_nudge_bonus, 0)::int AS last_nudge_bonus,
            COALESCE(ln.last_nudge_push_sent, false) AS last_nudge_push_sent,
            COALESCE(nc.nudge_count, 0)::int AS nudge_count
        FROM users u
        JOIN payment_agg pa ON pa.uid = u.id::text
        LEFT JOIN last_chat lc ON lc.uid = u.id::text
        LEFT JOIN last_nudge ln ON ln.uid = u.id::text
        LEFT JOIN nudge_counts nc ON nc.uid = u.id::text
        WHERE ${baseWhere}
        ORDER BY ${orderByClause}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `;

    const queries = [
        db.query(countQuery, params),
        db.query(dataQuery, dataParams),
    ];

    if (includeOperators) {
        queries.push(
            db.query(`
                SELECT
                    u.id,
                    COALESCE(u.display_name, u.username, 'Operatör') AS name,
                    u.username,
                    u.avatar_url,
                    u.gender,
                    COALESCE(o.is_online, false) AS is_online
                FROM users u
                LEFT JOIN operators o ON o.user_id::text = u.id::text
                WHERE u.role = 'operator' AND COALESCE(u.account_status, 'active') = 'active'
                ORDER BY o.is_online DESC NULLS LAST, o.last_active_at DESC NULLS LAST, u.created_at DESC
                LIMIT 100
            `)
        );
    }

    const results = await Promise.all(queries);
    const countRes = results[0];
    const dataRes = results[1];
    const opsRes = includeOperators ? results[2] : null;

    const nowMs = Date.now();
    const buyers = dataRes.rows.map((row) => {
        const lastSeen = row.last_login_at || row.created_at;
        const daysInactive = lastSeen
            ? Math.max(0, Math.floor((nowMs - new Date(lastSeen).getTime()) / (1000 * 60 * 60 * 24)))
            : 0;
        const returnedAfterNudge = Boolean(
            row.last_nudge_at &&
            row.last_login_at &&
            new Date(row.last_login_at).getTime() > new Date(row.last_nudge_at).getTime()
        );

        return {
            ...row,
            total_spent_amount: parseFloat(row.total_spent_amount || 0),
            purchase_count: parseInt(row.purchase_count || 0, 10),
            purchased_coins: parseInt(row.purchased_coins || 0, 10),
            balance: parseInt(row.balance || 0, 10),
            avatar_url: sanitizeAvatar(row.avatar_url, req),
            last_operator_avatar: sanitizeAvatar(row.last_operator_avatar, req),
            days_inactive: daysInactive,
            returned_after_nudge: returnedAfterNudge,
        };
    });

    const payload = {
        total: parseInt(countRes.rows[0]?.total || 0, 10),
        buyers,
    };

    if (opsRes) {
        payload.operators = opsRes.rows.map((op) => ({
            ...op,
            avatar_url: sanitizeAvatar(op.avatar_url, req),
        }));
    }

    return payload;
}

/**
 * Resolves the operator profile to send a nudge message as.
 */
async function resolveNudgeOperator(client, userId, requestedOperatorId) {
    if (requestedOperatorId) {
        const explicitRes = await client.query(
            `SELECT id, username, COALESCE(display_name, username, 'Fiora') AS display_name, avatar_url
             FROM users WHERE id::text = $1::text LIMIT 1`,
            [String(requestedOperatorId)]
        );
        if (explicitRes.rows.length > 0) return explicitRes.rows[0];
    }

    const lastChatOpRes = await client.query(
        `SELECT op.id, op.username, COALESCE(op.display_name, op.username, 'Fiora') AS display_name, op.avatar_url
         FROM chats c
         JOIN users op ON op.id::text = c.operator_id::text
         WHERE c.user_id::text = $1::text
         ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC
         LIMIT 1`,
        [String(userId)]
    );
    if (lastChatOpRes.rows.length > 0) return lastChatOpRes.rows[0];

    const fallbackOpRes = await client.query(
        `SELECT u.id, u.username, COALESCE(u.display_name, u.username, 'Fiora') AS display_name, u.avatar_url
         FROM users u
         LEFT JOIN operators o ON o.user_id::text = u.id::text
         WHERE u.role = 'operator' AND COALESCE(u.account_status, 'active') = 'active'
         ORDER BY o.is_online DESC NULLS LAST, o.last_active_at DESC NULLS LAST, u.created_at DESC
         LIMIT 1`
    );
    return fallbackOpRes.rows[0] || null;
}

/**
 * Nudges a paying user via operator chat message, optional bonus coin grant, and push notification.
 */
async function nudgeBuyer({
    userId,
    operatorId,
    message,
    bonusCoins = 0,
    pushTitle,
    sendMessage = true,
    sendPush = true,
    adminId,
    io,
    req,
}) {
    await ensureUserNudgesTable();
    await ensureMessageAttributionColumns();

    const trimmedMsg = typeof message === 'string' ? message.trim() : '';
    const parsedBonus = Math.max(0, parseInt(bonusCoins, 10) || 0);

    if (parsedBonus > 10000) {
        const err = new Error('Tek seferde en fazla 10.000 bonus coin verilebilir.');
        err.status = 400;
        throw err;
    }

    if ((sendMessage || sendPush) && !trimmedMsg) {
        const err = new Error('Dürtme mesajı boş olamaz.');
        err.status = 400;
        throw err;
    }

    if (!sendMessage && !sendPush && parsedBonus <= 0) {
        const err = new Error('En az bir aksiyon seçmelisiniz (mesaj, push veya bonus coin).');
        err.status = 400;
        throw err;
    }

    const client = await db.pool.connect();
    let targetUser;
    let operator = null;
    let chatId = null;
    let savedMsg = null;
    let newBalance = null;
    let nudgeRecord = null;

    try {
        await client.query('BEGIN');

        const userRes = await client.query(
            `SELECT id, username, COALESCE(display_name, username, 'Kullanıcı') AS display_name,
                    COALESCE(balance, 0)::int AS balance, push_token
             FROM users
             WHERE id::text = $1::text
             FOR UPDATE`,
            [String(userId)]
        );

        if (userRes.rows.length === 0) {
            const err = new Error('Kullanıcı bulunamadı.');
            err.status = 404;
            throw err;
        }

        targetUser = userRes.rows[0];
        newBalance = targetUser.balance;

        if (parsedBonus > 0) {
            const balRes = await client.query(
                'UPDATE users SET balance = COALESCE(balance, 0) + $1 WHERE id = $2 RETURNING balance',
                [parsedBonus, targetUser.id]
            );
            newBalance = parseInt(balRes.rows[0].balance, 10);

            await client.query(
                'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
                [targetUser.id, parsedBonus, 'admin_grant', 'Geri Dönüş Bonus Dürtmesi']
            );
        }

        if (sendMessage || sendPush) {
            operator = await resolveNudgeOperator(client, targetUser.id, operatorId);
        }

        if (sendMessage) {
            if (!operator) {
                const err = new Error('Mesaj göndermek için aktif bir operatör profili bulunamadı.');
                err.status = 400;
                throw err;
            }

            const existingChatRes = await client.query(
                'SELECT id FROM chats WHERE user_id::text = $1::text AND operator_id::text = $2::text LIMIT 1',
                [String(targetUser.id), String(operator.id)]
            );

            if (existingChatRes.rows.length > 0) {
                chatId = existingChatRes.rows[0].id;
            } else {
                const createdChatRes = await client.query(
                    'INSERT INTO chats (user_id, operator_id, last_message, last_message_at) VALUES ($1, $2, $3, NOW()) RETURNING id',
                    [targetUser.id, operator.id, trimmedMsg]
                );
                chatId = createdChatRes.rows[0].id;
            }

            const msgRes = await client.query(
                `INSERT INTO messages (chat_id, sender_id, content, content_type, sent_by_staff_id, sender_source, is_read, created_at)
                 VALUES ($1, $2, $3, 'text', $4, 'top_buyers', false, NOW())
                 RETURNING *`,
                [chatId, operator.id, trimmedMsg, adminId ? String(adminId) : null]
            );
            savedMsg = msgRes.rows[0];

            await client.query(
                'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
                [trimmedMsg, chatId]
            );
        }

        const logMessageText = trimmedMsg || `+${parsedBonus} Bonus Coin`;
        const nudgeRes = await client.query(
            `INSERT INTO user_nudges (user_id, operator_id, chat_id, admin_id, message_text, bonus_coins, push_sent)
             VALUES ($1, $2, $3, $4, $5, $6, false)
             RETURNING *`,
            [
                String(targetUser.id),
                operator ? String(operator.id) : null,
                chatId ? String(chatId) : null,
                adminId ? String(adminId) : null,
                logMessageText,
                parsedBonus,
            ]
        );
        nudgeRecord = nudgeRes.rows[0];

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }

    const userIdStr = String(targetUser.id);
    const opAvatar = operator ? sanitizeAvatar(operator.avatar_url, req) : null;
    const opName = operator?.display_name || operator?.username || 'Fiora';

    if (io) {
        if (parsedBonus > 0) {
            io.emit('admin_balance_update', { userId: targetUser.id, newBalance });
            io.to(userIdStr).emit('balance_update', { userId: targetUser.id, newBalance });
        }

        if (savedMsg && chatId && operator) {
            const chatIdStr = String(chatId);
            const opIdStr = String(operator.id);
            const msgToEmit = {
                ...savedMsg,
                chat_id: chatIdStr,
                type: 'text',
                sender_id: opIdStr,
                sender_name: opName,
                sender_username: operator.username,
                sender_avatar: opAvatar,
                created_at: savedMsg.created_at || new Date().toISOString(),
            };

            io.to(chatIdStr).emit('receive_message', msgToEmit);
            io.to(userIdStr).emit('new_message', msgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: trimmedMsg,
                last_message_at: new Date(),
            });
            io.emit('admin_notification', msgToEmit);
        }
    }

    let pushResult = { sent: false, skipped: !sendPush };
    if (sendPush) {
        const resolvedTitle = (typeof pushTitle === 'string' && pushTitle.trim())
            ? pushTitle.trim()
            : (operator ? opName : 'Sana özel bir sürpriz var! 🎁');

        const baseBody = trimmedMsg || `Hesabına +${parsedBonus} bonus coin tanımlandı!`;
        const resolvedBody = (parsedBonus > 0 && trimmedMsg && !/coin|hediye|bonus/i.test(trimmedMsg))
            ? `${baseBody} (+${parsedBonus} Coin Hediye!)`
            : baseBody;

        const pushData = chatId && operator
            ? {
                chatId: String(chatId),
                senderId: String(operator.id),
                senderName: opName,
                senderAvatar: opAvatar,
                type: 'message',
            }
            : { type: 'promo_nudge' };

        pushResult = await sendPushNotification(targetUser.id, {
            title: resolvedTitle,
            body: resolvedBody,
            data: pushData,
        }).catch((pushErr) => ({ sent: false, error: pushErr.message }));

        if (pushResult?.sent && nudgeRecord?.id) {
            await db.query('UPDATE user_nudges SET push_sent = true WHERE id = $1', [nudgeRecord.id]).catch(() => {});
        }
    }

    return {
        success: true,
        chatId,
        operatorId: operator?.id || null,
        operatorName: operator ? opName : null,
        newBalance,
        bonusCoins: parsedBonus,
        messageSent: Boolean(savedMsg),
        pushSent: Boolean(pushResult?.sent),
        pushReason: pushResult?.reason || pushResult?.error || null,
        nudge: {
            ...nudgeRecord,
            push_sent: Boolean(pushResult?.sent),
        },
    };
}

module.exports = {
    listTopBuyers,
    nudgeBuyer,
};

