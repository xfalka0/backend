const express = require('express');
const router = express.Router();
const db = require('../db');
const jwt = require('jsonwebtoken');
const { authenticateToken, authorizeRole, SECRET_KEY } = require('../middleware/auth');
const {
    TOTAL_CELLS,
    ensureMinesGameSchema,
    normalizeSettings,
    getMinesGameSettings,
    computeMinesMultiplier,
    generateMinePositions,
} = require('../services/minesGameService');

function getOptionalUserId(req) {
    if (req.user?.id) return String(req.user.id);
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
        try {
            const decoded = jwt.verify(token, SECRET_KEY);
            if (decoded?.id) return String(decoded.id);
        } catch (_) {}
    }
    return '';
}

async function applyDailyProfitCap(db, userId, betAmount, rawWin, settings) {
    if (rawWin <= betAmount) return rawWin;
    const dailyNetRes = await db.query(
        `SELECT COALESCE(SUM(win_amount - bet_amount), 0)::bigint as net_today
         FROM mines_game_sessions
         WHERE user_id = $1 AND status IN ('cashed_out', 'busted')
           AND settled_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'`,
        [userId]
    );
    const netToday = parseInt(dailyNetRes.rows[0]?.net_today || 0, 10);
    const remainingCap = Math.max(0, settings.daily_profit_cap - Math.max(0, netToday));
    if (rawWin - betAmount > remainingCap) {
        return betAmount + remainingCap;
    }
    return rawWin;
}

// Public/Player config (+ restores any active unfinished game session for logged-in user)
router.get('/mines/config', async (req, res) => {
    try {
        const settings = await getMinesGameSettings(db);
        const userId = getOptionalUserId(req);
        let activeSession = null;

        if (userId) {
            const actRes = await db.query(
                `SELECT id, bet_amount, mine_count, revealed_indices, current_multiplier, rtp_snapshot, created_at
                 FROM mines_game_sessions
                 WHERE user_id = $1 AND status = 'active'
                 ORDER BY created_at DESC
                 LIMIT 1`,
                [userId]
            );
            if (actRes.rows.length > 0) {
                const s = actRes.rows[0];
                const revealed = Array.isArray(s.revealed_indices) ? s.revealed_indices : [];
                const mult = Number(s.current_multiplier || 1);
                const nextMult = computeMinesMultiplier(
                    revealed.length + 1,
                    s.mine_count,
                    s.rtp_snapshot || settings.rtp_percent,
                    settings.max_payout_multiplier
                );
                activeSession = {
                    sessionId: s.id,
                    betAmount: s.bet_amount,
                    mineCount: s.mine_count,
                    revealedIndices: revealed,
                    currentMultiplier: mult,
                    nextMultiplier: nextMult,
                    currentWin: revealed.length > 0 ? Math.round(s.bet_amount * mult) : 0,
                };
            }
        }

        res.json({
            enabled: settings.enabled,
            min_bet: settings.min_bet,
            max_bet: settings.max_bet,
            bet_options: settings.bet_options,
            mine_options: settings.mine_options,
            max_payout_multiplier: settings.max_payout_multiplier,
            activeSession,
        });
    } catch (err) {
        console.error('[MINES] Config error:', err.message);
        res.status(500).json({ error: 'Oyun ayarları yüklenemedi.' });
    }
});

