const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../db');
const { getVipLevel, VIP_THRESHOLDS } = require('../utils/vipUtils');
const {
    STARTER_PACK,
    isStarterProductId,
    claimStarterPackLock,
} = require('../utils/starterPackUtils');
const { withTransaction } = require('../utils/dbUtils');
const { creditCoinPurchaseAtomic, ensurePaymentSchema, insertPaymentIfAbsent } = require('../utils/revenuecatUtils');
const { emitPaymentWithAttribution } = require('../utils/paymentAttribution');
const { recordLockedPhotoPurchaseConversion } = require('../services/lockedPhotoPromoService');
const { onCoinPurchaseCompleted } = require('../services/firstBuyerPromiseService');

// Server-side product catalogs (fixed truth source)
const COIN_PRODUCT_MAPPING = {
    'coins_100': 100,
    'coins_100_v1': 100,
    'coins_200': 200,
    'coins_200_v1': 200,
    'coins_400': 400,
    'coins_400_v1': 400,
    'coins_700': 700,
    'coins_700_v1': 700,
    'coins_1200': 1200,
    'coins_1200_v1': 1200,
    'coins_2500': 2500,
    'coins_2500_v1': 2500,
    'coins_5000': 5000,
    'coins_5000_v1': 5000,
    'coins_10000_v1': 10000,
    'coins_20000_v1': 20000,
    'coins_40000_v1': 40000,
    'starter300': 300,
    'starter_pack': 300,
    '300_coins_starter': 300
};

const VIP_PRODUCT_MAPPING = {
    'premium_1_month': 1,
    'premium_3_months': 3,
    'premium_6_months': 6,
    'premium_12_months': 12,
    'premium_1_year': 12,
    'vip_1_month': 1,
    'vip_3_months': 3,
    'vip_6_months': 6
};

const SUBSCRIPTION_LIFECYCLE_EVENTS = new Set([
    'INITIAL_PURCHASE',
    'RENEWAL',
    'CANCELLATION',
    'EXPIRATION',
    'BILLING_ISSUE',
    'UNCANCELLATION',
    'PRODUCT_CHANGE',
    'SUBSCRIPTION_PAUSED',
]);

let subEventsTableEnsured = false;

