const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const {
    COIN_PURCHASE_SQL,
    ensureFirstBuyerPromiseSchema,
    normalizeTemplatesPayload,
    getPromiseSettings,
    deliverPromiseWave,
    runFirstBuyerPromiseSweep,
} = require('../services/firstBuyerPromiseService');

const TR_TZ = 'Europe/Istanbul';
const adminOnly = [authenticateToken, authorizeRole('admin', 'super_admin', 'moderator')];

// GET /api/admin/first-buyer-promise — Ayarlar, özet metrikler ve son gönderimler
router.get('/', ...adminOnly, async (req, res) => {
    try {
        await ensureFirstBuyerPromiseSchema();
        const settings = await getPromiseSettings();
        const threshold = Math.max(1, Number(settings.low_balance_threshold || 10));

        const [summaryRes, eligibleRes, deliveriesRes] = await Promise.all([
            db.query(`
                SELECT
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test')::int AS total_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 1)::int AS wave1_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 2)::int AS wave2_sent,
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test' AND wave = 3)::int AS wave3_sent,
                    COUNT(*) FILTER (
                        WHERE trigger_type != 'manual_test'
                          AND (created_at AT TIME ZONE '${TR_TZ}')::date = (NOW() AT TIME ZONE '${TR_TZ}')::date
                    )::int AS today_sent,
                    COUNT(*) FILTER (WHERE converted_to_purchase = TRUE)::int AS total_conversions,
                    COALESCE(SUM(CASE WHEN converted_to_purchase = TRUE THEN COALESCE(converted_amount, 0) ELSE 0 END), 0)::numeric(12, 2) AS total_revenue
                FROM first_buyer_promise_deliveries
            `),
            db.query(`
                SELECT COUNT(*)::int AS eligible_waiting
                FROM users u
                WHERE u.role IN ('user', 'customer')
                  AND u.account_status = 'active'
                  AND COALESCE(u.promise_hook_disabled, FALSE) = FALSE
                  AND COALESCE(u.promise_hook_stage, 0) < 3
                  AND COALESCE(u.balance, 0) < $1
                  AND (
                      SELECT COUNT(*)::int FROM payments p
                      WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
                  ) = 1
            `, [threshold]),
            db.query(`
                SELECT
                    d.id, d.user_id, d.operator_id, d.chat_id, d.wave, d.trigger_type,
                    d.city_used, d.message_text, d.converted_to_purchase,
                    d.converted_amount, d.converted_at, d.created_at,
                    COALESCE(u.display_name, u.username) AS user_name,
                    u.username AS user_username,
                    u.city AS user_city,
                    COALESCE(op.display_name, op.username) AS operator_name
                FROM first_buyer_promise_deliveries d
                LEFT JOIN users u ON d.user_id = u.id
                LEFT JOIN users op ON d.operator_id = op.id
                ORDER BY d.created_at DESC
                LIMIT 40
            `),
        ]);

        const summary = {
            ...(summaryRes.rows[0] || {}),
            eligible_waiting: eligibleRes.rows[0]?.eligible_waiting || 0,
        };

        res.json({
            settings,
            summary,
            recentDeliveries: deliveriesRes.rows,
        });
    } catch (err) {
        console.error('[ADMIN_FIRST_BUYER_PROMISE] GET error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/admin/first-buyer-promise/settings — Ayarları ve 3 dalga şablonlarını güncelle
router.put('/settings', ...adminOnly, async (req, res) => {
    try {
        await ensureFirstBuyerPromiseSchema();
        const cur = await getPromiseSettings();
        const b = req.body || {};

        const clampInt = (val, min, max, fallback) => {
            const n = parseInt(val, 10);
            if (isNaN(n)) return fallback;
            return Math.min(max, Math.max(min, n));
        };

        const isEnabled = typeof b.is_enabled === 'boolean' ? b.is_enabled : cur.is_enabled;
        const lowThreshold = clampInt(b.low_balance_threshold, 1, 500, cur.low_balance_threshold);
        const w1MinSec = clampInt(b.wave1_min_seconds, 5, 600, cur.wave1_min_seconds);
        const w1MaxSec = Math.max(w1MinSec, clampInt(b.wave1_max_seconds, 5, 1800, cur.wave1_max_seconds));
        const w2MinMin = clampInt(b.wave2_min_minutes, 10, 1440, cur.wave2_min_minutes);
        const w2MaxMin = Math.max(w2MinMin, clampInt(b.wave2_max_minutes, 10, 2880, cur.wave2_max_minutes));
        const w3DelayMin = clampInt(b.wave3_delay_minutes, 60, 10080, cur.wave3_delay_minutes);
        const quietStartHour = clampInt(b.quiet_start_hour, 0, 23, cur.quiet_start_hour);
        const quietEndHour = clampInt(b.quiet_end_hour, 0, 23, cur.quiet_end_hour);
        const lookbackDays = clampInt(b.lookback_days, 1, 90, cur.lookback_days);
        const templates = b.templates ? normalizeTemplatesPayload(b.templates) : cur.templates;

        const upd = await db.query(
            `UPDATE admin_first_buyer_promise_settings
             SET is_enabled = $1,
                 low_balance_threshold = $2,
                 wave1_min_seconds = $3,
                 wave1_max_seconds = $4,
                 wave2_min_minutes = $5,
                 wave2_max_minutes = $6,
                 wave3_delay_minutes = $7,
                 quiet_start_hour = $8,
                 quiet_end_hour = $9,
                 lookback_days = $10,
                 templates = $11::jsonb,
                 updated_at = NOW()
             WHERE id = 1
             RETURNING *`,
            [
                isEnabled,
                lowThreshold,
                w1MinSec,
                w1MaxSec,
                w2MinMin,
                w2MaxMin,
                w3DelayMin,
                quietStartHour,
                quietEndHour,
                lookbackDays,
                JSON.stringify(templates),
            ]
        );

        res.json({
            ...upd.rows[0],
            templates: normalizeTemplatesPayload(upd.rows[0]?.templates),
        });
    } catch (err) {
        console.error('[ADMIN_FIRST_BUYER_PROMISE] PUT /settings error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/first-buyer-promise/run-sweep — Şimdi tara
router.post('/run-sweep', ...adminOnly, async (req, res) => {
    try {
        const result = await runFirstBuyerPromiseSweep(req.app.get('io'));
        res.json({ success: true, result });
    } catch (err) {
        console.error('[ADMIN_FIRST_BUYER_PROMISE] run-sweep error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/first-buyer-promise/test-send — Seçilen kullanıcıya test dalgası gönder
router.post('/test-send', ...adminOnly, async (req, res) => {
    try {
        await ensureFirstBuyerPromiseSchema();
        const { target, wave } = req.body || {};
        const cleanTarget = String(target || '').trim();
        if (!cleanTarget) {
            return res.status(400).json({ error: 'Kullanıcı ID veya kullanıcı adı girin.' });
        }

        const userRes = await db.query(
            'SELECT id, username, display_name, city FROM users WHERE id::text = $1 OR LOWER(username) = LOWER($1) LIMIT 1',
            [cleanTarget]
        );
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const parsedWave = Math.min(3, Math.max(1, parseInt(wave, 10) || 1));
        const targetUser = userRes.rows[0];
        const result = await deliverPromiseWave({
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
        console.error('[ADMIN_FIRST_BUYER_PROMISE] test-send error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;

