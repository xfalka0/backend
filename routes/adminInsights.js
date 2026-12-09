const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const {
    getSchemaAvailability,
    getRetentionOverview,
    getAcquisitionOverview,
    getSubscriptionsOverview,
    getTargetsAndComparison,
    getReadOnlyUserDetail,
} = require('../services/adminInsightsService');
const {
    getSchedulerHealthStatus,
    buildDailySummaryData,
    renderDailySummaryEmail,
    runDailySummaryJob,
} = require('../services/dailySummaryEmailService');
const { getAiStatus } = require('../services/aiChatService');
const { ensureMessageAttributionColumns, PAYMENT_ATTRIBUTION_LATERAL_SQL } = require('../utils/paymentAttribution');

const adminOnly = [authenticateToken, authorizeRole('admin', 'super_admin')];

// 1) Retention + 8-week Cohort (fixes legacy /api/admin/analytics/retention)
router.get('/analytics/retention', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const data = await getRetentionOverview(db, req.query.days || 30);
        res.json(data);
    } catch (err) {
        console.error('[RETENTION OVERVIEW ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// 2) Kayıt Kaynağı & Reklam Maliyeti
router.get('/analytics/acquisition', ...adminOnly, async (req, res) => {
    try {
        const data = await getAcquisitionOverview(db, req.query.days || 30);
        res.json(data);
    } catch (err) {
        console.error('[ACQUISITION ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

router.post('/analytics/ad-spends', ...adminOnly, async (req, res) => {
    try {
        const schema = await getSchemaAvailability(db);
        if (!schema.hasAdSpends) {
            return res.status(400).json({ error: 'ad_spends tablosu henüz oluşturulmamış. Önce migration çalıştırılmalıdır.' });
        }
        const { spend_date, source, campaign, amount, notes } = req.body;
        const parsedAmount = parseFloat(amount);
        if (!spend_date || !/^\d{4}-\d{2}-\d{2}$/.test(spend_date)) {
            return res.status(400).json({ error: 'Geçerli tarih (YYYY-AA-GG) giriniz.' });
        }
        if (!source || !String(source).trim()) {
            return res.status(400).json({ error: 'Kaynak adı zorunludur.' });
        }
        if (Number.isNaN(parsedAmount) || parsedAmount < 0) {
            return res.status(400).json({ error: 'Geçerli bir tutar (₺) giriniz.' });
        }
        const r = await db.query(
            `INSERT INTO ad_spends (spend_date, source, campaign, amount, notes)
             VALUES ($1::date, $2, $3, $4, $5)
             RETURNING id, TO_CHAR(spend_date, 'YYYY-MM-DD') AS spend_date, source, campaign, amount::numeric(12,2), notes, created_at`,
            [spend_date, String(source).trim().toLowerCase(), String(campaign || '').trim(), parsedAmount, String(notes || '').trim() || null]
        );
        res.status(201).json(r.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/analytics/ad-spends/:id', ...adminOnly, async (req, res) => {
    try {
        const schema = await getSchemaAvailability(db);
        if (!schema.hasAdSpends) {
            return res.status(400).json({ error: 'ad_spends tablosu henüz mevcut değil.' });
        }
        await db.query('DELETE FROM ad_spends WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 3) Premium / Abonelik Yönetimi
router.get('/subscriptions/overview', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const excludeTest = req.query.excludeTest !== '0' && req.query.excludeTest !== 'false';
        const data = await getSubscriptionsOverview(db, { excludeTest });
        res.json(data);
    } catch (err) {
        console.error('[SUBSCRIPTIONS OVERVIEW ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

let modLedgerEnsuredPromise = null;

async function ensureModeratorEarningsLedger(database, reqUser) {
    if (!modLedgerEnsuredPromise) {
        modLedgerEnsuredPromise = (async () => {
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
            await database.query('ALTER TABLE moderator_earnings_ledger ADD COLUMN IF NOT EXISTS moderator_id VARCHAR(64)');
            await database.query('ALTER TABLE moderator_earnings_ledger ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
            await database.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_mod_ledger_mod_id ON moderator_earnings_ledger (moderator_id) WHERE moderator_id IS NOT NULL');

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
        })().catch((err) => {
            modLedgerEnsuredPromise = null;
            throw err;
        });
    }
    await modLedgerEnsuredPromise;

    const modId = String(reqUser?.id || '1');
    const existing = await database.query(
        'SELECT base_receivable, paid_amount, share_pct, accrual_start_at, updated_at FROM moderator_earnings_ledger WHERE moderator_id = $1 LIMIT 1',
        [modId]
    );
    if (existing.rows.length > 0) return existing.rows[0];

    const uname = `${reqUser?.username || ''} ${reqUser?.email || ''} ${reqUser?.display_name || ''}`.toLowerCase();
    const initialBase = uname.includes('caglar') ? 6800.00 : 0.00;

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
                 $3,
                 $1,
                 $2,
                 0.00,
                 50.00,
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'),
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
             )
             ON CONFLICT (moderator_id) WHERE moderator_id IS NOT NULL DO UPDATE SET updated_at = moderator_earnings_ledger.updated_at
             RETURNING base_receivable, paid_amount, share_pct, accrual_start_at, updated_at`,
            [modId, initialBase, idMeta.data_type === 'uuid' ? crypto.randomUUID() : modId]
        )
        : await database.query(
            `INSERT INTO moderator_earnings_ledger (moderator_id, base_receivable, paid_amount, share_pct, accrual_start_at, updated_at)
             VALUES (
                 $1,
                 $2,
                 0.00,
                 50.00,
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'),
                 (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
             )
             ON CONFLICT (moderator_id) WHERE moderator_id IS NOT NULL DO UPDATE SET updated_at = moderator_earnings_ledger.updated_at
             RETURNING base_receivable, paid_amount, share_pct, accrual_start_at, updated_at`,
            [modId, initialBase]
        );
    return inserted.rows[0];
}

const MOD_OVERVIEW_CACHE_TTL_MS = 5000;
const modOverviewCache = new Map();
const modOverviewInFlight = new Map();

// 3.5) Moderatör Genel Bakış (Moderatörün kendi getirdiği ödemelerden %35 kesinti sonrası Net'in %50 payı + mevcut alacak)
router.get('/moderator/overview', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const moderatorId = String(req.user?.id || '');
        const staffEmail = String(req.user?.email || '').trim().toLowerCase();
        const bypassCache = req.query.refresh === '1' || req.query.refresh === 'true';
        const nowMs = Date.now();
        const cached = !bypassCache ? modOverviewCache.get(moderatorId) : null;
        if (cached && cached.expiresAt > nowMs) {
            return res.json(cached.data);
        }

        if (!bypassCache && modOverviewInFlight.has(moderatorId)) {
            const payload = await modOverviewInFlight.get(moderatorId);
            return res.json(payload);
        }

        const task = (async () => {
            await ensureMessageAttributionColumns();
            const [ledger, schema] = await Promise.all([
                ensureModeratorEarningsLedger(db, req.user),
                getSchemaAvailability(db),
            ]);

            const [
                modRevRes,
                platformRevRes,
                sales7dRes,
                targetRes,
                dauRes,
                postsRes,
                storiesRes,
                profilesRes,
            ] = await Promise.all([
                // Calculate ONLY payments attributed to this moderator (filtered to relevant window before LATERAL join)
                db.query(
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
                                WHEN $4::numeric = 0
                                 AND $2::timestamptz > b.today_start
                                 AND ($5::timestamptz IS NULL OR ABS(EXTRACT(EPOCH FROM ($5::timestamptz - $2::timestamptz))) < 5)
                                THEN b.today_start
                                ELSE $2::timestamptz
                            END AS accrual_from
                        FROM bounds b
                    )
                    SELECT
                        COALESCE(SUM(CASE WHEN p.created_at >= e.today_start THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS mod_gross_today,
                        COUNT(*) FILTER (WHERE p.created_at >= e.today_start)::int AS mod_orders_today,
                        COALESCE(SUM(CASE WHEN p.created_at >= e.yesterday_start AND p.created_at < e.today_start THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS mod_gross_yesterday,
                        COALESCE(SUM(CASE WHEN p.created_at >= e.accrual_from THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS mod_gross_since
                    FROM payments p
                    CROSS JOIN eff e
                    ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
                    WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                      AND p.created_at >= LEAST(e.yesterday_start, e.accrual_from)
                      AND (
                          attr.attr_staff_id::text = $1::text
                          OR ($3::text <> '' AND LOWER(COALESCE(attr.attr_staff_email, '')) = $3::text)
                      )`,
                    [moderatorId, ledger.accrual_start_at, staffEmail, Number(ledger.paid_amount || 0), ledger.updated_at || null]
                ),
                // Platform-wide today & yesterday total gross/net (matches Admin Dashboard bounds)
                db.query(`
                    WITH bounds AS (
                        SELECT
                            (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') AS today_start,
                            ((date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul') AS yesterday_start
                    )
                    SELECT
                        COALESCE(SUM(CASE WHEN p.created_at >= b.today_start THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS site_gross_today,
                        COUNT(*) FILTER (WHERE p.created_at >= b.today_start)::int AS site_orders_today,
                        COALESCE(SUM(CASE WHEN p.created_at >= b.yesterday_start AND p.created_at < b.today_start THEN p.amount ELSE 0 END), 0)::numeric(12,2) AS site_gross_yesterday,
                        COUNT(*) FILTER (WHERE p.created_at >= b.yesterday_start AND p.created_at < b.today_start)::int AS site_orders_yesterday
                    FROM payments p
                    CROSS JOIN bounds b
                    WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                      AND p.created_at >= b.yesterday_start
                `),
                // Lightweight 7-day sales chart (no 26-query executive stats)
                db.query(`
                    WITH days AS (
                        SELECT generate_series(
                            ((NOW() AT TIME ZONE 'Europe/Istanbul')::date - INTERVAL '6 days')::date,
                            (NOW() AT TIME ZONE 'Europe/Istanbul')::date,
                            INTERVAL '1 day'
                        )::date AS day
                    ),
                    p_day_agg AS (
                        SELECT ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Istanbul')::date AS day,
                               COUNT(DISTINCT p.user_id)::int AS day_buyers_count,
                               COUNT(*)::int AS day_orders_count,
                               COALESCE(SUM(p.amount), 0)::numeric(12,2) AS day_revenue
                        FROM payments p
                        WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                          AND p.created_at >= (((date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'UTC')
                        GROUP BY 1
                    )
                    SELECT
                        TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
                        COALESCE(pa.day_buyers_count, 0)::int AS total_buyers,
                        COALESCE(pa.day_orders_count, 0)::int AS total_orders,
                        COALESCE(pa.day_revenue, 0)::numeric(12,2) AS total_revenue
                    FROM days d
                    LEFT JOIN p_day_agg pa ON pa.day = d.day
                    ORDER BY d.day ASC
                `),
                schema.hasMonthlyTargets
                    ? db.query(`
                        SELECT
                            COALESCE(mt.revenue_target, 0) AS revenue_target,
                            EXTRACT(DAY FROM (date_trunc('month', NOW() AT TIME ZONE 'Europe/Istanbul') + INTERVAL '1 month - 1 day'))::int AS days_in_month
                        FROM (SELECT TO_CHAR(NOW() AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM') AS month_key) m
                        LEFT JOIN monthly_targets mt ON mt.month_key = m.month_key
                    `).catch(() => ({ rows: [] }))
                    : Promise.resolve({ rows: [] }),
                db.query(`
                    SELECT COUNT(*)::int AS dau
                    FROM users u
                    WHERE u.role = 'user'
                      AND COALESCE(u.account_status, 'active') != 'deleted'
                      AND COALESCE(u.last_login_at, u.created_at) >= (date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')
                `).catch(() => ({ rows: [{ dau: 0 }] })),
                db.query(`SELECT COUNT(*)::int AS c FROM posts WHERE (created_at AT TIME ZONE 'Europe/Istanbul')::date = (NOW() AT TIME ZONE 'Europe/Istanbul')::date`)
                    .catch(() => ({ rows: [{ c: 0 }] })),
                db.query(`SELECT COUNT(*)::int AS c FROM stories WHERE (created_at AT TIME ZONE 'Europe/Istanbul')::date = (NOW() AT TIME ZONE 'Europe/Istanbul')::date`)
                    .catch(() => ({ rows: [{ c: 0 }] })),
                db.query(`
                    SELECT
                        COUNT(*)::int AS total_active,
                        COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/Istanbul')::date = (NOW() AT TIME ZONE 'Europe/Istanbul')::date)::int AS added_today
                    FROM users
                    WHERE role = 'operator' AND COALESCE(account_status, 'active') = 'active'
                `).catch(() => ({ rows: [{ total_active: 0, added_today: 0 }] })),
            ]);

            const mr = modRevRes.rows[0] || {};
            const grossToday = Number(mr.mod_gross_today || 0);
            const grossYesterday = Number(mr.mod_gross_yesterday || 0);
            const todayOrders = Number(mr.mod_orders_today || 0);

            const todayNet = Number((grossToday * 0.65).toFixed(2));
            const yesterdayNet = Number((grossYesterday * 0.65).toFixed(2));

            const sharePct = Number(ledger.share_pct || 50);
            const shareRate = sharePct / 100;

            const todayModeratorShare = Number((todayNet * shareRate).toFixed(2));
            const yesterdayModeratorShare = Number((yesterdayNet * shareRate).toFixed(2));
            const todayDeltaPct = yesterdayModeratorShare > 0
                ? Number((((todayModeratorShare - yesterdayModeratorShare) / yesterdayModeratorShare) * 100).toFixed(1))
                : (todayModeratorShare > 0 ? 100 : 0);

            const grossSince = Number(mr.mod_gross_since || 0);
            const netSince = Number((grossSince * 0.65).toFixed(2));
            const earnedSinceCutoff = Number((netSince * shareRate).toFixed(2));
            const baseReceivable = Number(ledger.base_receivable || 0);
            const paidAmount = Number(ledger.paid_amount || 0);
            const totalModeratorBalance = Math.max(0, Number((baseReceivable + earnedSinceCutoff - paidAmount).toFixed(2)));

            const pr = platformRevRes.rows[0] || {};
            const platformTodayGross = Number(Number(pr.site_gross_today || 0).toFixed(2));
            const platformTodayNet = Number((platformTodayGross * 0.65).toFixed(2));
            const platformTodayOrders = Number(pr.site_orders_today || 0);
            const platformYesterdayGross = Number(Number(pr.site_gross_yesterday || 0).toFixed(2));
            const platformYesterdayNet = Number((platformYesterdayGross * 0.65).toFixed(2));
            const platformYesterdayOrders = Number(pr.site_orders_yesterday || 0);
            const platformTodayDeltaPct = platformYesterdayNet > 0
                ? Number((((platformTodayNet - platformYesterdayNet) / platformYesterdayNet) * 100).toFixed(1))
                : (platformTodayNet > 0 ? 100 : 0);

            const sales7d = (sales7dRes.rows || []).map((row) => {
                const gross = Number(row.total_revenue || 0);
                return {
                    date: row.date,
                    label: row.date ? row.date.slice(5) : '',
                    net: Number((gross * 0.65).toFixed(2)),
                    gross: Number(gross.toFixed(2)),
                    orders: Number(row.total_orders || 0),
                    buyers: Number(row.total_buyers || 0),
                };
            });

            const trRow = targetRes.rows?.[0] || {};
            const monthlyRevTarget = Number(trRow.revenue_target || 0);
            const daysInMonth = Math.max(1, Number(trRow.days_in_month || 30));
            const dailyTarget = monthlyRevTarget > 0 ? Number((monthlyRevTarget / daysInMonth).toFixed(0)) : 0;

            const postsToday = Number(postsRes.rows?.[0]?.c || 0);
            const storiesToday = Number(storiesRes.rows?.[0]?.c || 0);
            const profilesToday = Number(profilesRes.rows?.[0]?.added_today || 0);
            const totalActiveProfiles = Number(profilesRes.rows?.[0]?.total_active || 0);
            const todayDau = Number(dauRes.rows?.[0]?.dau || 0);

            const responsePayload = {
                todayNet,
                grossToday,
                yesterdayNet,
                todayOrders,
                todayDeltaPct,
                moderatorSharePct: sharePct,
                todayModeratorShare,
                yesterdayModeratorShare,
                platformTodayNet,
                platformTodayGross,
                platformTodayOrders,
                platformTodayDeltaPct,
                platformYesterdayNet,
                platformYesterdayGross,
                platformYesterdayOrders,
                baseReceivable,
                earnedSinceCutoff,
                paidAmount,
                totalModeratorBalance,
                accrualStartAt: ledger.accrual_start_at,
                dailyTarget,
                todayDau,
                sales7d,
                contentReminder: {
                    postsToday,
                    storiesToday,
                    profilesToday,
                    totalActiveProfiles,
                },
            };

            modOverviewCache.set(moderatorId, {
                data: responsePayload,
                expiresAt: Date.now() + MOD_OVERVIEW_CACHE_TTL_MS,
            });
            return responsePayload;
        })();

        modOverviewInFlight.set(moderatorId, task);
        try {
            const payload = await task;
            res.json(payload);
        } finally {
            modOverviewInFlight.delete(moderatorId);
        }
    } catch (err) {
        console.error('[MODERATOR OVERVIEW ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Admin can adjust/record payout on moderator receivable ledger
router.put('/moderator/ledger', ...adminOnly, async (req, res) => {
    try {
        const { moderator_id, base_receivable, add_paid_amount, reset_accrual } = req.body || {};
        const targetModId = String(moderator_id || req.user?.id || '1');
        const cur = await ensureModeratorEarningsLedger(db, { id: targetModId, username: '' });

        const nextBase = base_receivable !== undefined ? Math.max(0, Number(base_receivable) || 0) : Number(cur.base_receivable || 0);
        const nextPaid = add_paid_amount !== undefined
            ? Math.max(0, Number(cur.paid_amount || 0) + (Number(add_paid_amount) || 0))
            : Number(cur.paid_amount || 0);

        const upd = await db.query(
            `UPDATE moderator_earnings_ledger
             SET base_receivable = $1,
                 paid_amount = $2,
                 accrual_start_at = CASE WHEN $3 THEN NOW() ELSE accrual_start_at END,
                 updated_at = CASE WHEN $3 THEN NOW() + INTERVAL '10 seconds' ELSE NOW() END
             WHERE moderator_id = $4
             RETURNING *`,
            [nextBase, nextPaid, Boolean(reset_accrual), targetModId]
        );
        modOverviewCache.delete(targetModId);
        res.json(upd.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4) E-posta Özeti, Eşikler ve Zamanlayıcı Durumu
router.get('/alerts/status', ...adminOnly, async (req, res) => {
    try {
        const [health, summaryData] = await Promise.all([
            getSchedulerHealthStatus(db),
            buildDailySummaryData(db)
        ]);
        const preview = renderDailySummaryEmail(summaryData);
        res.json({ health, summaryData, preview });
    } catch (err) {
        console.error('[ALERTS STATUS ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

router.put('/alerts/settings', ...adminOnly, async (req, res) => {
    try {
        const schema = await getSchemaAvailability(db);
        if (!schema.hasAlertSettings) {
            return res.status(400).json({ error: 'admin_alert_settings tablosu henüz oluşturulmamış. Önce migration çalıştırılmalıdır.' });
        }
        const dropPct = Math.min(99, Math.max(1, parseFloat(req.body.alert_revenue_drop_pct ?? 50)));
        const spikeMult = Math.min(50, Math.max(1.1, parseFloat(req.body.alert_signup_spike_mult ?? 3)));
        const supportLimit = Math.min(1000, Math.max(1, parseInt(req.body.alert_pending_support_limit ?? 20, 10)));

        const r = await db.query(`
            INSERT INTO admin_alert_settings (id, alert_revenue_drop_pct, alert_signup_spike_mult, alert_pending_support_limit, updated_at)
            VALUES (1, $1, $2, $3, NOW())
            ON CONFLICT (id) DO UPDATE SET
                alert_revenue_drop_pct = EXCLUDED.alert_revenue_drop_pct,
                alert_signup_spike_mult = EXCLUDED.alert_signup_spike_mult,
                alert_pending_support_limit = EXCLUDED.alert_pending_support_limit,
                updated_at = NOW()
            RETURNING *
        `, [dropPct, spikeMult, supportLimit]);
        res.json(r.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/alerts/test-summary', ...adminOnly, async (req, res) => {
    try {
        const result = await runDailySummaryJob(db, {
            triggerSource: 'manual_test',
            isEndOfDay: true,
            writePreviewFiles: Boolean(req.body?.writePreviewFiles)
        });
        res.json(result);
    } catch (err) {
        console.error('[TEST SUMMARY ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// 5) Karşılaştırma ve Aylık Hedefler
router.get('/targets', ...adminOnly, async (req, res) => {
    try {
        const data = await getTargetsAndComparison(db, req.query.month || null);
        res.json(data);
    } catch (err) {
        console.error('[TARGETS GET ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

router.put('/targets', ...adminOnly, async (req, res) => {
    try {
        const schema = await getSchemaAvailability(db);
        if (!schema.hasMonthlyTargets) {
            return res.status(400).json({ error: 'monthly_targets tablosu henüz oluşturulmamış. Önce migration çalıştırılmalıdır.' });
        }
        const { monthKey, revenueTarget, registrationsTarget } = req.body;
        if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) {
            return res.status(400).json({ error: 'Geçerli ay anahtarı (YYYY-AA) giriniz.' });
        }
        const rev = Math.max(0, parseFloat(revenueTarget || 0));
        const reg = Math.max(0, parseInt(registrationsTarget || 0, 10));
        await db.query(`
            INSERT INTO monthly_targets (month_key, revenue_target, registrations_target, updated_at)
            VALUES ($1, $2, $3, NOW())
            ON CONFLICT (month_key) DO UPDATE SET
                revenue_target = EXCLUDED.revenue_target,
                registrations_target = EXCLUDED.registrations_target,
                updated_at = NOW()
        `, [monthKey, rev, reg]);
        const updated = await getTargetsAndComparison(db, monthKey);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6) Salt-Okunur Kullanıcı Detay Sayfası (yazma işlemi YOK)
router.get('/users/:userId/detail', ...adminOnly, async (req, res) => {
    try {
        const detail = await getReadOnlyUserDetail(db, req.params.userId);
        if (!detail) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        res.json(detail);
    } catch (err) {
        console.error('[USER DETAIL ERROR]:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// 7) AI Otomatik Yanıt Durumu
router.get('/ai/status', ...adminOnly, (req, res) => {
    res.json(getAiStatus());
});

// Dış Cron Job (Render Cron / cron-job.org) için güvenli gün sonu tetikleme endpoint'i
const cronRouter = express.Router();
cronRouter.post('/daily-summary', async (req, res) => {
    const secret = (process.env.CRON_SECRET || '').trim();
    if (!secret) {
        return res.status(401).json({ error: 'CRON_SECRET ortam değişkeni tanımlı değil.' });
    }
    const provided = (req.headers['x-cron-secret'] || req.query.secret || '').toString();
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(secret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ error: 'Yetkisiz cron isteği.' });
    }
    try {
        const result = await runDailySummaryJob(db, {
            triggerSource: 'external_cron',
            isEndOfDay: true,
        });
        res.json({ success: true, skipped: result.skipped, delivery: result.delivery, alerts: result.alerts });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = { adminInsightsRouter: router, cronInsightsRouter: cronRouter };