async function ensureSubscriptionEventsTable(queryable) {
    if (subEventsTableEnsured) return;
    try {
        await queryable.query(`
            CREATE TABLE IF NOT EXISTS subscription_events (
                id SERIAL PRIMARY KEY,
                event_id VARCHAR(255) UNIQUE NOT NULL,
                user_id VARCHAR(128),
                app_user_id VARCHAR(255),
                event_type VARCHAR(64) NOT NULL,
                product_id VARCHAR(128),
                duration_months INTEGER,
                transaction_id VARCHAR(255),
                original_transaction_id VARCHAR(255),
                price NUMERIC(12, 2),
                currency VARCHAR(16),
                store VARCHAR(64),
                environment VARCHAR(32),
                cancel_reason VARCHAR(128),
                expiration_at TIMESTAMPTZ,
                raw_payload JSONB,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        await queryable.query(`CREATE INDEX IF NOT EXISTS idx_sub_events_user_created ON subscription_events (user_id, created_at DESC)`).catch(() => {});
        await queryable.query(`CREATE INDEX IF NOT EXISTS idx_sub_events_type_created ON subscription_events (event_type, created_at DESC)`).catch(() => {});
        subEventsTableEnsured = true;
    } catch (err) {
        console.warn('[WEBHOOK SUB TABLE ENSURE]', err.message);
    }
}

async function resolveRealUserIdFromEvent(queryable, rawUserId, event) {
    let target = rawUserId;
    if (!target || String(target).startsWith('$RCAnonymousID:')) {
        const candidates = [
            event?.original_app_user_id,
            ...(Array.isArray(event?.aliases) ? event.aliases : []),
        ].filter((id) => id && !String(id).startsWith('$RCAnonymousID:'));
        for (const candidate of candidates) {
            const check = await queryable.query('SELECT id FROM users WHERE id::text = $1::text LIMIT 1', [String(candidate)]).catch(() => ({ rows: [] }));
            if (check.rows.length > 0) {
                target = check.rows[0].id;
                break;
            }
        }
    }
    return target;
}

async function recordSubscriptionEvent(queryable, event, resolvedUserId = null) {
    if (!event || !event.id || !SUBSCRIPTION_LIFECYCLE_EVENTS.has(event.type)) return;
    const rawProductId = String(event.product_id || event.productId || '');
    const cleanProductId = rawProductId.split(':')[0].trim();
    const isSubProduct = VIP_PRODUCT_MAPPING.hasOwnProperty(cleanProductId) || VIP_PRODUCT_MAPPING.hasOwnProperty(rawProductId);
    if (!isSubProduct && (event.type === 'INITIAL_PURCHASE' || event.type === 'RENEWAL')) return;

    await ensureSubscriptionEventsTable(queryable);
    const effectiveUserId = await resolveRealUserIdFromEvent(queryable, resolvedUserId || event.app_user_id, event);

    const months = VIP_PRODUCT_MAPPING[cleanProductId] || VIP_PRODUCT_MAPPING[rawProductId] || null;
    const expMs = Number(event.expiration_at_ms);
    const expirationAt = Number.isFinite(expMs) && expMs > 0 ? new Date(expMs) : null;
    const parsedPrice = event.price != null ? Number(event.price) : (event.price_in_purchased_currency != null ? Number(event.price_in_purchased_currency) : null);

    try {
        await queryable.query(
            `INSERT INTO subscription_events
             (event_id, user_id, app_user_id, event_type, product_id, duration_months, transaction_id, original_transaction_id, price, currency, store, environment, cancel_reason, expiration_at, raw_payload)
             VALUES ($1, (SELECT id::text FROM users WHERE id::text = $2::text LIMIT 1), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT (event_id) DO NOTHING`,
            [
                String(event.id),
                effectiveUserId != null ? String(effectiveUserId) : String(event.app_user_id || ''),
                event.app_user_id ? String(event.app_user_id) : null,
                String(event.type),
                cleanProductId || null,
                months,
                event.transaction_id ? String(event.transaction_id) : null,
                event.original_transaction_id ? String(event.original_transaction_id) : null,
                Number.isFinite(parsedPrice) ? parsedPrice : null,
                event.currency ? String(event.currency) : null,
                event.store ? String(event.store) : null,
                event.environment ? String(event.environment) : null,
                event.cancel_reason ? String(event.cancel_reason) : null,
                expirationAt,
                JSON.stringify(event),
            ]
        );
    } catch (err) {
        if (err.code !== '42P01') {
            console.warn('[WEBHOOK SUB EVENT LOG]', err.message);
        }
    }
}

// Webhook endpoint for RevenueCat events
router.post('/revenuecat', async (req, res) => {
    const WEBHOOK_SECRET = process.env.REVENUECAT_WEBHOOK_SECRET;

    // 1. FAIL CLOSED: Secret must be configured and non-empty
    if (!WEBHOOK_SECRET || typeof WEBHOOK_SECRET !== 'string' || WEBHOOK_SECRET.trim() === '') {
        console.error('[WEBHOOK ERROR] REVENUECAT_WEBHOOK_SECRET is not set in environment. Rejecting request (fail closed).');
        return res.status(401).json({ error: 'Unauthorized: Webhook secret not configured on server' });
    }

    // 2. TIMING-SAFE AUTH HEADER VERIFICATION
    const authHeader = req.headers.authorization || '';
    const expectedHeader = `Bearer ${WEBHOOK_SECRET}`;

    const authBuffer = Buffer.from(authHeader, 'utf8');
    const expectedBuffer = Buffer.from(expectedHeader, 'utf8');

    if (authBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(authBuffer, expectedBuffer)) {
        console.warn('[WEBHOOK] Unauthorized revenuecat event - invalid secret header');
        return res.status(401).json({ error: 'Unauthorized: Invalid webhook secret' });
    }

    const { event } = req.body;
    if (!event || !event.id) {
        return res.status(400).json({ error: 'Missing event payload or event id' });
    }

    const eventId = String(event.id);
    const userId = event.app_user_id;
    const productId = event.product_id || event.productId;

    console.log(`[PAYMENT] Received event: ${event.type} (id: ${eventId}) for App User ID: ${userId}, Product: ${productId}`);

    // 3. IDEMPOTENCY CHECK: Check if event_id already processed
    try {
        const dupCheck = await db.query(
            'SELECT id FROM processed_webhook_events WHERE event_id = $1',
            [eventId]
        );
        if (dupCheck.rows.length > 0) {
            console.log(`[WEBHOOK DUPLICATE] Event ${eventId} already processed. Skipping duplicate execution.`);
            return res.json({ success: true, duplicate: true, message: 'Event already processed' });
        }
    } catch (checkErr) {
        // Self-healing: If table does not exist yet on database, create it automatically on the fly
        if (checkErr.message && (checkErr.message.includes('does not exist') || checkErr.code === '42P01')) {
            try {
                await db.query(`
                    CREATE TABLE IF NOT EXISTS processed_webhook_events (
                        id SERIAL PRIMARY KEY,
                        event_id VARCHAR(255) UNIQUE NOT NULL,
                        app_user_id VARCHAR(255),
                        event_type VARCHAR(100),
                        product_id VARCHAR(100),
                        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                    );
                    CREATE INDEX IF NOT EXISTS idx_processed_webhook_events_event_id ON processed_webhook_events(event_id);
                `);
                console.log('[WEBHOOK] Auto-created processed_webhook_events table on the fly');
            } catch (createErr) {
                console.error('[WEBHOOK ERROR] Auto-create table failed:', createErr.message);
                return res.status(500).json({ error: 'Database error during idempotency check' });
            }
        } else {
            console.error('[WEBHOOK ERROR] Idempotency check failed:', checkErr.message);
            return res.status(500).json({ error: 'Database error during idempotency check' });
        }
    }

    // 4. PROCESS EVENT TYPE
    try {
        const io = req.app.get('io');
        await ensurePaymentSchema(db);

        switch (event.type) {
            case 'INITIAL_PURCHASE':
            case 'RENEWAL':
            case 'NON_RENEWING_PURCHASE': {
                const processResult = await handleSuccessfulPayment(userId, event, io);
                if (!processResult.success) {
                    return res.status(processResult.statusCode || 400).json({ error: processResult.error });
                }
                if (processResult.pendingClaim) {
                    return res.json({ success: true, pendingClaim: true });
                }
                break;
            }
            case 'CANCELLATION':
            case 'EXPIRATION':
            case 'BILLING_ISSUE':
            case 'UNCANCELLATION':
            case 'PRODUCT_CHANGE':
            case 'SUBSCRIPTION_PAUSED':
                console.log(`[PAYMENT] User ${userId} subscription lifecycle event: ${event.type}`);
                await recordSubscriptionEvent(db, event, userId);
                await db.query(
                    'INSERT INTO processed_webhook_events (event_id, app_user_id, event_type, product_id, claimed) VALUES ($1, $2, $3, $4, TRUE) ON CONFLICT (event_id) DO NOTHING',
                    [eventId, userId || null, event.type || null, productId || null]
                );
                break;
            default:
                console.log(`[PAYMENT] Ignored unhandled event type: ${event.type}`);
                await db.query(
                    'INSERT INTO processed_webhook_events (event_id, app_user_id, event_type, product_id, claimed) VALUES ($1, $2, $3, $4, TRUE) ON CONFLICT (event_id) DO NOTHING',
                    [eventId, userId || null, event.type || null, productId || null]
                );
        }

        return res.json({ success: true });
    } catch (err) {
        console.error('[WEBHOOK ERROR]', err.message);
        return res.status(500).json({ error: 'Internal server error' });
    }
});

async function handleSuccessfulPayment(userId, event, io) {
    const rawProductId = event.product_id || event.productId || '';
    const cleanProductId = rawProductId.toString().split(':')[0].trim();
    const transactionId = String(event.transaction_id || event.id || `rc_${Date.now()}`);
    const originalTransactionId = event.original_transaction_id ? String(event.original_transaction_id) : null;
    const eventId = String(event.id);

    // 1. Resolve Target User ID (support anonymous alias merging)
    let targetUserId = userId;
    if (!targetUserId || String(targetUserId).startsWith('$RCAnonymousID:')) {
        const candidateIds = [
            event.original_app_user_id,
            ...(Array.isArray(event.aliases) ? event.aliases : [])
        ].filter(id => id && !String(id).startsWith('$RCAnonymousID:'));

        for (const candidate of candidateIds) {
            const checkUser = await db.query('SELECT id FROM users WHERE id::text = $1::text', [candidate]);
            if (checkUser.rows.length > 0) {
                targetUserId = checkUser.rows[0].id;
                console.log(`[WEBHOOK] Resolved anonymous ID ${userId} to real user ID: ${targetUserId}`);
                break;
            }
        }
    }

    // 2. Identify Product Category (Coins vs VIP/Premium)
    const isStarterProduct = isStarterProductId(rawProductId) || isStarterProductId(cleanProductId);
    let isCoinProduct = isStarterProduct || COIN_PRODUCT_MAPPING.hasOwnProperty(cleanProductId) || COIN_PRODUCT_MAPPING.hasOwnProperty(rawProductId);
    let coinAmount = isStarterProduct
        ? STARTER_PACK.coins
        : (COIN_PRODUCT_MAPPING[cleanProductId] || COIN_PRODUCT_MAPPING[rawProductId] || 0);
    let packageId = null;
    let price = isStarterProduct ? STARTER_PACK.discounted_price : 0;

    try {
        const cleanLower = cleanProductId.toLowerCase();
        let dbPkg = await db.query(
            `SELECT * FROM coin_packages 
             WHERE LOWER(revenuecat_id) = $1 OR LOWER(revenuecat_id) = $2 OR LOWER(revenuecat_id) = $3
             LIMIT 1`,
            [cleanLower, cleanLower + '_v1', cleanLower.replace(/_v1$/, '')]
        );
        if (dbPkg.rows.length === 0 && !isStarterProduct && coinAmount > 0) {
            dbPkg = await db.query(
                `SELECT * FROM coin_packages WHERE coins = $1 ORDER BY is_active DESC, id ASC LIMIT 1`,
                [coinAmount]
            );
        }
        if (dbPkg.rows.length > 0) {
            isCoinProduct = true;
            if (!isStarterProduct) {
                coinAmount = parseInt(dbPkg.rows[0].coins, 10);
            }
            packageId = dbPkg.rows[0].id;
            price = parseFloat(dbPkg.rows[0].price);
        }
        if ((!price || price <= 0) && String(event.currency || '').toUpperCase() === 'TRY') {
            const rcPrice = parseFloat(event.price_in_purchased_currency ?? event.price);
            if (Number.isFinite(rcPrice) && rcPrice > 0) {
                price = rcPrice;
            }
        }
    } catch (e) {
        console.warn('[WEBHOOK] coin_packages DB check fallback:', e.message);
    }

    // Fallback: If user ID is anonymous, save as pending so immediate balance check can auto-claim
    if (!targetUserId || String(targetUserId).startsWith('$RCAnonymousID:')) {
        if (isCoinProduct && coinAmount > 0) {
            try {
                await db.query(
                    `INSERT INTO processed_webhook_events 
                     (event_id, app_user_id, event_type, product_id, coins, transaction_id, price, claimed, created_at) 
                     VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, NOW()) 
                     ON CONFLICT (event_id) DO UPDATE SET claimed = FALSE, coins = $5, transaction_id = $6, price = $7`,
                    [event.id || `anon_${Date.now()}`, userId || null, event.type || 'PURCHASE', cleanProductId, coinAmount, transactionId, price || 0]
                );
                console.log(`[WEBHOOK PENDING] Stored anonymous purchase of ${coinAmount} coins (tx: ${transactionId}) for auto-claim`);
                return { success: true, pendingClaim: true };
            } catch (pErr) {
                console.error('[WEBHOOK PENDING ERROR]', pErr.message);
            }
        }
        return { success: false, statusCode: 400, error: 'Missing or unresolvable app_user_id' };
    }

    // A) Process Coin Products inside a dedicated transaction client (user row locked FOR UPDATE)
    if (isCoinProduct && coinAmount > 0) {
        try {
            const txResult = await withTransaction(db, async (client) => {
                // Atomically claim event_id so concurrent retries for the same event cannot double-execute
                const eventClaim = await client.query(
                    `INSERT INTO processed_webhook_events (event_id, app_user_id, event_type, product_id, claimed)
                     VALUES ($1, $2, $3, $4, TRUE)
                     ON CONFLICT (event_id) DO NOTHING
                     RETURNING id`,
                    [eventId, String(targetUserId), event.type || null, cleanProductId || null]
                );
                if (eventClaim.rows.length === 0) {
                    return { duplicateEvent: true };
                }

                const result = await creditCoinPurchaseAtomic(client, {
                    userId: targetUserId,
                    coinsToAdd: coinAmount,
                    price,
                    packageId,
                    packageName: cleanProductId,
                    primaryTxId: transactionId,
                    alternateTxIds: [originalTransactionId].filter(Boolean),
                    paymentMethod: 'revenuecat',
                    txDescription: `RevenueCat webhook: ${cleanProductId}`,
                    allowPairSourceMethods: ['google_play', 'in_app', 'starter_pack', 'revenuecat_verified'],
                    pairFromClientToCanonical: true,
                    beforeCreditHook: isStarterProduct
                        ? (txClient, resolvedId) => claimStarterPackLock(txClient, String(resolvedId), coinAmount)
                        : null,
                });
                return result;
            });

            if (txResult.duplicateEvent) {
                console.log(`[WEBHOOK DUPLICATE] Event ${eventId} already claimed atomically.`);
                return { success: true, duplicate: true };
            }
            if (txResult.userNotFound) {
                return { success: false, statusCode: 404, error: 'User not found' };
            }
            if (txResult.alreadyProcessed) {
                console.log(`[WEBHOOK SKIP] Transaction ${transactionId} already credited/paired for user ${txResult.resolvedUserId}`);
                return { success: true, alreadyClaimed: true };
            }

            console.log(`[WEBHOOK SUCCESS] Added ${coinAmount} coins to user ${txResult.resolvedUserId} for tx ${transactionId}`);
            recordLockedPhotoPurchaseConversion({ userId: txResult.resolvedUserId, paymentId: transactionId, amount: price || coinAmount }).catch(() => {});
            onCoinPurchaseCompleted({ userId: txResult.resolvedUserId, paymentId: transactionId, amount: price || coinAmount }).catch(() => {});

            if (io) {
                io.to(`user_${txResult.resolvedUserId}`).emit('balance_update', {
                    balance: txResult.balance,
                    newBalance: txResult.balance,
                    hearts: txResult.balance,
                    vip_level: txResult.vipLevel,
                    vip_xp: txResult.vipXp
                });
                emitPaymentWithAttribution(io, {
                    user_id: txResult.resolvedUserId,
                    amount: price || coinAmount,
                    package_id: packageId,
                    transaction_id: transactionId,
                    status: 'completed',
                    created_at: new Date().toISOString()
                }).catch(() => {});
                io.emit('admin_payment_update', { type: 'coins', user_id: txResult.resolvedUserId });
            }
            return { success: true };
        } catch (err) {
            console.error('[WEBHOOK PAYMENT ERROR]', err.message);
            return { success: false, statusCode: 500, error: err.message };
        }
    }

    // B) Check VIP Subscription Products
    const isVipProduct = VIP_PRODUCT_MAPPING.hasOwnProperty(cleanProductId) || VIP_PRODUCT_MAPPING.hasOwnProperty(rawProductId);
    if (isVipProduct) {
        const months = VIP_PRODUCT_MAPPING[cleanProductId] || VIP_PRODUCT_MAPPING[rawProductId] || 1;
        try {
            const vipResult = await withTransaction(db, async (client) => {
                const eventClaim = await client.query(
                    `INSERT INTO processed_webhook_events (event_id, app_user_id, event_type, product_id, claimed)
                     VALUES ($1, $2, $3, $4, TRUE)
                     ON CONFLICT (event_id) DO NOTHING
                     RETURNING id`,
                    [eventId, String(targetUserId), event.type || null, cleanProductId || null]
                );
                if (eventClaim.rows.length === 0) {
                    return { duplicateEvent: true };
                }

                const existingTx = await client.query(
                    'SELECT id FROM payments WHERE transaction_id = $1',
                    [transactionId]
                );
                if (existingTx.rows.length > 0) {
                    return { duplicateEvent: true };
                }

                const userRes = await client.query(
                    'SELECT id, premium_expire_date, vip_expire_date, premium_start_date, vip_start_date, is_vip, vip_level FROM users WHERE id::text = $1::text FOR UPDATE',
                    [String(targetUserId)]
                );
                if (userRes.rows.length === 0) {
                    return { userNotFound: true };
                }

                const user = userRes.rows[0];
                const resolvedUserId = user.id;
                const now = new Date();
                const existingExpire = user.premium_expire_date || user.vip_expire_date;
                const hasActiveFutureExpire = Boolean(existingExpire && new Date(existingExpire) > now);
                const startDate = hasActiveFutureExpire
                    ? (user.premium_start_date || user.vip_start_date || now)
                    : now;

                const isSandbox = String(event.environment || '').toUpperCase() === 'SANDBOX';
                const msExpire = Number(event.expiration_at_ms);
                const hasStoreExpire = Number.isFinite(msExpire) && msExpire > now.getTime();

                let baseDate;
                let skipExtend = false;

                if (!isSandbox && hasStoreExpire) {
                    // Production RevenueCat expiration_at_ms is authoritative — never stack onto it
                    baseDate = new Date(msExpire);
                } else if (event.type === 'RENEWAL' && hasActiveFutureExpire) {
                    // Sandbox subscriptions renew every few minutes; keep the active test window instead of stacking months
                    baseDate = new Date(existingExpire);
                    skipExtend = true;
                } else if (hasActiveFutureExpire) {
                    // Check if the client (/api/vip/upgrade-direct) already credited this purchase in the last 120s
                    const recentVipPayment = await client.query(
                        `SELECT id FROM payments
                         WHERE user_id::text = $1::text
                           AND status = 'completed_vip'
                           AND created_at > NOW() - INTERVAL '120 seconds'
                         LIMIT 1`,
                        [String(resolvedUserId)]
                    );
                    if (recentVipPayment.rows.length > 0) {
                        baseDate = new Date(existingExpire);
                        skipExtend = true;
                    } else {
                        baseDate = new Date(existingExpire);
                        baseDate.setMonth(baseDate.getMonth() + months);
                    }
                } else {
                    baseDate = new Date(now);
                    baseDate.setMonth(baseDate.getMonth() + months);
                }

                if (!skipExtend) {
                    await client.query(
                        `UPDATE users 
                         SET is_premium = true, 
                             premium_start_date = $1::timestamptz, 
                             premium_expire_date = $2::timestamptz, 
                             vip_start_date = $1::timestamptz, 
                             vip_expire_date = $2::timestamp 
                         WHERE id = $3`,
                        [startDate, baseDate, resolvedUserId]
                    );
                }

                const vipPriceFallback = { 'premium_1_month': 449.99, 'premium_3_months': 969.99, 'premium_6_months': 1499.99 }[cleanProductId]
                    || { 1: 449.99, 3: 969.99, 6: 1499.99 }[months]
                    || months;
                const resolvedVipAmount = (price && price > 12) ? price : vipPriceFallback;

                await insertPaymentIfAbsent(client, {
                    userId: resolvedUserId,
                    transactionId,
                    amount: resolvedVipAmount,
                    paymentMethod: 'revenuecat',
                    packageNameSnapshot: cleanProductId,
                    status: 'completed_vip',
                });
                if (resolvedVipAmount > 12) {
                    await client.query(
                        `UPDATE payments SET amount = $1
                         WHERE transaction_id = $2 AND status = 'completed_vip' AND amount <= 12`,
                        [resolvedVipAmount, transactionId]
                    ).catch(() => {});
                }

                await recordSubscriptionEvent(client, event, resolvedUserId);

                return {
                    duplicateEvent: false,
                    skipExtend,
                    resolvedUserId,
                    vipLevel: Math.max(user.vip_level || 0, 1),
                    baseDate,
                };
            });

            if (vipResult.duplicateEvent) {
                return { success: true, duplicate: true };
            }
            if (vipResult.userNotFound) {
                return { success: false, statusCode: 404, error: 'User not found' };
            }
            if (vipResult.skipExtend) {
                console.log(`[WEBHOOK VIP SKIP] Skipped stacking ${months}m for user ${vipResult.resolvedUserId} (${event.type}, env=${event.environment || 'unknown'}), expire stays ${vipResult.baseDate.toISOString()}`);
                return { success: true };
            }

            console.log(`[WEBHOOK VIP SUCCESS] Activated ${months} months VIP for user ${vipResult.resolvedUserId} until ${vipResult.baseDate.toISOString()}`);
            recordLockedPhotoPurchaseConversion({ userId: vipResult.resolvedUserId, paymentId: transactionId, amount: price || months }).catch(() => {});

            if (io) {
                io.to(`user_${vipResult.resolvedUserId}`).emit('vip_level_up', {
                    is_vip: true,
                    is_premium: true,
                    vip_level: vipResult.vipLevel,
                    premium_expire_date: vipResult.baseDate,
                    vip_expire_date: vipResult.baseDate
                });
                emitPaymentWithAttribution(io, {
                    user_id: vipResult.resolvedUserId,
                    amount: price || months,
                    transaction_id: transactionId,
                    status: 'completed_vip',
                    created_at: new Date().toISOString()
                }).catch(() => {});
                io.emit('admin_payment_update', { type: 'vip', user_id: vipResult.resolvedUserId });
            }
            return { success: true };
        } catch (vipErr) {
            console.error('[WEBHOOK VIP ERROR]', vipErr.message);
            return { success: false, statusCode: 500, error: vipErr.message };
        }
    }

    // C) UNKNOWN PRODUCT ID: REJECT
    console.warn(`[WEBHOOK REJECTED] Unknown product_id: ${rawProductId}`);
    return { success: false, statusCode: 400, error: `Bilinmeyen veya desteklenmeyen product_id: ${rawProductId}` };
}

module.exports = router;