// Start a new Mines round (atomically deducts bet and stores hidden mine positions on server)
router.post('/mines/start', authenticateToken, async (req, res) => {
    const userId = String(req.user?.id || '');
    const betAmount = parseInt(req.body?.betAmount, 10);
    const mineCount = parseInt(req.body?.mineCount, 10);

    if (!userId) return res.status(401).json({ error: 'Oturum gerekli.' });

    let inTx = false;
    try {
        const settings = await getMinesGameSettings(db);
        if (!settings.enabled) {
            return res.status(403).json({ error: 'Mayın Tarlası şu an kapalı.', disabled: true });
        }
        if (!Number.isFinite(betAmount) || betAmount < settings.min_bet || betAmount > settings.max_bet) {
            return res.status(400).json({ error: `Bahis ${settings.min_bet}–${settings.max_bet} Coin arası olmalıdır.` });
        }
        if (!Number.isFinite(mineCount) || mineCount < 1 || mineCount > 24) {
            return res.status(400).json({ error: 'Mayın sayısı 1–24 arası olmalıdır.' });
        }

        await db.query('BEGIN');
        inTx = true;

        // Prevent starting while an unrevealed session is still open; return it so user never loses bet
        const existingAct = await db.query(
            `SELECT id, bet_amount, mine_count, revealed_indices, current_multiplier, rtp_snapshot
             FROM mines_game_sessions
             WHERE user_id = $1 AND status = 'active'
             ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [userId]
        );
        if (existingAct.rows.length > 0) {
            const s = existingAct.rows[0];
            const revealed = Array.isArray(s.revealed_indices) ? s.revealed_indices : [];
            const balRow = await db.query('SELECT balance FROM users WHERE id::TEXT = $1::TEXT', [userId]);
            await db.query('COMMIT');
            inTx = false;
            const mult = Number(s.current_multiplier || 1);
            return res.json({
                success: true,
                resumed: true,
                sessionId: s.id,
                newBalance: parseInt(balRow.rows[0]?.balance || 0, 10),
                betAmount: s.bet_amount,
                mineCount: s.mine_count,
                revealedIndices: revealed,
                currentMultiplier: mult,
                nextMultiplier: computeMinesMultiplier(revealed.length + 1, s.mine_count, s.rtp_snapshot || settings.rtp_percent, settings.max_payout_multiplier),
                currentWin: revealed.length > 0 ? Math.round(s.bet_amount * mult) : 0,
            });
        }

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
            if (currentBalance <= 0) {
                require('../services/coinDepletedPhotoService').onUserCoinDepleted({ io: req.app.get('io'), userId }).catch(() => {});
            }
            return res.status(400).json({ error: 'Yetersiz coin bakiyesi.', insufficientFunds: true, balance: currentBalance });
        }

        const nextBalance = currentBalance - betAmount;
        await db.query('UPDATE users SET balance = $1 WHERE id::TEXT = $2::TEXT', [nextBalance, userId]);

        const minePositions = generateMinePositions(mineCount);
        const ins = await db.query(
            `INSERT INTO mines_game_sessions (user_id, bet_amount, mine_count, mine_positions, revealed_indices, status, current_multiplier, win_amount, rtp_snapshot)
             VALUES ($1, $2, $3, $4::jsonb, '[]'::jsonb, 'active', 1.00, 0, $5)
             RETURNING id`,
            [userId, betAmount, mineCount, JSON.stringify(minePositions), settings.rtp_percent]
        );

        await db.query('COMMIT');
        inTx = false;

        const nextMultiplier = computeMinesMultiplier(1, mineCount, settings.rtp_percent, settings.max_payout_multiplier);
        res.json({
            success: true,
            sessionId: ins.rows[0].id,
            newBalance: nextBalance,
            betAmount,
            mineCount,
            revealedIndices: [],
            currentMultiplier: 1.0,
            nextMultiplier,
            currentWin: 0,
        });
    } catch (err) {
        if (inTx) try { await db.query('ROLLBACK'); } catch (_) {}
        console.error('[MINES] Start error:', err.message);
        res.status(500).json({ error: 'Oyun başlatılamadı.' });
    }
});

// Pick one tile in an active Mines session
router.post('/mines/pick', authenticateToken, async (req, res) => {
    const userId = String(req.user?.id || '');
    const { sessionId } = req.body || {};
    const cellIndex = parseInt(req.body?.cellIndex, 10);

    if (!userId || !sessionId || !Number.isFinite(cellIndex) || cellIndex < 0 || cellIndex >= TOTAL_CELLS) {
        return res.status(400).json({ error: 'Geçersiz kare seçimi.' });
    }

    let inTx = false;
    try {
        const settings = await getMinesGameSettings(db);
        await db.query('BEGIN');
        inTx = true;

        const sessRes = await db.query(
            `SELECT * FROM mines_game_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
            [sessionId, userId]
        );
        if (sessRes.rows.length === 0) {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(404).json({ error: 'Oyun oturumu bulunamadı.' });
        }

        const session = sessRes.rows[0];
        if (session.status !== 'active') {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(400).json({ error: 'Bu oyun zaten tamamlanmış.' });
        }

        const minePositions = Array.isArray(session.mine_positions) ? session.mine_positions : [];
        const revealed = Array.isArray(session.revealed_indices) ? [...session.revealed_indices] : [];

        if (revealed.includes(cellIndex)) {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(400).json({ error: 'Bu kare zaten açıldı.' });
        }

        // Hit a mine -> Bust
        if (minePositions.includes(cellIndex)) {
            await db.query(
                `UPDATE mines_game_sessions
                 SET status = 'busted', current_multiplier = 0, win_amount = 0, settled_at = NOW()
                 WHERE id = $1`,
                [session.id]
            );
            const balRes = await db.query('SELECT balance FROM users WHERE id::TEXT = $1::TEXT', [userId]);
            await db.query('COMMIT');
            inTx = false;

            const newBal = parseInt(balRes.rows[0]?.balance || 0, 10);
            if (newBal <= 0) {
                require('../services/coinDepletedPhotoService').onUserCoinDepleted({ io: req.app.get('io'), userId }).catch(() => {});
            }

            return res.json({
                success: true,
                hitMine: true,
                status: 'busted',
                cellIndex,
                revealedIndices: revealed,
                minePositions,
                currentMultiplier: 0,
                currentWin: 0,
                newBalance: newBal,
            });
        }

        // Safe diamond revealed!
        revealed.push(cellIndex);
        const rtpSnap = session.rtp_snapshot || settings.rtp_percent;
        const mult = computeMinesMultiplier(revealed.length, session.mine_count, rtpSnap, settings.max_payout_multiplier);
        const currentWin = Math.round(session.bet_amount * mult);
        const safeTotal = TOTAL_CELLS - session.mine_count;

        // Auto-cashout if all safe tiles are cleared!
        if (revealed.length >= safeTotal) {
            const finalWin = await applyDailyProfitCap(db, userId, session.bet_amount, currentWin, settings);
            const userRes = await db.query(
                'UPDATE users SET balance = balance + $1 WHERE id::TEXT = $2::TEXT RETURNING balance',
                [finalWin, userId]
            );
            await db.query(
                `UPDATE mines_game_sessions
                 SET revealed_indices = $1::jsonb, current_multiplier = $2, win_amount = $3, status = 'cashed_out', settled_at = NOW()
                 WHERE id = $4`,
                [JSON.stringify(revealed), mult, finalWin, session.id]
            );
            await db.query('COMMIT');
            inTx = false;

            return res.json({
                success: true,
                hitMine: false,
                autoCashedOut: true,
                status: 'cashed_out',
                cellIndex,
                revealedIndices: revealed,
                minePositions,
                currentMultiplier: mult,
                nextMultiplier: mult,
                currentWin: finalWin,
                newBalance: parseInt(userRes.rows[0]?.balance || 0, 10),
            });
        }

        await db.query(
            `UPDATE mines_game_sessions
             SET revealed_indices = $1::jsonb, current_multiplier = $2
             WHERE id = $3`,
            [JSON.stringify(revealed), mult, session.id]
        );

        await db.query('COMMIT');
        inTx = false;

        const nextMultiplier = computeMinesMultiplier(revealed.length + 1, session.mine_count, rtpSnap, settings.max_payout_multiplier);
        res.json({
            success: true,
            hitMine: false,
            status: 'active',
            cellIndex,
            revealedIndices: revealed,
            currentMultiplier: mult,
            nextMultiplier,
            currentWin,
        });
    } catch (err) {
        if (inTx) try { await db.query('ROLLBACK'); } catch (_) {}
        console.error('[MINES] Pick error:', err.message);
        res.status(500).json({ error: 'Hamle işlenemedi.' });
    }
});

