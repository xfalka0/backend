const db = require('../db');

let columnsEnsuredPromise = null;

/**
 * Ensures attribution columns exist on `messages` safely (idempotent, runs once per process).
 */
async function ensureMessageAttributionColumns() {
    if (!columnsEnsuredPromise) {
        columnsEnsuredPromise = (async () => {
            try {
                await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS sent_by_staff_id VARCHAR(64)');
                await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_source VARCHAR(32)');
                await db.query('CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages (chat_id, created_at DESC)');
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
    attr.attr_staff_role,
    attr.attr_operator_id,
    attr.attr_operator_name,
    attr.attr_manager_name
`;

const PAYMENT_ATTRIBUTION_LATERAL_SQL = `
    LEFT JOIN LATERAL (
        SELECT
            m.id AS attr_message_id,
            m.chat_id AS attr_chat_id,
            m.content AS attr_message_content,
            m.content_type AS attr_message_type,
            m.created_at AS attr_message_at,
            m.sender_source AS attr_source,
            m.sent_by_staff_id AS attr_staff_id,
            COALESCE(st.display_name, st.username) AS attr_staff_name,
            st.role AS attr_staff_role,
            op.id AS attr_operator_id,
            COALESCE(op.display_name, op.username) AS attr_operator_name,
            COALESCE(mgr.display_name, mgr.username) AS attr_manager_name
        FROM messages m
        JOIN chats c ON m.chat_id = c.id
        LEFT JOIN users op ON c.operator_id = op.id
        LEFT JOIN users st ON m.sent_by_staff_id IS NOT NULL AND m.sent_by_staff_id::text = st.id::text
        LEFT JOIN users mgr ON op.managed_by IS NOT NULL AND op.managed_by::text = mgr.id::text
        WHERE c.user_id::text = p.user_id::text
          AND m.sender_id::text <> p.user_id::text
          AND m.created_at <= COALESCE(p.created_at, NOW())
        ORDER BY m.created_at DESC
        LIMIT 1
    ) attr ON true
`;

/**
 * Fetches attribution metadata for a purchase just completed by `userId`.
 */
async function getLastPurchaseAttribution(userId, beforeDate = null) {
    if (!userId) return {};
    try {
        await ensureMessageAttributionColumns();
        const res = await db.query(
            `SELECT
                m.id AS attr_message_id,
                m.chat_id AS attr_chat_id,
                m.content AS attr_message_content,
                m.content_type AS attr_message_type,
                m.created_at AS attr_message_at,
                m.sender_source AS attr_source,
                m.sent_by_staff_id AS attr_staff_id,
                COALESCE(st.display_name, st.username) AS attr_staff_name,
                st.role AS attr_staff_role,
                op.id AS attr_operator_id,
                COALESCE(op.display_name, op.username) AS attr_operator_name,
                COALESCE(mgr.display_name, mgr.username) AS attr_manager_name,
                COALESCE(cust.display_name, cust.username) AS user_name
             FROM chats c
             JOIN messages m ON m.chat_id = c.id
             LEFT JOIN users cust ON c.user_id::text = cust.id::text
             LEFT JOIN users op ON c.operator_id = op.id
             LEFT JOIN users st ON m.sent_by_staff_id IS NOT NULL AND m.sent_by_staff_id::text = st.id::text
             LEFT JOIN users mgr ON op.managed_by IS NOT NULL AND op.managed_by::text = mgr.id::text
             WHERE c.user_id::text = $1::text
               AND m.sender_id::text <> $1::text
               AND m.created_at <= COALESCE($2::timestamptz, NOW())
             ORDER BY m.created_at DESC
             LIMIT 1`,
            [String(userId), beforeDate ? new Date(beforeDate) : null]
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

