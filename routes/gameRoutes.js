const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const {
    GEMS,
    ensureGemGameSchema,
    normalizeSettings,
    getGemGameSettings,
    simulateGemCascadeRound,
} = require('../services/gemGameService');

// Public / Player config (hides internal RTP & house caps)
router.get('/gems/config', async (req, res) => {
    try {
        const settings = await getGemGameSettings(db);
        res.json({
            enabled: settings.enabled,
            min_bet: settings.min_bet,
            max_bet: settings.max_bet,
            bet_options: settings.bet_options,
            max_payout_multiplier: settings.max_payout_multiplier,
            gems: GEMS.map(({ id, label, minCluster, unitMult }) => ({
                id,
                label,
                minCluster,
                unitMult,
            })),
        });
    } catch (err) {
        console.error('[GAMES] Config fetch error:', err.message);
        res.status(500).json({ error: 'Oyun ayarları yüklenemedi.' });
    }
});

// Play one cascade round atomically
router.post('/gems/play', authenticateToken, async (req, res) => {
    const userId = String(req.user?.id || '');
    const betAmount = parseInt(req.body?.betAmount, 10);

    if (!userId) {
        return res.status(401).json({ error: 'Oturum gerekli.' });
    }

    let inTx = false;
    try {
        const settings = await getGemGameSettings(db);
        if (!settings.enabled) {
            return res.status(403).json({ error: 'Oyun şu an kapalı.', disabled: true });
        }

        if (!Number.isFinite(betAmount) || betAmount < settings.min_bet || betAmount > settings.max_bet) {
            return res.status(400).json({
                error: `Bahis tutarı ${settings.min_bet} ile ${settings.max_bet} Coin arasında olmalıdır.`,
            });
        }

        const round = simulateGemCascadeRound(betAmount, settings);

        await db.query('BEGIN');
        inTx = true;

        const userRes = await db.query(
            'SELECT id, balance FROM users WHERE id::TEXT = $1::TEXT FOR UPDATE',
            [userId]
        );
        if (userRes.rows.length === 0) {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const currentBalance = parseInt(userRes.rows[0].balance, 10) || 0;
        if (currentBalance < betAmount) {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(400).json({
                error: 'Yetersiz coin bakiyesi.',
                insufficientFunds: true,
                balance: currentBalance,
            });
        }

        let finalWin = round.totalWin;
        if (finalWin > betAmount) {
            const dailyNetRes = await db.query(
                `SELECT COALESCE(SUM(win_amount - bet_amount), 0)::bigint as net_today
                 FROM gem_game_rounds
                 WHERE user_id = $1 AND created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'`,
                [userId]
            );
            const netToday = parseInt(dailyNetRes.rows[0]?.net_today || 0, 10);
            const remainingCap = Math.max(0, settings.daily_profit_cap - Math.max(0, netToday));
            if (finalWin - betAmount > remainingCap) {
                finalWin = betAmount + remainingCap;
            }
        }

        const nextBalance = currentBalance - betAmount + finalWin;
        await db.query(
            'UPDATE users SET balance = $1 WHERE id::TEXT = $2::TEXT',
            [nextBalance, userId]
        );

        const finalMultiplier = betAmount > 0 ? Number((finalWin / betAmount).toFixed(2)) : 0;
        await db.query(
            `INSERT INTO gem_game_rounds (user_id, bet_amount, win_amount, multiplier, rtp_snapshot)
             VALUES ($1, $2, $3, $4, $5)`,
            [userId, betAmount, finalWin, finalMultiplier, settings.rtp_percent]
        );

        await db.query('COMMIT');
        inTx = false;

        res.json({
            success: true,
            newBalance: nextBalance,
            betAmount,
            totalWin: finalWin,
            totalMultiplier: finalMultiplier,
            orbMultipliers: round.orbMultipliers,
            steps: round.steps,
        });
    } catch (err) {
        if (inTx) {
            try { await db.query('ROLLBACK'); } catch (_) {}
        }
        console.error('[GAMES] Play error:', err.message);
        res.status(500).json({ error: 'Oyun turu işlenirken bir hata oluştu.' });
    }
});

// User's recent rounds
router.get('/gems/history', authenticateToken, async (req, res) => {
    try {
        await ensureGemGameSchema(db);
        const userId = String(req.user.id);
        const result = await db.query(
            `SELECT id, bet_amount, win_amount, multiplier, created_at
             FROM gem_game_rounds
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 20`,
            [userId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[GAMES] History error:', err.message);
        res.status(500).json({ error: 'Geçmiş yüklenemedi.' });
    }
});

// Admin: Get full config + live telemetry
router.get('/gems/admin', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const settings = await getGemGameSettings(db);
        const statsRes = await db.query(`
            SELECT
                COUNT(*)::int as total_rounds,
                COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')::int as today_rounds,
                COALESCE(SUM(bet_amount), 0)::bigint as total_bet,
                COALESCE(SUM(win_amount), 0)::bigint as total_win,
                COALESCE(SUM(bet_amount) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'), 0)::bigint as today_bet,
                COALESCE(SUM(win_amount) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'), 0)::bigint as today_win
            FROM gem_game_rounds
        `);
        const raw = statsRes.rows[0] || {};
        const totalBet = Number(raw.total_bet || 0);
        const totalWin = Number(raw.total_win || 0);
        const actualRtp = totalBet > 0 ? Number(((totalWin / totalBet) * 100).toFixed(2)) : 0;

        const recentRes = await db.query(`
            SELECT r.id, r.user_id, r.bet_amount, r.win_amount, r.multiplier, r.rtp_snapshot, r.created_at,
                   COALESCE(u.display_name, u.name, u.username, r.user_id) as player_name
            FROM gem_game_rounds r
            LEFT JOIN users u ON u.id::TEXT = r.user_id::TEXT
            ORDER BY r.created_at DESC
            LIMIT 25
        `);

        res.json({
            settings,
            stats: {
                total_rounds: raw.total_rounds || 0,
                today_rounds: raw.today_rounds || 0,
                total_bet: totalBet,
                total_win: totalWin,
                house_profit: totalBet - totalWin,
                today_bet: Number(raw.today_bet || 0),
                today_win: Number(raw.today_win || 0),
                today_profit: Number(raw.today_bet || 0) - Number(raw.today_win || 0),
                actual_rtp: actualRtp,
            },
            recentRounds: recentRes.rows,
        });
    } catch (err) {
        console.error('[GAMES] Admin stats error:', err.message);
        res.status(500).json({ error: 'Oyun yönetim verileri yüklenemedi.' });
    }
});

// Admin: Update settings
router.put('/gems/admin', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await ensureGemGameSchema(db);
        const current = await getGemGameSettings(db);
        const merged = normalizeSettings({
            enabled: req.body?.enabled !== undefined ? Boolean(req.body.enabled) : current.enabled,
            rtp_percent: req.body?.rtp_percent ?? current.rtp_percent,
            min_bet: req.body?.min_bet ?? current.min_bet,
            max_bet: req.body?.max_bet ?? current.max_bet,
            bet_options: req.body?.bet_options ?? current.bet_options,
            max_payout_multiplier: req.body?.max_payout_multiplier ?? current.max_payout_multiplier,
            daily_profit_cap: req.body?.daily_profit_cap ?? current.daily_profit_cap,
        });

        await db.query(
            `UPDATE gem_game_settings
             SET enabled = $1,
                 rtp_percent = $2,
                 min_bet = $3,
                 max_bet = $4,
                 bet_options = $5::jsonb,
                 max_payout_multiplier = $6,
                 daily_profit_cap = $7,
                 updated_at = NOW()
             WHERE id = 1`,
            [
                merged.enabled,
                merged.rtp_percent,
                merged.min_bet,
                merged.max_bet,
                JSON.stringify(merged.bet_options),
                merged.max_payout_multiplier,
                merged.daily_profit_cap,
            ]
        );

        res.json({ success: true, settings: merged });
    } catch (err) {
        console.error('[GAMES] Admin update error:', err.message);
        res.status(500).json({ error: 'Oyun ayarları kaydedilemedi.' });
    }
});

module.exports = router;

