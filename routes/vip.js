const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { getVipLevel, getVipProgress } = require('../utils/vipUtils');
const { logActivity } = require('../utils/helpers');
const { insertPaymentIfAbsent, ensurePaymentSchema } = require('../utils/revenuecatUtils');
const { withTransaction } = require('../utils/dbUtils');
const { recordLockedPhotoPurchaseConversion } = require('../services/lockedPhotoPromoService');
const { emitPaymentWithAttribution } = require('../utils/paymentAttribution');

// VIP XP PURCHASE ENDPOINT
// User spends coins to gain VIP XP (1 coin = 1 XP)
router.post('/purchase-xp', authenticateToken, async (req, res) => {
    const { coins } = req.body;
    const userId = req.user.id;

    try {
        // Validate input
        if (!coins || coins <= 0) {
            return res.status(400).json({ error: 'Geçersiz coin miktarı.' });
        }

        // Get user's current balance and vip_xp
        const userResult = await db.query('SELECT balance, vip_xp FROM users WHERE id = $1', [userId]);
        if (userResult.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const user = userResult.rows[0];
        const currentBalance = user.balance || 0;
        const currentVipXp = user.vip_xp || 0;

        // Check if user has enough coins
        if (currentBalance < coins) {
            return res.status(400).json({
                error: 'Yetersiz bakiye.',
                required: coins,
                available: currentBalance
            });
        }

        // Calculate new values
        const newBalance = currentBalance - coins;
        const newVipXp = currentVipXp + coins; // 1:1 conversion
        const oldVipLevel = getVipLevel(currentVipXp);
        const newVipLevel = getVipLevel(newVipXp);
        const leveledUp = newVipLevel > oldVipLevel;

        // Update user
        await db.query(
            'UPDATE users SET balance = $1, vip_xp = $2, vip_level = GREATEST(COALESCE(vip_level, 0), $3), is_vip = true WHERE id = $4',
            [newBalance, newVipXp, newVipLevel, userId]
        );

        // Socket IO update
        const io = req.app.get('io');
        if (io) {
            io.to(`user_${userId}`).emit('balance_update', {
                balance: newBalance,
                hearts: newBalance,
                vip_level: newVipLevel,
                vip_xp: newVipXp
            });
            if (leveledUp) {
                io.to(`user_${userId}`).emit('vip_level_up', {
                    vip_level: newVipLevel,
                    old_vip_level: oldVipLevel,
                    vip_xp: newVipXp
                });
            }
        }

        // Log activity
        logActivity(userId, 'vip_xp_purchase', `${coins} coin harcayarak ${coins} VIP XP kazandı.`);

        // Get progress info
        const progress = getVipProgress(newVipXp);

        res.json({
            success: true,
            coinsSpent: coins,
            newBalance,
            newVipXp,
            oldVipLevel,
            newVipLevel,
            leveledUp,
            progress
        });

    } catch (err) {
        console.error('VIP XP Purchase Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET VIP PROGRESS
// Returns user's current VIP level and progress to next level
router.get('/progress', authenticateToken, async (req, res) => {
    const userId = req.user.id;

    try {
        const userResult = await db.query('SELECT vip_xp, vip_level, is_vip FROM users WHERE id = $1', [userId]);
        if (userResult.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const user = userResult.rows[0];
        const vipXp = parseInt(user.vip_xp || 0, 10);
        const progress = getVipProgress(vipXp);
        const dbVipLevel = parseInt(user.vip_level || 0, 10);
        if (dbVipLevel > progress.currentLevel) {
            progress.currentLevel = dbVipLevel;
        }

        res.json({
            ...progress,
            vip_level: progress.currentLevel,
            is_vip: !!user.is_vip || progress.currentLevel > 0
        });

    } catch (err) {
        console.error('VIP Progress Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

const VIP_PRICE_BY_PRODUCT = {
    'premium_1_month': 449.99,
    'premium_3_months': 969.99,
    'premium_6_months': 1499.99,
};
const VIP_PRICE_BY_MONTHS = { 1: 449.99, 3: 969.99, 6: 1499.99 };

// PREMIUM UPGRADE DIRECT
// Mobile app calls this when purchase is successful or when syncing an active store subscription
router.post('/upgrade-direct', authenticateToken, async (req, res) => {
    const { months, productId, transactionId, price: clientPrice, isSync = false, expireDate: clientExpireDate } = req.body;
    const userId = req.user.id;

    try {
        const parsedMonths = parseInt(months, 10);
        if (!parsedMonths || parsedMonths <= 0) {
            return res.status(400).json({ error: 'Geçersiz süre.' });
        }

        const rawTx = typeof transactionId === 'string' ? transactionId.trim() : '';
        const isSyntheticTx = !rawTx || rawTx === String(userId) || rawTx.startsWith('rc_');
        const realTxId = isSyntheticTx ? null : rawTx;

        await ensurePaymentSchema(db);
        const outcome = await withTransaction(db, async (client) => {
            const userRes = await client.query(
                'SELECT id, premium_expire_date, vip_expire_date, is_premium, premium_start_date, vip_start_date FROM users WHERE id::text = $1::text FOR UPDATE',
                [String(userId)]
            );
            if (userRes.rows.length === 0) {
                return { status: 404, body: { error: 'Kullanıcı bulunamadı.' } };
            }

            const user = userRes.rows[0];
            const now = new Date();
            const existingExpire = user.premium_expire_date || user.vip_expire_date;
            const hasActiveFutureExpire = Boolean(existingExpire && new Date(existingExpire) > now);
            const existingStart = user.premium_start_date || user.vip_start_date || now;

            // 1. If this exact transactionId was already processed (e.g. by RevenueCat webhook), never stack again
            if (realTxId) {
                const existingTx = await client.query(
                    'SELECT id FROM payments WHERE transaction_id = $1',
                    [realTxId]
                );
                if (existingTx.rows.length > 0) {
                    if (!user.is_premium) {
                        await client.query('UPDATE users SET is_premium = true WHERE id = $1', [user.id]);
                    }
                    return {
                        status: 200,
                        alreadyActive: true,
                        body: {
                            success: true,
                            already_active: true,
                            is_premium: true,
                            premium_start_date: existingStart,
                            premium_expire_date: existingExpire || now,
                            vip_expire_date: existingExpire || now
                        }
                    };
                }
            }

            // 2. Prevent automatic sync/restore calls from stacking extra months onto an already-active subscription
            if (isSync && hasActiveFutureExpire) {
                if (!user.is_premium) {
                    await client.query('UPDATE users SET is_premium = true WHERE id = $1', [user.id]);
                }
                return {
                    status: 200,
                    alreadyActive: true,
                    body: {
                        success: true,
                        already_active: true,
                        is_premium: true,
                        premium_start_date: existingStart,
                        premium_expire_date: existingExpire,
                        vip_expire_date: existingExpire
                    }
                };
            }

            // 3. Prevent client + webhook double-stacking on the same purchase (even if transactionIds differ)
            if (hasActiveFutureExpire) {
                const recentVipPayment = await client.query(
                    `SELECT id FROM payments
                     WHERE user_id::text = $1::text
                       AND status = 'completed_vip'
                       AND created_at > NOW() - INTERVAL '120 seconds'
                     LIMIT 1`,
                    [String(user.id)]
                );
                if (recentVipPayment.rows.length > 0) {
                    if (!user.is_premium) {
                        await client.query('UPDATE users SET is_premium = true WHERE id = $1', [user.id]);
                    }
                    return {
                        status: 200,
                        alreadyActive: true,
                        body: {
                            success: true,
                            already_active: true,
                            is_premium: true,
                            premium_start_date: existingStart,
                            premium_expire_date: existingExpire,
                            vip_expire_date: existingExpire
                        }
                    };
                }
            }

            const startDate = hasActiveFutureExpire ? existingStart : now;
            const parsedClientExpire = clientExpireDate ? new Date(clientExpireDate) : null;
            const hasFullStoreExpire = Boolean(
                parsedClientExpire &&
                !isNaN(parsedClientExpire.getTime()) &&
                parsedClientExpire.getTime() - now.getTime() > 24 * 60 * 60 * 1000
            );

            let baseDate;
            if (hasFullStoreExpire) {
                // Production store expiration date is authoritative; never stack onto it
                baseDate = parsedClientExpire;
            } else {
                baseDate = hasActiveFutureExpire ? new Date(existingExpire) : new Date(now);
                baseDate.setMonth(baseDate.getMonth() + parsedMonths);
            }

            await client.query(
                `UPDATE users 
                 SET is_premium = true, 
                     premium_start_date = $1::timestamptz, 
                     premium_expire_date = $2::timestamptz,
                     vip_start_date = $1::timestamptz, 
                     vip_expire_date = $2::timestamp 
                 WHERE id = $3`,
                [startDate, baseDate, user.id]
            );

            let insertedPaymentId = null;
            let auditTxId = null;
            if (!isSync) {
                auditTxId = realTxId || `vip_client_${user.id}_${Date.now()}`;
                const parsedClientPrice = parseFloat(clientPrice);
                const resolvedAmount =
                    (Number.isFinite(parsedClientPrice) && parsedClientPrice > 12)
                        ? parsedClientPrice
                        : (VIP_PRICE_BY_PRODUCT[String(productId || '').trim()] || VIP_PRICE_BY_MONTHS[parsedMonths] || 449.99);
                insertedPaymentId = await insertPaymentIfAbsent(client, {
                    userId: user.id,
                    transactionId: auditTxId,
                    amount: resolvedAmount,
                    paymentMethod: 'revenuecat_client',
                    packageNameSnapshot: productId || `premium_${parsedMonths}_months`,
                    status: 'completed_vip',
                });
            }

            return {
                status: 200,
                alreadyActive: false,
                insertedPaymentId,
                auditTxId,
                body: {
                    success: true,
                    is_premium: true,
                    premium_start_date: startDate,
                    premium_expire_date: baseDate,
                    vip_expire_date: baseDate
                }
            };
        });

        if (outcome.status !== 200) {
            return res.status(outcome.status).json(outcome.body);
        }

        if (!outcome.alreadyActive) {
            logActivity(userId, 'premium_upgrade', `${parsedMonths} aylık premium ${isSync ? 'senkronize edildi' : 'satın aldı'}. (Tx: ${realTxId || transactionId || 'none'})`);
            const io = req.app.get('io');
            if (io && outcome.insertedPaymentId) {
                emitPaymentWithAttribution(io, {
                    user_id: userId,
                    amount: parsedMonths,
                    transaction_id: outcome.auditTxId,
                    status: 'completed_vip',
                    created_at: new Date().toISOString()
                }).catch(() => {});
                io.emit('admin_payment_update', { type: 'vip', user_id: userId });
            }
            if (outcome.insertedPaymentId) {
                recordLockedPhotoPurchaseConversion({ userId, paymentId: outcome.insertedPaymentId, amount: parsedMonths }).catch(() => {});
            }
        }

        res.json(outcome.body);
    } catch (err) {
        console.error('Premium Upgrade Error:', err.message);
        res.status(500).json({ error: 'Sunucu hatası: ' + err.message });
    }
});

module.exports = router;
