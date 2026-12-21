const db = require('../db');

let columnsEnsuredPromise = null;

/**
 * Ensures attribution columns exist on `messages` safely (idempotent, runs once per process).
 * Checks read-only metadata first so server restarts do not acquire unnecessary ACCESS EXCLUSIVE locks.
 */
async function ensureMessageAttributionColumns() {
    if (!columnsEnsuredPromise) {
        columnsEnsuredPromise = (async () => {
            try {
                const colCheck = await db.query(
                    `SELECT column_name
                     FROM information_schema.columns
                     WHERE table_schema = 'public'
                       AND table_name = 'messages'
                       AND column_name IN ('sent_by_staff_id', 'sender_source')`
                );
                const existingCols = new Set(colCheck.rows.map((r) => r.column_name));
                if (!existingCols.has('sent_by_staff_id')) {
                    await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS sent_by_staff_id VARCHAR(64)');
                }
                if (!existingCols.has('sender_source')) {
                    await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_source VARCHAR(32)');
                }

                const idxCheck = await db.query(
                    `SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'messages' AND indexname = 'idx_messages_chat_created' LIMIT 1`
                );
                if (idxCheck.rows.length === 0) {
                    await db.query('CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages (chat_id, created_at DESC)');
                }
                const chatIdxCheck = await db.query(
                    `SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'chats' AND indexname = 'idx_chats_user_id_text' LIMIT 1`
                );
                if (chatIdxCheck.rows.length === 0) {
                    await db.query('CREATE INDEX IF NOT EXISTS idx_chats_user_id_text ON chats ((user_id::text))').catch(() => {});
                }
            } catch (err) {
                columnsEnsuredPromise = null;
                console.warn('[PAYMENT_ATTR] Column ensure warning:', err.message);
                throw err;
            }
        })();
    }
    return columnsEnsuredPromise;
}

/**
 * Reusable LATERAL join resolving the last non-user message sent to `p.user_id`
 * at or before `p.created_at`, along with operator profile and sending staff/source.
 */
const PAYMENT_ATTRIBUTION_SELECT = `
    attr.attr_chat_id,
    attr.attr_message_id,
    attr.attr_message_content,
    attr.attr_message_type,
    attr.attr_message_at,
    attr.attr_source,
    attr.attr_staff_id,
    attr.attr_staff_name,
    attr.attr_staff_email,
    attr.attr_staff_username,
    attr.attr_staff_role,
    attr.attr_operator_id,
    attr.attr_operator_name,
    attr.attr_manager_id,
    attr.attr_manager_name,
    attr.attr_manager_email,
    attr.attr_manager_username
`;

const AUTOMATED_SENDER_SOURCES = "('auto_message', 'ai', 'locked_promo', 'first_buyer_promise', 'numara_hook', 'top_buyer_nudge')";
const STAFF_ATTRIBUTION_WINDOW_HOURS = 6;

/**
 * Shared attribution candidate picker for a given user UUID expression and payment timestamp expression.
 * Enforces a strict 6-hour window for staff commission attribution: if more than 6 hours have passed
 * since the staff member's last message before the purchase, the sale is credited to the system (no staff).
 */
