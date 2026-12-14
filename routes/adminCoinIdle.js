const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { COIN_PURCHASE_SQL } = require('../services/firstBuyerPromiseService');
const { PUSH_TOKEN_VALID_SQL } = require('../utils/notificationUtils');
const { NON_FEMALE_USER_SQL } = require('../utils/helpers');
const {
    DEFAULT_NORMAL_TEMPLATES,
    DEFAULT_NUDGE_TEMPLATES,
    ensureCoinIdleSchema,
    normalizeTemplateList,
    getCoinIdleSettings,
    deliverCoinIdleWave,
    runCoinIdleSweep,
} = require('../services/coinIdleReengagementService');

const TR_TZ = 'Europe/Istanbul';
const adminOnly = [authenticateToken, authorizeRole('admin', 'super_admin', 'moderator')];

// GET /api/admin/coin-idle — Ayarlar, dönüşüm özeti ve son gönderimler
router.get('/', ...adminOnly, async (req, res) => {
    try {
        await ensureCoinIdleSchema();
        const settings = await getCoinIdleSettings();
        const minCoin = Math.max(0, Number(settings.min_coin_balance ?? 10));
        const minHours = Math.max(1, Number(settings.min_inactive_hours ?? 24));
        const maxDays = Math.max(0, Number(settings.max_inactive_days ?? 0));

        const maxDaysClause = maxDays > 0
            ? `AND COALESCE(u.last_login_at, u.created_at) > NOW() - ($3 || ' days')::interval`
            : '';
        const eligibleParams = maxDays > 0
            ? [minCoin, String(minHours), String(maxDays)]
            : [minCoin, String(minHours)];

        const [summaryRes, conversionRes, eligibleRes, uninstalledRes, deliveriesRes] = await Promise.all([
            db.query(`
                SELECT
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test')::int AS total_sent,
                    COUNT(DISTINCT user_id) FILTER (WHERE trigger_type != 'manual_test')::int AS unique_users_reached,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 1)::int AS wave1_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 2)::int AS wave2_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 3)::int AS wave3_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 4)::int AS wave4_sent,
                    COUNT(*) FILTER (
                        WHERE trigger_type != 'manual_test'
                          AND (created_at AT TIME ZONE '${TR_TZ}')::date = (NOW() AT TIME ZONE '${TR_TZ}')::date
                    )::int AS today_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND returned_at IS NOT NULL)::int AS returned_deliveries,
                    COUNT(DISTINCT user_id) FILTER (WHERE trigger_type != 'manual_test' AND returned_at IS NOT NULL)::int AS returned_users
                FROM coin_idle_deliveries
            `),
            db.query(`
                WITH ordered AS (
                    SELECT
                        d.id,
                        d.user_id,
                        d.returned_at,
                        d.created_at,
                        LEAD(d.created_at) OVER (PARTITION BY d.user_id ORDER BY d.created_at ASC) AS next_created_at
                    FROM coin_idle_deliveries d
                    WHERE d.trigger_type != 'manual_test'
                ),
                per_delivery AS (
                    SELECT
                        o.id,
                        o.user_id,
                        o.returned_at,
                        COALESCE((
                            SELECT SUM(ABS(t.amount))
                            FROM transactions t
                            WHERE t.user_id::text = o.user_id::text
                              AND t.amount < 0
                              AND t.created_at > o.created_at
                              AND t.created_at <= COALESCE(o.next_created_at, o.created_at + INTERVAL '14 days')
                        ), 0)::numeric(12, 2) AS spent_coins,
                        COALESCE((
                            SELECT COUNT(*)::int
                            FROM payments p
                            WHERE p.user_id::text = o.user_id::text
                              AND ${COIN_PURCHASE_SQL}
                              AND p.created_at > o.created_at
                              AND p.created_at <= COALESCE(o.next_created_at, o.created_at + INTERVAL '14 days')
                        ), 0)::int AS purchase_count,
                        COALESCE((
                            SELECT SUM(COALESCE(p.amount, 0))
                            FROM payments p
                            WHERE p.user_id::text = o.user_id::text
                              AND ${COIN_PURCHASE_SQL}
                              AND p.created_at > o.created_at
                              AND p.created_at <= COALESCE(o.next_created_at, o.created_at + INTERVAL '14 days')
                        ), 0)::numeric(12, 2) AS purchase_revenue
                    FROM ordered o
                )
                SELECT
                    COALESCE(SUM(spent_coins), 0)::numeric(12, 2) AS total_spent_coins_after,
                    COALESCE(SUM(purchase_count), 0)::int AS total_new_purchases,
                    COALESCE(SUM(purchase_revenue), 0)::numeric(12, 2) AS total_new_revenue
                FROM per_delivery
            `),
            db.query(`
                SELECT COUNT(*)::int AS eligible_waiting
                FROM users u
                WHERE u.role IN ('user', 'customer')
                  AND ${NON_FEMALE_USER_SQL('u')}
                  AND COALESCE(u.account_status, 'active') = 'active'
                  AND COALESCE(u.onboarding_completed, TRUE) = TRUE
                  AND ${PUSH_TOKEN_VALID_SQL('u')}
                  AND COALESCE(u.balance, 0) > $1
                  AND COALESCE(u.last_login_at, u.created_at) < NOW() - ($2 || ' hours')::interval
                  ${maxDaysClause}
                  AND COALESCE(u.coin_idle_stage, 0) < 4
                  AND EXISTS (
                      SELECT 1 FROM payments p
                      WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
                  )
            `, eligibleParams),
            db.query(`
                SELECT
                    COUNT(*) FILTER (
                        WHERE NOT (${PUSH_TOKEN_VALID_SQL('u')})
                          AND (
                              u.push_unregistered_at IS NOT NULL
                              OR EXISTS (
                                  SELECT 1 FROM activities a
                                  WHERE a.user_id::text = u.id::text AND a.action_type = 'push_unregistered'
                              )
                          )
                    )::int AS uninstalled_count,
                    COUNT(*) FILTER (
                        WHERE NOT (${PUSH_TOKEN_VALID_SQL('u')})
                          AND u.push_unregistered_at IS NULL
                          AND NOT EXISTS (
                              SELECT 1 FROM activities a
                              WHERE a.user_id::text = u.id::text AND a.action_type = 'push_unregistered'
                          )
                    )::int AS no_permission_count,
                    COUNT(*) FILTER (
                        WHERE LOWER(COALESCE(u.push_permission_status, '')) IN ('denied', 'blocked')
                    )::int AS notifications_disabled_count
                FROM users u
                WHERE u.role IN ('user', 'customer')
                  AND ${NON_FEMALE_USER_SQL('u')}
                  AND COALESCE(u.account_status, 'active') = 'active'
                  AND COALESCE(u.balance, 0) > $1
                  AND COALESCE(u.last_login_at, u.created_at) < NOW() - ($2 || ' hours')::interval
                  AND EXISTS (
                      SELECT 1 FROM payments p
                      WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
                  )
            `, [minCoin, String(minHours)]),
            db.query(`
                WITH ordered AS (
                    SELECT
                        d.*,
                        LEAD(d.created_at) OVER (PARTITION BY d.user_id ORDER BY d.created_at ASC) AS next_created_at
                    FROM coin_idle_deliveries d
                )
                SELECT
                    o.id, o.user_id, o.operator_id, o.chat_id, o.wave, o.trigger_type,
                    o.message_text, o.user_balance_at_send, o.push_sent, o.returned_at, o.created_at,
                    COALESCE(u.display_name, u.username) AS user_name,
                    u.username AS user_username,
                    u.balance AS current_balance,
                    COALESCE(op.display_name, op.username) AS operator_name,
                    COALESCE((
                        SELECT SUM(ABS(t.amount))
                        FROM transactions t
                        WHERE t.user_id::text = o.user_id::text
                          AND t.amount < 0
                          AND t.created_at > o.created_at
                          AND t.created_at <= COALESCE(o.next_created_at, o.created_at + INTERVAL '14 days')
                    ), 0)::numeric(12, 2) AS spent_coins_after,
                    COALESCE((
                        SELECT SUM(COALESCE(p.amount, 0))
                        FROM payments p
                        WHERE p.user_id::text = o.user_id::text
                          AND ${COIN_PURCHASE_SQL}
                          AND p.created_at > o.created_at
                          AND p.created_at <= COALESCE(o.next_created_at, o.created_at + INTERVAL '14 days')
                    ), 0)::numeric(12, 2) AS purchase_revenue_after
                FROM ordered o
                LEFT JOIN users u ON o.user_id = u.id
                LEFT JOIN users op ON o.operator_id = op.id
                ORDER BY o.created_at DESC
                LIMIT 40
            `),
        ]);

        const base = summaryRes.rows[0] || {};
        const conv = conversionRes.rows[0] || {};
        const totalSent = Number(base.total_sent || 0);
        const returnedDeliveries = Number(base.returned_deliveries || 0);
        const uniqueUsers = Number(base.unique_users_reached || 0);
        const returnedUsers = Number(base.returned_users || 0);

        const summary = {
            ...base,
            total_spent_coins_after: Number(conv.total_spent_coins_after || 0),
            total_new_purchases: Number(conv.total_new_purchases || 0),
            total_new_revenue: Number(conv.total_new_revenue || 0),
            return_rate_pct: uniqueUsers > 0 ? Number(((returnedUsers / uniqueUsers) * 100).toFixed(1)) : 0,
            delivery_return_rate_pct: totalSent > 0 ? Number(((returnedDeliveries / totalSent) * 100).toFixed(1)) : 0,
            eligible_waiting: eligibleRes.rows[0]?.eligible_waiting || 0,
            uninstalled_count: uninstalledRes.rows[0]?.uninstalled_count || 0,
            no_permission_count: uninstalledRes.rows[0]?.no_permission_count || 0,
            notifications_disabled_count: uninstalledRes.rows[0]?.notifications_disabled_count || 0,
            uninstalled_or_no_token:
                (uninstalledRes.rows[0]?.uninstalled_count || 0) +
                (uninstalledRes.rows[0]?.no_permission_count || 0),
        };

        res.json({
            settings,
            summary,
            recentDeliveries: deliveriesRes.rows,
        });
    } catch (err) {
        console.error('[ADMIN_COIN_IDLE] GET error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/admin/coin-idle/settings — Ayarları ve mesaj havuzlarını güncelle
router.put('/settings', ...adminOnly, async (req, res) => {
    try {
        await ensureCoinIdleSchema();
        const cur = await getCoinIdleSettings();
        const b = req.body || {};

        const clampInt = (val, min, max, fallback) => {
            const n = parseInt(val, 10);
            if (isNaN(n)) return fallback;
            return Math.min(max, Math.max(min, n));
        };

        const isEnabled = typeof b.is_enabled === 'boolean' ? b.is_enabled : cur.is_enabled;
        const minCoin = clampInt(b.min_coin_balance, 0, 10000, cur.min_coin_balance);
        const minHours = clampInt(b.min_inactive_hours, 1, 720, cur.min_inactive_hours);
        const maxDays = clampInt(b.max_inactive_days, 0, 365, cur.max_inactive_days);
        const activeStartMin = clampInt(b.active_start_minute, 0, 1439, cur.active_start_minute);
        const activeEndMin = clampInt(b.active_end_minute, 0, 1439, cur.active_end_minute);
        const wave2DelayMin = clampInt(b.wave2_delay_minutes, 60, 1440, cur.wave2_delay_minutes);
        const wave3DelayDays = clampInt(b.wave3_delay_days, 1, 30, cur.wave3_delay_days);
        const wave4DelayDays = clampInt(b.wave4_delay_days, 1, 60, cur.wave4_delay_days);

        const normalTemplates = b.normal_templates !== undefined
            ? normalizeTemplateList(b.normal_templates, DEFAULT_NORMAL_TEMPLATES)
            : cur.normal_templates;
        const nudgeTemplates = b.nudge_templates !== undefined
            ? normalizeTemplateList(b.nudge_templates, DEFAULT_NUDGE_TEMPLATES)
            : cur.nudge_templates;

        const upd = await db.query(
            `UPDATE admin_coin_idle_settings
             SET is_enabled = $1,
                 min_coin_balance = $2,
                 min_inactive_hours = $3,
                 max_inactive_days = $4,
                 active_start_minute = $5,
                 active_end_minute = $6,
                 wave2_delay_minutes = $7,
                 wave3_delay_days = $8,
                 wave4_delay_days = $9,
                 normal_templates = $10::jsonb,
                 nudge_templates = $11::jsonb,
                 updated_at = NOW()
             WHERE id = 1
             RETURNING *`,
            [
                isEnabled,
                minCoin,
                minHours,
                maxDays,
                activeStartMin,
                activeEndMin,
                wave2DelayMin,
                wave3DelayDays,
                wave4DelayDays,
                JSON.stringify(normalTemplates),
                JSON.stringify(nudgeTemplates),
            ]
        );

        res.json({
            ...upd.rows[0],
            normal_templates: normalizeTemplateList(upd.rows[0]?.normal_templates, DEFAULT_NORMAL_TEMPLATES),
            nudge_templates: normalizeTemplateList(upd.rows[0]?.nudge_templates, DEFAULT_NUDGE_TEMPLATES),
        });
    } catch (err) {
        console.error('[ADMIN_COIN_IDLE] PUT /settings error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/coin-idle/run-sweep — Şimdi tara
router.post('/run-sweep', ...adminOnly, async (req, res) => {
    try {
        const ignoreWindow = Boolean(req.body?.ignoreWindow);
        const result = await runCoinIdleSweep(req.app.get('io'), {
            ignoreWindow,
            triggerType: 'manual_sweep',
        });
        res.json({ success: true, result });
    } catch (err) {
        console.error('[ADMIN_COIN_IDLE] run-sweep error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/coin-idle/test-send — Seçilen kullanıcıya test dalgası gönder
router.post('/test-send', ...adminOnly, async (req, res) => {
    try {
        await ensureCoinIdleSchema();
        const { target, wave } = req.body || {};
        const cleanTarget = String(target || '').trim();
        if (!cleanTarget) {
            return res.status(400).json({ error: 'Kullanıcı ID veya kullanıcı adı girin.' });
        }

        const userRes = await db.query(
            'SELECT id, username, display_name, balance FROM users WHERE id::text = $1 OR LOWER(username) = LOWER($1) LIMIT 1',
            [cleanTarget]
        );
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const parsedWave = Math.min(4, Math.max(1, parseInt(wave, 10) || 1));
        const targetUser = userRes.rows[0];
        const result = await deliverCoinIdleWave({
            io: req.app.get('io'),
            userId: targetUser.id,
            targetWave: parsedWave,
            triggerType: 'manual_test',
            bypassChecks: true,
        });

        if (!result.sent) {
            return res.status(400).json({ error: `Gönderilemedi: ${result.reason}`, result });
        }

        res.json({ success: true, targetUser, result });
    } catch (err) {
        console.error('[ADMIN_COIN_IDLE] test-send error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
