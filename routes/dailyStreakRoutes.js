const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');

const TR_TZ = 'Europe/Istanbul';

const DAILY_REWARDS = [
    { day: 1, coins: 10, label: '1. Gün' },
    { day: 2, coins: 10, label: '2. Gün' },
    { day: 3, coins: 10, label: '3. Gün' },
    { day: 4, coins: 10, label: '4. Gün' },
    { day: 5, coins: 10, label: '5. Gün' },
    { day: 6, coins: 10, label: '6. Gün' },
    { day: 7, coins: 100, label: '7. Gün', isGrand: true },
];

let streakSchemaPromise = null;

async function ensureDailyStreakSchema() {
    if (!streakSchemaPromise) {
        streakSchemaPromise = (async () => {
            try {
                await db.query(`
                    CREATE TABLE IF NOT EXISTS daily_login_streaks (
                        user_id TEXT PRIMARY KEY,
                        current_streak INTEGER NOT NULL DEFAULT 0,
                        longest_streak INTEGER NOT NULL DEFAULT 0,
                        last_claim_date TEXT,
                        total_claims INTEGER NOT NULL DEFAULT 0,
                        total_coins_earned INTEGER NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
            } catch (err) {
                streakSchemaPromise = null;
                throw err;
            }
        })();
    }
    return streakSchemaPromise;
}

async function getIstanbulDates(client = db) {
    const res = await client.query(`
        SELECT
            TO_CHAR((NOW() AT TIME ZONE '${TR_TZ}')::date, 'YYYY-MM-DD') AS today_str,
            TO_CHAR(((NOW() AT TIME ZONE '${TR_TZ}')::date - 1), 'YYYY-MM-DD') AS yesterday_str
    `);
    return res.rows[0];
}

function buildStreakPayload(row, todayStr, yesterdayStr) {
    const lastClaim = row?.last_claim_date || null;
    const rawStreak = parseInt(row?.current_streak || 0, 10);
    const claimedToday = lastClaim === todayStr;
    const isContinuing = lastClaim === yesterdayStr;

    const effectiveStreak = claimedToday ? rawStreak : (isContinuing ? rawStreak : 0);
    const completedInCycle = effectiveStreak === 0
        ? 0
        : (((effectiveStreak - 1) % 7) + 1);

    const activeDay = claimedToday
        ? completedInCycle
        : (effectiveStreak > 0 && completedInCycle === 7 ? 1 : completedInCycle + 1);

    const days = DAILY_REWARDS.map((item) => {
        let status = 'locked';
        if (claimedToday) {
            status = item.day <= completedInCycle ? 'claimed' : 'locked';
        } else if (item.day < activeDay) {
            status = 'claimed';
        } else if (item.day === activeDay) {
            status = 'claimable';
        }
        return { ...item, status };
    });

    const todayReward = DAILY_REWARDS[activeDay - 1] || DAILY_REWARDS[0];

    return {
        claimedToday,
        canClaim: !claimedToday,
        streakBroken: Boolean(lastClaim && !claimedToday && !isContinuing && rawStreak > 0),
        currentStreak: effectiveStreak,
        completedInCycle,
        longestStreak: parseInt(row?.longest_streak || 0, 10),
        totalClaims: parseInt(row?.total_claims || 0, 10),
        totalCoinsEarned: parseInt(row?.total_coins_earned || 0, 10),
        activeDay,
        todayRewardCoins: claimedToday ? 0 : todayReward.coins,
        days,
    };
}

// GET /api/daily-streak/status
router.get('/status', authenticateToken, async (req, res) => {
    try {
        await ensureDailyStreakSchema();
        const userIdStr = String(req.user.id);
        const [{ today_str: todayStr, yesterday_str: yesterdayStr }, streakRes] = await Promise.all([
            getIstanbulDates(),
            db.query('SELECT * FROM daily_login_streaks WHERE user_id = $1', [userIdStr]),
        ]);

        const payload = buildStreakPayload(streakRes.rows[0] || null, todayStr, yesterdayStr);
        res.json(payload);
    } catch (err) {
        console.error('[DAILY_STREAK] Status error:', err.message);
        res.status(500).json({ error: 'Günlük seri bilgisi alınamadı.' });
    }
});

// POST /api/daily-streak/claim
router.post('/claim', authenticateToken, async (req, res) => {
    try {
        await ensureDailyStreakSchema();
    } catch (err) {
        return res.status(500).json({ error: 'Günlük seri tablosu hazırlanamadı.' });
    }

    const userIdStr = String(req.user.id);
    const client = await db.pool.connect();

    try {
        await client.query('BEGIN');
        const { today_str: todayStr, yesterday_str: yesterdayStr } = await getIstanbulDates(client);

        await client.query(
            `INSERT INTO daily_login_streaks (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
            [userIdStr]
        );

        const lockRes = await client.query(
            'SELECT * FROM daily_login_streaks WHERE user_id = $1 FOR UPDATE',
            [userIdStr]
        );
        const row = lockRes.rows[0];

        if (row.last_claim_date === todayStr) {
            await client.query('ROLLBACK');
            const payload = buildStreakPayload(row, todayStr, yesterdayStr);
            return res.status(400).json({ error: 'Bugünkü günlük giriş ödülünü zaten aldın!', ...payload });
        }

        const nextStreak = row.last_claim_date === yesterdayStr
            ? parseInt(row.current_streak || 0, 10) + 1
            : 1;
        const dayInCycle = ((nextStreak - 1) % 7) + 1;
        const rewardItem = DAILY_REWARDS[dayInCycle - 1] || DAILY_REWARDS[0];
        const coinsAwarded = rewardItem.coins;
        const nextLongest = Math.max(parseInt(row.longest_streak || 0, 10), nextStreak);

        const updatedStreakRes = await client.query(
            `UPDATE daily_login_streaks
             SET current_streak = $2,
                 longest_streak = $3,
                 last_claim_date = $4,
                 total_claims = total_claims + 1,
                 total_coins_earned = total_coins_earned + $5,
                 updated_at = NOW()
             WHERE user_id = $1
             RETURNING *`,
            [userIdStr, nextStreak, nextLongest, todayStr, coinsAwarded]
        );

        const userUpdRes = await client.query(
            `UPDATE users
             SET balance = COALESCE(balance, 0) + $1
             WHERE id::text = $2
             RETURNING balance`,
            [coinsAwarded, userIdStr]
        );

        if (userUpdRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const newBalance = parseFloat(userUpdRes.rows[0].balance || 0);

        await client.query(
            'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
            [req.user.id, coinsAwarded, 'daily_streak', `Günlük Giriş Serisi (${dayInCycle}. Gün)`]
        );

        await client.query('COMMIT');

        const io = req.app.get('io');
        if (io) {
            io.to(userIdStr).emit('balance_update', { userId: req.user.id, newBalance });
            io.emit('admin_balance_update', { userId: req.user.id, newBalance });
        }

        const payload = buildStreakPayload(updatedStreakRes.rows[0], todayStr, yesterdayStr);
        res.json({
            success: true,
            coinsAwarded,
            dayInCycle,
            newBalance,
            message: `Tebrikler! ${dayInCycle}. gün ödülü +${coinsAwarded} Coin hesabına eklendi.`,
            ...payload,
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[DAILY_STREAK] Claim error:', err.message);
        res.status(500).json({ error: 'Günlük ödül alınırken bir hata oluştu.' });
    } finally {
        client.release();
    }
});

module.exports = router;

