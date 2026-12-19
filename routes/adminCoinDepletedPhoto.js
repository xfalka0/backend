const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { sanitizeUser } = require('../utils/helpers');
const {
    ensureCoinDepletedPhotoSchema,
    normalizeSettings,
    getCoinDepletedPhotoSettings,
    deliverCoinDepletedPhoto,
    runCoinDepletedPhotoSweep,
} = require('../services/coinDepletedPhotoService');

const adminOnly = [authenticateToken, authorizeRole('admin', 'super_admin', 'moderator')];
const TR_TZ = 'Europe/Istanbul';

// GET /api/admin/coin-depleted-photo
router.get('/', ...adminOnly, async (req, res) => {
    try {
        await ensureCoinDepletedPhotoSchema();
        const settings = await getCoinDepletedPhotoSettings();

        const [summaryRes, queueRes, deliveriesRes] = await Promise.all([
            db.query(`
                SELECT
                    COUNT(*) FILTER (WHERE d.trigger_type != 'manual_test')::int AS total_sent,
                    COUNT(*) FILTER (
                        WHERE d.trigger_type != 'manual_test'
                          AND (d.created_at AT TIME ZONE '${TR_TZ}')::date = (NOW() AT TIME ZONE '${TR_TZ}')::date
                    )::int AS today_sent,
                    COUNT(*) FILTER (
                        WHERE d.trigger_type != 'manual_test'
                          AND COALESCE(m.is_unlocked, d.is_unlocked) = TRUE
                    )::int AS unlocked_count,
                    COUNT(DISTINCT d.user_id) FILTER (
                        WHERE d.trigger_type != 'manual_test'
                          AND EXISTS (
                              SELECT 1 FROM payments p
                              WHERE p.user_id::text = d.user_id::text
                                AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                                AND p.created_at > d.created_at
                          )
                    )::int AS converted_buyers
                FROM coin_depleted_photo_deliveries d
                LEFT JOIN messages m ON m.id = d.photo_message_id
            `),
            db.query(`
                SELECT COUNT(*)::int AS waiting_queue
                FROM users
                WHERE coin_depleted_photo_due_at IS NOT NULL
                  AND COALESCE(account_status, 'active') = 'active'
            `),
            db.query(`
                SELECT
                    d.*,
                    COALESCE(m.is_unlocked, d.is_unlocked) AS live_unlocked,
                    COALESCE(u.display_name, u.name, u.username, 'Kullanıcı') AS user_name,
                    u.email AS user_email,
                    u.balance AS user_balance,
                    COALESCE(op.display_name, op.name, op.username, 'Operatör') AS operator_name,
                    op.avatar_url AS operator_avatar,
                    p.image_url AS photo_url,
                    EXISTS (
                        SELECT 1 FROM payments pay
                        WHERE pay.user_id::text = d.user_id::text
                          AND COALESCE(pay.status, 'completed') IN ('completed', 'completed_vip')
                          AND pay.created_at > d.created_at
                    ) AS purchased_after
                FROM coin_depleted_photo_deliveries d
                LEFT JOIN messages m ON m.id = d.photo_message_id
                LEFT JOIN users u ON u.id::text = d.user_id::text
                LEFT JOIN users op ON op.id::text = d.operator_id::text
                LEFT JOIN locked_photo_pool p ON p.id = d.photo_id
                ORDER BY d.created_at DESC
                LIMIT 40
            `),
        ]);

        const recentDeliveries = (deliveriesRes.rows || []).map((row) => ({
            ...row,
            operator_avatar: sanitizeUser({ avatar_url: row.operator_avatar }, req)?.avatar_url || row.operator_avatar,
            photo_url: sanitizeUser({ avatar_url: row.photo_url }, req)?.avatar_url || row.photo_url,
        }));

        res.json({
            settings,
            summary: {
                ...(summaryRes.rows[0] || {}),
                waiting_queue: Number(queueRes.rows[0]?.waiting_queue || 0),
            },
            recentDeliveries,
        });
    } catch (err) {
        console.error('[ADMIN_COIN_DEPLETED_PHOTO] GET error:', err.message);
        res.status(500).json({ error: 'Otomasyon verileri yüklenemedi.' });
    }
});

// PUT /api/admin/coin-depleted-photo/settings
router.put('/settings', ...adminOnly, async (req, res) => {
    try {
        await ensureCoinDepletedPhotoSchema();
        const current = await getCoinDepletedPhotoSettings();
        const merged = normalizeSettings({
            is_enabled: req.body?.is_enabled !== undefined ? Boolean(req.body.is_enabled) : current.is_enabled,
            delay_seconds: req.body?.delay_seconds ?? current.delay_seconds,
            unlock_cost: req.body?.unlock_cost ?? current.unlock_cost,
            follow_up_text: req.body?.follow_up_text ?? current.follow_up_text,
            cooldown_hours: req.body?.cooldown_hours ?? current.cooldown_hours,
            new_user_max_hours: req.body?.new_user_max_hours ?? current.new_user_max_hours,
        });

        await db.query(
            `UPDATE coin_depleted_photo_settings
             SET is_enabled = $1,
                 delay_seconds = $2,
                 unlock_cost = $3,
                 follow_up_text = $4,
                 cooldown_hours = $5,
                 new_user_max_hours = $6,
                 updated_at = NOW()
             WHERE id = 1`,
            [merged.is_enabled, merged.delay_seconds, merged.unlock_cost, merged.follow_up_text, merged.cooldown_hours, merged.new_user_max_hours]
        );

        res.json(merged);
    } catch (err) {
        console.error('[ADMIN_COIN_DEPLETED_PHOTO] PUT settings error:', err.message);
        res.status(500).json({ error: 'Ayarlar kaydedilemedi.' });
    }
});

// POST /api/admin/coin-depleted-photo/sweep
router.post('/sweep', ...adminOnly, async (req, res) => {
    try {
        const result = await runCoinDepletedPhotoSweep(req.app.get('io'));
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/coin-depleted-photo/test
router.post('/test', ...adminOnly, async (req, res) => {
    try {
        const targetRaw = String(req.body?.target || '').trim();
        if (!targetRaw) {
            return res.status(400).json({ error: 'Hedef kullanıcı ID, e-posta veya kullanıcı adı girin.' });
        }
        const uRes = await db.query(
            `SELECT id FROM users
             WHERE id::text = $1
                OR LOWER(email) = LOWER($1)
                OR LOWER(username) = LOWER($1)
             LIMIT 1`,
            [targetRaw]
        );
        if (uRes.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }
        const result = await deliverCoinDepletedPhoto({
            io: req.app.get('io'),
            userId: uRes.rows[0].id,
            triggerType: 'manual_test',
            bypassChecks: true,
        });
        if (!result.sent) {
            return res.status(400).json({ error: `Gönderilemedi: ${result.reason}` });
        }
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;

