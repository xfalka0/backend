const crypto = require('crypto');
const { ensureMessageAttributionColumns, PAYMENT_ATTRIBUTION_LATERAL_SQL } = require('../utils/paymentAttribution');

const DEFAULT_COIN_GUIDE = [
    { label: '1 Mesaj Gönderimi', coins: 10, desc: 'Standart sohbet mesajı (üyeden düşen)' },
    { label: 'Sesli Mesaj', coins: 30, desc: 'Ses kaydı gönderimi / dinleme' },
    { label: 'Fotoğraf Gönderimi', coins: 50, desc: 'Sohbet içi normal fotoğraf' },
    { label: 'Video Gönderimi', coins: 100, desc: 'Sohbet içi video mesaj' },
    { label: 'Sesli Arama', coins: 200, desc: 'Sesli arama başlatma (Premium gerekir)' },
    { label: 'Görüntülü Arama', coins: 300, desc: 'Görüntülü arama başlatma (Premium gerekir)' },
    { label: 'Konum Paylaşımı', coins: 400, desc: 'Sohbet içi konum gönderimi' },
];

// Dengeli Günlük Net Satış Prim Kademeleri (kümülatif değil, ulaşılan en yüksek kademe her gece 00:00 TR'de otomatik yansır)
const STAFF_DAILY_BONUS_TIERS = [
    { id: 'tier-1', label: '1. Kademe', targetNet: 1000, bonus: 50 },
    { id: 'tier-2', label: '2. Kademe', targetNet: 2000, bonus: 150 },
    { id: 'tier-3', label: '3. Kademe', targetNet: 3500, bonus: 300 },
    { id: 'tier-4', label: '4. Kademe', targetNet: 5000, bonus: 500 },
];

function calculateStaffDailyBonus(netRevenue) {
    const net = Number(netRevenue || 0);
    let matched = null;
    for (const tier of STAFF_DAILY_BONUS_TIERS) {
        if (net >= tier.targetNet) matched = tier;
    }
    return matched ? { tier: matched, bonus: matched.bonus } : { tier: null, bonus: 0 };
}

const DEFAULT_ANNOUNCEMENT_TITLE = 'Yönetim Duyurusu & Çalışma Kuralları';
const DEFAULT_ANNOUNCEMENT_TEXT =
    'Gelen mesajlara hızlı ve samimi şekilde dönüş yapın. Kullanıcının şehir, ilgi alanı ve notlarını okuyarak sohbeti canlı tutun; kilitli fotoğraf ve özel içerikleri doğru anda önerin.';

let schemaEnsurePromise = null;
let cachedSettings = null;
let cachedSettingsExpiresAt = 0;
const SETTINGS_CACHE_TTL_MS = 10000;
let cachedUnansweredCount = null;
let cachedUnansweredExpiresAt = 0;
const UNANSWERED_CACHE_TTL_MS = 5000;