// Cash out current active Mines session
router.post('/mines/cashout', authenticateToken, async (req, res) => {
    const userId = String(req.user?.id || '');
    const { sessionId } = req.body || {};

    if (!userId || !sessionId) return res.status(400).json({ error: 'Oturum ID gerekli.' });

    let inTx = false;
    try {
        const settings = await getMinesGameSettings(db);
        await db.query('BEGIN');
        inTx = true;

        const sessRes = await db.query(
            `SELECT * FROM mines_game_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
            [sessionId, userId]
        );
        if (sessRes.rows.length === 0) {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(404).json({ error: 'Oyun oturumu bulunamadı.' });
        }

        const session = sessRes.rows[0];
        if (session.status !== 'active') {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(400).json({ error: 'Bu oyun zaten sonuçlanmış.' });
        }

        const revealed = Array.isArray(session.revealed_indices) ? session.revealed_indices : [];
        if (revealed.length === 0) {
            await db.query('ROLLBACK');
            inTx = false;
            return res.status(400).json({ error: 'Bozdurmak için en az 1 elmas açmalısınız.' });
        }

        const mult = Number(session.current_multiplier || 1);
        const rawWin = Math.round(session.bet_amount * mult);
        const finalWin = await applyDailyProfitCap(db, userId, session.bet_amount, rawWin, settings);

        const userRes = await db.query(
            'UPDATE users SET balance = balance + $1 WHERE id::TEXT = $2::TEXT RETURNING balance',
            [finalWin, userId]
        );

        await db.query(
            `UPDATE mines_game_sessions
             SET status = 'cashed_out', win_amount = $1, settled_at = NOW()
             WHERE id = $2`,
            [finalWin, session.id]
        );

        await db.query('COMMIT');
        inTx = false;

        res.json({
            success: true,
            status: 'cashed_out',
            winAmount: finalWin,
            multiplier: mult,
            minePositions: session.mine_positions || [],
            revealedIndices: revealed,
            newBalance: parseInt(userRes.rows[0]?.balance || 0, 10),
        });
    } catch (err) {
        if (inTx) try { await db.query('ROLLBACK'); } catch (_) {}
        console.error('[MINES] Cashout error:', err.message);
        res.status(500).json({ error: 'Kazanç bozdurulamadı.' });
    }
});

// User's recent Mines rounds
router.get('/mines/history', authenticateToken, async (req, res) => {
    try {
        await ensureMinesGameSchema(db);
        const userId = String(req.user.id);
        const result = await db.query(
            `SELECT id, bet_amount, mine_count, status, current_multiplier, win_amount, created_at
             FROM mines_game_sessions
             WHERE user_id = $1 AND status IN ('cashed_out', 'busted')
             ORDER BY created_at DESC
             LIMIT 20`,
            [userId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[MINES] History error:', err.message);
        res.status(500).json({ error: 'Geçmiş yüklenemedi.' });
    }
});

function formatPeriodStats(prefix, raw) {
    const rounds = Number(raw[`${prefix}_rounds`] || 0);
    const wonRounds = Number(raw[`${prefix}_won`] || 0);
    const bustedRounds = Number(raw[`${prefix}_busted`] || 0);
    const uniquePlayers = Number(raw[`${prefix}_players`] || 0);
    const bet = Number(raw[`${prefix}_bet`] || 0);
    const win = Number(raw[`${prefix}_win`] || 0);
    const maxWin = Number(raw[`${prefix}_max_win`] || 0);
    return {
        rounds,
        won_rounds: wonRounds,
        busted_rounds: bustedRounds,
        unique_players: uniquePlayers,
        bet,
        win,
        profit: bet - win,
        max_win: maxWin,
        avg_bet: rounds > 0 ? Math.round(bet / rounds) : 0,
        win_rate: rounds > 0 ? Number(((wonRounds / rounds) * 100).toFixed(1)) : 0,
        rtp: bet > 0 ? Number(((win / bet) * 100).toFixed(2)) : 0,
    };
}

// Admin: Get Mines config + live telemetry & detailed report
router.get('/mines/admin', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const settings = await getMinesGameSettings(db);
        const statsRes = await db.query(`
            WITH bounds AS (
                SELECT
                    DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul' AS today_start,
                    (DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul' AS yesterday_start,
                    (DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '6 days') AT TIME ZONE 'Europe/Istanbul' AS week_start,
                    (DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '29 days') AT TIME ZONE 'Europe/Istanbul' AS month_start
            ),
            settled AS (
                SELECT user_id, bet_amount, win_amount, status, COALESCE(settled_at, created_at) AS ts
                FROM mines_game_sessions
                WHERE status IN ('cashed_out', 'busted')
            )
            SELECT
                COUNT(*)::int AS total_rounds,
                COUNT(*) FILTER (WHERE status = 'cashed_out' AND win_amount > 0)::int AS total_won,
                COUNT(*) FILTER (WHERE status = 'busted')::int AS total_busted,
                COUNT(DISTINCT user_id)::int AS total_players,
                COALESCE(SUM(bet_amount), 0)::bigint AS total_bet,
                COALESCE(SUM(win_amount), 0)::bigint AS total_win,
                COALESCE(MAX(win_amount), 0)::bigint AS total_max_win,

                COUNT(*) FILTER (WHERE s.ts >= b.today_start)::int AS today_rounds,
                COUNT(*) FILTER (WHERE s.ts >= b.today_start AND status = 'cashed_out' AND win_amount > 0)::int AS today_won,
                COUNT(*) FILTER (WHERE s.ts >= b.today_start AND status = 'busted')::int AS today_busted,
                COUNT(DISTINCT user_id) FILTER (WHERE s.ts >= b.today_start)::int AS today_players,
                COALESCE(SUM(bet_amount) FILTER (WHERE s.ts >= b.today_start), 0)::bigint AS today_bet,
                COALESCE(SUM(win_amount) FILTER (WHERE s.ts >= b.today_start), 0)::bigint AS today_win,
                COALESCE(MAX(win_amount) FILTER (WHERE s.ts >= b.today_start), 0)::bigint AS today_max_win,

                COUNT(*) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start)::int AS yesterday_rounds,
                COUNT(*) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start AND status = 'cashed_out' AND win_amount > 0)::int AS yesterday_won,
                COUNT(*) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start AND status = 'busted')::int AS yesterday_busted,
                COUNT(DISTINCT user_id) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start)::int AS yesterday_players,
                COALESCE(SUM(bet_amount) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start), 0)::bigint AS yesterday_bet,
                COALESCE(SUM(win_amount) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start), 0)::bigint AS yesterday_win,
                COALESCE(MAX(win_amount) FILTER (WHERE s.ts >= b.yesterday_start AND s.ts < b.today_start), 0)::bigint AS yesterday_max_win,

                COUNT(*) FILTER (WHERE s.ts >= b.week_start)::int AS weekly_rounds,
                COUNT(*) FILTER (WHERE s.ts >= b.week_start AND status = 'cashed_out' AND win_amount > 0)::int AS weekly_won,
                COUNT(*) FILTER (WHERE s.ts >= b.week_start AND status = 'busted')::int AS weekly_busted,
                COUNT(DISTINCT user_id) FILTER (WHERE s.ts >= b.week_start)::int AS weekly_players,
                COALESCE(SUM(bet_amount) FILTER (WHERE s.ts >= b.week_start), 0)::bigint AS weekly_bet,
                COALESCE(SUM(win_amount) FILTER (WHERE s.ts >= b.week_start), 0)::bigint AS weekly_win,
                COALESCE(MAX(win_amount) FILTER (WHERE s.ts >= b.week_start), 0)::bigint AS weekly_max_win,

                COUNT(*) FILTER (WHERE s.ts >= b.month_start)::int AS monthly_rounds,
                COUNT(*) FILTER (WHERE s.ts >= b.month_start AND status = 'cashed_out' AND win_amount > 0)::int AS monthly_won,
                COUNT(*) FILTER (WHERE s.ts >= b.month_start AND status = 'busted')::int AS monthly_busted,
                COUNT(DISTINCT user_id) FILTER (WHERE s.ts >= b.month_start)::int AS monthly_players,
                COALESCE(SUM(bet_amount) FILTER (WHERE s.ts >= b.month_start), 0)::bigint AS monthly_bet,
                COALESCE(SUM(win_amount) FILTER (WHERE s.ts >= b.month_start), 0)::bigint AS monthly_win,
                COALESCE(MAX(win_amount) FILTER (WHERE s.ts >= b.month_start), 0)::bigint AS monthly_max_win
            FROM settled s
            CROSS JOIN bounds b
        `);
        const raw = statsRes.rows[0] || {};
        const todayStats = formatPeriodStats('today', raw);
        const yesterdayStats = formatPeriodStats('yesterday', raw);
        const weeklyStats = formatPeriodStats('weekly', raw);
        const monthlyStats = formatPeriodStats('monthly', raw);
        const totalStats = formatPeriodStats('total', raw);

        const dailyRes = await db.query(`
            SELECT
                TO_CHAR(DATE_TRUNC('day', COALESCE(settled_at, created_at) AT TIME ZONE 'Europe/Istanbul'), 'YYYY-MM-DD') AS day_key,
                COUNT(*)::int AS rounds,
                COUNT(*) FILTER (WHERE status = 'cashed_out' AND win_amount > 0)::int AS won_rounds,
                COUNT(*) FILTER (WHERE status = 'busted')::int AS busted_rounds,
                COUNT(DISTINCT user_id)::int AS unique_players,
                COALESCE(SUM(bet_amount), 0)::bigint AS bet,
                COALESCE(SUM(win_amount), 0)::bigint AS win
            FROM mines_game_sessions
            WHERE status IN ('cashed_out', 'busted')
              AND COALESCE(settled_at, created_at) >= (DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '6 days') AT TIME ZONE 'Europe/Istanbul'
            GROUP BY 1
            ORDER BY 1 DESC
        `);

        const dailyBreakdown = dailyRes.rows.map((d) => {
            const bet = Number(d.bet || 0);
            const win = Number(d.win || 0);
            return {
                day_key: d.day_key,
                rounds: Number(d.rounds || 0),
                won_rounds: Number(d.won_rounds || 0),
                busted_rounds: Number(d.busted_rounds || 0),
                unique_players: Number(d.unique_players || 0),
                bet,
                win,
                profit: bet - win,
                rtp: bet > 0 ? Number(((win / bet) * 100).toFixed(2)) : 0,
            };
        });

        const topPlayersRes = await db.query(`
            SELECT
                r.user_id,
                COALESCE(u.display_name, u.name, u.username, r.user_id) AS player_name,
                COUNT(*)::int AS rounds,
                COUNT(*) FILTER (WHERE r.status = 'cashed_out' AND r.win_amount > 0)::int AS won_rounds,
                COALESCE(SUM(r.bet_amount), 0)::bigint AS total_bet,
                COALESCE(SUM(r.win_amount), 0)::bigint AS total_win
            FROM mines_game_sessions r
            LEFT JOIN users u ON u.id::TEXT = r.user_id::TEXT
            WHERE r.status IN ('cashed_out', 'busted')
            GROUP BY r.user_id, player_name
            ORDER BY total_bet DESC, rounds DESC
            LIMIT 8
        `);

        const topPlayers = topPlayersRes.rows.map((p) => {
            const totalBetP = Number(p.total_bet || 0);
            const totalWinP = Number(p.total_win || 0);
            return {
                user_id: p.user_id,
                player_name: p.player_name,
                rounds: Number(p.rounds || 0),
                won_rounds: Number(p.won_rounds || 0),
                total_bet: totalBetP,
                total_win: totalWinP,
                net_profit: totalBetP - totalWinP,
            };
        });

        const recentRes = await db.query(`
            SELECT r.id, r.user_id, r.bet_amount, r.mine_count, r.status, r.current_multiplier, r.win_amount, r.rtp_snapshot, r.created_at,
                   COALESCE(u.display_name, u.name, u.username, r.user_id) as player_name
            FROM mines_game_sessions r
            LEFT JOIN users u ON u.id::TEXT = r.user_id::TEXT
            CROSS JOIN (SELECT logs_reset_at FROM mines_game_settings WHERE id = 1) cfg
            WHERE r.status IN ('cashed_out', 'busted')
              AND (cfg.logs_reset_at IS NULL OR r.created_at >= cfg.logs_reset_at)
            ORDER BY r.created_at DESC
            LIMIT 25
        `);

        res.json({
            settings,
            stats: {
                total_rounds: totalStats.rounds,
                today_rounds: todayStats.rounds,
                total_bet: totalStats.bet,
                total_win: totalStats.win,
                house_profit: totalStats.profit,
                today_bet: todayStats.bet,
                today_win: todayStats.win,
                today_profit: todayStats.profit,
                weekly_rounds: weeklyStats.rounds,
                weekly_bet: weeklyStats.bet,
                weekly_win: weeklyStats.win,
                weekly_profit: weeklyStats.profit,
                actual_rtp: totalStats.rtp,
                periods: {
                    today: todayStats,
                    yesterday: yesterdayStats,
                    weekly: weeklyStats,
                    monthly: monthlyStats,
                    total: totalStats,
                },
                dailyBreakdown,
                topPlayers,
            },
            recentRounds: recentRes.rows,
        });
    } catch (err) {
        console.error('[MINES] Admin telemetry error:', err.message);
        res.status(500).json({ error: 'Mayın Tarlası verileri yüklenemedi.' });
    }
});

// Admin: Reset Mines logs AND statistics cleanly (deletes settled sessions & updates logs_reset_at)
router.post('/mines/admin/reset-logs', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await ensureMinesGameSchema(db);
        const del = await db.query(
            `DELETE FROM mines_game_sessions
             WHERE status IN ('cashed_out', 'busted')`
        );
        const upd = await db.query(
            `UPDATE mines_game_settings
             SET logs_reset_at = NOW(), updated_at = NOW()
             WHERE id = 1
             RETURNING logs_reset_at`
        );
        res.json({
            success: true,
            deleted_rounds: del.rowCount || 0,
            logs_reset_at: upd.rows[0]?.logs_reset_at || new Date().toISOString(),
            message: 'Mayın Tarlası logları ve tüm kasa/RTP istatistikleri sıfırlandı.',
        });
    } catch (err) {
        console.error('[MINES] Reset logs error:', err.message);
        res.status(500).json({ error: 'Loglar sıfırlanamadı.' });
    }
});

// Admin: Update Mines settings
router.put('/mines/admin', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await ensureMinesGameSchema(db);
        const current = await getMinesGameSettings(db);
        const merged = normalizeSettings({
            enabled: req.body?.enabled !== undefined ? Boolean(req.body.enabled) : current.enabled,
            rtp_percent: req.body?.rtp_percent ?? current.rtp_percent,
            min_bet: req.body?.min_bet ?? current.min_bet,
            max_bet: req.body?.max_bet ?? current.max_bet,
            bet_options: req.body?.bet_options ?? current.bet_options,
            mine_options: req.body?.mine_options ?? current.mine_options,
            max_payout_multiplier: req.body?.max_payout_multiplier ?? current.max_payout_multiplier,
            daily_profit_cap: req.body?.daily_profit_cap ?? current.daily_profit_cap,
        });

        await db.query(
            `UPDATE mines_game_settings
             SET enabled = $1,
                 rtp_percent = $2,
                 min_bet = $3,
                 max_bet = $4,
                 bet_options = $5::jsonb,
                 mine_options = $6::jsonb,
                 max_payout_multiplier = $7,
                 daily_profit_cap = $8,
                 updated_at = NOW()
             WHERE id = 1`,
            [
                merged.enabled,
                merged.rtp_percent,
                merged.min_bet,
                merged.max_bet,
                JSON.stringify(merged.bet_options),
                JSON.stringify(merged.mine_options),
                merged.max_payout_multiplier,
                merged.daily_profit_cap,
            ]
        );

        res.json({ success: true, settings: merged });
    } catch (err) {
        console.error('[MINES] Admin update error:', err.message);
        res.status(500).json({ error: 'Ayarlar kaydedilemedi.' });
    }
});

module.exports = router;