function buildAttributionLateralSubquery(userIdExpr, paymentTimeExpr) {
    const windowExpr = `(${paymentTimeExpr} - INTERVAL '${STAFF_ATTRIBUTION_WINDOW_HOURS} hours')`;
    const isWithinStaffWindow = `picked.attr_message_at >= ${windowExpr}`;
    const isStaffEligible = `picked.attr_staff_id IS NOT NULL AND ${isWithinStaffWindow}`;

    return `
        SELECT
            picked.attr_message_id,
            picked.attr_chat_id,
            picked.attr_message_content,
            picked.attr_message_type,
            picked.attr_message_at,
            CASE
                WHEN (picked.attr_staff_id IS NOT NULL OR COALESCE(picked.attr_source, 'staff') = 'staff')
                 AND NOT (${isWithinStaffWindow})
                THEN 'system'
                ELSE picked.attr_source
            END AS attr_source,
            CASE
                WHEN ${isStaffEligible} THEN picked.attr_staff_id
                ELSE NULL
            END AS attr_staff_id,
            COALESCE(NULLIF(st.email, ''), NULLIF(st.username, ''), st.display_name) AS attr_staff_name,
            st.email AS attr_staff_email,
            st.username AS attr_staff_username,
            st.role AS attr_staff_role,
            op.id AS attr_operator_id,
            COALESCE(op.display_name, op.username) AS attr_operator_name,
            mgr.id AS attr_manager_id,
            COALESCE(NULLIF(mgr.email, ''), NULLIF(mgr.username, ''), mgr.display_name) AS attr_manager_name,
            mgr.email AS attr_manager_email,
            mgr.username AS attr_manager_username
        FROM (
            SELECT sub.*
            FROM (
                (
                    SELECT
                        0 AS prio,
                        m.id AS attr_message_id,
                        m.chat_id AS attr_chat_id,
                        m.content AS attr_message_content,
                        m.content_type AS attr_message_type,
                        m.created_at AS attr_message_at,
                        m.sender_source AS attr_source,
                        m.sent_by_staff_id AS attr_staff_id,
                        c.operator_id AS chat_operator_id
                    FROM chats c
                    CROSS JOIN LATERAL (
                        SELECT
                            m.id,
                            m.chat_id,
                            m.content,
                            m.content_type,
                            m.created_at,
                            m.sender_source,
                            m.sent_by_staff_id
                        FROM messages m
                        WHERE m.chat_id = c.id
                          AND m.sender_id::text <> (${userIdExpr})::text
                          AND m.created_at <= ${paymentTimeExpr}
                          AND m.created_at >= ${windowExpr}
                          AND (
                              (m.sent_by_staff_id IS NOT NULL OR COALESCE(m.sender_source, 'staff') NOT IN ${AUTOMATED_SENDER_SOURCES})
                              OR EXISTS (
                                  SELECT 1
                                  FROM messages um
                                  WHERE um.chat_id = m.chat_id
                                    AND um.sender_id::text = (${userIdExpr})::text
                                    AND um.created_at >= m.created_at
                                    AND um.created_at <= ${paymentTimeExpr}
                              )
                          )
                        ORDER BY m.created_at DESC
                        LIMIT 1
                    ) m
                    WHERE c.user_id::text = (${userIdExpr})::text
                    ORDER BY m.created_at DESC
                    LIMIT 1
                )
                UNION ALL
                (
                    SELECT
                        1 AS prio,
                        m.id AS attr_message_id,
                        m.chat_id AS attr_chat_id,
                        m.content AS attr_message_content,
                        m.content_type AS attr_message_type,
                        m.created_at AS attr_message_at,
                        m.sender_source AS attr_source,
                        m.sent_by_staff_id AS attr_staff_id,
                        c.operator_id AS chat_operator_id
                    FROM chats c
                    CROSS JOIN LATERAL (
                        SELECT
                            m.id,
                            m.chat_id,
                            m.content,
                            m.content_type,
                            m.created_at,
                            m.sender_source,
                            m.sent_by_staff_id
                        FROM messages m
                        WHERE m.chat_id = c.id
                          AND m.sender_id::text <> (${userIdExpr})::text
                          AND m.created_at <= ${paymentTimeExpr}
                        ORDER BY m.created_at DESC
                        LIMIT 1
                    ) m
                    WHERE c.user_id::text = (${userIdExpr})::text
                    ORDER BY m.created_at DESC
                    LIMIT 1
                )
            ) sub
            ORDER BY sub.prio ASC, sub.attr_message_at DESC
            LIMIT 1
        ) picked
        LEFT JOIN users op ON picked.chat_operator_id::text = op.id::text
        LEFT JOIN users st ON ${isStaffEligible} AND picked.attr_staff_id::text = st.id::text
        LEFT JOIN users mgr ON ${isWithinStaffWindow} AND op.managed_by IS NOT NULL AND op.managed_by::text = mgr.id::text
    `;
}

const PAYMENT_ATTRIBUTION_LATERAL_SQL = `
    LEFT JOIN LATERAL (
        ${buildAttributionLateralSubquery('p.user_id', 'COALESCE(p.created_at, NOW())')}
    ) attr ON true
`;

/**
 * Fetches attribution metadata for a purchase just completed by `userId`.
 */
async function getLastPurchaseAttribution(userId, beforeDate = null) {
    if (!userId) return {};
    const uidStr = String(userId).trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uidStr)) {
        return {};
    }
    try {
        await ensureMessageAttributionColumns();
        const res = await db.query(
            `SELECT
                attr.*,
                COALESCE(cust.display_name, cust.username) AS user_name
             FROM (
                ${buildAttributionLateralSubquery('$1::uuid', 'COALESCE($2::timestamptz, NOW())')}
             ) attr
             LEFT JOIN users cust ON cust.id = $1::uuid
             LIMIT 1`,
            [uidStr, beforeDate ? new Date(beforeDate) : null]
        );
        return res.rows[0] || {};
    } catch (err) {
        console.warn('[PAYMENT_ATTR] getLastPurchaseAttribution warning:', err.message);
        return {};
    }
}

/**
 * Enriches `new_payment` socket payloads with last-message/staff attribution safely.
 */
async function emitPaymentWithAttribution(io, payload) {
    if (!io || !payload) return;
    const attr = await getLastPurchaseAttribution(payload.user_id, payload.created_at);
    io.emit('new_payment', { ...attr, ...payload });
}

module.exports = {
    ensureMessageAttributionColumns,
    PAYMENT_ATTRIBUTION_SELECT,
    PAYMENT_ATTRIBUTION_LATERAL_SQL,
    getLastPurchaseAttribution,
    emitPaymentWithAttribution
};