async function ensureStaffLedgerSchema(database) {
    if (!schemaEnsurePromise) {
        schemaEnsurePromise = (async () => {
            await ensureMessageAttributionColumns();

            const checkRes = await database.query(
                `SELECT
                    to_regclass('public.moderator_earnings_ledger') IS NOT NULL AS has_ledger,
                    to_regclass('public.staff_panel_settings') IS NOT NULL AS has_settings,
                    EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'moderator_earnings_ledger' AND column_name = 'moderator_id'
                    ) AS has_mod_col,
                    EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'moderator_earnings_ledger' AND column_name = 'updated_at'
                    ) AS has_upd_col,
                    EXISTS (
                        SELECT 1 FROM pg_indexes
                        WHERE schemaname = 'public' AND tablename = 'moderator_earnings_ledger' AND indexname = 'idx_mod_ledger_mod_id'
                    ) AS has_mod_idx`
            );
            const st = checkRes.rows[0] || {};

            if (!st.has_ledger) {
                await database.query(`
                    CREATE TABLE IF NOT EXISTS moderator_earnings_ledger (
                        id SERIAL PRIMARY KEY,
                        moderator_id VARCHAR(64),
                        base_receivable NUMERIC(12,2) NOT NULL DEFAULT 0.00,
                        paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
                        share_pct NUMERIC(5,2) NOT NULL DEFAULT 50.00,
                        accrual_start_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
            }
            if (!st.has_mod_col) {
                await database.query('ALTER TABLE moderator_earnings_ledger ADD COLUMN IF NOT EXISTS moderator_id VARCHAR(64)');
            }
            if (!st.has_upd_col) {
                await database.query('ALTER TABLE moderator_earnings_ledger ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
            }
            if (!st.has_mod_idx) {
                await database.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_mod_ledger_mod_id ON moderator_earnings_ledger (moderator_id) WHERE moderator_id IS NOT NULL');
            }

            if (!st.has_ledger) {
                // Legacy table compatibility: attach sequence if `id` lacks a DEFAULT
                const idColRes = await database.query(
                    `SELECT data_type, column_default
                     FROM information_schema.columns
                     WHERE table_schema = 'public'
                       AND table_name = 'moderator_earnings_ledger'
                       AND column_name = 'id'
                     LIMIT 1`
                );
                const idCol = idColRes.rows[0];
                if (idCol && !idCol.column_default && ['integer', 'bigint', 'smallint'].includes(idCol.data_type)) {
                    await database.query('CREATE SEQUENCE IF NOT EXISTS moderator_earnings_ledger_id_seq');
                    await database.query(`SELECT setval('moderator_earnings_ledger_id_seq', COALESCE((SELECT MAX(id) FROM moderator_earnings_ledger), 0) + 1, false)`);
                    await database.query(`ALTER TABLE moderator_earnings_ledger ALTER COLUMN id SET DEFAULT nextval('moderator_earnings_ledger_id_seq')`);
                }
            }

            if (!st.has_settings) {
                await database.query(`
                    CREATE TABLE IF NOT EXISTS staff_panel_settings (
                        id INTEGER PRIMARY KEY DEFAULT 1,
                        default_share_pct NUMERIC(5,2) NOT NULL DEFAULT 35.00,
                        daily_target_share NUMERIC(12,2) NOT NULL DEFAULT 500.00,
                        daily_target_messages INTEGER NOT NULL DEFAULT 80,
                        announcement_title VARCHAR(160) NOT NULL DEFAULT 'Yönetim Duyurusu & Çalışma Kuralları',
                        announcement_text TEXT NOT NULL DEFAULT '',
                        coin_guide JSONB NOT NULL DEFAULT '[]'::jsonb,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
                await database.query(
                    `INSERT INTO staff_panel_settings (id, default_share_pct, daily_target_share, daily_target_messages, announcement_title, announcement_text, coin_guide)
                     VALUES (1, 35.00, 500.00, 80, $1, $2, $3::jsonb)
                     ON CONFLICT (id) DO NOTHING`,
                    [DEFAULT_ANNOUNCEMENT_TITLE, DEFAULT_ANNOUNCEMENT_TEXT, JSON.stringify(DEFAULT_COIN_GUIDE)]
                );
            } else {
                // Replace legacy "Kilitli Fotoğraf" coin guide entry with voice/video call rates when present
                const guideRow = await database.query('SELECT coin_guide FROM staff_panel_settings WHERE id = 1 LIMIT 1');
                const curGuide = guideRow.rows[0]?.coin_guide;
                if (Array.isArray(curGuide) && curGuide.some((item) => String(item?.label || '').toLowerCase() === 'kilitli fotoğraf')) {
                    const updatedGuide = [];
                    for (const item of curGuide) {
                        if (String(item?.label || '').toLowerCase() === 'kilitli fotoğraf') {
                            updatedGuide.push(
                                { label: 'Sesli Arama', coins: 200, desc: 'Sesli arama başlatma (Premium gerekir)' },
                                { label: 'Görüntülü Arama', coins: 300, desc: 'Görüntülü arama başlatma (Premium gerekir)' }
                            );
                        } else {
                            updatedGuide.push(item);
                        }
                    }
                    await database.query(
                        'UPDATE staff_panel_settings SET coin_guide = $1::jsonb, updated_at = NOW() WHERE id = 1',
                        [JSON.stringify(updatedGuide)]
                    );
                }
            }

            // Daily tier bonus ledger (guarantees each staff gets paid at most once per Istanbul calendar day)
            await database.query(`
                CREATE TABLE IF NOT EXISTS staff_daily_bonuses (
                    id SERIAL PRIMARY KEY,
                    staff_id VARCHAR(64) NOT NULL,
                    bonus_date DATE NOT NULL,
                    net_revenue NUMERIC(12,2) NOT NULL DEFAULT 0.00,
                    tier_label VARCHAR(40) NOT NULL,
                    bonus_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
                    credited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    UNIQUE (staff_id, bonus_date)
                )
            `);

            // Create indexes asynchronously without holding schemaEnsurePromise or blocking requests
            setImmediate(() => {
                database.query(
                    `SELECT
                        EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'messages' AND indexname = 'idx_messages_sent_by_staff_created') AS has_staff_msg_idx,
                        EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'payments' AND indexname = 'idx_payments_user_id_created') AS has_pay_uid_idx`
                ).then((idxRes) => {
                    const row = idxRes.rows[0] || {};
                    if (!row.has_staff_msg_idx) {
                        database.query(
                            'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_sent_by_staff_created ON messages (sent_by_staff_id, created_at DESC) WHERE sent_by_staff_id IS NOT NULL'
                        ).catch(() => {});
                    }
                    if (!row.has_pay_uid_idx) {
                        database.query(
                            'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payments_user_id_created ON payments (user_id, created_at DESC)'
                        ).catch(() => {});
                    }
                }).catch(() => {});
            });
        })().catch((err) => {
            schemaEnsurePromise = null;
            throw err;
        });
    }
    return schemaEnsurePromise;
}

function normalizeSettingsRow(row) {
    let guide = Array.isArray(row?.coin_guide) ? row.coin_guide : DEFAULT_COIN_GUIDE;
    if (typeof row?.coin_guide === 'string') {
        try {
            const parsed = JSON.parse(row.coin_guide);
            if (Array.isArray(parsed)) guide = parsed;
        } catch {
            guide = DEFAULT_COIN_GUIDE;
        }
    }
    return {
        defaultSharePct: Number(row?.default_share_pct ?? 35),
        dailyTargetShare: Number(row?.daily_target_share ?? 500),
        dailyTargetMessages: Number(row?.daily_target_messages ?? 80),
        announcementTitle: String(row?.announcement_title || DEFAULT_ANNOUNCEMENT_TITLE),
        announcementText: String(row?.announcement_text ?? DEFAULT_ANNOUNCEMENT_TEXT),
        coinGuide: guide,
        updatedAt: row?.updated_at || null,
    };
}

async function getStaffPanelSettings(database) {
    const now = Date.now();
    if (cachedSettings && cachedSettingsExpiresAt > now) {
        return cachedSettings;
    }
    await ensureStaffLedgerSchema(database);
    const res = await database.query('SELECT * FROM staff_panel_settings WHERE id = 1 LIMIT 1');
    const normalized = normalizeSettingsRow(res.rows[0]);
    cachedSettings = normalized;
    cachedSettingsExpiresAt = Date.now() + SETTINGS_CACHE_TTL_MS;
    return normalized;
}

async function updateStaffPanelSettings(database, body = {}) {
    await ensureStaffLedgerSchema(database);
    const cur = await getStaffPanelSettings(database);

    const nextShare = body.defaultSharePct !== undefined
        ? Math.min(100, Math.max(0, Number(body.defaultSharePct) || 0))
        : cur.defaultSharePct;
    const nextTargetShare = body.dailyTargetShare !== undefined
        ? Math.max(0, Number(body.dailyTargetShare) || 0)
        : cur.dailyTargetShare;
    const nextTargetMsgs = body.dailyTargetMessages !== undefined
        ? Math.max(0, parseInt(body.dailyTargetMessages, 10) || 0)
        : cur.dailyTargetMessages;
    const nextTitle = typeof body.announcementTitle === 'string'
        ? body.announcementTitle.trim().slice(0, 160)
        : cur.announcementTitle;
    const nextText = typeof body.announcementText === 'string'
        ? body.announcementText.trim()
        : cur.announcementText;

    let nextGuide = cur.coinGuide;
    if (Array.isArray(body.coinGuide)) {
        nextGuide = body.coinGuide
            .map((item) => ({
                label: String(item?.label || '').trim(),
                coins: Math.max(0, Number(item?.coins) || 0),
                desc: String(item?.desc || '').trim(),
            }))
            .filter((item) => item.label);
    }

    const res = await database.query(
        `UPDATE staff_panel_settings
         SET default_share_pct = $1,
             daily_target_share = $2,
             daily_target_messages = $3,
             announcement_title = $4,
             announcement_text = $5,
             coin_guide = $6::jsonb,
             updated_at = NOW()
         WHERE id = 1
         RETURNING *`,
        [nextShare, nextTargetShare, nextTargetMsgs, nextTitle, nextText, JSON.stringify(nextGuide)]
    );

    if (body.applyDefaultToAllStaff) {
        // Ensure every active staff/operator row exists first, then sync their share_pct
        const staffUsers = await database.query(
            "SELECT id, username, email, display_name, role FROM users WHERE LOWER(COALESCE(role, '')) IN ('staff', 'operator') AND COALESCE(account_status, 'active') = 'active'"
        );
        for (const su of staffUsers.rows) {
            await ensureStaffLedger(database, su, nextShare);
        }
        await database.query(
            `UPDATE moderator_earnings_ledger l
             SET share_pct = $1,
                 updated_at = NOW()
             FROM users u
             WHERE u.id::text = l.moderator_id
               AND LOWER(COALESCE(u.role, '')) IN ('staff', 'operator')`,
            [nextShare]
        );
    }

    cachedSettings = normalizeSettingsRow(res.rows[0]);
    cachedSettingsExpiresAt = Date.now() + SETTINGS_CACHE_TTL_MS;
    return cachedSettings;
}

async function ensureStaffLedger(database, reqUser, defaultStaffSharePct = null) {
    await ensureStaffLedgerSchema(database);

    const modId = String(reqUser?.id || '1');
    const existing = await database.query(
        'SELECT base_receivable, paid_amount, share_pct, accrual_start_at, updated_at FROM moderator_earnings_ledger WHERE moderator_id = $1 LIMIT 1',
        [modId]
    );
    if (existing.rows.length > 0) return existing.rows[0];

    const role = String(reqUser?.role || '').trim().toLowerCase();
    const isModerator = role === 'moderator';
    const uname = `${reqUser?.username || ''} ${reqUser?.email || ''} ${reqUser?.display_name || ''}`.toLowerCase();
    const initialBase = (isModerator && uname.includes('caglar')) ? 6800.00 : 0.00;
    const fallbackShare = defaultStaffSharePct !== null ? Number(defaultStaffSharePct) : (await getStaffPanelSettings(database)).defaultSharePct;
    const initialShare = isModerator ? 50.00 : Math.min(100, Math.max(0, Number(fallbackShare ?? 35)));

    const idMetaRes = await database.query(
        `SELECT data_type, column_default
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'moderator_earnings_ledger'
           AND column_name = 'id'
         LIMIT 1`
    );
    const idMeta = idMetaRes.rows[0];
    const needsExplicitId = idMeta && !idMeta.column_default && !['integer', 'bigint', 'smallint'].includes(idMeta.data_type);

    const inserted = needsExplicitId
        ? await database.query(
            `INSERT INTO moderator_earnings_ledger (id, moderator_id, base_receivable, paid_amount, share_pct, accrual_start_at, updated_at)
             VALUES (
                 $4,
                 $1,
                 $2,
                 0.00,
                 $3,
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'),
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
             )
             ON CONFLICT (moderator_id) WHERE moderator_id IS NOT NULL DO UPDATE SET updated_at = moderator_earnings_ledger.updated_at
             RETURNING base_receivable, paid_amount, share_pct, accrual_start_at, updated_at`,
            [modId, initialBase, initialShare, idMeta.data_type === 'uuid' ? crypto.randomUUID() : modId]
        )
        : await database.query(
            `INSERT INTO moderator_earnings_ledger (moderator_id, base_receivable, paid_amount, share_pct, accrual_start_at, updated_at)
             VALUES (
                 $1,
                 $2,
                 0.00,
                 $3,
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'),
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
             )
             ON CONFLICT (moderator_id) WHERE moderator_id IS NOT NULL DO UPDATE SET updated_at = moderator_earnings_ledger.updated_at
             RETURNING base_receivable, paid_amount, share_pct, accrual_start_at, updated_at`,
            [modId, initialBase, initialShare]
        );
    return inserted.rows[0];
}

function buildEarningsFromTotals(mr, ledger) {
    const grossToday = Number(mr?.mod_gross_today || 0);
    const grossYesterday = Number(mr?.mod_gross_yesterday || 0);
    const todayOrders = Number(mr?.mod_orders_today || 0);

    const todayNet = Number((grossToday * 0.65).toFixed(2));
    const yesterdayNet = Number((grossYesterday * 0.65).toFixed(2));

    const sharePct = Number(ledger?.share_pct ?? 35);
    const shareRate = sharePct / 100;

    const todayShare = Number((todayNet * shareRate).toFixed(2));
    const yesterdayShare = Number((yesterdayNet * shareRate).toFixed(2));
    const todayDeltaPct = yesterdayShare > 0
        ? Number((((todayShare - yesterdayShare) / yesterdayShare) * 100).toFixed(1))
        : (todayShare > 0 ? 100 : 0);

    const grossSince = Number(mr?.mod_gross_since || 0);
    const netSince = Number((grossSince * 0.65).toFixed(2));
    const earnedSinceCutoff = Number((netSince * shareRate).toFixed(2));
    const baseReceivable = Number(ledger?.base_receivable || 0);
    const paidAmount = Number(ledger?.paid_amount || 0);
    const totalBalance = Math.max(0, Number((baseReceivable + earnedSinceCutoff - paidAmount).toFixed(2)));

    return {
        grossToday,
        grossYesterday,
        todayNet,
        yesterdayNet,
        todayOrders,
        sharePct,
        todayShare,
        yesterdayShare,
        todayDeltaPct,
        baseReceivable,
        earnedSinceCutoff,
        paidAmount,
        totalBalance,
    };
}

async function resolveStaffIds(database, staffId, staffEmail) {
    const cleanId = String(staffId || '').trim();
    const cleanEmail = String(staffEmail || '').trim().toLowerCase();
    if (!cleanEmail) {
        return cleanId ? [cleanId] : [];
    }
    const res = await database.query(
        `SELECT id::text AS id
         FROM users
         WHERE id::text = $1::text
            OR LOWER(COALESCE(email, '')) = $2::text`,
        [cleanId, cleanEmail]
    );
    const ids = new Set();
    if (cleanId) ids.add(cleanId);
    for (const row of res.rows || []) {
        if (row?.id) ids.add(String(row.id));
    }
    return Array.from(ids);
}

async function getUnansweredChatsCount(database) {
    const now = Date.now();
    if (cachedUnansweredCount !== null && cachedUnansweredExpiresAt > now) {
        return cachedUnansweredCount;
    }
    const res = await database.query(
        `SELECT COUNT(DISTINCT m.chat_id)::int AS unanswered_count
         FROM messages m
         JOIN chats c ON c.id = m.chat_id
         WHERE m.is_read = false
           AND m.sender_id = c.user_id`
    ).catch(() => ({ rows: [{ unanswered_count: 0 }] }));
    const count = Number(res.rows?.[0]?.unanswered_count || 0);
    cachedUnansweredCount = count;
    cachedUnansweredExpiresAt = Date.now() + UNANSWERED_CACHE_TTL_MS;
    return count;
}

async function queryStaffAttributionTotals(database, { staffId, staffEmail, staffIds = null, ledger }) {
    const ids = Array.isArray(staffIds) ? staffIds : await resolveStaffIds(database, staffId, staffEmail);
    if (ids.length === 0) {
        return buildEarningsFromTotals(null, ledger);
    }

    const res = await database.query(
        `WITH bounds AS (
            SELECT
                (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') AS today_start,
                ((date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul') AS yesterday_start
        ),
        eff AS (
            SELECT
                b.today_start,
                b.yesterday_start,
                CASE
                    WHEN $3::numeric = 0
                     AND $2::timestamptz > b.today_start
                     AND ($4::timestamptz IS NULL OR ABS(EXTRACT(EPOCH FROM ($4::timestamptz - $2::timestamptz))) < 5)
                    THEN b.today_start
                    ELSE $2::timestamptz
                END AS accrual_from
            FROM bounds b
        ),
        staff_customers AS (
            SELECT c.user_id, MIN(ms.created_at) AS first_msg_at
            FROM messages ms
            JOIN chats c ON c.id = ms.chat_id
            WHERE ms.sent_by_staff_id = ANY($1::text[])
            GROUP BY c.user_id
        )
        SELECT
            COALESCE(SUM(CASE WHEN p.created_at >= e.today_start THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS mod_gross_today,
            COUNT(*) FILTER (WHERE p.created_at >= e.today_start)::int AS mod_orders_today,
            COALESCE(SUM(CASE WHEN p.created_at >= e.yesterday_start AND p.created_at < e.today_start THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS mod_gross_yesterday,
            COALESCE(SUM(CASE WHEN p.created_at >= e.accrual_from THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS mod_gross_since
        FROM payments p
        JOIN staff_customers sc ON sc.user_id = p.user_id
        CROSS JOIN eff e
        ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
        WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
          AND p.created_at >= LEAST(e.yesterday_start, e.accrual_from)
          AND p.created_at >= sc.first_msg_at
          AND attr.attr_staff_id = ANY($1::text[])`,
        [ids, ledger.accrual_start_at, Number(ledger.paid_amount || 0), ledger.updated_at || null]
    );
    return buildEarningsFromTotals(res.rows[0], ledger);
}

async function getStaffOverviewStats(database, reqUser) {
    const settings = await getStaffPanelSettings(database);
    const ledger = await ensureStaffLedger(database, reqUser, settings.defaultSharePct);
    const staffId = String(reqUser?.id || '');
    const staffEmail = String(reqUser?.email || '').trim().toLowerCase();
    const staffIds = await resolveStaffIds(database, staffId, staffEmail);
    const shareRate = Number(ledger.share_pct ?? settings.defaultSharePct) / 100;

    const [totals, sales7dRes, recentPaymentsRes, perfRes, unansweredChatsCount] = await Promise.all([
        queryStaffAttributionTotals(database, { staffId, staffEmail, staffIds, ledger }),
        staffIds.length === 0
            ? Promise.resolve({ rows: [] })
            : database.query(
                `WITH days AS (
                    SELECT generate_series(
                        ((NOW() AT TIME ZONE 'Europe/Istanbul')::date - INTERVAL '6 days')::date,
                        (NOW() AT TIME ZONE 'Europe/Istanbul')::date,
                        INTERVAL '1 day'
                    )::date AS day
                ),
                staff_customers AS (
                    SELECT c.user_id, MIN(ms.created_at) AS first_msg_at
                    FROM messages ms
                    JOIN chats c ON c.id = ms.chat_id
                    WHERE ms.sent_by_staff_id = ANY($1::text[])
                    GROUP BY c.user_id
                ),
                p_day_agg AS (
                    SELECT ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Istanbul')::date AS day,
                           COUNT(*)::int AS day_orders,
                           COALESCE(SUM(p.amount), 0)::numeric(12,2) AS day_gross
                    FROM payments p
                    JOIN staff_customers sc ON sc.user_id = p.user_id
                    ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
                    WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                      AND p.created_at >= (((date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'UTC')
                      AND p.created_at >= sc.first_msg_at
                      AND attr.attr_staff_id = ANY($1::text[])
                    GROUP BY 1
                )
                SELECT
                    TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
                    COALESCE(pa.day_orders, 0)::int AS orders,
                    COALESCE(pa.day_gross, 0)::numeric(12,2) AS gross
                FROM days d
                LEFT JOIN p_day_agg pa ON pa.day = d.day
                ORDER BY d.day ASC`,
                [staffIds]
            ),
        staffIds.length === 0
            ? Promise.resolve({ rows: [] })
            : database.query(
                `WITH staff_customers AS (
                    SELECT c.user_id, MIN(ms.created_at) AS first_msg_at
                    FROM messages ms
                    JOIN chats c ON c.id = ms.chat_id
                    WHERE ms.sent_by_staff_id = ANY($1::text[])
                    GROUP BY c.user_id
                ),
                candidate_payments AS (
                    SELECT p.id, p.user_id, p.package_id, p.amount, p.coin_amount, p.created_at, p.status, p.package_name_snapshot
                    FROM payments p
                    JOIN staff_customers sc ON sc.user_id = p.user_id
                    WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                      AND p.created_at >= sc.first_msg_at
                    ORDER BY p.created_at DESC
                    LIMIT 400
                )
                SELECT
                    p.id,
                    p.amount,
                    p.coin_amount,
                    p.created_at,
                    p.status,
                    COALESCE(u.display_name, u.username, 'Müşteri') AS user_name,
                    COALESCE(p.package_name_snapshot, cp.name, CONCAT(COALESCE(p.coin_amount, cp.coins, 0), ' Coin')) AS package_name,
                    attr.attr_chat_id,
                    attr.attr_operator_name,
                    attr.attr_message_content,
                    attr.attr_message_type
                 FROM candidate_payments p
                 LEFT JOIN users u ON u.id = p.user_id
                 LEFT JOIN coin_packages cp ON p.package_id = cp.id
                 ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
                 WHERE attr.attr_staff_id = ANY($1::text[])
                 ORDER BY p.created_at DESC
                 LIMIT 12`,
                [staffIds]
            ),
        staffIds.length === 0
            ? Promise.resolve({ rows: [{ messages_today: 0, chats_replied_today: 0, avg_reply_sec: 0 }] })
            : database.query(
                `WITH bounds AS (
                    SELECT (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') AS today_start
                ),
                my_msgs AS (
                    SELECT m.id, m.chat_id, m.created_at
                    FROM messages m
                    CROSS JOIN bounds b
                    WHERE m.sent_by_staff_id = ANY($1::text[])
                      AND m.created_at >= b.today_start
                ),
                reply_gaps AS (
                    SELECT EXTRACT(EPOCH FROM (mm.created_at - prev_u.created_at)) AS gap_sec
                    FROM my_msgs mm
                    JOIN chats c ON c.id = mm.chat_id
                    LEFT JOIN LATERAL (
                        SELECT um.created_at
                        FROM messages um
                        WHERE um.chat_id = mm.chat_id
                          AND um.sender_id = c.user_id
                          AND um.created_at <= mm.created_at
                        ORDER BY um.created_at DESC
                        LIMIT 1
                    ) prev_u ON true
                    WHERE prev_u.created_at IS NOT NULL
                      AND EXTRACT(EPOCH FROM (mm.created_at - prev_u.created_at)) BETWEEN 1 AND 3600
                )
                SELECT
                    (SELECT COUNT(*)::int FROM my_msgs) AS messages_today,
                    (SELECT COUNT(DISTINCT chat_id)::int FROM my_msgs) AS chats_replied_today,
                    COALESCE((SELECT ROUND(AVG(gap_sec))::int FROM reply_gaps), 0) AS avg_reply_sec`,
                [staffIds]
            ).catch(() => ({ rows: [{ messages_today: 0, chats_replied_today: 0, avg_reply_sec: 0 }] })),
        getUnansweredChatsCount(database),
    ]);

    const mySales7d = (sales7dRes.rows || []).map((row) => {
        const gross = Number(row.gross || 0);
        const net = Number((gross * 0.65).toFixed(2));
        const share = Number((net * shareRate).toFixed(2));
        return {
            date: row.date,
            label: row.date ? row.date.slice(5) : '',
            gross: Number(gross.toFixed(2)),
            net,
            share,
            orders: Number(row.orders || 0),
        };
    });

    const myRecentPayments = (recentPaymentsRes.rows || []).map((row) => {
        const gross = Number(row.amount || 0);
        const net = Number((gross * 0.65).toFixed(2));
        const share = Number((net * shareRate).toFixed(2));
        return {
            ...row,
            gross: Number(gross.toFixed(2)),
            net,
            staff_share: share,
        };
    });

    const perf = perfRes.rows?.[0] || {};

    return {
        ...totals,
        accrualStartAt: ledger.accrual_start_at,
        mySales7d,
        myRecentPayments,
        performance: {
            messagesToday: Number(perf.messages_today || 0),
            chatsRepliedToday: Number(perf.chats_replied_today || 0),
            avgReplySec: Number(perf.avg_reply_sec || 0),
            unansweredChatsCount: Number(unansweredChatsCount || 0),
        },
        settings,
    };
}

async function listAllStaffWithEarnings(database) {
    const settings = await getStaffPanelSettings(database);
    const staffRes = await database.query(
        `SELECT u.id, u.username, u.display_name, u.email, u.role, u.referral_code, u.created_at,
                l.base_receivable, l.paid_amount, l.share_pct, l.accrual_start_at, l.updated_at AS ledger_updated_at
         FROM users u
         LEFT JOIN moderator_earnings_ledger l ON l.moderator_id = u.id::text
         WHERE LOWER(COALESCE(u.role, '')) IN ('admin', 'super_admin', 'moderator', 'staff', 'affiliater')
           AND COALESCE(u.account_status, 'active') = 'active'
         ORDER BY u.created_at DESC`
    );

    const rows = staffRes.rows || [];
    const staffMap = new Map();
    let earliestCutoff = null;

    for (const u of rows) {
        const role = String(u.role || '').toLowerCase();
        const isWorker = role === 'staff' || role === 'moderator';
        let ledger = null;
        if (u.share_pct !== null && u.share_pct !== undefined) {
            ledger = {
                base_receivable: Number(u.base_receivable || 0),
                paid_amount: Number(u.paid_amount || 0),
                share_pct: Number(u.share_pct),
                accrual_start_at: u.accrual_start_at,
                updated_at: u.ledger_updated_at,
            };
        } else if (isWorker) {
            ledger = await ensureStaffLedger(database, u, settings.defaultSharePct);
        }

        if (ledger?.accrual_start_at) {
            const ts = new Date(ledger.accrual_start_at).getTime();
            if (!Number.isNaN(ts) && (earliestCutoff === null || ts < earliestCutoff)) {
                earliestCutoff = ts;
            }
        }
        staffMap.set(String(u.id), { user: u, ledger, grossToday: 0, todayOrders: 0, grossYesterday: 0, yesterdayOrders: 0, grossSince: 0, messagesToday: 0 });
    }

    const emailToId = new Map();
    for (const u of rows) {
        if (u.email) emailToId.set(String(u.email).trim().toLowerCase(), String(u.id));
    }

    const cutoffDate = earliestCutoff !== null ? new Date(earliestCutoff) : new Date();
    const [payRes, msgRes] = await Promise.all([
        database.query(
            `WITH bounds AS (
                SELECT
                    (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') AS today_start,
                    ((date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul') AS yesterday_start
            )
            SELECT
                p.amount,
                (p.created_at >= b.today_start) AS is_today,
                (p.created_at >= b.yesterday_start AND p.created_at < b.today_start) AS is_yesterday,
                p.created_at::timestamptz AS created_at_tz,
                b.today_start,
                attr.attr_staff_id,
                LOWER(COALESCE(attr.attr_staff_email, '')) AS attr_staff_email
            FROM payments p
            CROSS JOIN bounds b
            ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= LEAST(b.yesterday_start, $1::timestamptz)
              AND (attr.attr_staff_id IS NOT NULL OR attr.attr_staff_email IS NOT NULL)`,
            [cutoffDate]
        ),
        database.query(
            `SELECT sent_by_staff_id::text AS sid, COUNT(*)::int AS cnt
             FROM messages
             WHERE sent_by_staff_id IS NOT NULL
               AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
             GROUP BY sent_by_staff_id::text`
        ).catch(() => ({ rows: [] })),
    ]);

    for (const mRow of msgRes.rows || []) {
        const entry = staffMap.get(String(mRow.sid));
        if (entry) entry.messagesToday = Number(mRow.cnt || 0);
    }

    for (const p of payRes.rows || []) {
        let targetId = p.attr_staff_id ? String(p.attr_staff_id) : null;
        if (!staffMap.has(targetId) && p.attr_staff_email) {
            targetId = emailToId.get(p.attr_staff_email) || null;
        }
        const entry = targetId ? staffMap.get(targetId) : null;
        if (!entry || !entry.ledger) continue;

        const amt = Number(p.amount || 0);
        const pMs = new Date(p.created_at_tz).getTime();
        const todayMs = new Date(p.today_start).getTime();
        const paidAmt = Number(entry.ledger.paid_amount || 0);
        const rawAccrualMs = new Date(entry.ledger.accrual_start_at).getTime();
        const updMs = entry.ledger.updated_at ? new Date(entry.ledger.updated_at).getTime() : rawAccrualMs;
        const effAccrualMs = (paidAmt === 0 && rawAccrualMs > todayMs && Math.abs(updMs - rawAccrualMs) < 5000)
            ? todayMs
            : rawAccrualMs;

        if (p.is_today) {
            entry.grossToday += amt;
            entry.todayOrders += 1;
        } else if (p.is_yesterday) {
            entry.grossYesterday += amt;
            entry.yesterdayOrders += 1;
        }
        if (pMs >= effAccrualMs) {
            entry.grossSince += amt;
        }
    }

    return Array.from(staffMap.values()).map(({ user, ledger, grossToday, todayOrders, grossYesterday, yesterdayOrders, grossSince, messagesToday }) => {
        let earnings = ledger
            ? buildEarningsFromTotals(
                {
                    mod_gross_today: grossToday,
                    mod_orders_today: todayOrders,
                    mod_gross_yesterday: grossYesterday,
                    mod_gross_since: grossSince,
                },
                ledger
            )
            : null;
        if (earnings) {
            const uRole = String(user?.role || '').toLowerCase();
            const isStaffTierEligible = uRole === 'staff' || uRole === 'operator';
            const bonusInfo = isStaffTierEligible ? calculateStaffDailyBonus(earnings.todayNet) : { tier: null, bonus: 0 };
            const yesterdayBonusInfo = isStaffTierEligible ? calculateStaffDailyBonus(earnings.yesterdayNet) : { tier: null, bonus: 0 };
            const todayBonus = Number(bonusInfo.bonus || 0);
            const yesterdayBonus = Number(yesterdayBonusInfo.bonus || 0);
            const todayTotal = Number((Number(earnings.todayShare || 0) + todayBonus).toFixed(2));
            const yesterdayTotal = Number((Number(earnings.yesterdayShare || 0) + yesterdayBonus).toFixed(2));
            const totalEarned = Number((Number(earnings.totalBalance || 0) + Number(earnings.paidAmount || 0)).toFixed(2));
            earnings = {
                ...earnings,
                todayBonus,
                todayBonusTier: bonusInfo.tier ? bonusInfo.tier.label : null,
                todayTotal,
                yesterdayOrders,
                yesterdayBonus,
                yesterdayBonusTier: yesterdayBonusInfo.tier ? yesterdayBonusInfo.tier.label : null,
                yesterdayTotal,
                totalEarned,
            };
        }
        return {
            ...user,
            messagesToday,
            earnings,
        };
    });
}

async function updateStaffLedgerRecord(database, targetId, body = {}) {
    const modId = String(targetId || '1');
    const userRes = await database.query('SELECT id, username, email, display_name, role FROM users WHERE id::text = $1::text LIMIT 1', [modId]);
    const targetUser = userRes.rows[0] || { id: modId, username: '', role: 'staff' };
    const cur = await ensureStaffLedger(database, targetUser);

    const nextBase = body.base_receivable !== undefined
        ? Math.max(0, Number(body.base_receivable) || 0)
        : Number(cur.base_receivable || 0);
    const nextPaid = body.add_paid_amount !== undefined
        ? Math.max(0, Number(cur.paid_amount || 0) + (Number(body.add_paid_amount) || 0))
        : (body.paid_amount !== undefined ? Math.max(0, Number(body.paid_amount) || 0) : Number(cur.paid_amount || 0));
    const nextShare = body.share_pct !== undefined
        ? Math.min(100, Math.max(0, Number(body.share_pct) || 0))
        : Number(cur.share_pct ?? 35);

    const upd = await database.query(
        `UPDATE moderator_earnings_ledger
         SET base_receivable = $1,
             paid_amount = $2,
             share_pct = $3,
             accrual_start_at = CASE WHEN $4 THEN NOW() ELSE accrual_start_at END,
             updated_at = CASE WHEN $4 THEN NOW() + INTERVAL '10 seconds' ELSE NOW() END
         WHERE moderator_id = $5
         RETURNING *`,
        [nextBase, nextPaid, nextShare, Boolean(body.reset_accrual), modId]
    );
    return upd.rows[0];
}

let bonusSweeperRunning = false;
let bonusSweeperTimer = null;

/**
 * Settles yesterday's (Europe/Istanbul date) daily net-sales tier bonuses into each eligible
 * staff/operator's `moderator_earnings_ledger.base_receivable` exactly once per (staff_id, bonus_date).
 */
async function settleYesterdayStaffBonuses(database) {
    if (bonusSweeperRunning) return { skipped: 'already_running' };
    bonusSweeperRunning = true;
    try {
        await ensureStaffLedgerSchema(database);
        const settings = await getStaffPanelSettings(database);

        const dayRes = await database.query(`
            SELECT
                TO_CHAR(((NOW() AT TIME ZONE 'Europe/Istanbul')::date - INTERVAL '1 day')::date, 'YYYY-MM-DD') AS bonus_date,
                ((date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul') AS y_start,
                (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') AS y_end
        `);
        const { bonus_date: bonusDate, y_start: yStart, y_end: yEnd } = dayRes.rows[0] || {};
        if (!bonusDate) return { credited: 0 };

        // Active staff/operators
        const staffRes = await database.query(`
            SELECT id, username, display_name, email, role
            FROM users
            WHERE LOWER(COALESCE(role, '')) IN ('staff', 'operator')
              AND COALESCE(account_status, 'active') = 'active'
        `);
        const staffList = staffRes.rows || [];
        if (staffList.length === 0) return { bonusDate, credited: 0 };

        const emailToStaff = new Map();
        const idToStaff = new Map();
        for (const s of staffList) {
            idToStaff.set(String(s.id), s);
            if (s.email) emailToStaff.set(String(s.email).trim().toLowerCase(), s);
        }

        // Yesterday's completed attributed payments
        const payRes = await database.query(
            `SELECT
                p.amount,
                attr.attr_staff_id,
                LOWER(COALESCE(attr.attr_staff_email, '')) AS attr_staff_email
             FROM payments p
             ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
             WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
               AND p.created_at >= $1::timestamptz
               AND p.created_at < $2::timestamptz`,
            [yStart, yEnd]
        );

        const grossByStaffId = new Map();
        for (const row of payRes.rows || []) {
            const amt = Number(row.amount || 0);
            if (amt <= 0) continue;
            let staffUser = row.attr_staff_id ? idToStaff.get(String(row.attr_staff_id)) : null;
            if (!staffUser && row.attr_staff_email) {
                staffUser = emailToStaff.get(String(row.attr_staff_email));
            }
            if (!staffUser) continue;
            const sid = String(staffUser.id);
            grossByStaffId.set(sid, (grossByStaffId.get(sid) || 0) + amt);
        }

        let creditedCount = 0;
        let totalBonusCredited = 0;

        for (const [sid, gross] of grossByStaffId.entries()) {
            const net = Number((gross * 0.65).toFixed(2));
            const { tier, bonus } = calculateStaffDailyBonus(net);
            if (!tier || bonus <= 0) continue;

            const staffUser = idToStaff.get(sid);
            if (!staffUser) continue;

            // Idempotent insert: only credits balance if (staff_id, bonus_date) wasn't already settled
            const ins = await database.query(
                `INSERT INTO staff_daily_bonuses (staff_id, bonus_date, net_revenue, tier_label, bonus_amount)
                 VALUES ($1, $2::date, $3, $4, $5)
                 ON CONFLICT (staff_id, bonus_date) DO NOTHING
                 RETURNING id`,
                [sid, bonusDate, net, tier.label, bonus]
            );
            if (ins.rowCount === 0) continue;

            await ensureStaffLedger(database, staffUser, settings.defaultSharePct);
            await database.query(
                `UPDATE moderator_earnings_ledger
                 SET base_receivable = base_receivable + $1,
                     updated_at = NOW()
                 WHERE moderator_id = $2`,
                [bonus, sid]
            );
            creditedCount += 1;
            totalBonusCredited += bonus;
            console.log(`[STAFF_BONUS] ${bonusDate} primi yatırıldı: ${staffUser.display_name || staffUser.username} (Net: ₺${net}) -> ${tier.label} (+₺${bonus})`);
        }

        return { bonusDate, credited: creditedCount, totalBonusCredited };
    } catch (err) {
        console.error('[STAFF_BONUS] Günlük prim aktarım hatası:', err.message);
        return { error: err.message };
    } finally {
        bonusSweeperRunning = false;
    }
}

function startStaffDailyBonusSweeper(database) {
    if (bonusSweeperTimer) return bonusSweeperTimer;
    // Run 30s after startup (catches any missed midnight window after restart), then every 15 minutes
    setTimeout(() => {
        settleYesterdayStaffBonuses(database).catch(() => {});
    }, 30 * 1000);
    bonusSweeperTimer = setInterval(() => {
        settleYesterdayStaffBonuses(database).catch(() => {});
    }, 15 * 60 * 1000);
    console.log('[STAFF_BONUS] Gece 00:00 (TR) otomatik günlük prim aktarım sweeper aktif.');
    return bonusSweeperTimer;
}

module.exports = {
    DEFAULT_COIN_GUIDE,
    STAFF_DAILY_BONUS_TIERS,
    calculateStaffDailyBonus,
    resolveStaffIds,
    getStaffPanelSettings,
    updateStaffPanelSettings,
    ensureStaffLedger,
    queryStaffAttributionTotals,
    getStaffOverviewStats,
    listAllStaffWithEarnings,
    updateStaffLedgerRecord,
    settleYesterdayStaffBonuses,
    startStaffDailyBonusSweeper,
};
