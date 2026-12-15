const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { NON_FEMALE_USER_SQL } = require('../utils/helpers');
const {
    REALISTIC_FIRST_MESSAGES,
    REALISTIC_ONGOING_MESSAGES,
    ZERO_COIN_NUDGE_MESSAGES,
    OFFLINE_HOOK_MESSAGES,
    ensureAutoEngagementSchema,
    getAutoEngagementSettings,
    normalizeTemplateList,
    sendSingleAutoMessage,
    runOfflineHookNotifications,
    getActiveCustomerIds,
} = require('../utils/autoMessageSystem');

const TR_TZ = 'Europe/Istanbul';
const adminOnly = [authenticateToken, authorizeRole('admin', 'super_admin', 'moderator')];

// GET /api/admin/auto-engagement — Ayarlar, dalga istatistikleri ve son gönderimler
router.get('/', ...adminOnly, async (req, res) => {
    try {
        await ensureAutoEngagementSchema();
        const settings = await getAutoEngagementSettings();

        const [summaryRes, replyRes, awaitingRes, deliveriesRes] = await Promise.all([
            db.query(`
                SELECT
                    COUNT(*) FILTER (WHERE trigger_type != 'manual_test')::int AS total_sent,
                    COUNT(DISTINCT user_id) FILTER (WHERE trigger_type != 'manual_test')::int AS unique_users_reached,
                    COUNT(*) FILTER (WHERE trigger_type = 'welcome_wave' AND wave = 1)::int AS wave1_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'welcome_wave' AND wave = 2)::int AS wave2_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'welcome_wave' AND wave = 3)::int AS wave3_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'welcome_wave' AND wave = 4)::int AS wave4_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'welcome_wave' AND wave = 5)::int AS wave5_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'ongoing')::int AS ongoing_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'zero_coin_nudge')::int AS nudge_sent,
                    COUNT(*) FILTER (WHERE trigger_type = 'offline_hook')::int AS offline_sent,
                    COUNT(*) FILTER (
                        WHERE trigger_type != 'manual_test'
                          AND (created_at AT TIME ZONE '${TR_TZ}')::date = (NOW() AT TIME ZONE '${TR_TZ}')::date
                    )::int AS today_sent
                FROM auto_engagement_deliveries
            `),
            db.query(`
                SELECT COUNT(DISTINCT d.user_id)::int AS replied_users
                FROM auto_engagement_deliveries d
                WHERE d.trigger_type != 'manual_test'
                  AND EXISTS (
                      SELECT 1 FROM messages m
                      WHERE m.chat_id = d.chat_id
                        AND m.sender_id::text = d.user_id::text
                        AND m.created_at > d.created_at
                  )
            `),
            db.query(`
                SELECT COUNT(*)::int AS awaiting_onboarding
                FROM users u
                WHERE u.role = 'user'
                  AND COALESCE(u.account_status, 'active') = 'active'
                  AND ${NON_FEMALE_USER_SQL('u')}
                  AND COALESCE(u.onboarding_completed, FALSE) = FALSE
                  AND u.created_at >= NOW() - INTERVAL '7 days'
            `),
            db.query(`
                SELECT
                    d.id, d.user_id, d.operator_id, d.chat_id, d.wave, d.trigger_type,
                    d.message_text, d.push_sent, d.created_at,
                    COALESCE(u.display_name, u.username) AS user_name,
                    u.username AS user_username,
                    u.balance AS user_balance,
                    COALESCE(op.display_name, op.username) AS operator_name,
                    EXISTS (
                        SELECT 1 FROM messages m
                        WHERE m.chat_id = d.chat_id
                          AND m.sender_id::text = d.user_id::text
                          AND m.created_at > d.created_at
                    ) AS user_replied
                FROM auto_engagement_deliveries d
                LEFT JOIN users u ON d.user_id = u.id
                LEFT JOIN users op ON d.operator_id = op.id
                ORDER BY d.created_at DESC
                LIMIT 40
            `),
        ]);

        const base = summaryRes.rows[0] || {};
        const uniqueUsers = Number(base.unique_users_reached || 0);
        const repliedUsers = Number(replyRes.rows[0]?.replied_users || 0);

        const summary = {
            ...base,
            replied_users: repliedUsers,
            reply_rate_pct: uniqueUsers > 0 ? Number(((repliedUsers / uniqueUsers) * 100).toFixed(1)) : 0,
            active_sessions_count: getActiveCustomerIds().length,
            awaiting_onboarding: awaitingRes.rows[0]?.awaiting_onboarding || 0,
        };

        res.json({
            settings,
            summary,
            recentDeliveries: deliveriesRes.rows,
        });
    } catch (err) {
        console.error('[ADMIN_AUTO_ENGAGEMENT] GET error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/admin/auto-engagement/settings — Zamanlama ve mesaj havuzlarını güncelle
router.put('/settings', ...adminOnly, async (req, res) => {
    try {
        await ensureAutoEngagementSchema();
        const cur = await getAutoEngagementSettings();
        const b = req.body || {};

        const clampInt = (val, min, max, fallback) => {
            const n = parseInt(val, 10);
            if (isNaN(n)) return fallback;
            return Math.min(max, Math.max(min, n));
        };

        const isEnabled = typeof b.is_enabled === 'boolean' ? b.is_enabled : cur.is_enabled;
        const w1DelaySec = clampInt(b.wave1_delay_seconds, 1, 300, cur.wave1_delay_seconds);
        const w2MinSec = clampInt(b.wave2_min_seconds, 10, 3600, cur.wave2_min_seconds);
        const w2MaxSec = Math.max(w2MinSec, clampInt(b.wave2_max_seconds, 10, 3600, cur.wave2_max_seconds));
        const w3MinSec = clampInt(b.wave3_min_seconds, 30, 7200, cur.wave3_min_seconds);
        const w3MaxSec = Math.max(w3MinSec, clampInt(b.wave3_max_seconds, 30, 7200, cur.wave3_max_seconds));
        const w4DelayMin = clampInt(b.wave4_delay_minutes, 1, 240, cur.wave4_delay_minutes);
        const w5DelayMin = clampInt(b.wave5_delay_minutes, 1, 240, cur.wave5_delay_minutes);
        const continueOngoing = typeof b.continue_ongoing === 'boolean' ? b.continue_ongoing : cur.continue_ongoing;
        const ongoingMin = clampInt(b.ongoing_min_minutes, 5, 180, cur.ongoing_min_minutes);
        const ongoingMax = Math.max(ongoingMin, clampInt(b.ongoing_max_minutes, 5, 180, cur.ongoing_max_minutes));
        const zeroCoinNudge = typeof b.zero_coin_nudge_enabled === 'boolean' ? b.zero_coin_nudge_enabled : cur.zero_coin_nudge_enabled;
        const offlineHook = typeof b.offline_hook_enabled === 'boolean' ? b.offline_hook_enabled : cur.offline_hook_enabled;

        const firstTemplates = b.first_templates !== undefined
            ? normalizeTemplateList(b.first_templates, REALISTIC_FIRST_MESSAGES)
            : cur.first_templates;
        const ongoingTemplates = b.ongoing_templates !== undefined
            ? normalizeTemplateList(b.ongoing_templates, REALISTIC_ONGOING_MESSAGES)
            : cur.ongoing_templates;
        const nudgeTemplates = b.nudge_templates !== undefined
            ? normalizeTemplateList(b.nudge_templates, ZERO_COIN_NUDGE_MESSAGES)
            : cur.nudge_templates;
        const offlineTemplates = b.offline_templates !== undefined
            ? normalizeTemplateList(b.offline_templates, OFFLINE_HOOK_MESSAGES)
            : cur.offline_templates;

        const upd = await db.query(
            `UPDATE admin_auto_engagement_settings
             SET is_enabled = $1,
                 wave1_delay_seconds = $2,
                 wave2_min_seconds = $3,
                 wave2_max_seconds = $4,
                 wave3_min_seconds = $5,
                 wave3_max_seconds = $6,
                 wave4_delay_minutes = $7,
                 wave5_delay_minutes = $8,
                 continue_ongoing = $9,
                 ongoing_min_minutes = $10,
                 ongoing_max_minutes = $11,
                 zero_coin_nudge_enabled = $12,
                 offline_hook_enabled = $13,
                 first_templates = $14::jsonb,
                 ongoing_templates = $15::jsonb,
                 nudge_templates = $16::jsonb,
                 offline_templates = $17::jsonb,
                 updated_at = NOW()
             WHERE id = 1
             RETURNING *`,
            [
                isEnabled,
                w1DelaySec,
                w2MinSec,
                w2MaxSec,
                w3MinSec,
                w3MaxSec,
                w4DelayMin,
                w5DelayMin,
                continueOngoing,
                ongoingMin,
                ongoingMax,
                zeroCoinNudge,
                offlineHook,
                JSON.stringify(firstTemplates),
                JSON.stringify(ongoingTemplates),
                JSON.stringify(nudgeTemplates),
                JSON.stringify(offlineTemplates),
            ]
        );

        const row = upd.rows[0] || {};
        res.json({
            ...row,
            first_templates: normalizeTemplateList(row.first_templates, REALISTIC_FIRST_MESSAGES),
            ongoing_templates: normalizeTemplateList(row.ongoing_templates, REALISTIC_ONGOING_MESSAGES),
            nudge_templates: normalizeTemplateList(row.nudge_templates, ZERO_COIN_NUDGE_MESSAGES),
            offline_templates: normalizeTemplateList(row.offline_templates, OFFLINE_HOOK_MESSAGES),
        });
    } catch (err) {
        console.error('[ADMIN_AUTO_ENGAGEMENT] PUT /settings error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/auto-engagement/run-offline-hook — Offline kanca taramasını şimdi çalıştır
router.post('/run-offline-hook', ...adminOnly, async (req, res) => {
    try {
        const result = await runOfflineHookNotifications(req.app.get('io'));
        res.json({ success: true, result });
    } catch (err) {
        console.error('[ADMIN_AUTO_ENGAGEMENT] run-offline-hook error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/auto-engagement/test-send — Seçilen kullanıcıya test dalgası gönder
router.post('/test-send', ...adminOnly, async (req, res) => {
    try {
        await ensureAutoEngagementSchema();
        const { target, wave } = req.body || {};
        const cleanTarget = String(target || '').trim();
        if (!cleanTarget) {
            return res.status(400).json({ error: 'Kullanıcı ID veya kullanıcı adı girin.' });
        }

        const userRes = await db.query(
            'SELECT id, username, display_name FROM users WHERE id::text = $1 OR LOWER(username) = LOWER($1) LIMIT 1',
            [cleanTarget]
        );
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const parsedWave = Math.min(5, Math.max(1, parseInt(wave, 10) || 1));
        const targetUser = userRes.rows[0];
        const result = await sendSingleAutoMessage(
            req.app.get('io'),
            targetUser.id,
            parsedWave <= 2,
            {
                bypassCooldown: true,
                bypassSessionCheck: true,
                wave: parsedWave,
                triggerType: 'manual_test',
            }
        );

        if (!result?.sent) {
            return res.status(400).json({ error: `Gönderilemedi: ${result?.reason || 'bilinmeyen hata'}`, result });
        }

        res.json({ success: true, targetUser, result });
    } catch (err) {
        console.error('[ADMIN_AUTO_ENGAGEMENT] test-send error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;

