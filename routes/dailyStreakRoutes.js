const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { isUserPremiumActive } = require('../utils/vipUtils');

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

async function fetchDailyEligibility(client, userIdStr) {
    const res = await client.query(
        `SELECT u.id,
                u.role,
                u.is_premium,
                u.premium_expire_date,
                u.vip_expire_date
         FROM users u
         WHERE u.id::text = $1
         LIMIT 1`,
        [userIdStr]
    );

    const userRow = res.rows[0] || null;
    if (!userRow) {
        return { userFound: false, premiumRequired: false, firstDayLocked: false, unlockAt: null, lockReason: null };
    }

    if (!isUserPremiumActive(userRow)) {
        return {
            userFound: true,
            premiumRequired: true,
            firstDayLocked: true,
            unlockAt: null,
            lockReason: 'Günlük giriş ödülü yalnızca aktif Premium üyelere özeldir.',
        };
    }

    return { userFound: true, premiumRequired: false, firstDayLocked: false, unlockAt: null, lockReason: null };
}

function buildStreakPayload(row, todayStr, yesterdayStr, eligibility = {}) {
    const lastClaim = row?.last_claim_date || null;
    const rawStreak = parseInt(row?.current_streak || 0, 10);
    const claimedToday = lastClaim === todayStr;
    const isContinuing = lastClaim === yesterdayStr;
    const missedDay = Boolean(lastClaim && !claimedToday && !isContinuing);
    const premiumRequired = Boolean(eligibility?.premiumRequired);
    const firstDayLocked = Boolean(eligibility?.firstDayLocked || premiumRequired);

    const effectiveStreak = claimedToday ? rawStreak : (isContinuing ? rawStreak : 0);
    const completedInCycle = effectiveStreak === 0
        ? 0
        : (((effectiveStreak - 1) % 7) + 1);

    const activeDay = claimedToday
        ? completedInCycle
        : (effectiveStreak > 0 && completedInCycle === 7 ? 1 : completedInCycle + 1);

    const days = DAILY_REWARDS.map((item) => {
        let status = 'locked';
        if (firstDayLocked) {
            status = 'locked';
        } else if (claimedToday) {
            status = item.day <= completedInCycle ? 'claimed' : 'locked';
        } else if (item.day < activeDay) {
            status = 'claimed';
        } else if (item.day === activeDay) {
            status = 'claimable';
        }
        return { ...item, status };
    });

    const todayReward = DAILY_REWARDS[activeDay - 1] || DAILY_REWARDS[0];
    const canClaim = !claimedToday && !firstDayLocked;
    const todayRewardCoins = !canClaim ? 0 : (missedDay ? 0 : todayReward.coins);

    return {
        claimedToday,
        canClaim,
        premiumRequired,
        firstDayLocked,
        unlockAt: eligibility?.unlockAt || null,
        lockReason: eligibility?.lockReason || null,
        streakBroken: missedDay,
        currentStreak: effectiveStreak,
        completedInCycle,
        longestStreak: parseInt(row?.longest_streak || 0, 10),
        totalClaims: parseInt(row?.total_claims || 0, 10),
        totalCoinsEarned: parseInt(row?.total_coins_earned || 0, 10),
        activeDay,
        todayRewardCoins,
        days,
    };
}

// GET /api/daily-streak/status
router.get('/status', authenticateToken, async (req, res) => {
    try {
        await ensureDailyStreakSchema();
        const userIdStr = String(req.user.id);
        const { today_str: todayStr, yesterday_str: yesterdayStr } = await getIstanbulDates();
        const [streakRes, eligibility] = await Promise.all([
            db.query('SELECT * FROM daily_login_streaks WHERE user_id = $1', [userIdStr]),
            fetchDailyEligibility(db, userIdStr),
        ]);

        let row = streakRes.rows[0] || null;
        // Persist streak break in DB immediately when at least one day was missed
        if (row && row.last_claim_date && row.last_claim_date !== todayStr && row.last_claim_date !== yesterdayStr && parseInt(row.current_streak || 0, 10) > 0) {
            const resetRes = await db.query(
                `UPDATE daily_login_streaks
                 SET current_streak = 0, updated_at = NOW()
                 WHERE user_id = $1 AND current_streak <> 0
                 RETURNING *`,
                [userIdStr]
            );
            if (resetRes.rows[0]) row = resetRes.rows[0];
        }

        const payload = buildStreakPayload(row, todayStr, yesterdayStr, eligibility);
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
        const eligibility = await fetchDailyEligibility(client, userIdStr);

        if (!eligibility.userFound) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        await client.query(
            `INSERT INTO daily_login_streaks (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
            [userIdStr]
        );

        const lockRes = await client.query(
            'SELECT * FROM daily_login_streaks WHERE user_id = $1 FOR UPDATE',
            [userIdStr]
        );
        const row = lockRes.rows[0];

        if (eligibility.firstDayLocked) {
            await client.query('ROLLBACK');
            const payload = buildStreakPayload(row, todayStr, yesterdayStr, eligibility);
            return res.status(403).json({ error: eligibility.lockReason, ...payload });
        }

        if (row.last_claim_date === todayStr) {
            await client.query('ROLLBACK');
            const payload = buildStreakPayload(row, todayStr, yesterdayStr, eligibility);
            return res.status(400).json({ error: 'Bugünkü günlük giriş ödülünü zaten aldın!', ...payload });
        }

        const isContinuing = row.last_claim_date === yesterdayStr;
        const streakBroken = Boolean(row.last_claim_date && !isContinuing);
        const nextStreak = isContinuing
            ? parseInt(row.current_streak || 0, 10) + 1
            : 1;
        const dayInCycle = ((nextStreak - 1) % 7) + 1;
        const rewardItem = DAILY_REWARDS[dayInCycle - 1] || DAILY_REWARDS[0];
        // If user missed a day and broke their streak, reset streak cleanly with 0 coins awarded today
        const coinsAwarded = streakBroken ? 0 : rewardItem.coins;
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

        let newBalance = null;
        if (coinsAwarded > 0) {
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

            newBalance = parseFloat(userUpdRes.rows[0].balance || 0);

            await client.query(
                'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
                [req.user.id, coinsAwarded, 'daily_streak', `Günlük Giriş Serisi (${dayInCycle}. Gün)`]
            );
        } else {
            const balRes = await client.query('SELECT balance FROM users WHERE id::text = $1 LIMIT 1', [userIdStr]);
            newBalance = parseFloat(balRes.rows[0]?.balance || 0);
        }

        await client.query('COMMIT');

        const io = req.app.get('io');
        if (io && coinsAwarded > 0) {
            io.to(userIdStr).emit('balance_update', { userId: req.user.id, newBalance });
            io.emit('admin_balance_update', { userId: req.user.id, newBalance });
        }

        const payload = buildStreakPayload(updatedStreakRes.rows[0], todayStr, yesterdayStr, eligibility);
        const message = streakBroken
            ? 'Dün giriş yapılmadığı için serin bozuldu (0 Coin). Serin 1. günden sıfırlandı, yarın giriş yaparak +10 Coin kazanabilirsin.'
            : `Tebrikler! ${dayInCycle}. gün ödülü +${coinsAwarded} Coin hesabına eklendi.`;

        res.json({
            success: true,
            coinsAwarded,
            dayInCycle,
            newBalance,
            message,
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

