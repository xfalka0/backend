const Sentry = require("@sentry/node");
const logger = require('./utils/logger');

// Initialize Sentry before any other imports
if (process.env.SENTRY_DSN) {
    Sentry.init({
        dsn: process.env.SENTRY_DSN,
        environment: process.env.NODE_ENV || 'production',
        tracesSampleRate: 0.1,
    });
    logger.info("⚡ [SENTRY] Error tracking successfully initialized.");
} else {
    logger.warn("⚠️ [SENTRY] SENTRY_DSN is missing in environment variables. Error tracking is disabled.");
}

// Global Process Crash Protection (Prevents Exit Code 1 restarts on cloud servers)
process.on('unhandledRejection', (reason, promise) => {
    logger.error(`⚠️ [UNHANDLED REJECTION] reason: ${reason?.stack || reason}`);
    if (process.env.SENTRY_DSN) {
        Sentry.captureException(reason);
    }
});

process.on('uncaughtException', (err) => {
    logger.error(`💥 [UNCAUGHT EXCEPTION] ${err?.stack || err}`);
    if (process.env.SENTRY_DSN) {
        Sentry.captureException(err);
    }
});

const express = require('express');
const nodemailer = require('nodemailer');
const axios = require('axios');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const db = require('./db');
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const bcrypt = require('bcrypt');
const { authenticateToken, authorizeRole, SECRET_KEY } = require('./middleware/auth');
const { getVipLevel, getVipProgress } = require('./utils/vipUtils');
const { withTransaction } = require('./utils/dbUtils');
const { isSyntheticTransactionId, isCanonicalStoreTxId, ensurePaymentSchema, verifyRevenueCatPurchase, creditCoinPurchaseAtomic, autoClaimPendingWebhookPurchase } = require('./utils/revenuecatUtils');
const { saveOptionalRegistrationMeta, touchUserSession } = require('./utils/registrationMeta');
const { recordOperatorCommission } = require('./utils/commissionUtils');
const { isPanelActive, getOnlineSocketUserIds, isProfileOnline, getRotatedOnlineOperatorIds, registerSocketConnection } = require('./utils/presenceManager');
const { AGENCY_SYSTEM_ENABLED } = require('./utils/featureFlags');
const jwt = require('jsonwebtoken');
const socialRoutes = require('./routes/socialRoutes');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const roomsRoutes = require('./routes/rooms');
const favoritesRoutes = require('./routes/favorites');
const viewsRoutes = require('./routes/views');
const boostsRoutes = require('./routes/boosts');
const webhooksRoutes = require('./routes/webhooks');
const adminOperatorsRoutes = require('./routes/adminOperators');
const agencyRoutes = require('./routes/agency');
const starterPackRoutes = require('./routes/starterPackRoutes');
const familyRoutes = require('./routes/family');
const nobilityRoutes = require('./routes/nobilityRoutes');
const storeRoutes = require('./routes/store');
const chatRoutes = require('./routes/chatRoutes');
const messageRoutes = require('./routes/messageRoutes');
const vipRoutes = require('./routes/vip');
const adminCrmRoutes = require('./routes/adminCrm');
const { adminInsightsRouter, cronInsightsRouter } = require('./routes/adminInsights');
const { startDailySummaryScheduler } = require('./services/dailySummaryEmailService');
const { sanitizeUser, logActivity, logFreeMessagesExhausted, NON_FEMALE_USER_SQL } = require('./utils/helpers');
const { sendPushNotification, PUSH_TOKEN_VALID_SQL, isUninstalledPushResult } = require('./utils/notificationUtils');
const { checkProfileText, checkPhotoSecurity } = require('./utils/moderationFilter');
const { resolveTab, VALID_TABS } = require('./constants/tabs');
const { isStarterProductId, claimStarterPackLock } = require('./utils/starterPackUtils');
const { isUserPremiumActive } = require('./utils/vipUtils');
const { validateAge } = require('./utils/validation');
const { handleRoomsSockets } = require('./socket/roomsSocket');
const { handlePartyRoomSockets, startStaleSeatSweeper } = require('./socket/partyRoomSocket');
const { startUserAutoEngagement, stopUserAutoEngagement, onUserCompletedOnboarding, runOfflineHookNotifications, getActiveCustomerIds } = require('./utils/autoMessageSystem');
const { processAiAutoReply, startAiHookSweeper } = require('./services/aiChatService');
const { scheduleEveningActiveLockedPhoto, startLockedPhotoPromoSweeper } = require('./services/lockedPhotoPromoService');
const { startFirstBuyerPromiseSweeper, onCoinPurchaseCompleted, onUserBalanceDepleted } = require('./services/firstBuyerPromiseService');
const { startPendingChatReminderSweeper } = require('./services/pendingChatReminderService');
const { startRetentionNotificationSweeper } = require('./services/retentionNotificationService');
const { startStaffDailyBonusSweeper } = require('./services/staffLedgerService');
const { startCoinIdleSweeper, onUserReconnectedOrLogin } = require('./services/coinIdleReengagementService');
const { startCoinDepletedPhotoSweeper } = require('./services/coinDepletedPhotoService');
const adminLockedPhotosRoutes = require('./routes/adminLockedPhotos');
const adminFirstBuyerPromiseRoutes = require('./routes/adminFirstBuyerPromise');
const adminCoinIdleRoutes = require('./routes/adminCoinIdle');
const adminAutoEngagementRoutes = require('./routes/adminAutoEngagement');
const adminCoinDepletedPhotoRoutes = require('./routes/adminCoinDepletedPhoto');
const dailyStreakRoutes = require('./routes/dailyStreakRoutes');
const destinyMatchRoutes = require('./routes/destinyMatchRoutes');
const profileCompletionRoutes = require('./routes/profileCompletionRoutes');
const { getDashboardOverviewStats, getDashboardRangeStats, getDailyReportHistory } = require('./services/adminStatsService');
const {
    deleteCloudinaryUrlIfUnused,
    cleanupExpiredMediaAndRejectedPhotos,
    runCloudinaryOrphanCleanup,
    startCloudinaryCleanupScheduler,
} = require('./services/cloudinaryCleanupService');
const {
    isR2Configured,
    getR2PublicOrigin,
    isR2Url,
    uploadFileToR2,
} = require('./services/r2StorageService');

async function uploadMediaWithCloudFallback({
    file,
    folder = 'dating_app_media',
    req = null,
    forceCloudinaryResourceType = null,
    useLegacyCloudinaryOpts = false,
    isPrivate = false,
}) {
    const filePath = file.path;
    const ext = path.extname(file.originalname || file.filename || '').toLowerCase();
    const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic'].includes(ext) || Boolean(file.mimetype?.startsWith('image/'));
    const isAudioOrVideo = ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.3gp'].includes(ext)
        || Boolean(file.mimetype?.startsWith('audio/'))
        || Boolean(file.mimetype?.startsWith('video/'));

    // 1. Primary: Cloudflare R2 (zero egress, sharp optimization built in)
    if (isR2Configured()) {
        try {
            const r2Res = await uploadFileToR2({
                filePath,
                originalName: file.originalname || file.filename,
                mimeType: file.mimetype || '',
                folder,
                optimizeImages: isImage,
                isPrivate,
            });
            if (fs.existsSync(filePath)) {
                try { fs.unlinkSync(filePath); } catch (_) {}
            }
            console.log(`[UPLOAD] R2${r2Res.isPrivate ? ' (Private)' : ''} Success:`, r2Res.storedRef || r2Res.url);
            return {
                url: r2Res.url,
                storedRef: r2Res.storedRef || r2Res.url,
                isPrivate: Boolean(r2Res.isPrivate),
                relativePath: '',
                provider: r2Res.isPrivate ? 'r2-private' : 'r2',
            };
        } catch (r2Err) {
            console.error('[UPLOAD] R2 FAILED:', r2Err.message);
        }
    }

    // 2. Fallback: Cloudinary (when configured)
    const cloudConfig = cloudinary.config();
    if (cloudConfig.cloud_name && cloudConfig.api_key && cloudConfig.api_secret) {
        try {
            const uploadOptions = useLegacyCloudinaryOpts
                ? {
                    folder,
                    use_filename: true,
                    unique_filename: false,
                    resource_type: forceCloudinaryResourceType || 'auto',
                }
                : {
                    folder,
                    resource_type: forceCloudinaryResourceType || (isAudioOrVideo ? 'video' : 'auto'),
                    timeout: 120000,
                };

            if (isImage) {
                uploadOptions.transformation = [
                    { width: 1280, height: 1280, crop: 'limit', quality: 'auto:good' }
                ];
            }

            const cloudResult = (file.size > 15 * 1024 * 1024)
                ? await new Promise((resolve, reject) => {
                    cloudinary.uploader.upload_large(
                        filePath,
                        { ...uploadOptions, chunk_size: 6000000 },
                        (err, result) => (err ? reject(err) : resolve(result))
                    );
                })
                : await cloudinary.uploader.upload(filePath, uploadOptions);

            if (fs.existsSync(filePath)) {
                try { fs.unlinkSync(filePath); } catch (_) {}
            }
            console.log('[UPLOAD] Cloudinary Success:', cloudResult.secure_url);
            return { url: cloudResult.secure_url, relativePath: '', provider: 'cloudinary' };
        } catch (cloudErr) {
            console.error('[UPLOAD] Cloudinary FAILED:', cloudErr.message, '| http_code:', cloudErr.http_code);
        }
    }

    // 3. Final fallback: local /uploads directory
    const targetDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }
    const targetPath = path.join(targetDir, file.filename);
    if (fs.existsSync(filePath) && filePath !== targetPath) {
        fs.copyFileSync(filePath, targetPath);
        try { fs.unlinkSync(filePath); } catch (_) {}
    }
    const relativePath = `/uploads/${file.filename}`;
    if (req) {
        const forwardedProto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
        const host = req.get('host');
        return { url: `${forwardedProto}://${host}${relativePath}`, relativePath, provider: 'local' };
    }
    return { url: relativePath, relativePath, provider: 'local' };
}
const {
    ensureMessageAttributionColumns,
    PAYMENT_ATTRIBUTION_SELECT,
    PAYMENT_ATTRIBUTION_LATERAL_SQL,
    emitPaymentWithAttribution
} = require('./utils/paymentAttribution');
const {
    checkAndResolveBanStatus,
    enforceUserBanRealtime
} = require('./utils/banEnforcement');

const app = express();
const multer = require('multer');
const path = require('path');
const os = require('os');
const fs = require('fs');
const sharp = require('sharp');

app.get('/fiva-dev-client.apk', (req, res) => {
    const apkPath = path.join(__dirname, 'fiva-dev-client.apk');
    if (fs.existsSync(apkPath)) {
        res.download(apkPath, 'fiva-dev-client.apk');
    } else {
        res.status(404).send('APK File not found');
    }
});

app.get('/fiva-release.apk', (req, res) => {
    const apkPath = path.join(__dirname, 'fiva-release.apk');
    if (fs.existsSync(apkPath)) {
        res.download(apkPath, 'fiva-release.apk');
    } else {
        res.status(404).send('APK File not found');
    }
});
const cloudinary = require('cloudinary').v2;

// Trust proxy for Render/HTTPS
app.enable('trust proxy');

// Cloudinary Configuration Check
if (!process.env.CLOUDINARY_CLOUD_NAME) {
    console.warn('⚠️ [WARNING] CLOUDINARY_CLOUD_NAME is not set in environment variables.');
}

// Cloudinary Configuration
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

// --- DATABASE AUTO-MIGRATION & INITIALIZATION ---
const initializeDatabase = async () => {
    try {
        console.log('[DB] VERIFYING SCHEMA AND INITIALIZING...');

        // 1. Coin Packages Table
        await db.query(`
            CREATE TABLE IF NOT EXISTS coin_packages (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                description TEXT,
                price DECIMAL(10, 2) NOT NULL,
                coins INTEGER NOT NULL,
                icon_url VARCHAR(255),
                revenuecat_id VARCHAR(255),
                is_active BOOLEAN DEFAULT TRUE,
                is_popular BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // 2. Payments Table
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS payments (
                    id SERIAL PRIMARY KEY,
                    user_id TEXT,
                    package_id INTEGER REFERENCES coin_packages(id),
                    transaction_id VARCHAR(255) UNIQUE,
                    amount DECIMAL(10, 2) NOT NULL,
                    status VARCHAR(50) DEFAULT 'completed',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('[DB] payments table verified');
        } catch (e) { console.error('[DB] Error payments:', e.message); }


        // 3. Transactions Table
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS transactions (
                    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
                    user_id TEXT,
                    amount INTEGER NOT NULL,
                    type VARCHAR(50) NOT NULL,
                    description TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('[DB] transactions table verified');
        } catch (e) { console.error('[DB] Error transactions:', e.message); }

        // 4. Commission Logs Table - FORCE CREATE IMMEDIATELY
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS commission_logs (
                    id SERIAL PRIMARY KEY,
                    operator_id TEXT,
                    chat_id TEXT,
                    amount DECIMAL(10, 2) NOT NULL,
                    type VARCHAR(50) NOT NULL,
                    agency_id TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('[DB] commission_logs table verified');
        } catch (tableErr) {
            console.error('[DB] Error creating commission_logs table:', tableErr.message);
        }

        // 5. Agencies Table
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS agencies (
                    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
                    owner_id TEXT,
                    name VARCHAR(255) NOT NULL,
                    commission_rate DECIMAL(5, 2) DEFAULT 0.40,
                    pending_balance DECIMAL(12, 2) DEFAULT 0,
                    lifetime_earnings DECIMAL(12, 2) DEFAULT 0,
                    status VARCHAR(50) DEFAULT 'active',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('[DB] agencies table verified');
        } catch (tableErr) {
            console.error('[DB] Error creating agencies table:', tableErr.message);
        }

        // Migration for existing table if types were wrong
        try {
            await db.query('ALTER TABLE commission_logs ALTER COLUMN operator_id TYPE TEXT');
            await db.query('ALTER TABLE commission_logs ALTER COLUMN chat_id TYPE TEXT');
            await db.query('ALTER TABLE commission_logs ADD COLUMN IF NOT EXISTS agency_id TEXT');
        } catch (e) { /* ignore if column doesn't exist yet */ }

        try {
            await db.query('ALTER TABLE users ALTER COLUMN balance TYPE INTEGER USING balance::integer');
        } catch (e) { 
            console.error('[DB] Migration Error (users balance):', e.message);
        }
        const getColumns = async (table) => {
            const res = await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = $1", [table]);
            return res.rows.map(c => c.column_name);
        };

        // --- Coin Packages Migrations ---
        const pkgCols = await getColumns('coin_packages');
        if (!pkgCols.includes('revenuecat_id')) await db.query('ALTER TABLE coin_packages ADD COLUMN revenuecat_id VARCHAR(255)');
        if (!pkgCols.includes('is_popular')) await db.query('ALTER TABLE coin_packages ADD COLUMN is_popular BOOLEAN DEFAULT FALSE');
        if (!pkgCols.includes('description')) await db.query('ALTER TABLE coin_packages ADD COLUMN description TEXT');

        // --- Transactions Migrations ---
        const txnCols = await getColumns('transactions');
        if (!txnCols.includes('type')) {
            console.log('[DB] Adding missing column: type to transactions');
            await db.query('ALTER TABLE transactions ADD COLUMN type VARCHAR(50) NOT NULL DEFAULT \'unknown\'');
            await db.query('ALTER TABLE transactions ALTER COLUMN type DROP DEFAULT');
        }
        if (!txnCols.includes('description')) await db.query('ALTER TABLE transactions ADD COLUMN description TEXT');
        if (!txnCols.includes('user_id')) await db.query('ALTER TABLE transactions ADD COLUMN user_id UUID REFERENCES users(id)');
        if (!txnCols.includes('amount')) await db.query('ALTER TABLE transactions ADD COLUMN amount INTEGER DEFAULT 0');
        if (!txnCols.includes('created_at')) await db.query('ALTER TABLE transactions ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP');

        // --- Payments Migrations ---
        const payCols = await getColumns('payments');
        if (!payCols.includes('user_id')) await db.query('ALTER TABLE payments ADD COLUMN user_id UUID REFERENCES users(id)');
        if (!payCols.includes('package_id')) await db.query('ALTER TABLE payments ADD COLUMN package_id INTEGER REFERENCES coin_packages(id)');
        if (!payCols.includes('transaction_id')) await db.query('ALTER TABLE payments ADD COLUMN transaction_id VARCHAR(255) UNIQUE');
        if (!payCols.includes('amount')) await db.query('ALTER TABLE payments ADD COLUMN amount DECIMAL(10, 2) NOT NULL DEFAULT 0');
        if (!payCols.includes('status')) await db.query('ALTER TABLE payments ADD COLUMN status VARCHAR(50) DEFAULT \'completed\'');
        if (!payCols.includes('created_at')) await db.query('ALTER TABLE payments ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP');

        // Seed packages if none exist
        const result = await db.query('SELECT COUNT(*) FROM coin_packages');
        if (parseInt(result.rows[0].count) === 0) {
            console.log('[DB] Seeding default coin packages...');
            const packages = [
                { name: 'Başlangıç Paketi', price: 39.99, coins: 100, rc_id: 'coins_100' },
                { name: 'Gümüş Paket', price: 69.99, coins: 200, rc_id: 'coins_200' },
                { name: 'Altın Paket', price: 129.99, coins: 400, rc_id: 'coins_400' },
                { name: 'VIP Paket', price: 249.99, coins: 700, rc_id: 'coins_700' },
                { name: 'Platin Paket', price: 449.99, coins: 1200, rc_id: 'coins_1200' },
                { name: 'Efsane Paket', price: 949.99, coins: 2500, rc_id: 'coins_2500' },
                { name: 'Ultimate Paket', price: 1749.99, coins: 5000, rc_id: 'coins_5000' }
            ];

            for (const pkg of packages) {
                await db.query(
                    'INSERT INTO coin_packages (name, price, coins, revenuecat_id) VALUES ($1, $2, $3, $4)',
                    [pkg.name, pkg.price, pkg.coins, pkg.rc_id]
                );
            }
            console.log('[DB] Default coin packages seeded.');
        }

        // --- Store Items Table ---
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS store_items (
                    id SERIAL PRIMARY KEY,
                    key VARCHAR(100) UNIQUE NOT NULL,
                    name VARCHAR(255) NOT NULL,
                    description TEXT,
                    category VARCHAR(50) NOT NULL,
                    rarity VARCHAR(50) NOT NULL,
                    price INTEGER NOT NULL,
                    currency VARCHAR(50) DEFAULT 'gold',
                    duration_days INTEGER,
                    thumbnail_url VARCHAR(255),
                    asset_url VARCHAR(255),
                    preview_url VARCHAR(255),
                    animation_type VARCHAR(50) DEFAULT 'static',
                    metadata JSONB DEFAULT '{}'::jsonb,
                    is_active BOOLEAN DEFAULT TRUE,
                    sort_order INTEGER DEFAULT 0,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('[DB] store_items table verified');
        } catch (tableErr) {
            console.error('[DB] Error creating store_items table:', tableErr.message);
        }

        // --- User Inventory Table ---
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS user_inventory (
                    id SERIAL PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    item_id INTEGER REFERENCES store_items(id) ON DELETE CASCADE,
                    category VARCHAR(50) NOT NULL,
                    purchased_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    expires_at TIMESTAMP,
                    is_equipped BOOLEAN DEFAULT FALSE,
                    source VARCHAR(50) DEFAULT 'purchase',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('[DB] user_inventory table verified');
        } catch (tableErr) {
            console.error('[DB] Error creating user_inventory table:', tableErr.message);
        }

        // --- Store Purchase Logs Table ---
        try {
            await db.query(`
                CREATE TABLE IF NOT EXISTS store_purchase_logs (
                    id SERIAL PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    item_id INTEGER REFERENCES store_items(id) ON DELETE CASCADE,
                    price INTEGER NOT NULL,
                    currency VARCHAR(50) NOT NULL,
                    duration_days INTEGER,
                    purchased_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    balance_before INTEGER NOT NULL,
                    balance_after INTEGER NOT NULL,
                    transaction_id VARCHAR(255) UNIQUE NOT NULL
                )
            `);
            console.log('[DB] store_purchase_logs table verified');
        } catch (tableErr) {
            console.error('[DB] Error creating store_purchase_logs table:', tableErr.message);
        }

        // Seed default store items if empty
        try {
            const storeCount = await db.query('SELECT COUNT(*) FROM store_items');
            if (parseInt(storeCount.rows[0].count, 10) === 0) {
                console.log('[DB] Seeding default store items...');
                const defaultItems = [
                    // Çerçeveler (avatar_frame)
                    {
                        key: 'kristal_vip_frame',
                        name: 'Kristal VIP Çerçeve',
                        description: 'Profil fotoğrafınız için kristal işlemeli VIP çerçeve.',
                        category: 'avatar_frame',
                        rarity: 'epic',
                        price: 9999,
                        duration_days: 30,
                        thumbnail_url: 'vip1cerceve',
                        animation_type: 'static'
                    },
                    {
                        key: 'aurora_frame',
                        name: 'Aurora Çerçeve',
                        description: 'Kuzey ışıklarının büyülü renklerini taşıyan efsanevi çerçeve.',
                        category: 'avatar_frame',
                        rarity: 'legendary',
                        price: 19999,
                        duration_days: 30,
                        thumbnail_url: 'vip2cerceve',
                        animation_type: 'static'
                    },
                    {
                        key: 'neon_heart_frame',
                        name: 'Neon Kalp Çerçevesi',
                        description: 'Aşk dolu parlayan neon pembe kalpler.',
                        category: 'avatar_frame',
                        rarity: 'rare',
                        price: 2999,
                        duration_days: 7,
                        thumbnail_url: 'vip3cerceve',
                        animation_type: 'static'
                    },
                    {
                        key: 'royal_diamond_frame',
                        name: 'Royal Diamond Frame',
                        description: 'Kraliyet elmaslarıyla süslü, asil üyeler için.',
                        category: 'avatar_frame',
                        rarity: 'legendary',
                        price: 29999,
                        duration_days: 30,
                        thumbnail_url: 'vip4cerceve',
                        animation_type: 'static'
                    },
                    {
                        key: 'cyber_violet_frame',
                        name: 'Cyber Violet Frame',
                        description: 'Cyberpunk temalı, fütüristik mor ışıklar.',
                        category: 'avatar_frame',
                        rarity: 'epic',
                        price: 8999,
                        duration_days: 30,
                        thumbnail_url: 'vip5cerceve',
                        animation_type: 'static'
                    },
                    // Giriş Efektleri (entrance_effect)
                    {
                        key: 'lux_car_entrance',
                        name: 'Lüks Araba Girişi',
                        description: 'Odaya lüks spor araba ile görkemli bir giriş yapın.',
                        category: 'entrance_effect',
                        rarity: 'legendary',
                        price: 24999,
                        duration_days: 30,
                        thumbnail_url: 'car_icon',
                        animation_type: 'video'
                    },
                    {
                        key: 'helicopter_entrance',
                        name: 'Helikopter Girişi',
                        description: 'Göklerden süzülen özel helikopter ile odaya iniş yapın.',
                        category: 'entrance_effect',
                        rarity: 'legendary',
                        price: 29999,
                        duration_days: 30,
                        thumbnail_url: 'heli_icon',
                        animation_type: 'video'
                    },
                    {
                        key: 'royal_light_entrance',
                        name: 'Kraliyet Işığı',
                        description: 'Altın sarısı kraliyet ışık huzmesi eşliğinde giriş.',
                        category: 'entrance_effect',
                        rarity: 'epic',
                        price: 12999,
                        duration_days: 30,
                        thumbnail_url: 'light_icon',
                        animation_type: 'video'
                    },
                    // Sohbet Balonları (chat_bubble)
                    {
                        key: 'neon_chat_bubble',
                        name: 'Neon Chat Bubble',
                        description: 'Sohbet mesajlarınız parlasın.',
                        category: 'chat_bubble',
                        rarity: 'rare',
                        price: 4999,
                        duration_days: 30,
                        thumbnail_url: 'bubble_neon',
                        animation_type: 'static'
                    },
                    {
                        key: 'royal_bubble',
                        name: 'Royal Bubble',
                        description: 'Kraliyet desenli lüks mesaj balonu.',
                        category: 'chat_bubble',
                        rarity: 'epic',
                        price: 7999,
                        duration_days: 30,
                        thumbnail_url: 'bubble_royal',
                        animation_type: 'static'
                    },
                    // Profil Kartları (profile_card)
                    {
                        key: 'night_club_theme',
                        name: 'Gece Kulübü Teması',
                        description: 'Profiliniz neon parti renkleriyle parlasın.',
                        category: 'profile_card',
                        rarity: 'rare',
                        price: 5999,
                        duration_days: 30,
                        thumbnail_url: 'card_party',
                        animation_type: 'static'
                    },
                    {
                        key: 'aurora_profile_card',
                        name: 'Aurora Profil Kartı',
                        description: 'Büyüleyici kuzey ışıkları profil arka planınız olsun.',
                        category: 'profile_card',
                        rarity: 'epic',
                        price: 9999,
                        duration_days: 30,
                        thumbnail_url: 'card_aurora',
                        animation_type: 'static'
                    },
                    // Rozetler (badge)
                    {
                        key: 'popular_badge',
                        name: 'Popüler',
                        description: 'İsminizin yanında popülerlik rozeti.',
                        category: 'badge',
                        rarity: 'normal',
                        price: 1999,
                        duration_days: null,
                        thumbnail_url: 'badge_popular',
                        animation_type: 'static'
                    },
                    {
                        key: 'star_guest_badge',
                        name: 'Star Guest',
                        description: 'Prestijli Star Guest rozeti.',
                        category: 'badge',
                        rarity: 'epic',
                        price: 9999,
                        duration_days: null,
                        thumbnail_url: 'badge_star',
                        animation_type: 'static'
                    },
                    // Unvanlar (title)
                    {
                        key: 'princess_title',
                        name: 'Prenses',
                        description: 'Profilinizde "Prenses" unvanı sergilenir.',
                        category: 'title',
                        rarity: 'rare',
                        price: 4999,
                        duration_days: 30,
                        thumbnail_url: 'title_princess',
                        animation_type: 'static'
                    },
                    {
                        key: 'king_title',
                        name: 'Kral',
                        description: 'Kraliyet üyelerine özel "Kral" unvanı.',
                        category: 'title',
                        rarity: 'legendary',
                        price: 19999,
                        duration_days: 30,
                        thumbnail_url: 'title_king',
                        animation_type: 'static'
                    },
                    // Hediyeler (gift_effect)
                    {
                        key: 'race_car_gift',
                        name: 'Yarış Arabası',
                        description: 'Premium yarış arabası hediye efekti.',
                        category: 'gift_effect',
                        rarity: 'epic',
                        price: 4999,
                        duration_days: null,
                        thumbnail_url: 'gift_car',
                        animation_type: 'video'
                    },
                    {
                        key: 'castle_gift',
                        name: 'Şato',
                        description: 'Efsanevi şato hediye efekti.',
                        category: 'gift_effect',
                        rarity: 'legendary',
                        price: 19999,
                        duration_days: null,
                        thumbnail_url: 'gift_castle',
                        animation_type: 'video'
                    }
                ];

                for (const item of defaultItems) {
                    await db.query(`
                        INSERT INTO store_items (key, name, description, category, rarity, price, duration_days, thumbnail_url, animation_type)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                        ON CONFLICT (key) DO NOTHING
                    `, [
                        item.key,
                        item.name,
                        item.description,
                        item.category,
                        item.rarity,
                        item.price,
                        item.duration_days,
                        item.thumbnail_url,
                        item.animation_type
                    ]);
                }
                console.log('[DB] Default store items seeded successfully.');
            }
        } catch (seedErr) {
            console.error('[DB] Error seeding store items:', seedErr.message);
        }

        // Check for users table columns
        const columns = await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'users'");
        const columnNames = columns.rows.map(c => c.column_name);

        if (!columnNames.includes('age')) {
            console.log('[DB] Adding missing column: age');
            await db.query('ALTER TABLE users ADD COLUMN age INTEGER DEFAULT 18');
        }

        if (!columnNames.includes('name')) {
            console.log('[DB] Adding missing column: name');
            await db.query('ALTER TABLE users ADD COLUMN name VARCHAR(255)');
        }

        if (!columnNames.includes('display_name')) {
            console.log('[DB] Adding missing column: display_name');
            await db.query('ALTER TABLE users ADD COLUMN display_name VARCHAR(255)');
        }

        if (!columnNames.includes('interests')) {
            console.log('[DB] Adding missing column: interests');
            await db.query('ALTER TABLE users ADD COLUMN interests TEXT');
        }

        if (!columnNames.includes('relationship')) {
            console.log('[DB] Adding missing column: relationship');
            await db.query('ALTER TABLE users ADD COLUMN relationship VARCHAR(50)');
        }

        if (!columnNames.includes('zodiac')) {
            console.log('[DB] Adding missing column: zodiac');
            await db.query('ALTER TABLE users ADD COLUMN zodiac VARCHAR(50)');
        }

        if (!columnNames.includes('admin_notes')) {
            console.log('[DB] Adding missing column: admin_notes');
            await db.query("ALTER TABLE users ADD COLUMN admin_notes TEXT DEFAULT ''");
        }

        // --- NEW MIGRATION: Make password_hash nullable for social login ---
        await db.query('ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL');


        if (!columnNames.includes('job')) {
            console.log('[DB] Adding missing column: job');
            await db.query('ALTER TABLE users ADD COLUMN job VARCHAR(100)');
        }

        if (!columnNames.includes('edu')) {
            console.log('[DB] Adding missing column: edu');
            await db.query('ALTER TABLE users ADD COLUMN edu VARCHAR(100)');
        }

        if (!columnNames.includes('bio')) {
            console.log('[DB] Adding missing column: bio');
            await db.query('ALTER TABLE users ADD COLUMN bio TEXT');
        }

        if (!columnNames.includes('boy')) {
            console.log('[DB] Adding missing column: boy');
            await db.query('ALTER TABLE users ADD COLUMN boy VARCHAR(20)');
        }

        if (!columnNames.includes('push_token')) {
            console.log('[DB] Adding missing column: push_token');
            await db.query('ALTER TABLE users ADD COLUMN push_token VARCHAR(255)');
        }

        if (!columnNames.includes('kilo')) {
            console.log('[DB] Adding missing column: kilo');
            await db.query('ALTER TABLE users ADD COLUMN kilo VARCHAR(20)');
        }

        if (!columnNames.includes('avatar_url')) {
            console.log('[DB] Adding missing column: avatar_url');
            await db.query('ALTER TABLE users ADD COLUMN avatar_url TEXT');
        }

        if (!columnNames.includes('gender')) {
            console.log('[DB] Adding missing column: gender');
            await db.query('ALTER TABLE users ADD COLUMN gender VARCHAR(50)');
        }

        if (!columnNames.includes('onboarding_completed')) {
            console.log('[DB] Adding missing column: onboarding_completed');
            await db.query('ALTER TABLE users ADD COLUMN onboarding_completed BOOLEAN DEFAULT false');
        }

        if (!columnNames.includes('last_auto_message_at')) {
            console.log('[DB] Adding missing column: last_auto_message_at');
            await db.query('ALTER TABLE users ADD COLUMN last_auto_message_at TIMESTAMP');
        }

        // Fix pending_photos schema if it exists with wrong ID type or missing default
        const photoCols = await db.query("SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name = 'pending_photos'");
        const photoColNames = photoCols.rows.map(c => c.column_name);
        if (photoColNames.length > 0) {
            const idCol = photoCols.rows.find(c => c.column_name === 'id');
            if (idCol && idCol.data_type === 'uuid' && !idCol.column_default) {
                console.log('[DB] Fixing pending_photos id default...');
                await db.query('ALTER TABLE pending_photos ALTER COLUMN id SET DEFAULT gen_random_uuid()');
            }
        }

        if (!columnNames.includes('vip_level')) {
            console.log('[DB] Adding missing column: vip_level');
            await db.query('ALTER TABLE users ADD COLUMN vip_level INTEGER DEFAULT 0');
        }

        if (!columnNames.includes('is_vip')) {
            console.log('[DB] Adding missing column: is_vip');
            await db.query('ALTER TABLE users ADD COLUMN is_vip BOOLEAN DEFAULT FALSE');
        }

        if (!columnNames.includes('photos')) {
            console.log('[DB] Adding missing column: photos');
            await db.query('ALTER TABLE users ADD COLUMN photos TEXT[] DEFAULT \'{}\'');
        }

        if (!columnNames.includes('is_verified')) {
            console.log('[DB] Adding missing column: is_verified');
            await db.query('ALTER TABLE users ADD COLUMN is_verified BOOLEAN DEFAULT FALSE');
        }

        if (!columnNames.includes('phone')) {
            console.log('[DB] Adding missing column: phone');
            await db.query('ALTER TABLE users ADD COLUMN phone VARCHAR(20) UNIQUE');
        }

        if (!columnNames.includes('last_login_at')) {
            console.log('[DB] Adding missing column: last_login_at');
            await db.query('ALTER TABLE users ADD COLUMN last_login_at TIMESTAMP');
        }


        if (!columnNames.includes('ban_expires_at')) {
            console.log('[DB] Adding missing column: ban_expires_at');
            await db.query('ALTER TABLE users ADD COLUMN ban_expires_at TIMESTAMP');
        }

        // --- RECOVERY FIX: Ensure all matching operator entries exist and are active ---
        console.log('[RECOVERY] Checking for missing operator profiles...');

        // 1. Force all staff roles to be active (to recover accidental soft-deletes/NULLs)
        await db.query(`
            UPDATE users 
            SET account_status = 'active' 
            WHERE role IN ('operator', 'moderator', 'admin', 'super_admin') 
            AND (account_status IS NULL OR account_status = 'deleted' OR account_status = 'under_review')
        `);

        // 2. Fix missing operators table entries
        const missingOps = await db.query(`
            SELECT id FROM users 
            WHERE role IN ('operator', 'moderator', 'admin', 'super_admin', 'staff')
            AND id NOT IN (SELECT user_id FROM operators)
        `);

        if (missingOps.rows.length > 0) {
            console.log(`[RECOVERY] Found ${missingOps.rows.length} users with operator role missing from operators table. Repairing...`);
            for (const user of missingOps.rows) {
                await db.query(
                    "INSERT INTO operators (user_id, category, bio, photos, is_online, rating) VALUES ($1, 'Genel', 'Merhaba!', '{}', false, 5.0)",
                    [user.id]
                );
            }
            console.log('[RECOVERY] Repair complete.');
        } else {
            console.log('[RECOVERY] No synchronization issues found.');
        }

        // Detect users.id type to ensure FK compatibility
        let userIdType = 'UUID';
        const userTypeCheck = await db.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'id'");
        if (userTypeCheck.rows.length > 0) {
            userIdType = userTypeCheck.rows[0].data_type.toUpperCase() === 'INTEGER' ? 'INTEGER' : 'UUID';
            console.log(`[DB] Detected users.id type: ${userIdType}`);
        }
        app.set('user_id_type', userIdType);

        // Fix activities table user_id type if mismatched
        const actCols = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'activities'");
        const actColNames = actCols.rows.map(c => c.column_name);

        if (actColNames.length > 0) {
            const userIdCol = actCols.rows.find(c => c.column_name === 'user_id');
            if (userIdCol && userIdCol.data_type.toUpperCase() !== userIdType) {
                console.log(`[DB] Syncing activities.user_id type to ${userIdType}...`);
                await db.query(`ALTER TABLE activities ALTER COLUMN user_id TYPE ${userIdType} USING user_id::${userIdType}`);
            }
        } else {
            await db.query(`CREATE TABLE IF NOT EXISTS activities (
                id SERIAL PRIMARY KEY,
                user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
                action_type VARCHAR(50),
                description TEXT,
                created_at TIMESTAMP DEFAULT NOW()
            )`);
        }

        // Fix posts table operator_id type if mismatched
        const postColsCheck = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'posts'");
        const postColNames = postColsCheck.rows.map(c => c.column_name);
        if (postColNames.length > 0) {
            const opIdCol = postColsCheck.rows.find(c => c.column_name === 'operator_id');
            if (opIdCol && opIdCol.data_type.toUpperCase() !== userIdType) {
                console.log(`[DB] Syncing posts.operator_id type to ${userIdType}...`);
                await db.query(`ALTER TABLE posts ALTER COLUMN operator_id TYPE ${userIdType} USING operator_id::TEXT::${userIdType}`);
            }
        }

        // Fix stories table operator_id type if mismatched
        const storyColsCheck = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'stories'");
        const storyColNames = storyColsCheck.rows.map(c => c.column_name);
        if (storyColNames.length > 0) {
            const opIdCol = storyColsCheck.rows.find(c => c.column_name === 'operator_id');
            if (opIdCol && opIdCol.data_type.toUpperCase() !== userIdType) {
                console.log(`[DB] Syncing stories.operator_id type to ${userIdType}...`);
                await db.query(`ALTER TABLE stories ALTER COLUMN operator_id TYPE ${userIdType} USING operator_id::TEXT::${userIdType}`);
            }
        }

        // Fix story_likes table types
        const storyLikeColsCheck = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'story_likes'");
        if (storyLikeColsCheck.rows.length > 0) {
            const userIdCol = storyLikeColsCheck.rows.find(c => c.column_name === 'user_id');
            if (userIdCol && userIdCol.data_type.toUpperCase() !== userIdType) {
                console.log(`[DB] Syncing story_likes.user_id type to ${userIdType}...`);
                await db.query(`ALTER TABLE story_likes ALTER COLUMN user_id TYPE ${userIdType} USING user_id::TEXT::${userIdType}`);
            }
        }

        // Fix post_comments table types
        const commentColsCheck = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'post_comments'");
        if (commentColsCheck.rows.length > 0) {
            const userIdCol = commentColsCheck.rows.find(c => c.column_name === 'user_id');
            if (userIdCol && userIdCol.data_type.toUpperCase() !== userIdType) {
                console.log(`[DB] Syncing post_comments.user_id type to ${userIdType}...`);
                await db.query(`ALTER TABLE post_comments ALTER COLUMN user_id TYPE ${userIdType} USING user_id::TEXT::${userIdType}`);
            }
        }

        // Migration logic
        // Messages table enhancements
        await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS gift_id INT');
        await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS unlock_cost INTEGER DEFAULT 0');
        await db.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_unlocked BOOLEAN DEFAULT false');
        await ensureMessageAttributionColumns();

        // Users & Chats table enhancements
        await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS device_id VARCHAR(255)');
        await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS managed_by UUID REFERENCES users(id) ON DELETE SET NULL');
        await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_messages_count INTEGER DEFAULT 0');
        await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_sent BOOLEAN DEFAULT FALSE');
        await db.query('ALTER TABLE chats ADD COLUMN IF NOT EXISTS last_message TEXT');
        await db.query("ALTER TABLE chats ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT ''");
        await db.query("ALTER TABLE chats ADD COLUMN IF NOT EXISTS user_notes TEXT DEFAULT ''");
        await db.query("ALTER TABLE chats ADD COLUMN IF NOT EXISTS operator_notes TEXT DEFAULT ''");
        await db.query('ALTER TABLE payments ADD COLUMN IF NOT EXISTS coin_amount INTEGER');
        await db.query('ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50)');
        await db.query('ALTER TABLE payments ADD COLUMN IF NOT EXISTS package_name_snapshot VARCHAR(255)');

        // Operators table enhancements
        await db.query('ALTER TABLE operators ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMP');
        await db.query('ALTER TABLE operators ADD COLUMN IF NOT EXISTS pending_balance INT DEFAULT 0');
        await db.query('ALTER TABLE operators ADD COLUMN IF NOT EXISTS lifetime_earnings INT DEFAULT 0');
        await db.query('ALTER TABLE operators ADD COLUMN IF NOT EXISTS last_payout_at TIMESTAMP');

        // Create tables one by one to avoid one failure blocking all migrations
        const runMigration = async (name, sql) => {
            try {
                await db.query(sql);
            } catch (err) {
                console.error(`[DB] Migration Error (${name}):`, err.message);
                app.set('db_status', (app.get('db_status') || 'ready') + ` | Error ${name}: ${err.message}`);
            }
        };

        await runMigration('Extensions', 'CREATE EXTENSION IF NOT EXISTS pgcrypto');

        await runMigration('PostsTable', `CREATE TABLE IF NOT EXISTS posts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            operator_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            image_url TEXT NOT NULL,
            content TEXT,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('StoriesTable', `CREATE TABLE IF NOT EXISTS stories (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            operator_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            image_url TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT NOW(),
            expires_at TIMESTAMP DEFAULT (NOW() + INTERVAL '24 hours')
        )`);

        await runMigration('PostLikesTable', `CREATE TABLE IF NOT EXISTS post_likes (
            post_id UUID REFERENCES posts(id) ON DELETE CASCADE,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (post_id, user_id)
        )`);

        await runMigration('StoryLikesTable', `CREATE TABLE IF NOT EXISTS story_likes (
            story_id UUID REFERENCES stories(id) ON DELETE CASCADE,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (story_id, user_id)
        )`);

        await runMigration('PostCommentsTable', `CREATE TABLE IF NOT EXISTS post_comments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            post_id UUID REFERENCES posts(id) ON DELETE CASCADE,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            content TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('BoostsTable', `CREATE TABLE IF NOT EXISTS boosts (
            id SERIAL PRIMARY KEY,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            start_time TIMESTAMP DEFAULT NOW(),
            end_time TIMESTAMP NOT NULL,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        // --- ADDED: Operator Stats Table (Core Startup Migration) ---
        await runMigration("Create Operator Stats Table", `
            CREATE TABLE IF NOT EXISTS operator_stats (
                id SERIAL PRIMARY KEY,
                operator_id ${userIdType},
                date DATE DEFAULT CURRENT_DATE,
                messages_sent INTEGER DEFAULT 0,
                coins_earned NUMERIC DEFAULT 0,
                UNIQUE(operator_id, date)
            )
        `);

        await runMigration("Add granular stats columns", `
            ALTER TABLE operator_stats 
            ADD COLUMN IF NOT EXISTS text_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS image_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS audio_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS gift_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS text_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS image_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS audio_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS gift_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS total_user_spend NUMERIC DEFAULT 0
        `);

        await runMigration("Ensure coins_earned is NUMERIC", 'ALTER TABLE operator_stats ALTER COLUMN coins_earned TYPE NUMERIC');

        await runMigration('FavoritesTable', `CREATE TABLE IF NOT EXISTS favorites (
            id SERIAL PRIMARY KEY,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            target_user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT NOW(),
            UNIQUE (user_id, target_user_id)
        )`);

        await runMigration('ProfileViewsTable', `CREATE TABLE IF NOT EXISTS profile_views (
            id SERIAL PRIMARY KEY,
            viewer_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            viewed_user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('PaymentsTable', `CREATE TABLE IF NOT EXISTS payments (
            id SERIAL PRIMARY KEY,
            user_id ${userIdType} REFERENCES users(id),
            package_id INTEGER REFERENCES coin_packages(id),
            transaction_id VARCHAR(255),
            amount DECIMAL(10, 2) NOT NULL,
            coin_amount INTEGER,
            status VARCHAR(50) DEFAULT 'completed',
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('AdminNotificationsTable', `CREATE TABLE IF NOT EXISTS admin_notifications (
            id SERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            target_group VARCHAR(50),
            sent_count INTEGER DEFAULT 0,
            sent_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('CampaignsTable', `CREATE TABLE IF NOT EXISTS campaigns (
            id SERIAL PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            description TEXT,
            bonus_percent INTEGER DEFAULT 0,
            start_date TIMESTAMP NOT NULL,
            end_date TIMESTAMP NOT NULL,
            target VARCHAR(50) DEFAULT 'all',
            is_active BOOLEAN DEFAULT true,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('MessageSchedulesTable', `CREATE TABLE IF NOT EXISTS message_schedules (
            id SERIAL PRIMARY KEY,
            operator_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            target VARCHAR(50) DEFAULT 'random',
            target_user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            message_template TEXT NOT NULL,
            send_at_hour INTEGER NOT NULL,
            send_at_minute INTEGER NOT NULL,
            days_of_week INTEGER[] DEFAULT ARRAY[0,1,2,3,4,5,6],
            is_active BOOLEAN DEFAULT true,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('QuickRepliesTable', `CREATE TABLE IF NOT EXISTS quick_replies (
            id SERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('VoiceMessagesTable', `CREATE TABLE IF NOT EXISTS voice_messages (
            id SERIAL PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            audio_url TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('ReportsTable', `CREATE TABLE IF NOT EXISTS reports (
            id SERIAL PRIMARY KEY,
            reporter_id ${userIdType} REFERENCES users(id) ON DELETE SET NULL,
            reported_id ${userIdType} REFERENCES users(id) ON DELETE SET NULL,
            reason TEXT,
            status VARCHAR(50) DEFAULT 'pending',
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('ReportsTableCols', `
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS reporter_id ${userIdType};
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS reported_id ${userIdType};
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS reporter_user_id ${userIdType};
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS target_user_id ${userIdType};
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS room_id VARCHAR(100);
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS details TEXT;
            ALTER TABLE reports ADD COLUMN IF NOT EXISTS description TEXT;
        `);

        await runMigration('PayoutsTable', `CREATE TABLE IF NOT EXISTS payouts (
            id SERIAL PRIMARY KEY,
            operator_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            diamond_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
            try_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
            iban VARCHAR(50) NOT NULL DEFAULT '',
            full_name VARCHAR(150) NOT NULL DEFAULT '',
            bank_name VARCHAR(100) DEFAULT '',
            status VARCHAR(50) DEFAULT 'pending',
            admin_note TEXT,
            payment_method VARCHAR(50) DEFAULT 'Bank Transfer',
            created_at TIMESTAMP DEFAULT NOW(),
            processed_at TIMESTAMP
        )`);

        await runMigration('PayoutsTableCols', `
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS user_id ${userIdType};
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS diamond_amount NUMERIC(12,2) DEFAULT 0;
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS try_amount NUMERIC(12,2) DEFAULT 0;
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS iban VARCHAR(50) DEFAULT '';
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS full_name VARCHAR(150) DEFAULT '';
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100) DEFAULT '';
            ALTER TABLE payouts ADD COLUMN IF NOT EXISTS admin_note TEXT;
        `);

        await runMigration('UserInventoryTable', `CREATE TABLE IF NOT EXISTS user_inventory (
            id SERIAL PRIMARY KEY,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            item_type VARCHAR(50) NOT NULL,
            item_key VARCHAR(100) NOT NULL,
            title_name VARCHAR(100),
            is_equipped BOOLEAN DEFAULT FALSE,
            expires_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        await runMigration('BannedDevicesTable', `CREATE TABLE IF NOT EXISTS banned_devices (
            id SERIAL PRIMARY KEY,
            device_id VARCHAR(255) UNIQUE NOT NULL,
            reason TEXT DEFAULT 'Güvenlik ihlali nedeniyle cihaz engellendi.',
            banned_by ${userIdType},
            created_at TIMESTAMP DEFAULT NOW()
        )`);

        // --- Nobility Titles System Migrations ---
        await runMigration('NobilityTitlesTable', `CREATE TABLE IF NOT EXISTS nobility_titles (
            id SERIAL PRIMARY KEY,
            key VARCHAR(50) UNIQUE NOT NULL,
            name VARCHAR(100) NOT NULL,
            level INT UNIQUE NOT NULL,
            price INT NOT NULL,
            duration_days INT NOT NULL DEFAULT 30,
            badge_url TEXT,
            name_color VARCHAR(30),
            priority_weight INT DEFAULT 0,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        await runMigration('UserNobilityTable', `CREATE TABLE IF NOT EXISTS user_nobility (
            id SERIAL PRIMARY KEY,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            title_id INT REFERENCES nobility_titles(id) ON DELETE CASCADE,
            started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            expires_at TIMESTAMP NOT NULL,
            is_active BOOLEAN DEFAULT TRUE,
            purchased_price INT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        await runMigration('NobilityPurchaseLogsTable', `CREATE TABLE IF NOT EXISTS nobility_purchase_logs (
            id SERIAL PRIMARY KEY,
            user_id ${userIdType} REFERENCES users(id) ON DELETE CASCADE,
            title_id INT REFERENCES nobility_titles(id) ON DELETE CASCADE,
            price INT NOT NULL,
            purchase_type VARCHAR(50) NOT NULL,
            old_title_id INT REFERENCES nobility_titles(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        // Seed Default Nobility Titles on startup if empty
        try {
            const nobilityCountRes = await db.query('SELECT COUNT(*) FROM nobility_titles');
            if (parseInt(nobilityCountRes.rows[0].count) === 0) {
                console.log('[DB] Seeding default nobility titles...');
                const seedTitles = [
                    { key: "knight", name: "Şövalye", level: 1, price: 2999, duration_days: 30, badge_url: "https://i.postimg.cc/k5zTq46q/knight.png", name_color: "#A7C7FF", priority_weight: 10 },
                    { key: "baron", name: "Baron", level: 2, price: 4999, duration_days: 30, badge_url: "https://i.postimg.cc/zXhQWJ3Y/baron.png", name_color: "#B46CFF", priority_weight: 20 },
                    { key: "king", name: "Kral", level: 3, price: 12999, duration_days: 30, badge_url: "https://i.postimg.cc/NfvN49Z1/king.png", name_color: "#FFD166", priority_weight: 40 },
                    { key: "duke", name: "Dük", level: 4, price: 29999, duration_days: 30, badge_url: "https://i.postimg.cc/6qW8dK1k/duke.png", name_color: "#FF4D8D", priority_weight: 70 },
                    { key: "emperor", name: "İmparator", level: 5, price: 49999, duration_days: 30, badge_url: "https://i.postimg.cc/0j1tqjD3/emperor.png", name_color: "#FFB84D", priority_weight: 100 }
                ];
                for (const t of seedTitles) {
                    await db.query(`
                        INSERT INTO nobility_titles (key, name, level, price, duration_days, badge_url, name_color, priority_weight, is_active)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
                        ON CONFLICT (key) DO NOTHING
                    `, [t.key, t.name, t.level, t.price, t.duration_days, t.badge_url, t.name_color, t.priority_weight]);
                }
                console.log('[DB] Seeding default nobility titles completed.');
            }
        } catch (seedErr) {
            console.error('[DB] Nobility seeding error:', seedErr.message);
        }

        // Auto-fix genders on startup
        const MALE_NAMES = ['Mustafa', 'Furkan', 'Ahmet', 'Mehmet', 'Ali', 'Veli', 'Can', 'Murat', 'Hakan', 'Emre', 'Burak', 'Volkan', 'Gökhan', 'Serkan', 'Ömer', 'Osman', 'İbrahim', 'Halil', 'Ramadan', 'Ramazan', 'Fırat', 'Mert', 'Yiğit', 'Arda'];
        for (const name of MALE_NAMES) {
            await db.query(
                "UPDATE users SET gender = 'erkek' WHERE (display_name ILIKE $1 OR username ILIKE $1) AND gender != 'erkek' AND gender != 'coin_bayisi'",
                [`%${name}%`]
            );
        }
        
        // Clean Schema Enforcement: Ensure gender column default is not defaulting to 'kadin'
        await db.query("ALTER TABLE users ALTER COLUMN gender DROP DEFAULT").catch(() => {});
        await db.query("ALTER TABLE users ALTER COLUMN gender SET DEFAULT 'not_set'").catch(() => {});
        console.log('[DB] Gender schema column default verified (DEFAULT \'not_set\')');

        // Webhook idempotency and subscription schema verification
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
            await db.query(`ALTER TABLE processed_webhook_events ADD COLUMN IF NOT EXISTS claimed BOOLEAN DEFAULT TRUE`);
            await db.query(`ALTER TABLE processed_webhook_events ADD COLUMN IF NOT EXISTS coins INTEGER`);
            await db.query(`ALTER TABLE processed_webhook_events ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(255)`);
            await db.query(`ALTER TABLE processed_webhook_events ADD COLUMN IF NOT EXISTS price DECIMAL(10,2)`);
            await db.query(`ALTER TABLE payments ADD COLUMN IF NOT EXISTS external_tx_id VARCHAR(255)`);
            await db.query(`CREATE INDEX IF NOT EXISTS idx_payments_external_tx_id ON payments(external_tx_id)`);
            await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_transaction_id_unique ON payments(transaction_id) WHERE transaction_id IS NOT NULL`).catch(() => {});
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_premium BOOLEAN DEFAULT FALSE`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_start_date TIMESTAMPTZ`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_expire_date TIMESTAMPTZ`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS vip_xp INTEGER DEFAULT 0`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS vip_level INTEGER DEFAULT 0`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_messages_count INTEGER DEFAULT 0`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_sent BOOLEAN DEFAULT FALSE`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_due_at TIMESTAMPTZ`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_chat_id INTEGER`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_operator_id INTEGER`);
            await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_zero_coin_nudge_at TIMESTAMPTZ`);
            console.log('[DB] processed_webhook_events table and premium/ai columns verified');
        } catch (mErr) {
            console.error('[DB] Error verifying webhook table / columns:', mErr.message);
        }

        console.log('[DB] SCHEMA VERIFICATION COMPLETE');
        if (!app.get('db_status')) app.set('db_status', 'ready');
    } catch (err) {
        console.error('[DB] CRITICAL SCHEMA ERROR:', err.message);
        app.set('db_status', 'error: ' + err.message);
    }
};

// --- DIAGNOSTIC ENDPOINT ---
app.get('/api/health-check', async (req, res) => {
    try {
        const dbCheck = await db.query('SELECT NOW()');
        const tablesToInspect = ['users', 'posts', 'stories', 'operators', 'boosts', 'favorites', 'profile_views', 'transactions', 'payments'];
        const schemaInfo = {};

        for (const table of tablesToInspect) {
            const columns = await db.query(
                "SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public'",
                [table]
            );
            schemaInfo[table] = columns.rows;
        }

        const tables = await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");

        res.json({
            status: 'online',
            db: 'connected',
            db_time: dbCheck.rows[0].now,
            db_status: app.get('db_status'),
            tables: tables.rows.map(t => t.table_name),
            schema_info: schemaInfo,
            env: {
                has_cloudinary: !!process.env.CLOUDINARY_CLOUD_NAME,
                has_jwt_secret: !!process.env.JWT_SECRET,
                node_env: process.env.NODE_ENV
            }
        });
    } catch (err) {
        res.status(500).json({ status: 'error', database: err.message });
    }
});

// GET /health - Staging & Production Health Check
app.get('/health', async (req, res) => {
    let databaseStatus = 'ok';
    let redisStatus = 'ok';
    let statusCode = 200;

    // 1. Check Database
    try {
        await db.query('SELECT 1');
    } catch (err) {
        databaseStatus = 'error: ' + err.message;
        statusCode = 500;
    }

    // 2. Check Redis (only if REDIS_URL is configured)
    if (process.env.REDIS_URL) {
        const { createClient } = require('redis');
        const tempClient = createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 2000 } });
        try {
            await tempClient.connect();
            await tempClient.ping();
            await tempClient.disconnect();
        } catch (err) {
            redisStatus = 'error: ' + err.message;
            statusCode = 500;
        }
    } else {
        redisStatus = 'disabled';
    }

    res.status(statusCode).json({
        status: statusCode === 200 ? 'ok' : 'error',
        database: databaseStatus,
        redis: redisStatus,
        timestamp: new Date().toISOString()
    });
});

const server = http.createServer(app);

const getLocalIpAddress = () => {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return '192.168.1.100'; // Fallback
};
const SERVER_IP = getLocalIpAddress();
console.log(`[SERVER] Detected Local IP: ${SERVER_IP}`);

// Ensure uploads directory exists (Absolute path)
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer Config (Updated for Render/Cloudinary)
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        // Use system temp directory to avoid permission issues on Render
        cb(null, os.tmpdir());
    },
    filename: (req, file, cb) => {
        // Keep extension for Cloudinary to detect type
        const fname = Date.now() + '-' + Math.round(Math.random() * 1E9) + path.extname(file.originalname);
        console.log('[MULTER] Generated temp filename:', fname);
        cb(null, fname);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 100 * 1024 * 1024 }, // 100MB limit for video/media uploads
    fileFilter: (req, file, cb) => {
        const mime = (file.mimetype || '').toLowerCase();
        const ext = path.extname(file.originalname || '').toLowerCase();
        const allowedExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.3gp', '.mp3', '.m4a', '.aac', '.wav', '.ogg'];
        if (
            mime.startsWith('image/') ||
            mime.startsWith('video/') ||
            mime.startsWith('audio/') ||
            allowedExts.includes(ext)
        ) {
            cb(null, true);
        } else {
            cb(new Error('Desteklenmeyen dosya türü. Sadece resim, video ve ses yüklenebilir.'));
        }
    }
});

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling']
});
app.set('io', io);

// RoomGateway initialization for real-time room & seat management (Phase 4)
const { initializeRoomGateway } = require('./socket/roomGateway');
initializeRoomGateway(io);

// Redis Adapter Configuration for Socket.io (Horizontal Scaling support)
if (process.env.REDIS_URL) {
    const { createClient } = require('redis');
    const { createAdapter } = require('@socket.io/redis-adapter');
    
    const pubClient = createClient({ url: process.env.REDIS_URL });
    const subClient = pubClient.duplicate();
    
    Promise.all([pubClient.connect(), subClient.connect()]).then(() => {
        io.adapter(createAdapter(pubClient, subClient));
        logger.info("📡 [SOCKET.IO] Redis adapter successfully connected for horizontal scaling.");
    }).catch(err => {
        logger.error("❌ [SOCKET.IO] Redis adapter connection failed: " + err.message);
    });
} else {
    logger.info("ℹ️ [SOCKET.IO] REDIS_URL missing in environment variables. Falling back to in-memory adapter.");
}

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(uploadsDir, {
    setHeaders: (res, filePath) => {
        const lower = filePath.toLowerCase();
        if (lower.endsWith('.m4a')) {
            res.setHeader('Content-Type', 'audio/mp4');
        } else if (lower.endsWith('.aac')) {
            res.setHeader('Content-Type', 'audio/aac');
        } else if (lower.endsWith('.mp3')) {
            res.setHeader('Content-Type', 'audio/mpeg');
        } else if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) {
            res.setHeader('Content-Type', 'video/mp4');
        } else if (lower.endsWith('.mov')) {
            res.setHeader('Content-Type', 'video/quicktime');
        } else if (lower.endsWith('.webm')) {
            res.setHeader('Content-Type', 'video/webm');
        } else if (lower.endsWith('.mkv')) {
            res.setHeader('Content-Type', 'video/x-matroska');
        }
        res.setHeader('Accept-Ranges', 'bytes');
        // Allow cross-origin media playback from mobile app and admin web
        res.setHeader('Access-Control-Allow-Origin', '*');
    }
}));
app.use(express.static(path.join(__dirname, 'public/admin')));
app.use('/admin', express.static(path.join(__dirname, 'public/admin')));

// --- SERVING LEGAL PAGES ---
app.get('/privacy.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'privacy.html'));
});
app.get('/delete-account.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'delete-account.html'));
});
// ---------------------------

app.get('*', (req, res, next) => {
    // If it's an asset request that reached here, it means it's missing.
    // Don't serve index.html for these, let it 404 naturally or return 404.
    if (req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|otf)$/)) {
        return res.status(404).end();
    }
    next();
});
// --- PRIMARY API ROUTES (Order matters to avoid shadowing) ---
// --- PRIMARY API ROUTES (Order matters to avoid shadowing) ---
const rateLimit = require('express-rate-limit');
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    validate: { trustProxy: false },
    message: { error: 'Çok fazla istek gönderildi, lütfen sonra tekrar deneyin.' }
});

const sendOtpEmail = async (email, otp) => {
    const htmlContent = `
        <div style="background-color: #0b071e; padding: 40px 20px; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; text-align: center; color: #ffffff;">
            <div style="background-color: #161132; max-width: 500px; margin: 0 auto; padding: 40px 30px; border-radius: 24px; border: 1px solid rgba(255,255,255,0.05); box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
                <div style="margin-bottom: 20px; font-size: 32px;">❤️</div>
                <h2 style="color: #ffffff; margin-bottom: 20px; font-weight: 800; font-size: 24px; letter-spacing: -0.5px;">Fiora'ya Hoş Geldin!</h2>
                <p style="color: #94a3b8; font-size: 14px; line-height: 1.6; margin-bottom: 30px;">
                    Giriş yapmak veya hesap oluşturmak için kullanabileceğiniz tek kullanımlık doğrulama kodunuz aşağıdadır:
                </p>
                <div style="background-color: #0b071e; border: 2px solid #6366f1; padding: 18px; border-radius: 16px; font-size: 36px; font-weight: 800; letter-spacing: 6px; color: #ffffff; text-align: center; display: inline-block; min-width: 200px; margin-bottom: 30px; box-shadow: inset 0 2px 4px rgba(0,0,0,0.3);">
                    ${otp}
                </div>
                <p style="color: #64748b; font-size: 12px; line-height: 1.6; margin-bottom: 0;">
                    Bu kod 10 dakika boyunca geçerlidir. Eğer bu talebi siz yapmadıysanız bu e-postayı güvenle görmezden gelebilirsiniz.
                </p>
            </div>
            <div style="margin-top: 24px; color: #475569; font-size: 11px; font-weight: 600; letter-spacing: 0.5px;">
                Fiora • Tüm Hakları Saklıdır
            </div>
        </div>
    `;

    // 1. Brevo Attempt (if API key provided)
    if (process.env.BREVO_API_KEY) {
        try {
            await axios.post('https://api.brevo.com/v3/smtp/email', {
                sender: { name: 'Fiora', email: process.env.BREVO_SENDER || 'fdnsmn00@gmail.com' },
                to: [{ email: email }],
                subject: "Fiora'ya Hoş Geldin!",
                htmlContent: htmlContent
            }, {
                headers: {
                    'api-key': process.env.BREVO_API_KEY,
                    'Content-Type': 'application/json'
                },
                timeout: 5000
            });
            console.log(`[BREVO] OTP email successfully sent to ${email}`);
            return;
        } catch (brevoErr) {
            const errorMsg = brevoErr.response?.data?.message || brevoErr.message;
            console.warn('[BREVO WARNING] Brevo delivery failed, attempting SMTP fallback:', errorMsg);
        }
    }

    // 2. Fallback to Gmail SMTP / Nodemailer
    if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        try {
            const transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: {
                    user: process.env.EMAIL_USER,
                    pass: process.env.EMAIL_PASS
                }
            });

            await transporter.sendMail({
                from: `"Fiora" <${process.env.EMAIL_USER}>`,
                to: email,
                subject: "Fiora'ya Hoş Geldin!",
                html: htmlContent
            });
            console.log(`[SMTP] OTP email successfully sent to ${email} via Gmail SMTP`);
            return;
        } catch (smtpErr) {
            console.error('[SMTP ERROR] Nodemailer delivery failed:', smtpErr.message);
            throw new Error(`E-posta gönderimi başarısız: ${smtpErr.message}`);
        }
    }

    throw new Error('E-posta servisi yapılandırılmamış (BREVO_API_KEY veya EMAIL_USER/EMAIL_PASS eksik).');
};


const GOOGLE_REVIEWER_EMAILS = new Set(['test@example.com', 'reviewer@fiorapp.com']);
const GOOGLE_REVIEWER_PHONES = new Set(['+10000000000']);
const GOOGLE_REVIEWER_OTP = '123456';

function isGoogleReviewerAccount(email, phone) {
    const normEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normPhone = typeof phone === 'string' ? phone.trim() : '';
    return (normEmail && GOOGLE_REVIEWER_EMAILS.has(normEmail)) || (normPhone && GOOGLE_REVIEWER_PHONES.has(normPhone));
}

app.post('/api/auth/request-otp', authLimiter, async (req, res) => {
    const { email, phone } = req.body;
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    const identifier = cleanEmail || cleanPhone;
    if (!identifier) return res.status(400).json({ error: 'Email veya Telefon gerekli.' });
    try {
        if (isGoogleReviewerAccount(cleanEmail, cleanPhone)) {
            console.log(`[AUTH] Google Reviewer OTP request bypassed for: ${identifier}`);
            return res.json({ success: true, message: 'OTP gönderildi.' });
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const expires = new Date(Date.now() + 10 * 60 * 1000);
        await db.query('DELETE FROM otps WHERE identifier = $1', [identifier]);
        await db.query('INSERT INTO otps (identifier, otp_code, expires_at) VALUES ($1, $2, $3)', [identifier, otp, expires]);
        if (process.env.NODE_ENV !== 'production') {
            console.log(`[AUTH] OTP generated for ${identifier}`);
        }
        
        if (cleanEmail) {
            await sendOtpEmail(cleanEmail, otp);
        }

        res.json({ success: true, message: 'OTP gönderildi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/verify-otp', authLimiter, async (req, res) => {
    const { email, phone, code, otp, deviceId } = req.body;
    const verifyCode = String(code || otp || '').trim();
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    const identifier = cleanEmail || cleanPhone;
    const isReviewerBypass = isGoogleReviewerAccount(cleanEmail, cleanPhone) && verifyCode === GOOGLE_REVIEWER_OTP;
    try {
        // --- GOOGLE REVIEWER BYPASS ---
        if (isReviewerBypass) {
            console.log('[AUTH] Google Reviewer Bypass triggered for:', identifier);
        } else {
            const otpRes = await db.query('SELECT * FROM otps WHERE identifier = $1 AND otp_code = $2 AND expires_at > NOW()', [identifier, verifyCode]);
            if (otpRes.rows.length === 0) return res.status(401).json({ error: 'Geçersiz veya süresi dolmuş kod.' });
            await db.query('DELETE FROM otps WHERE identifier = $1', [identifier]);
        }
        // --- END BYPASS ---
        let result;
        if (cleanEmail) {
            await db.query("UPDATE users SET email = NULL WHERE LOWER(email) = $1 AND account_status = 'deleted'", [cleanEmail]);
            result = await db.query("SELECT * FROM users WHERE LOWER(email) = $1 AND account_status != 'deleted'", [cleanEmail]);
        } else if (cleanPhone) {
            await db.query("UPDATE users SET phone = NULL WHERE phone = $1 AND account_status = 'deleted'", [cleanPhone]);
            result = await db.query("SELECT * FROM users WHERE phone = $1 AND account_status != 'deleted'", [cleanPhone]);
        }

        let user;
        let isNewUser = false;
        if (result.rows.length === 0) {
            isNewUser = true;
            if (deviceId && !isReviewerBypass) {
                const limitCheck = await db.query("SELECT count(*) FROM users WHERE device_id = $1 AND account_status != 'deleted'", [deviceId]);
                if (parseInt(limitCheck.rows[0].count, 10) >= 2) return res.status(403).json({ error: 'Bu cihazdan en fazla 2 hesap oluşturulabilir.' });
            }
            const username = isReviewerBypass
                ? 'google_reviewer_' + Math.floor(1000 + Math.random() * 9000)
                : (cleanEmail ? cleanEmail.split('@')[0] : 'user') + '_' + Math.floor(1000 + Math.random() * 9000);
            const insertResult = isReviewerBypass
                ? await db.query(
                    `INSERT INTO users (username, email, phone, role, balance, avatar_url, display_name, gender, gender_confirmed_at, age, onboarding_completed, device_id, account_status)
                     VALUES ($1, $2, $3, 'user', 500, 'https://via.placeholder.com/150', 'Google Reviewer', 'erkek', NOW(), 26, true, $4, 'active')
                     RETURNING *`,
                    [username, cleanEmail || null, cleanPhone || null, deviceId || null]
                )
                : await db.query(
                    "INSERT INTO users (username, email, role, balance, avatar_url, display_name, device_id, account_status) VALUES ($1, $2, 'user', 50, 'https://via.placeholder.com/150', $3, $4, 'active') RETURNING *",
                    [username, cleanEmail || null, cleanEmail ? cleanEmail.split('@')[0] : username, deviceId || null]
                );
            user = insertResult.rows[0];
            await saveOptionalRegistrationMeta(db, user.id, req.body);
            await touchUserSession(db, user.id, req.body);
            await logActivity(io, user.id, 'register', 'Yeni kullanıcı OTP ile kayıt oldu.');
            io.emit('new_user', sanitizeUser(user, req));
        } else {
            user = result.rows[0];
            if (isReviewerBypass) {
                const updatedRev = await db.query(
                    `UPDATE users
                     SET onboarding_completed = true,
                         gender = COALESCE(NULLIF(gender, ''), 'erkek'),
                         gender_confirmed_at = COALESCE(gender_confirmed_at, NOW()),
                         age = COALESCE(age, 26),
                         balance = GREATEST(COALESCE(balance, 0), 500)
                     WHERE id = $1
                     RETURNING *`,
                    [user.id]
                );
                if (updatedRev.rows[0]) user = updatedRev.rows[0];
            }
            await saveOptionalRegistrationMeta(db, user.id, req.body);
            await touchUserSession(db, user.id, req.body);
            logActivity(io, user.id, 'login', 'Kullanıcı OTP ile giriş yaptı.');
        }
        const userStatus = user.status || user.account_status || 'active';
        if (userStatus === 'deleted') return res.status(403).json({ error: 'Bu hesap silinmiş.' });
        const banState = await checkAndResolveBanStatus(db, user);
        if (banState.banned) {
            return res.status(403).json({
                error: banState.message,
                code: 'ACCOUNT_BANNED',
                account_status: 'banned',
                ban_expires_at: banState.ban_expires_at,
            });
        }
        const token = jwt.sign({ id: user.id, username: user.username, role: user.role, display_name: user.display_name, avatar_url: user.avatar_url }, SECRET_KEY, { expiresIn: '30d' });
        res.json({ user: sanitizeUser(user, req), token, isNewUser });
    } catch (err) {
        console.error("OTP Verify Error:", err.message);
        res.status(500).json({ error: 'Giriş işlemi sırasında bir hata oluştu.' });
    }
});

app.get('/api/me', authenticateToken, (req, res) => {
    res.json({
        id: req.user.id,
        username: req.user.username,
        email: req.user.email,
        role: req.user.role,
        avatar_url: req.user.avatar_url,
        display_name: req.user.display_name,
        onboarding_completed: req.user.onboarding_completed
    });
});

app.get('/api/operators', async (req, res) => {
    try {
        const { gender, page = 1, limit = 20, tab = 'Önerilen' } = req.query;
        let enforcedGender = null;
        let isAdmin = false;

        // If an authenticated user token is provided, enforce opposite gender rule strictly (except for admins)
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];
        if (token) {
            try {
                const decoded = jwt.verify(token, SECRET_KEY);
                if (['admin', 'super_admin', 'moderator'].includes(decoded.role)) {
                    isAdmin = true;
                } else {
                    const userGenderRaw = (decoded.gender || '').toString().toLowerCase().trim();
                    const userGender = ['kadin', 'kadın', 'female', 'woman'].includes(userGenderRaw) ? 'kadin' : 'erkek';
                    enforcedGender = userGender === 'kadin' ? 'erkek' : 'kadin';
                    if (gender) {
                        console.warn(`[OPERATORS SECURITY] User ${decoded.id} (${userGender}) tried to send gender filter "${gender}". Overridden by opposite gender rule (${enforcedGender}).`);
                    }
                }
            } catch (e) {
                // Invalid token, proceed
            }
        }

        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = isAdmin ? Math.max(1, parseInt(limit) || 1000) : Math.min(30, Math.max(1, parseInt(limit) || 20));
        const offset = (pageNum - 1) * limitNum;

        console.log(`[OPERATORS] Fetching. EnforcedGender: ${enforcedGender || gender || 'all'}, Tab: ${tab}, Page: ${pageNum}, Limit: ${limitNum}, IsAdmin: ${isAdmin}`);

        let query = `
            SELECT 
                u.id, 
                COALESCE(u.display_name, u.username) as name, 
                u.avatar_url, u.gender, u.age, u.vip_level, u.job, u.relationship, u.zodiac, u.interests, u.role, u.boy, u.city,
                o.category, o.rating, o.is_online, 
                COALESCE(o.bio, u.bio) as bio, o.photos,
                EXISTS(SELECT 1 FROM stories s WHERE s.operator_id = u.id AND s.expires_at > NOW()) as has_active_story,
                un.expires_at as nobility_expires_at, 
                nt.key as nobility_key, 
                nt.name as nobility_name, 
                nt.level as nobility_level, 
                nt.badge_url as nobility_badge_url, 
                nt.name_color as nobility_name_color,
                a.name as agency_name
            FROM users u
            JOIN operators o ON u.id::TEXT = o.user_id::TEXT
            LEFT JOIN user_nobility un ON u.id::TEXT = un.user_id::TEXT AND un.is_active = TRUE AND un.expires_at > NOW()
            LEFT JOIN nobility_titles nt ON un.title_id = nt.id
            LEFT JOIN agencies a ON u.agency_id::text = a.id::text
            WHERE u.account_status = 'active'
              AND u.role = 'operator'
        `;

        let params = [];
        let paramCount = 1;

        if (enforcedGender) {
            query += ` AND (u.gender = $${paramCount} OR u.gender = 'coin_bayisi') `;
            params.push(enforcedGender);
            paramCount++;
        } else if (gender === 'erkek' || gender === 'kadin' || gender === 'male' || gender === 'female') {
            const normalizedGender = (gender === 'male' || gender === 'erkek') ? 'erkek' : 'kadin';
            query += ` AND (u.gender = $${paramCount} OR u.gender = 'coin_bayisi') `;
            params.push(normalizedGender);
            paramCount++;
        }

        let orderByClause = '';
        if (tab === 'Yeni') {
            orderByClause = 'ORDER BY u.created_at DESC, u.id DESC';
        } else if (tab === 'Popüler') {
            orderByClause = 'ORDER BY u.vip_level DESC, o.rating DESC NULLS LAST, u.created_at DESC, u.id DESC';
        } else {
            orderByClause = 'ORDER BY o.is_online DESC NULLS LAST, (u.created_at >= NOW() - INTERVAL \'3 days\') DESC, (coalesce(cardinality(o.photos), 0) > 0) DESC, u.created_at DESC, u.id DESC';
        }

        query += ` ${orderByClause} LIMIT $${paramCount} OFFSET $${paramCount + 1}`;
        params.push(limitNum, offset);

        const result = await db.query(query, params);

        const rows = result.rows.map(row => ({
            ...sanitizeUser(row, req),
            is_online: isProfileOnline({ ...row, is_operator: true }),
        }));
        if (tab !== 'Yeni' && tab !== 'Popüler') {
            rows.sort((a, b) => Number(b.is_online) - Number(a.is_online));
        }
        res.json(rows);
    } catch (err) {
        console.error("❌ [OPERATORS ERROR]:", err);
        res.status(500).json({
            error: "Operators fetch failed",
            message: err.message,
            code: err.code,
            detail: err.detail
        });
    }
});

// GET ACTIVE COIN DEALER PROFILE
app.get('/api/operators/coin-dealer', async (req, res) => {
    try {
        const result = await db.query(
            `SELECT u.id, COALESCE(u.display_name, u.name, u.username) as name,
                    u.avatar_url, u.gender, u.age, u.vip_level, u.job, u.role, u.city,
                    o.category, o.rating, o.is_online, COALESCE(o.bio, u.bio) as bio, o.photos
             FROM users u
             LEFT JOIN operators o ON u.id::TEXT = o.user_id::TEXT
             WHERE u.account_status = 'active'
               AND (u.gender = 'coin_bayisi' OR LOWER(COALESCE(u.display_name, u.name, u.username, '')) LIKE '%coin bayi%')
             ORDER BY (u.gender = 'coin_bayisi') DESC, o.is_online DESC NULLS LAST, u.created_at DESC
             LIMIT 1`
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Aktif coin bayisi bulunamadı.' });
        }
        const row = result.rows[0];
        res.json({
            ...sanitizeUser(row, req),
            is_online: isProfileOnline({ ...row, is_operator: true }),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET SINGLE OPERATOR
app.get('/api/operators/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const result = await db.query(
            `SELECT o.*, u.avatar_url, u.city, u.display_name, u.name, u.gender, u.age, u.vip_level, u.job, u.relationship, u.zodiac, u.interests
             FROM operators o
             JOIN users u ON u.id::text = o.user_id::text
             WHERE o.user_id::text = $1`,
            [id]
        );

        if (result.rows.length === 0) {
            // Not an operator, but return empty photos to avoid 404 in ProfileScreen
            return res.json({ photos: [] });
        }

        const op = sanitizeUser(result.rows[0], req);
        res.json({
            ...op,
            is_online: isProfileOnline({ ...op, id: op.user_id, role: 'operator', is_operator: true }),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UNIFIED DISCOVERY (Operators + Users of opposite gender)
app.get('/api/discovery', authenticateToken, async (req, res) => {
    try {
        const userGenderRaw = (req.user.gender || '').toString().toLowerCase().trim();
        const userGender = ['kadin', 'kadın', 'female', 'woman'].includes(userGenderRaw) ? 'kadin' : 'erkek';
        
        // STRICT TARGET GENDER: Determined strictly by user's registered gender in token
        // Men see women; Women see men. Coin dealers are handled as exception.
        const targetGender = userGender === 'kadin' ? 'erkek' : 'kadin';
        
        const { page = 1, limit = 20, gender: filterGender, tab: rawTab } = req.query;

        // Security check: Ignore and log any attempt to override targetGender via query parameter
        if (filterGender) {
            console.warn(`[DISCOVERY SECURITY] User ${req.user.id} (${userGender}) attempted to send gender filter "${filterGender}". Parameter IGNORED. Strict opposite gender (${targetGender}) enforced.`);
        }

        // Tab validation
        const tab = resolveTab(rawTab);
        if (!tab) {
            console.warn(`[DISCOVERY] Invalid tab received: "${rawTab}" from User ${req.user.id}. Returning HTTP 400.`);
            return res.status(400).json({
                error: 'Geçersiz sekme parametresi.',
                received: rawTab,
                validTabs: VALID_TABS
            });
        }

        const pageNum = Math.max(1, parseInt(page) || 1);
        const requestedLimit = parseInt(limit) || 20;
        const limitNum = Math.min(30, Math.max(1, requestedLimit)); // Upper bounded at 30
        const offset = (pageNum - 1) * limitNum;
        const userId = req.user.id;

        console.log(`[DISCOVERY] User ${userId} (${userGender}) -> Target: ${targetGender}. Tab: ${tab}, Page: ${pageNum}, Limit: ${limitNum}`);

        const panelActive = isPanelActive();
        const onlineSocketIds = getOnlineSocketUserIds();
        const activeUserChatOpIds = new Set();
        let effectiveOnlineIds = onlineSocketIds;
        if (panelActive) {
            const [rotatedOpIds, recentChatOpsRes] = await Promise.all([
                getRotatedOnlineOperatorIds(db),
                db.query(`
                    SELECT DISTINCT c.operator_id::text AS op_id
                    FROM chats c
                    JOIN messages m ON m.chat_id = c.id
                    WHERE c.user_id::text = $1::text
                      AND c.operator_id IS NOT NULL
                      AND m.sender_id::text = $1::text
                      AND m.created_at >= NOW() - INTERVAL '12 hours'
                `, [userId]).catch(() => ({ rows: [] }))
            ]);
            (recentChatOpsRes.rows || []).forEach((r) => {
                if (r.op_id) activeUserChatOpIds.add(String(r.op_id));
            });
            effectiveOnlineIds = Array.from(new Set([
                ...onlineSocketIds,
                ...rotatedOpIds,
                ...activeUserChatOpIds,
            ]));
        }
        const liveOnlineSql = `(u.id::text = ANY($5::text[]) OR ($6::boolean AND u.gender = 'coin_bayisi'))`;
        let usesLiveOnlineSql = false;

        let whereClause = `WHERE (LOWER(u.gender) = LOWER($1) OR u.gender = 'coin_bayisi' OR (LOWER($1) = 'kadin' AND LOWER(u.gender) IN ('kadin', 'kadın', 'female')) OR (LOWER($1) = 'erkek' AND LOWER(u.gender) IN ('erkek', 'male'))) AND u.role NOT IN ('admin', 'super_admin', 'moderator', 'staff') AND (u.gender_confirmed_at IS NOT NULL OR u.role = 'operator' OR u.gender = 'coin_bayisi') AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = $2 UNION SELECT blocker_id FROM blocks WHERE blocked_id = $2)`;

        let orderByClause = '';
        if (tab === 'Yeni') {
            orderByClause = 'ORDER BY u.created_at DESC, u.id DESC';
        } else if (tab === 'Popüler') {
            orderByClause = 'ORDER BY u.vip_level DESC, o.rating DESC NULLS LAST, u.created_at DESC, u.id DESC';
        } else if (tab === 'Çevrimiçi') {
            whereClause += ` AND ${liveOnlineSql}`;
            usesLiveOnlineSql = true;
            orderByClause = 'ORDER BY o.last_active_at DESC NULLS LAST, u.vip_level DESC, u.created_at DESC, u.id DESC';
        } else {
            // "Önerilen" or Default: Online -> New User (3 Days) -> Boosted -> VIP levels
            usesLiveOnlineSql = true;
            orderByClause = `ORDER BY ${liveOnlineSql} DESC, (u.created_at >= NOW() - INTERVAL '3 days') DESC, COALESCE(active_boosts.val, FALSE) DESC, u.vip_level DESC, (coalesce(cardinality(o.photos), 0) > 0) DESC, u.created_at DESC, u.id DESC`;
        }

        const query = `
            SELECT 
                u.id, 
                COALESCE(u.display_name, u.username) as name, 
                u.avatar_url, 
                u.gender, 
                u.age, 
                u.vip_level, 
                u.job,
                u.relationship,
                u.zodiac,
                u.interests,
                u.role,
                u.boy,
                u.city,
                o.category, 
                o.rating, 
                o.is_online, 
                COALESCE(o.bio, u.bio) as bio, 
                o.photos,
                CASE WHEN o.user_id IS NOT NULL THEN TRUE ELSE FALSE END as is_operator,
                COALESCE(active_stories.val, FALSE) as has_active_story,
                COALESCE(active_boosts.val, FALSE) as is_boosted,
                un.expires_at as nobility_expires_at, 
                nt.key as nobility_key, 
                nt.name as nobility_name, 
                nt.level as nobility_level, 
                nt.badge_url as nobility_badge_url, 
                nt.name_color as nobility_name_color,
                a.name as agency_name
            FROM users u
            LEFT JOIN operators o ON u.id = o.user_id
            LEFT JOIN user_nobility un ON u.id = un.user_id AND un.is_active = TRUE AND un.expires_at > NOW()
            LEFT JOIN nobility_titles nt ON un.title_id = nt.id
            LEFT JOIN agencies a ON u.agency_id::text = a.id::text
            LEFT JOIN LATERAL (
                SELECT TRUE as val FROM boosts b WHERE b.user_id = u.id AND b.end_time > NOW() LIMIT 1
            ) active_boosts ON TRUE
            LEFT JOIN LATERAL (
                SELECT TRUE as val FROM stories s WHERE s.operator_id = u.id AND s.expires_at > NOW() LIMIT 1
            ) active_stories ON TRUE
            ${whereClause}
              AND u.id != $2
              AND u.account_status = 'active'
            ${orderByClause}
            LIMIT $3 OFFSET $4
        `;

        const queryParams = usesLiveOnlineSql
            ? [targetGender, userId, limitNum, offset, effectiveOnlineIds, panelActive]
            : [targetGender, userId, limitNum, offset];
        const startTime = Date.now();
        const result = await db.query(query, queryParams);
        const duration = Date.now() - startTime;
        
        if (duration > 300) {
            console.warn(`[PERFORMANCE WARNING] Discovery query for tab "${tab}" took ${duration}ms!`);
        }

        const rows = result.rows.map(row => {
            let parsedPhotos = [];
            if (row.photos) {
                if (typeof row.photos === 'string') {
                    try {
                        parsedPhotos = JSON.parse(row.photos);
                    } catch (e) {
                        parsedPhotos = row.photos.replace(/[{}]/g, '').split(',').map(s => s.trim().replace(/"/g, ''));
                    }
                } else if (Array.isArray(row.photos)) {
                    parsedPhotos = row.photos;
                }
            }
            return {
                ...row,
                is_online: isProfileOnline({
                    ...row,
                    has_active_user_chat: activeUserChatOpIds.has(String(row.id)),
                }),
                photos: parsedPhotos,
                avatar_url: row.avatar_url || (parsedPhotos.length > 0 ? parsedPhotos[0] : null)
            };
        });

        const sanitizedRows = rows.map(r => sanitizeUser(r, req));
        res.json({
            data: sanitizedRows,
            hasMore: sanitizedRows.length >= limitNum,
            page: pageNum,
            limit: limitNum
        });
    } catch (err) {
        console.error("❌ [DISCOVERY ERROR]:", err);
        res.status(500).json({
            error: "Discovery failed",
            message: err.message,
            detail: err.detail,
            hint: err.hint,
            code: err.code
        });
    }
});

// LEADERBOARD ENDPOINT (Admin Panelinden Oluşturulan Gerçek Operatör Profilleri)
app.get('/api/leaderboard', async (req, res) => {
    try {
        const { period = 'Haftalık', limit = 30 } = req.query;
        const limitNum = Math.min(50, Math.max(10, parseInt(limit) || 30));

        // Admin panelinden oluşturulan aktif operatör profillerini çek
        const query = `
            SELECT 
                u.id,
                COALESCE(u.display_name, u.username) as name,
                u.avatar_url,
                u.vip_level,
                u.gender,
                COALESCE(o.rating, 4.5) as rating,
                o.category,
                o.photos,
                COALESCE(o.is_online, true) as is_online,
                COALESCE(o.bio, u.bio) as bio
            FROM users u
            JOIN operators o ON u.id = o.user_id
            WHERE u.role = 'operator' 
              AND u.account_status = 'active'
              AND u.avatar_url IS NOT NULL 
              AND u.avatar_url != ''
            ORDER BY RANDOM()
            LIMIT $1
        `;
        const result = await db.query(query, [limitNum]);
        let operators = result.rows;

        // Fallback: Eğer avatarı olan operatör 10'dan azsa tüm operatörleri çek
        if (operators.length < 10) {
            const fallback = await db.query(`
                SELECT 
                    u.id,
                    COALESCE(u.display_name, u.username) as name,
                    COALESCE(u.avatar_url, 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400') as avatar_url,
                    u.vip_level,
                    u.gender,
                    COALESCE(o.rating, 4.5) as rating,
                    o.category,
                    COALESCE(o.is_online, true) as is_online,
                    COALESCE(o.bio, u.bio) as bio
                FROM users u
                LEFT JOIN operators o ON u.id = o.user_id
                WHERE u.role = 'operator' AND u.account_status = 'active'
                ORDER BY RANDOM()
                LIMIT $1
            `, [limitNum]);
            operators = fallback.rows;
        }

        // Skor aralığı (Döneme göre doğal ve gerçekçi dağılım)
        let baseHigh = 75000;
        let baseLow = 25000;
        if (period === 'Günlük') {
            baseHigh = 28000;
            baseLow = 8000;
        } else if (period === 'Tüm Zamanlar') {
            baseHigh = 195000;
            baseLow = 65000;
        }

        const step = (baseHigh - baseLow) / Math.max(1, operators.length);
        const ranked = operators.map((op, index) => {
            const jitter = Math.floor(Math.random() * (step * 0.4)) - (step * 0.2);
            const rawScore = Math.max(1000, Math.round(baseHigh - (index * step) + jitter));
            return {
                id: op.id,
                name: op.name,
                avatar: op.avatar_url,
                level: op.vip_level || (operators.length - index > 20 ? 1 : Math.min(6, Math.floor(Math.random() * 5) + 1)),
                gender: op.gender,
                category: op.category,
                is_online: isProfileOnline({ ...op, role: 'operator', is_operator: true }),
                bio: op.bio,
                rank: index + 1,
                rawScore: rawScore,
                score: rawScore.toLocaleString('tr-TR')
            };
        });

        // Azalan puana göre sırala ve rank numaralarını kesinleştir
        ranked.sort((a, b) => b.rawScore - a.rawScore);
        ranked.forEach((r, idx) => { r.rank = idx + 1; });

        res.json({
            success: true,
            period,
            count: ranked.length,
            data: ranked
        });
    } catch (err) {
        console.error('[LEADERBOARD ERROR]:', err);
        res.status(500).json({ error: 'Liderlik tablosu yüklenemedi.' });
    }
});

// HEALTH CHECK
app.get('/api/health', async (req, res) => {
    try {
        const dbCheck = await db.query('SELECT 1');
        res.json({
            status: 'ok',
            db: 'connected',
            timestamp: new Date()
        });
    } catch (err) {
        console.error('[HEALTH] DB Connection Failed:', err.message);
        res.status(500).json({
            status: 'error',
            db: 'disconnected',
            error: err.message,
            timestamp: new Date()
        });
    }
});


app.get('/api/diag-logs', authenticateToken, authorizeRole('admin', 'super_admin'), (req, res) => {
    res.json({
        env: {
            NODE_ENV: process.env.NODE_ENV,
            RTC_PROVIDER: process.env.RTC_PROVIDER,
            AGORA_APP_ID_CONFIGURED: Boolean(process.env.AGORA_APP_ID),
            AGORA_APP_CERTIFICATE_CONFIGURED: Boolean(process.env.AGORA_APP_CERTIFICATE)
        },
        logs: global.payoutLogs || []
    });
});
// --- PING (KEEP-ALIVE) ENDPOINTS ---
app.get('/api/ping', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.head('/api/ping', (req, res) => res.status(200).end());
app.get('/ping', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.head('/ping', (req, res) => res.status(200).end());

app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', socialRoutes);
app.use('/api', require('./routes/deletionRequests'));
app.use('/api/games', require('./routes/gameRoutes'));

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/rooms', roomsRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/messages', messageRoutes);

app.use('/api', authRoutes); // Proxy for /api/me /api/login etc
app.use('/api', webhooksRoutes); // Public Webhooks
app.use('/api/favorites', favoritesRoutes);
app.use('/api/views', viewsRoutes);
app.use('/api/boosts', boostsRoutes);
app.use('/api/operators', adminOperatorsRoutes);
app.use('/api', agencyRoutes);
app.use('/api/starter-pack', starterPackRoutes);
app.use('/api/families', familyRoutes);
app.use('/api/nobility', nobilityRoutes);
app.use('/api/store', storeRoutes);
app.use('/api/vip', vipRoutes);
app.use('/api/admin/crm', adminCrmRoutes);
app.use('/api/admin/locked-photos', adminLockedPhotosRoutes);
app.use('/api/admin/first-buyer-promise', adminFirstBuyerPromiseRoutes);
app.use('/api/admin/coin-idle', adminCoinIdleRoutes);
app.use('/api/admin/auto-engagement', adminAutoEngagementRoutes);
app.use('/api/admin/coin-depleted-photo', adminCoinDepletedPhotoRoutes);
app.use('/api/daily-streak', dailyStreakRoutes);
app.use('/api/destiny-match', destinyMatchRoutes);
app.use('/api/profile-completion', profileCompletionRoutes);
app.use('/api/admin', adminInsightsRouter);
app.use('/api/cron', cronInsightsRouter);

// TEMPORARY: Fix Genders Route
app.get('/api/admin/fix-genders', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const MALE_NAMES = ['Mustafa', 'Furkan', 'Ahmet', 'Mehmet', 'Ali', 'Veli', 'Can', 'Murat', 'Hakan', 'Emre', 'Burak', 'Volkan', 'Gökhan', 'Serkan', 'Ömer', 'Osman', 'İbrahim', 'Halil', 'Ramadan', 'Ramazan', 'Fırat', 'Mert', 'Yiğit', 'Arda'];
        const FEMALE_NAMES = ['Ayşe', 'Fatma', 'Su', 'Esma', 'Emriye', 'Zeynep', 'Elif', 'Merve', 'Selin', 'Ece', 'Aslı', 'Deniz', 'Güneş', 'Buse', 'Hazal', 'Simge', 'İrem', 'Ceren', 'Dilara', 'Bahar'];

        let maleCount = 0;
        let femaleCount = 0;

        for (const name of MALE_NAMES) {
            const r = await db.query(
                "UPDATE users SET gender = 'erkek' WHERE (display_name ILIKE $1 OR username ILIKE $1) AND gender != 'erkek' AND gender != 'coin_bayisi'",
                [`%${name}%`]
            );
            maleCount += r.rowCount;
        }

        for (const name of FEMALE_NAMES) {
            const r = await db.query(
                "UPDATE users SET gender = 'kadin' WHERE (display_name ILIKE $1 OR username ILIKE $1) AND gender != 'kadin' AND gender != 'coin_bayisi'",
                [`%${name}%`]
            );
            femaleCount += r.rowCount;
        }

        res.json({ message: 'Genders fixed', updated_male: maleCount, updated_female: femaleCount });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

let adminPaymentsCache = { data: null, limit: 0, expiresAt: 0 };
let adminPaymentsIdxEnsured = false;

function ensurePaymentsPerfIndexesOnce() {
    if (adminPaymentsIdxEnsured) return;
    adminPaymentsIdxEnsured = true;
    setImmediate(() => {
        db.query('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payments_created_at_desc ON payments (created_at DESC)').catch(() => {});
        db.query('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_chats_user_id_text ON chats ((user_id::text))').catch(() => {});
        db.query('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_chat_created_desc ON messages (chat_id, created_at DESC)').catch(() => {});
    });
}

app.get('/api/admin/payments', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        ensurePaymentsPerfIndexesOnce();
        await ensureMessageAttributionColumns().catch((e) => console.warn('[ADMIN_PAYMENTS] ensureMessageAttributionColumns warn:', e.message));
        const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
        const forceRefresh = req.query.refresh === '1';

        if (!forceRefresh && adminPaymentsCache.data && adminPaymentsCache.limit === limit && Date.now() < adminPaymentsCache.expiresAt) {
            return res.json(adminPaymentsCache.data);
        }

        // Materialize ONLY the top-N recent payments first so LATERAL attribution never scans the entire payments table
        const baseCtes = `
            WITH recent_payments AS MATERIALIZED (
                SELECT *
                FROM payments
                ORDER BY created_at DESC
                LIMIT $1
            ),
            pkg_by_price AS (
                SELECT DISTINCT ON (price::numeric) price::numeric AS price_num, name
                FROM coin_packages
                ORDER BY price::numeric, id ASC
            )
        `;
        const baseSelect = `
            SELECT
                p.*,
                COALESCE(u.display_name, u.username, 'Bilinmeyen') as user_name,
                u.email,
                COALESCE(p.coin_amount, cp.coins, 0) as coin_amount,
                COALESCE(p.package_name_snapshot, cp.name, pbp.name, CONCAT(COALESCE(p.coin_amount, cp.coins, 0), ' Coin')) as package_name
        `;
        try {
            const query = `
                ${baseCtes}
                ${baseSelect},
                ${PAYMENT_ATTRIBUTION_SELECT}
                FROM recent_payments p
                LEFT JOIN users u ON p.user_id = u.id
                LEFT JOIN coin_packages cp ON p.package_id = cp.id
                LEFT JOIN pkg_by_price pbp ON p.package_name_snapshot IS NULL AND cp.name IS NULL AND pbp.price_num = p.amount::numeric
                ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
                ORDER BY p.created_at DESC
            `;
            const result = await db.query(query, [limit]);
            adminPaymentsCache = { data: result.rows, limit, expiresAt: Date.now() + 8000 };
            return res.json(result.rows);
        } catch (attrErr) {
            console.error('[ADMIN_PAYMENTS] Attribution query failed, using fallback:', attrErr.message);
            const fallbackQuery = `
                ${baseCtes}
                ${baseSelect}
                FROM recent_payments p
                LEFT JOIN users u ON p.user_id::text = u.id::text
                LEFT JOIN coin_packages cp ON p.package_id::text = cp.id::text
                LEFT JOIN pkg_by_price pbp ON p.package_name_snapshot IS NULL AND cp.name IS NULL AND pbp.price_num = p.amount::numeric
                ORDER BY p.created_at DESC
            `;
            const fallbackRes = await db.query(fallbackQuery, [limit]);
            adminPaymentsCache = { data: fallbackRes.rows, limit, expiresAt: Date.now() + 8000 };
            return res.json(fallbackRes.rows);
        }
    } catch (err) {
        console.error('[ADMIN_PAYMENTS] Fatal error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUBLIC OFFERINGS (For mobile app fallback)
app.get('/api/offerings', async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM coin_packages WHERE is_active = true ORDER BY price ASC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ADMIN PACKAGE MANAGEMENT
app.get('/api/admin/packages', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM coin_packages ORDER BY price ASC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/packages', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { name, coins, price, revenuecat_id, is_active, is_popular, description } = req.body;
    try {
        const result = await db.query(
            'INSERT INTO coin_packages (name, coins, price, revenuecat_id, is_active, is_popular, description) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
            [name, coins, price, revenuecat_id, is_active !== false, is_popular || false, description || null]
        );
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/packages/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    const { name, coins, price, revenuecat_id, is_active, is_popular, description } = req.body;
    try {
        const result = await db.query(
            `UPDATE coin_packages 
             SET name = COALESCE($1, name), 
                 coins = COALESCE($2, coins), 
                 price = COALESCE($3, price),
                 revenuecat_id = COALESCE($4, revenuecat_id),
                 is_active = COALESCE($5, is_active),
                 is_popular = COALESCE($6, is_popular),
                 description = COALESCE($7, description)
             WHERE id = $8 RETURNING *`,
            [name, coins, price, revenuecat_id, is_active, is_popular, description, id]
        );
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/packages/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    try {
        // Soft delete or hard delete? Admin panel use hard delete usually for packages
        await db.query('DELETE FROM coin_packages WHERE id = $1', [id]);
        res.json({ success: true, message: 'Paket silindi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CLOUDINARY UPLOAD ENDPOINT
app.post(['/api/media-upload-legacy', '/api/upload'], (req, res, next) => {
    upload.single('file')(req, res, (err) => {
        if (err instanceof multer.MulterError) {
            console.error('[MULTER ERROR]:', err);
            return res.status(500).json({ error: 'Multer Error: ' + err.message, details: err });
        } else if (err) {
            console.error('[UPLOAD UNKNOWN ERROR]:', err);
            return res.status(500).json({ error: 'Upload Error: ' + err.message, details: err });
        }
        next();
    });
}, async (req, res) => {
    try {
        console.log('[UPLOAD] Request received. File:', req.file);

        if (!req.file) {
            console.error('[UPLOAD ERROR] No file received via Multer.');
            return res.status(400).json({ error: 'Dosya yüklenemedi (req.file is empty).' });
        }

        const uploadResult = await uploadMediaWithCloudFallback({
            file: req.file,
            folder: 'dating_app_uploads',
            req,
            useLegacyCloudinaryOpts: true,
        });

        res.json({ url: uploadResult.url, provider: uploadResult.provider });
    } catch (err) {
        console.error('[UPLOAD CRITICAL ERROR]:', err);
        res.status(500).json({
            error: 'Sunucu Hatası: ' + err.message,
            stack: err.stack,
            details: JSON.stringify(err, Object.getOwnPropertyNames(err))
        });
    }
});

// Serve Admin Panel index.html for unknown /admin routes (SPA support)
app.get('/admin/*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public/admin', 'index.html'));
});

// Helper: Sanitize User (Rewrite URLs)
// Helper: Log Activity & Emit Socket Event
// --- REST API ROUTES ---

// SYNC ALBUMS (One-time migration to move approved photos to users table)
app.get('/api/admin/sync-albums', async (req, res) => {
    try {
        const approved = await db.query("SELECT user_id, url FROM pending_photos WHERE type = 'album' AND status = 'approved'");
        let count = 0;
        
        for (const photo of approved.rows) {
            // Check if photo already in users.photos
            const userRes = await db.query('SELECT photos FROM users WHERE id = $1', [photo.user_id]);
            if (userRes.rows.length > 0) {
                const photos = userRes.rows[0].photos || [];
                if (!photos.includes(photo.url)) {
                    await db.query(
                        'UPDATE users SET photos = array_append(COALESCE(photos, \'{}\'), $1) WHERE id = $2',
                        [photo.url, photo.user_id]
                    );
                    count++;
                }
            }
        }
        
        res.json({ success: true, migrated_count: count });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Gender confirmation endpoint
app.put('/api/users/:id/gender-confirm', authenticateToken, async (req, res) => {
    const { id } = req.params;
    let { gender } = req.body;
    
    if (String(req.user.id).toLowerCase() !== String(id).toLowerCase() && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        console.warn(`[GENDER-CONFIRM] Auth failed. Token ID: ${req.user.id} (${typeof req.user.id}), Param ID: ${id} (${typeof id})`);
        return res.status(403).json({ error: 'Yetkisiz işlem.' });
    }

    gender = (gender || '').toString().trim().toLowerCase();
    if (gender !== 'erkek' && gender !== 'kadin') {
        return res.status(400).json({ error: 'Sadece erkek veya kadın seçilebilir.' });
    }

    try {
        const userCheck = await db.query('SELECT gender, gender_confirmed_at FROM users WHERE id = $1', [id]);
        if (userCheck.rows.length === 0) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        
        if (userCheck.rows[0].gender_confirmed_at) {
            return res.status(400).json({ error: 'Cinsiyetinizi daha önce doğruladınız, tekrar değiştiremezsiniz.' });
        }

        const oldGender = userCheck.rows[0].gender;
        const result = await db.query(`
            UPDATE users 
            SET gender = $1, gender_confirmed_at = CURRENT_TIMESTAMP
            WHERE id = $2 
            RETURNING *
        `, [gender, id]);

        if (oldGender !== gender) {
            await db.query(`
                INSERT INTO gender_changes (user_id, old_gender, new_gender, source)
                VALUES ($1, $2, $3, 'confirm')
            `, [id, oldGender, gender]);
        }

        res.json(sanitizeUser(result.rows[0], req));
    } catch (err) {
        console.error('Gender confirm error:', err);
        res.status(500).json({ error: 'Sunucu hatası. (Migration uygulanmadıysa bu hata normaldir)' });
    }
});

app.put('/api/users/:id/profile', authenticateToken, async (req, res) => {
    const { id } = req.params;

    // Authorization check: User can update own profile, Admins can update any
    if (req.user.id.toString() !== id.toString() && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem. Başkasının profilini güncelleyemezsiniz.' });
    }
    const { display_name, name, bio, avatar_url, gender, interests, onboarding_completed, relationship, zodiac, age, city } = req.body;

    if (age !== undefined && age !== null && age !== '') {
        const ageCheck = validateAge(age);
        if (!ageCheck.valid) return res.status(400).json({ error: ageCheck.error });
    }

    // STRICT MANDATORY GENDER ENFORCEMENT
    const normalizedGender = (gender || '').toString().trim().toLowerCase();
    if (onboarding_completed) {
        if (!normalizedGender || (normalizedGender !== 'erkek' && normalizedGender !== 'kadin')) {
            return res.status(400).json({ error: 'Cinsiyet seçimi zorunludur. Lütfen Erkek veya Kadın seçeneğini belirleyiniz.' });
        }
    }

    // Check text for phone numbers / forbidden words
    const nameToCheck = display_name || name;
    if (nameToCheck) {
        const check = checkProfileText(nameToCheck);
        if (!check.safe) {
            return res.status(400).json({ error: `Adınızda uygunsuz içerik tespit edildi: ${check.reason}` });
        }
    }
    if (bio) {
        const check = checkProfileText(bio);
        if (!check.safe) {
            return res.status(400).json({ error: check.reason });
        }
    }
    if (req.body?.avatar_url && req.user.role !== 'admin' && req.user.role !== 'super_admin') {
        const photoCheck = await checkPhotoSecurity(req.body.avatar_url);
        if (!photoCheck.safe) {
            return res.status(400).json({ error: photoCheck.reason || 'Uygunsuz profil fotoğrafı tespit edildi.' });
        }
    }

    // Synchronize
    const finalDisplayName = req.body.display_name || req.body.name;
    const finalName = req.body.name || req.body.display_name;

    try {
        // Relaxed ID validation: Allow UUIDs or integer strings
        const isValidId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || /^\d+$/.test(id);

        console.log(`[PROFILE_UPDATE] Validating ID: "${id}" | isValid: ${isValidId}`);

        if (!id || !isValidId) {
            console.error(`[PROFILE_UPDATE] Invalid ID format received: "${id}" (Type: ${typeof id})`);
            return res.status(400).json({
                error: 'Geçersiz Kullanıcı ID formatı.',
                details: `Beklenen: UUID veya Sayı. Alınan: "${id}"`,
                debug_id: id
            });
        }

        console.log(`[PROFILE_UPDATE] Updating profile for user: ${id}`);
        console.log('[PROFILE_UPDATE] Body:', JSON.stringify(req.body, null, 2));

        const currentUserCheck = await db.query('SELECT gender, gender_change_count FROM users WHERE id = $1', [id]);
        let genderToUpdate = req.body.gender || null;
        let updateChangeCount = false;

        if (currentUserCheck.rows.length > 0) {
            const currentData = currentUserCheck.rows[0];
            // Eğer gender değişiyorsa kontrol et
            if (genderToUpdate && genderToUpdate !== currentData.gender) {
                // If they are already 'erkek' or 'kadin', block the change via profile edit.
                // They can only change it via gender-confirm modal if not yet confirmed.
                if (currentData.gender === 'erkek' || currentData.gender === 'kadin') {
                    return res.status(400).json({ error: 'Cinsiyetinizi daha önce belirlediğiniz için değiştiremezsiniz. Lütfen destek ekibine başvurun.' });
                }

                if (currentData.gender_change_count >= 1) {
                    return res.status(400).json({ error: 'Cinsiyet değişikliği hakkınız dolmuştur. Destek ekibine yazın.' });
                } else {
                    updateChangeCount = true;
                    // Log the change
                    try {
                        await db.query(`
                            INSERT INTO gender_changes (user_id, old_gender, new_gender, source)
                            VALUES ($1, $2, $3, 'profile_edit')
                        `, [id, currentData.gender, genderToUpdate]);
                    } catch (e) {
                        // ignore if table doesnt exist yet
                    }
                }
            }
        }

        const hasBio = req.body.bio !== undefined;
        const hasCity = req.body.city !== undefined;

        const result = await db.query(
            `UPDATE users SET 
                display_name = COALESCE($1, display_name), 
                name = COALESCE($2, name),
                bio = CASE WHEN $18 = true THEN $3 ELSE bio END, 
                avatar_url = COALESCE($4, avatar_url),
                gender = COALESCE($5, gender),
                interests = COALESCE($6, interests),
                onboarding_completed = COALESCE($7, onboarding_completed),
                gender_change_count = CASE WHEN $17 = true THEN gender_change_count + 1 ELSE gender_change_count END,
                gender_confirmed_at = CASE WHEN $7 = true THEN NOW() ELSE gender_confirmed_at END,
                age = COALESCE($8::INTEGER, age),
                relationship = COALESCE($9, relationship),
                zodiac = COALESCE($10, zodiac),
                job = COALESCE($11, job),
                edu = COALESCE($12, edu),
                boy = COALESCE($13, boy),
                kilo = COALESCE($14, kilo),
                city = CASE WHEN $19 = true THEN $15 ELSE city END
             WHERE id = $16 RETURNING *`,
            [
                req.body.display_name || null,
                req.body.name || null,
                hasBio ? req.body.bio : null,
                req.body.avatar_url || null,
                req.body.gender || null,
                req.body.interests || null,
                req.body.onboarding_completed !== undefined ? req.body.onboarding_completed : null,
                (req.body.age && !isNaN(parseInt(req.body.age))) ? parseInt(req.body.age) : null,
                req.body.relationship || null,
                req.body.zodiac || null,
                req.body.job || null,
                req.body.edu || null,
                req.body.boy || null,
                req.body.kilo || null,
                hasCity ? req.body.city : null,
                id,
                updateChangeCount,
                hasBio,
                hasCity
            ]
        );
        console.log('[PROFILE_UPDATE] Query executed');
        if (result.rows.length === 0) {
            console.error('[PROFILE_UPDATE] User not found during update');
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        if (req.body.onboarding_completed) {
            try {
                const confRes = await db.query('UPDATE users SET gender_confirmed_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *', [id]);
                if (confRes.rows.length > 0) {
                    result.rows[0] = confRes.rows[0];
                }
            } catch (e) {
                // ignore if column doesn't exist
            }
            // Kullanıcı onboarding'i başarıyla tamamladığında doğal mesajlaşma sürecini başlat
            try {
                Promise.resolve(onUserCompletedOnboarding(io, id)).catch((engErr) => {
                    console.error('[AUTO-ENGAGEMENT ONBOARDING ERROR]:', engErr.message);
                });
            } catch (engErr) {
                console.error('[AUTO-ENGAGEMENT ONBOARDING ERROR]:', engErr.message);
            }
        }

        try {
            const sanitized = sanitizeUser(result.rows[0], req);
            console.log('[PROFILE_UPDATE] Success');
            res.json(sanitized);
        } catch (sanErr) {
            console.error('[PROFILE_UPDATE] Sanitization Error:', sanErr.message);
            res.json(result.rows[0]); // Return raw if sanitization fails
        }
    } catch (err) {
        console.error('[PROFILE_UPDATE] CRITICAL ERROR:', err.message);
        console.error('[PROFILE_UPDATE] PG Code:', err.code);
        res.status(500).json({
            error: 'Profile update failed',
            details: `${err.message} (PG Code: ${err.code || 'N/A'})`,
            code: err.code
        });
    }
});

// --- END DATABASE INITIALIZATION ---

// EMERGENCY: Clear user photo by email (For ghost photos after rejection)
app.get('/api/admin/emergency-clear-user', async (req, res) => {
    const { email } = req.query;
    if (!email) return res.status(400).json({ error: 'Email gerekli.' });

    try {
        const result = await db.query("UPDATE users SET avatar_url = NULL, photos = '{}' WHERE email = $1 RETURNING id", [email]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.', searched_email: email });
        }
        res.json({ success: true, message: `Kullanıcı (${email}) fotoğrafı temizlendi.`, userId: result.rows[0].id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Health Check
// Serve static files from the React app
app.use(express.static(path.join(__dirname, 'public/admin')));

// Account Deletion Page (Google Play Requirement)
app.get('/account-deletion', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="tr">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Hesap Silme Talebi - Fiora</title>
            <style>
                body { font-family: sans-serif; padding: 20px; max-width: 600px; margin: 0 auto; line-height: 1.6; }
                h1 { color: #333; }
                .contact { background: #f9f9f9; padding: 15px; border-radius: 5px; border: 1px solid #ddd; }
            </style>
        </head>
        <body>
            <h1>Veri Silme Talebi</h1>
            <p>Fiora hesabınızı ve ilgili tüm kişisel verilerinizi silmek istiyorsanız, lütfen aşağıdaki adımları izleyin:</p>
            <div class="contact">
                <p>Destek ekibimize şu adresten e-posta gönderin: <strong>falkasoft@gmail.com</strong></p>
                <p>Konu: <strong>Hesap Silme Talebi - [Kullanıcı Adınız]</strong></p>
                <p>Lütfen talebi, hesabınızla ilişkili e-posta adresinden gönderin.</p>
            </div>
            <p>Talebiniz 30 gün içinde işleme alınacaktır. Tüm kişisel veriler sistemlerimizden kalıcı olarak silinecektir.</p>
        </body>
        </html>
    `);
});

// Safety Standards Page (Google Play Child Safety Standards / CSAE Requirement)
app.get('/safety-standards', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="tr">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Güvenlik Standartları ve CSAE Politikası - Fiora - Tanışma &amp; Sohbet</title>
            <style>
                body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 24px; max-width: 820px; margin: 0 auto; line-height: 1.65; color: #1f2937; background: #fff; }
                h1 { color: #db2777; margin-bottom: 4px; }
                h2 { color: #9d174d; border-bottom: 2px solid #fce7f3; padding-bottom: 8px; margin-top: 28px; }
                .meta { color: #6b7280; font-size: 14px; margin-bottom: 20px; }
                .policy-box { background: #fdf2f8; padding: 20px; border-radius: 10px; border: 1px solid #fbcfe8; margin-bottom: 24px; }
                .contact-box { background: #f8fafc; padding: 16px; border-radius: 8px; border: 1px solid #e2e8f0; margin-top: 14px; }
                strong { color: #111827; }
            </style>
        </head>
        <body>
            <h1>Fiora - Tanışma &amp; Sohbet Güvenlik Standartları</h1>
            <p class="meta">Uygulama: <strong>Fiora - Tanışma &amp; Sohbet (com.fivachat.app)</strong> • Geliştirici: <strong>FalkaSoft</strong> • Güncelleme: 17 Aralık 2026</p>

            <div class="policy-box">
                <h2>Çocuk Güvenliği Standartları ve CSAE Politikası</h2>
                <p><strong>FalkaSoft</strong> ve <strong>Fiora - Tanışma &amp; Sohbet</strong> olarak, çocukların cinsel istismarına ve sömürüsüne (<strong>CSAE / CSAM</strong>) karşı kesinlikle sıfır tolerans politikası uyguluyoruz. Uygulamamız yalnızca 18 yaş ve üzeri yetişkin kullanıcılar içindir; küçüklerin erişimine ve çocuk güvenliğini tehdit eden her türlü içeriğe veya davranışa kesinlikle izin verilmez.</p>

                <h3>Temel İlkeler ve Uygulamalar:</h3>
                <ul>
                    <li><strong>Sıfır Tolerans:</strong> CSAE veya CSAM içeren, teşvik eden ya da çocuk güvenliğini tehlikeye atan tüm içerikler ve hesaplar derhal kaldırılır ve kalıcı olarak yasaklanır.</li>
                    <li><strong>Uygulama İçi Geri Bildirim ve Bildirim Mekanizması:</strong> Kullanıcılar uygulamadan ayrılmadan <em>Ayarlar → Uygulama İçi Geri Bildirim</em> bölümünden veya doğrudan profil ve sohbet ekranlarındaki <em>Şikayet Et / Engelle</em> seçenekleriyle ihlalleri 7/24 bildirebilir.</li>
                    <li><strong>Yasal Bildirim ve İş Birliği:</strong> Tespit edilen tüm CSAM/CSAE ihlalleri, uygulanabilir tüm çocuk güvenliği yasaları kapsamında derhal NCMEC (CyberTipline) ve ilgili yetkili kolluk kuvvetlerine bildirilir.</li>
                    <li><strong>Aktif Moderasyon:</strong> Profil metinleri, görseller ve kullanıcı şikayetleri otomatik güvenlik filtreleri ve moderasyon ekibimiz tarafından incelenir.</li>
                </ul>

                <div class="contact-box">
                    <strong>Çocuk Güvenliği İletişim Kişisi (Child Safety Point of Contact):</strong><br/>
                    Geliştirici / Ekip: FalkaSoft — Fiora Güvenlik Ekibi<br/>
                    E-posta: <strong>falkasoft@gmail.com</strong>
                </div>
            </div>

            <div class="policy-box">
                <h2>Child Safety Standards &amp; Anti-CSAE Policy (English)</h2>
                <p><strong>Fiora - Tanışma &amp; Sohbet</strong> (<code>com.fivachat.app</code>), published by <strong>FalkaSoft</strong>, strictly prohibits Child Sexual Abuse and Exploitation (<strong>CSAE</strong>) and Child Sexual Abuse Material (<strong>CSAM</strong>). The app is strictly restricted to users aged 18 and older.</p>
                <ul>
                    <li><strong>Zero Tolerance:</strong> Any content, profile, or message involving or facilitating CSAE/CSAM is immediately removed, and offending accounts are permanently banned.</li>
                    <li><strong>In-App Feedback &amp; Reporting Mechanism:</strong> Users can submit safety reports and feedback directly inside the app without leaving it via <em>Settings → Uygulama İçi Geri Bildirim</em>, as well as the in-app report/block controls on profiles and chats.</li>
                    <li><strong>CSAM Reporting &amp; Compliance:</strong> Confirmed CSAM/CSAE incidents are promptly reported to NCMEC and relevant law enforcement authorities in full compliance with applicable child safety laws and regulations.</li>
                </ul>
                <div class="contact-box">
                    <strong>Child Safety Point of Contact:</strong><br/>
                    App: Fiora - Tanışma &amp; Sohbet (com.fivachat.app) • Publisher: FalkaSoft<br/>
                    Email: <strong>falkasoft@gmail.com</strong>
                </div>
            </div>

            <h2>Topluluk Kuralları</h2>
            <p>Fiora, saygılı ve güvenli bir ortam sağlamayı amaçlar. Taciz, nefret söylemi, şiddet ve yasa dışı paylaşımlar yasaktır.</p>
        </body>
        </html>
    `);
});

// DEBUG: DB Check
app.get('/api/debug/db-check', async (req, res) => {
    try {
        const users = await db.query('SELECT COUNT(*) FROM users');
        const ops = await db.query('SELECT COUNT(*) FROM operators');
        const nullOps = await db.query('SELECT COUNT(*) FROM operators WHERE user_id IS NULL');
        const legacyChats = await db.query('SELECT COUNT(*) FROM chats WHERE operator_id > 10000'); // Rough check for un-migrated chats (ids usually small, old IDs were small too but new user_ids might be different? actually just check raw count)
        const sampleOps = await db.query('SELECT * FROM operators LIMIT 3');

        // Check schema of pending_photos
        const pendingPhotosCols = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'pending_photos'");

        res.json({
            users: users.rows[0].count,
            operators: ops.rows[0].count,
            null_user_id_ops: nullOps.rows[0].count,
            pending_photos_schema: pendingPhotosCols.rows,
            sample_ops: sampleOps.rows
        });
    } catch (err) {
        res.json({ error: err.message });
    }
});

// REAL-TIME PAYOUT & EARNINGS DEBUG
app.get('/api/debug/payout-logs', async (req, res) => {
    try {
        const stats = await db.query(`
            SELECT 
                u.username as staff_name,
                u.id as staff_id,
                o.pending_balance,
                o.lifetime_earnings,
                (SELECT COALESCE(SUM(coins_earned), 0) FROM operator_stats WHERE operator_id::text = u.id::text AND date = CURRENT_DATE) as earned_today,
                (SELECT COUNT(*) FROM messages m 
                 JOIN chats c ON m.chat_id = c.id 
                 JOIN users a ON c.operator_id = a.id
                 WHERE a.managed_by::text = u.id::text AND m.created_at > CURRENT_DATE) as msgs_today
            FROM users u
            JOIN operators o ON u.id::text = o.user_id::text
            WHERE u.role IN ('staff', 'admin', 'operator', 'moderator')
            ORDER BY earned_today DESC NULLS LAST
        `);
        res.json({
            info: "Bu liste GERÇEK veritabanı kazançlarını gösterir.",
            timestamp: new Date().toISOString(),
            data: stats.rows
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


// DEBUG: Dump Users
app.get('/api/debug/users-list', async (req, res) => {
    try {
        const result = await db.query('SELECT id, username, display_name, role FROM users ORDER BY created_at DESC LIMIT 50');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- ADMIN USER MANAGEMENT ---

const helmet = require('helmet');

const r2PublicOrigin = getR2PublicOrigin();
const r2MediaSources = ['https://*.r2.dev', 'https://*.r2.cloudflarestorage.com', ...(r2PublicOrigin ? [r2PublicOrigin] : [])];

// Security Middleware
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            ...helmet.contentSecurityPolicy.getDefaultDirectives(),
            "img-src": ["'self'", "data:", "blob:", "https://via.placeholder.com", "https://res.cloudinary.com", "https://images.unsplash.com", "https://*.unsplash.com", ...r2MediaSources],
            "media-src": ["'self'", "data:", "blob:", "https://res.cloudinary.com", ...r2MediaSources],
            "connect-src": ["'self'", "https://admin.falkasoft.com", "wss://admin.falkasoft.com", "http://localhost:5000", "ws://localhost:5000", "http://127.0.0.1:5000", "ws://127.0.0.1:5000"],
            "script-src": ["'self'", "'unsafe-inline'", "'unsafe-eval'"], // Vite and some inline scripts need this in dev/some setups
        },
    },
}));

// ... (existing middleware)

// --- ADMIN USER MANAGEMENT ---

// MANUAL EMERGENCY FIX: Smart Schema Repair
app.get('/api/admin/force-fix-schema', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const logs = [];
    const log = (msg) => { console.log(msg); logs.push(msg); };

    try {
        log("⚠️ [MANUAL] Starting Smart Schema Repair...");

        // 2. Try Create if not exists (Safe first step)
        try {
            await db.query(`CREATE TABLE IF NOT EXISTS pending_photos (
                id SERIAL PRIMARY KEY,
                user_id UUID REFERENCES users(id),
                type VARCHAR(50),
                url TEXT,
                status VARCHAR(50) DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT NOW()
            )`);
            log("✅ [MANUAL] 'CREATE TABLE IF NOT EXISTS' executed.");
        } catch (e) { log(`❌ [MANUAL] Create failed: ${e.message}`); }

        // 3. Force Add Columns (Safe, idempotent)
        const addCol = async (col, type) => {
            try {
                await db.query(`ALTER TABLE pending_photos ADD COLUMN IF NOT EXISTS ${col} ${type}`);
                log(`✅ [MANUAL] Checked/Added column: ${col}`);
            } catch (e) { log(`❌ [MANUAL] Failed to add ${col}: ${e.message}`); }
        };

        await addCol('type', 'VARCHAR(50)');
        await addCol('user_id', 'UUID REFERENCES users(id)');
        await addCol('url', 'TEXT');
        await addCol('status', "VARCHAR(50) DEFAULT 'pending'");

        // 4. Verify Schema
        const check = await db.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name='pending_photos'`);

        res.json({
            status: 'success',
            message: 'Smart repair complete.',
            logs: logs,
            final_schema: check.rows
        });

    } catch (err) {
        log(`❌ [MANUAL] Critical Error: ${err.message}`);
        res.json({ status: 'error', error: err.message, logs: logs });
    }
});

// --- END SETUP ROUTES ---

// TEMP: Manual Seeding Route
app.get('/api/seed-data', async (req, res) => {
    const secret = req.query.secret;
    if (secret !== 'falka_setup_2024') return res.status(403).send('Forbidden');

    try {
        const opCount = await db.query('SELECT COUNT(*) FROM operators');
        if (parseInt(opCount.rows[0].count) > 0) {
            return res.send('<h1>Database already populated</h1><p>Operators exist. Skipping seed.</p>');
        }

        const dummyOps = [
            { name: 'Selin', bio: 'Merhaba, ben Selin. Sohbet etmeyi severim.', cat: 'Eğlenceli', img: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400' },
            { name: 'Merve', bio: 'Dertleşmek istersen buradayım.', cat: 'Dert Ortağı', img: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400' },
            { name: 'Aslı', bio: 'Moda ve alışveriş tutkunuyum.', cat: 'Moda', img: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=400' },
            { name: 'Zeynep', bio: 'Kitaplar ve kahve...', cat: 'Kültür', img: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=400' }
        ];

        for (const op of dummyOps) {
            // 1. Create User
            const uniqueUsername = op.name.toLowerCase() + '_' + Date.now();
            const uniqueEmail = uniqueUsername + '@test.com';
            const userRes = await db.query(
                "INSERT INTO users (username, email, password, password_hash, role, avatar_url, display_name, gender) VALUES ($1, $2, 'pass123', 'pass123', 'operator', $3, $4, 'kadin') RETURNING id",
                [uniqueUsername, uniqueEmail, op.img, op.name]
            );
            const userId = userRes.rows[0].id;

            // 2. Create Operator
            await db.query(
                "INSERT INTO operators (user_id, category, bio, photos, is_online, rating) VALUES ($1, $2, $3, $4, true, 5.0)",
                [userId, op.cat, op.bio, [op.img]]
            );
        }

        res.send('<h1>Seeding Complete!</h1><p>Created 4 dummy operators.</p>');

    } catch (err) {
        res.status(500).send(`Error: ${err.message}`);
    }
});

// GET ADMIN STATS (Comprehensive Executive Dashboard)
app.get('/api/admin/stats', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const payload = await getDashboardOverviewStats(req);
        res.json(payload);
    } catch (err) {
        console.error('[ADMIN STATS ERROR]:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET ADMIN STATS BY CUSTOM DATE RANGE (KPI Drill-Down & Date Picker)
app.get('/api/admin/stats/range', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const payload = await getDashboardRangeStats(req);
        res.json(payload);
    } catch (err) {
        console.error('[ADMIN STATS RANGE ERROR]:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET ADMIN DAILY COHORT & REVENUE HISTORY (Extended days / All history / Custom dates)
app.get('/api/admin/stats/daily-report', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const payload = await getDailyReportHistory(req);
        res.json(payload);
    } catch (err) {
        console.error('[ADMIN DAILY REPORT HISTORY ERROR]:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET ADMIN ACTIVITIES
app.get('/api/admin/activities', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const result = await db.query(`
            SELECT a.*, u.username as user_name, u.avatar_url as user_avatar 
            FROM activities a
            LEFT JOIN users u ON a.user_id = u.id
            ORDER BY a.created_at DESC 
            LIMIT 50
        `);
        // Sanitize users in the activity list
        const activities = result.rows.map(act => {
            const sanitizedUser = sanitizeUser({ avatar_url: act.user_avatar }, req);
            return { ...act, user_avatar: sanitizedUser ? sanitizedUser.avatar_url : null };
        });
        res.json(activities);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET ALL STAFF (Admins, Moderators, Operators)
app.get('/api/admin/staff', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const result = await db.query("SELECT id, username, email, role, created_at FROM users WHERE role IN ('admin', 'moderator', 'operator', 'staff') ORDER BY created_at DESC");
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GIFTS API
app.get('/api/admin/gifts', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM gifts ORDER BY cost ASC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/gifts', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { name, cost, icon_url } = req.body;
    try {
        const result = await db.query(
            'INSERT INTO gifts (name, cost, icon_url) VALUES ($1, $2, $3) RETURNING *',
            [name, cost, icon_url]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/gifts/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    const { name, cost, icon_url } = req.body;
    try {
        const result = await db.query(
            'UPDATE gifts SET name = $1, cost = $2, icon_url = $3 WHERE id = $4 RETURNING *',
            [name, cost, icon_url, id]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Hediye bulunamadı.' });
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/gifts/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    try {
        await db.query('DELETE FROM gifts WHERE id = $1', [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REPORTS API
app.get('/api/admin/reports', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    try {
        const result = await db.query(`
            SELECT r.*, u1.username as reporter_name, u2.username as reported_name
            FROM reports r
            LEFT JOIN users u1 ON r.reporter_id = u1.id
            LEFT JOIN users u2 ON r.reported_id = u2.id
            ORDER BY r.created_at DESC
        `);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/reports/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    try {
        const result = await db.query(
            'UPDATE reports SET status = $1 WHERE id = $2 RETURNING *',
            [status, id]
        );
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// QUICK REPLIES API
app.get('/api/admin/quick-replies', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator', 'operator', 'staff'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM quick_replies ORDER BY created_at DESC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/quick-replies', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { title, content } = req.body;
    try {
        const result = await db.query(
            'INSERT INTO quick_replies (title, content) VALUES ($1, $2) RETURNING *',
            [title, content]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/quick-replies/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    const { title, content } = req.body;
    try {
        const result = await db.query(
            'UPDATE quick_replies SET title = $1, content = $2 WHERE id = $3 RETURNING *',
            [title, content, id]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Mesaj bulunamadı.' });
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/quick-replies/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    try {
        await db.query('DELETE FROM quick_replies WHERE id = $1', [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// VOICE MESSAGES API
app.get('/api/admin/voice-messages', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator', 'operator', 'staff'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM voice_messages ORDER BY created_at DESC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/voice-messages', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), upload.single('audio'), async (req, res) => {
    try {
        const { title } = req.body;
        if (!req.file) return res.status(400).json({ error: 'Ses dosyası eksik.' });
        if (!title) return res.status(400).json({ error: 'Başlık eksik.' });

        const uploadRes = await uploadMediaWithCloudFallback({
            file: req.file,
            folder: 'fivachat/voice_messages',
            req: null,
            forceCloudinaryResourceType: 'video',
        });
        const audioUrl = uploadRes.provider === 'local' ? uploadRes.relativePath : uploadRes.url;

        const dbRes = await db.query(
            'INSERT INTO voice_messages (title, audio_url) VALUES ($1, $2) RETURNING *',
            [title, audioUrl]
        );
        res.status(201).json(dbRes.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/voice-messages/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params;
    try {
        await db.query('DELETE FROM voice_messages WHERE id = $1', [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE STAFF (Admin, Moderator, Operator, Staff)
app.post('/api/admin/staff', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { username, email, password, role } = req.body;
    if (!['admin', 'moderator', 'operator', 'staff'].includes(role)) {
        return res.status(400).json({ error: 'Geçersiz rol.' });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const result = await db.query(
            "INSERT INTO users (username, email, password, password_hash, role, balance, account_status) VALUES ($1, $2, $3, $3, $4, 0, 'active') RETURNING id, username, email, role",
            [username, email, hashedPassword, role]
        );

        // If Operator or Staff, add to operators table to track earnings/balance
        if (role === 'operator' || role === 'staff') {
            await db.query(
                "INSERT INTO operators (user_id, category, bio, photos, is_online, rating) VALUES ($1, 'Genel', 'Merhaba!', '{}', false, 5.0)",
                [result.rows[0].id]
            );
        }

        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') return res.status(400).json({ error: 'Kullanıcı adı/E-posta kullanımda.' });
        res.status(500).json({ error: err.message });
    }
});


// UPDATE STAFF (Username, Email, Role, Optional Password)
app.put('/api/admin/staff/:id', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';
    const role = typeof req.body.role === 'string' ? req.body.role.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password.trim() : '';

    if (!username || !email) {
        return res.status(400).json({ error: 'Kullanıcı adı ve e-posta zorunludur.' });
    }
    if (!['admin', 'moderator', 'operator', 'staff', 'affiliater'].includes(role)) {
        return res.status(400).json({ error: 'Geçersiz rol.' });
    }

    try {
        let result;
        if (password) {
            const hashedPassword = await bcrypt.hash(password, 10);
            result = await db.query(
                `UPDATE users
                 SET username = $1, email = $2, role = $3, password = $4, password_hash = $4
                 WHERE id = $5
                 RETURNING id, username, email, role, referral_code`,
                [username, email, role, hashedPassword, id]
            );
        } else {
            result = await db.query(
                `UPDATE users
                 SET username = $1, email = $2, role = $3
                 WHERE id = $4
                 RETURNING id, username, email, role, referral_code`,
                [username, email, role, id]
            );
        }

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Personel bulunamadı.' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') return res.status(400).json({ error: 'Kullanıcı adı veya E-posta kullanımda.' });
        res.status(500).json({ error: err.message });
    }
});

// DELETE STAFF
app.delete('/api/admin/staff/:id', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    if (req.user.id === parseInt(id)) return res.status(400).json({ error: 'Kendinizi silemezsiniz.' });

    try {
        await db.query("DELETE FROM users WHERE id = $1", [id]);
        res.json({ success: true, message: 'Personel tamamen silindi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET ALL USERS (Manager/Admin Only)
app.get('/api/admin/users', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        console.log(`[ADMIN] Fetching users list for admin: ${req.user.id}`);
        const result = await db.query(`
            SELECT id, username, display_name, email, phone, gender, gender_confirmed_at, role, account_status, balance, 
                   is_vip, is_premium, premium_expire_date, vip_expire_date, created_at, last_login_at, ban_expires_at, avatar_url 
            FROM users 
            ORDER BY created_at DESC
        `);
        const rows = result.rows.map((u) => ({
            ...u,
            is_premium: isUserPremiumActive(u),
        }));
        console.log(`[ADMIN] User List Fetch Success: Found ${rows.length} users. IDs: ${rows.map(u => u.id).join(', ')}`);
        res.json(rows);
    } catch (err) {
        console.error(`[ADMIN] Fetch users error:`, err.message);
        res.status(500).json({ error: err.message });
    }
});

// BAN USER
app.post('/api/admin/users/:id/ban', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const { duration, removeAvatar, reason } = req.body; // 'permanent' or number (hours)

    try {
        let banExpiresAt = null;
        let accountStatus = 'banned';

        if (duration !== 'permanent') {
            const hours = parseInt(duration);
            if (!isNaN(hours)) {
                const date = new Date();
                date.setHours(date.getHours() + hours);
                banExpiresAt = date;
            }
        }

        await db.query(
            `UPDATE users
             SET account_status = $1,
                 ban_expires_at = $2,
                 avatar_url = CASE WHEN $4 THEN NULL ELSE avatar_url END
             WHERE id = $3`,
            [accountStatus, banExpiresAt, id, Boolean(removeAvatar)]
        );
        if (removeAvatar) {
            await db.query('UPDATE operators SET avatar_url = NULL WHERE user_id = $1', [id]).catch(() => {});
        }

        const ioInstance = req.app.get('io') || io;
        await enforceUserBanRealtime(ioInstance, id, { banExpiresAt, reason }).catch(() => {});

        res.json({
            success: true,
            message: removeAvatar
                ? 'Kullanıcı banlandı, profil fotoğrafı kaldırıldı ve aktif oturumu sonlandırıldı.'
                : 'Kullanıcı banlandı ve aktif oturumu sonlandırıldı.'
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REMOVE USER AVATAR (Admin)
app.post('/api/admin/users/:id/remove-avatar', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    try {
        const result = await db.query(
            'UPDATE users SET avatar_url = NULL, is_verified = false WHERE id = $1 RETURNING id, username, avatar_url',
            [id]
        );
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }
        await db.query('UPDATE operators SET avatar_url = NULL WHERE user_id = $1', [id]).catch(() => {});
        res.json({ success: true, message: 'Kullanıcının profil fotoğrafı kaldırıldı.', user: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UNBAN USER
app.post('/api/admin/users/:id/unban', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    try {
        await db.query(
            "UPDATE users SET account_status = 'active', ban_expires_at = NULL WHERE id = $1",
            [id]
        );
        res.json({ success: true, message: 'Ban kaldırıldı.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// MANAGE BALANCE
app.post('/api/admin/users/:id/balance', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const amount = parseInt(req.body.amount, 10);
    const reason = (req.body.reason || '').trim();

    if (isNaN(amount) || amount === 0) {
        return res.status(400).json({ error: 'Geçerli bir miktar giriniz.' });
    }

    try {
        const result = await db.query(
            `UPDATE users 
             SET balance = GREATEST(0, COALESCE(balance, 0) + $1)
             WHERE id = $2 RETURNING balance`,
            [amount, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const txType = amount > 0 ? 'admin_grant' : 'admin_deduct';
        const txDesc = reason || (amount > 0 ? 'Admin Manuel Coin Yükleme' : 'Admin Manuel Coin Kesintisi');
        await db.query(
            'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
            [id, amount, txType, txDesc]
        );

        // 3. Emit Real-time Update
        io.emit('balance_update', { userId: id, newBalance: result.rows[0].balance });
        io.emit('admin_balance_update', { userId: id, newBalance: result.rows[0].balance });

        res.json({ success: true, newBalance: result.rows[0].balance });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});



// GET PERSONAL STATS (For Operators and Staff)
app.get('/api/admin/my-stats', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const role = req.user.role;

        if (role !== 'operator' && role !== 'staff') {
            return res.status(403).json({ error: 'Bu verileri görme yetkiniz yok.' });
        }
        
        // 1. Get today's stats from operator_stats
        const todayStats = await db.query(
            "SELECT COALESCE(SUM(messages_sent), 0) as messages, COALESCE(SUM(coins_earned), 0) as coins FROM operator_stats WHERE operator_id::text = $1 AND date = CURRENT_DATE",
            [userId.toString()]
        );

        // 2. Get overall balance and lifetime from operators table
        const operatorInfo = await db.query(
            "SELECT pending_balance, lifetime_earnings FROM operators WHERE user_id::text = $1",
            [userId.toString()]
        );

        // 3. Get monthly summary (Last 7 days for chart)
        const weeklyStats = await db.query(`
            SELECT date as label, messages_sent as value 
            FROM operator_stats 
            WHERE operator_id::text = $1 
            ORDER BY date DESC LIMIT 7
        `, [userId.toString()]);

        res.json({
            today: todayStats.rows[0],
            info: operatorInfo.rows[0] || { pending_balance: 0, lifetime_earnings: 0 },
            chart: weeklyStats.rows.reverse()
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
app.post('/api/admin/users', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { username, email, password, role } = req.body;

    // Validate role
    if (!['admin', 'moderator', 'operator', 'user', 'staff'].includes(role)) {
        return res.status(400).json({ error: 'Geçersiz rol.' });
    }

    try {
        // Hash password
        const hashedPassword = await bcrypt.hash(password, 10);

        // Include legacy 'password' field in INSERT for compatibility
        const result = await db.query(
            "INSERT INTO users (username, email, password, password_hash, role, balance) VALUES ($1, $2, $3, $3, $4, 0) RETURNING id, username, email, role",
            [username, email, hashedPassword, role]
        );

        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') { // Unique violation
            return res.status(400).json({ error: 'Kullanıcı adı veya e-posta zaten mevcut.' });
        }
        res.status(500).json({ error: err.message });
    }
});

// UPDATE USER ROLE (Manager/Admin Only)
app.put('/api/admin/users/:id/role', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const { role } = req.body;

    if (!['admin', 'moderator', 'operator', 'user', 'staff'].includes(role)) {
        return res.status(400).json({ error: 'Geçersiz rol.' });
    }

    try {
        const result = await db.query(
            'UPDATE users SET role = $1 WHERE id = $2 RETURNING id, username, role',
            [role, id]
        );

        if (result.rows.length === 0) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        // --- ROLE SYNC: If user promoted to operator, ensure entry in operators table exists ---
        if (role === 'operator') {
            const opCheck = await db.query('SELECT user_id FROM operators WHERE user_id = $1', [id]);
            if (opCheck.rows.length === 0) {
                console.log(`[SYNC] Creating missing operator entry for user ${id}`);
                await db.query(
                    "INSERT INTO operators (user_id, category, bio, photos, is_online, rating) VALUES ($1, 'Genel', 'Merhaba!', '{}', false, 5.0)",
                    [id]
                );
            }
        }

        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE USER GENDER (Manager/Admin Only)
app.put('/api/admin/users/:id/gender', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const rawGender = String(req.body?.gender || '').trim().toLowerCase()
        .replace(/ı/g, 'i')
        .replace(/İ/g, 'i')
        .replace(/ş/g, 's')
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c');

    let normalizedGender = null;
    if (rawGender === 'erkek' || rawGender === 'male' || rawGender === 'man') normalizedGender = 'erkek';
    else if (rawGender === 'kadin' || rawGender === 'female' || rawGender === 'woman') normalizedGender = 'kadin';

    if (!normalizedGender) {
        return res.status(400).json({ error: 'Geçersiz cinsiyet. "erkek" veya "kadin" olmalıdır.' });
    }

    try {
        const result = await db.query(
            `UPDATE users
             SET gender = $1,
                 gender_confirmed_at = COALESCE(gender_confirmed_at, NOW())
             WHERE id = $2
             RETURNING id, username, display_name, gender, gender_confirmed_at`,
            [normalizedGender, id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }
        console.log(`[ADMIN] User ${id} gender updated to "${normalizedGender}" by admin ${req.user?.id}`);
        res.json({ success: true, user: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- OPERATOR MANAGEMENT (Admin Panel) ---

// ASSIGN PROFILE TO PERSONNEL (Zimmetleme)
app.post('/api/admin/operators/:id/assign', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), async (req, res) => {
    const { id } = req.params; // Profile ID (female profile)
    const { personnelId } = req.body; // Human ID (Hamza's staff)

    try {
        // null makes the profile unassigned (back to common pool if implemented, but here we require assignment)
        await db.query('UPDATE users SET managed_by = $1 WHERE id = $2', [personnelId || null, id]);
        
        console.log(`[ADMIN] Assigned profile ${id} to personnel ${personnelId}`);
        res.json({ success: true, message: 'Profil başarıyla personelde zimmetlendi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE USER (Manager/Admin Only)
app.delete('/api/admin/users/:id', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    // Prevent deleting self? Frontend should handle, but backend safeguard nice-to-have.
    if (req.user.id === id) {
        return res.status(400).json({ error: 'Kendinizi silemezsiniz.' });
    }

    try {
        await db.query("DELETE FROM users WHERE id = $1", [id]);
        res.json({ success: true, message: 'Kullanıcı tamamen silindi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REPORT USER
app.post('/api/report', authenticateToken, async (req, res) => {
    const { reportedId, reportedUserId, targetUserId, reason, details, description } = req.body;
    const reporterId = req.user.id;
    const targetId = targetUserId || reportedUserId || reportedId;
    const desc = details || description || '';

    if (!targetId || !reason) {
        return res.status(400).json({ error: 'Eksik bilgi (reportedId veya reason).' });
    }

    try {
        await db.query(
            `INSERT INTO reports (reporter_id, reported_id, reporter_user_id, target_user_id, reason, details, description, status) 
             VALUES ($1, $2, $1, $2, $3, $4, $4, 'pending')`,
            [reporterId, targetId, reason, desc]
        );

        // Auto-flag reported users for review
        await db.query("UPDATE users SET account_status = 'under_review' WHERE id = $1", [targetId]).catch(() => {});

        res.json({ success: true, message: 'Şikayetiniz alındı ve incelemeye gönderildi.' });
    } catch (err) {
        console.error('Report Error:', err);
        res.status(500).json({ error: 'Şikayet iletilirken bir hata oluştu.' });
    }
});

// IN-APP FEEDBACK & CHILD SAFETY REPORTING (without leaving the app)
app.post('/api/feedback', authenticateToken, async (req, res) => {
    const { category, message, contactEmail } = req.body || {};
    const reporterId = req.user.id;
    const cleanCategory = String(category || 'Genel Geri Bildirim').trim().slice(0, 120);
    const cleanMessage = String(message || '').trim().slice(0, 2000);
    const cleanEmail = String(contactEmail || '').trim().slice(0, 150);

    if (!cleanMessage || cleanMessage.length < 5) {
        return res.status(400).json({ error: 'Lütfen en az 5 karakterlik bir açıklama yazın.' });
    }

    const detailsText = cleanEmail
        ? `[${cleanCategory}] (${cleanEmail}) ${cleanMessage}`
        : `[${cleanCategory}] ${cleanMessage}`;

    try {
        await db.query(
            `INSERT INTO reports (reporter_id, reported_id, reporter_user_id, target_user_id, reason, details, description, status)
             VALUES ($1, NULL, $1, NULL, $2, $3, $3, 'pending')`,
            [reporterId, cleanCategory, detailsText]
        );
        res.json({ success: true, message: 'Geri bildiriminiz alındı ve inceleme ekibimize iletildi.' });
    } catch (err) {
        console.error('Feedback Error:', err);
        res.status(500).json({ error: 'Geri bildirim gönderilirken bir hata oluştu.' });
    }
});

// BLOCK USER
app.post(['/api/block', '/api/blocks'], authenticateToken, async (req, res) => {
    const blockedId = req.body.blockedId || req.body.blocked_id;
    const blockerId = req.user.id;
    if (!blockedId) return res.status(400).json({ error: 'blockedId gerekli.' });
    try {
        await db.query(`
            INSERT INTO blocks (blocker_id, blocked_id) 
            VALUES ($1, $2) 
            ON CONFLICT DO NOTHING
        `, [blockerId, blockedId]);
        res.json({ success: true, message: 'Kullanıcı engellendi.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ... (existing admin routes) ...

// SECURE PURCHASE ENDPOINT (Idempotent + RevenueCat verified + serialized per user)
app.post('/api/purchase', authenticateToken, async (req, res) => {
    const { productId, transactionId } = req.body;
    const userId = req.user.id;

    if (!userId || !productId) {
        return res.status(400).json({ error: 'Eksik parametreler.' });
    }

    const cleanTxId = typeof transactionId === 'string' && transactionId.trim() ? transactionId.trim() : null;
    const syntheticTx = isSyntheticTransactionId(cleanTxId);

    try {
        await ensurePaymentSchema();
        // 1. Validate Package and Get Price/Coins from DB
        const cleanProductId = String(productId).split(':')[0].trim();
        const cleanProductLower = cleanProductId.toLowerCase();
        const localCoinsMatch = /^local_(\d+)$/i.exec(cleanProductId);
        let pkgRes = await db.query(
            `SELECT * FROM coin_packages 
             WHERE id = $1 
                OR LOWER(revenuecat_id) = $2 
                OR LOWER(revenuecat_id) = $3 
                OR LOWER(revenuecat_id) = $4
             LIMIT 1`,
            [
                isNaN(cleanProductId) ? -1 : parseInt(cleanProductId, 10),
                cleanProductLower,
                cleanProductLower + '_v1',
                cleanProductLower.replace(/_v1$/, '')
            ]
        );
        if (pkgRes.rows.length === 0 && localCoinsMatch) {
            pkgRes = await db.query(
                `SELECT * FROM coin_packages WHERE coins = $1 ORDER BY is_active DESC, id ASC LIMIT 1`,
                [parseInt(localCoinsMatch[1], 10)]
            );
        }

        if (pkgRes.rows.length === 0) {
            return res.status(404).json({ error: 'Paket bulunamadı.' });
        }

        const price = parseFloat(pkgRes.rows[0].price);
        const coinsToAdd = parseInt(pkgRes.rows[0].coins, 10);
        const packageName = pkgRes.rows[0].name;
        const packageId = pkgRes.rows[0].id;
        const rcLookupProductId = pkgRes.rows[0].revenuecat_id || cleanProductId;

        // Helper: find whether webhook/auto-claim already credited this exact purchase in the last 120s
        const findRecentCreditedPayment = async () => {
            if (cleanTxId && !syntheticTx) {
                const txScopedSql = isCanonicalStoreTxId(cleanTxId)
                    ? `AND (p.transaction_id = $3::varchar OR p.external_tx_id = $3::varchar)`
                    : `AND (
                           p.transaction_id = $3::varchar
                           OR p.external_tx_id = $3::varchar
                           OR (p.external_tx_id IS NULL AND NOT (p.transaction_id ~* '^GPA\\.' OR p.transaction_id ~ '^[0-9]{10,}$'))
                       )`;
                const recentRes = await db.query(
                    `SELECT p.id, p.transaction_id, u.balance, u.vip_level
                     FROM payments p
                     JOIN users u ON u.id::text = p.user_id::text
                     WHERE p.user_id::text = $1::text
                       AND p.coin_amount = $2::integer
                       AND p.status = 'completed'
                       AND p.payment_method IN ('revenuecat', 'revenuecat_autoclaim', 'revenuecat_verified', 'google_play+revenuecat', 'revenuecat+client')
                       AND p.created_at > NOW() - INTERVAL '120 seconds'
                       ${txScopedSql}
                     ORDER BY p.id DESC
                     LIMIT 1`,
                    [String(userId), coinsToAdd, cleanTxId]
                );
                return recentRes.rows[0] || null;
            }
            const recentRes = await db.query(
                `SELECT p.id, p.transaction_id, u.balance, u.vip_level
                 FROM payments p
                 JOIN users u ON u.id::text = p.user_id::text
                 WHERE p.user_id::text = $1::text
                   AND p.coin_amount = $2::integer
                   AND p.status = 'completed'
                   AND p.payment_method IN ('revenuecat', 'revenuecat_autoclaim', 'revenuecat_verified', 'google_play+revenuecat', 'revenuecat+client')
                   AND p.external_tx_id IS NULL
                   AND p.created_at > NOW() - INTERVAL '120 seconds'
                 ORDER BY p.id DESC
                 LIMIT 1`,
                [String(userId), coinsToAdd]
            );
            return recentRes.rows[0] || null;
        };

        // 2. Verify with RevenueCat REST API when REVENUECAT_SECRET_KEY is configured
        const rcResult = await verifyRevenueCatPurchase(userId, rcLookupProductId, cleanTxId);
        let chosenTx = null;

        if (rcResult.verified === true && Array.isArray(rcResult.entries) && rcResult.entries.length > 0) {
            if (rcResult.matchedExact) {
                chosenTx = rcResult.entries[0];
            } else {
                // Synthetic/unmatched txId: pick first unrecorded RC tx, never silently re-latch onto an already-credited prior purchase
                const candidateIds = rcResult.entries
                    .flatMap((e) => [e.store_transaction_id, e.id])
                    .filter(Boolean);
                const existingRes = candidateIds.length > 0
                    ? await db.query(
                        `SELECT transaction_id, external_tx_id FROM payments
                         WHERE transaction_id = ANY($1::text[]) OR external_tx_id = ANY($1::text[])`,
                        [candidateIds]
                    )
                    : { rows: [] };
                const recordedSet = new Set(
                    existingRes.rows.flatMap((r) => [r.transaction_id, r.external_tx_id]).filter(Boolean)
                );
                chosenTx = rcResult.entries.find(
                    (e) => ![e.store_transaction_id, e.id].some((id) => id && recordedSet.has(id))
                ) || null;
            }
        } else if (rcResult.verified === false) {
            // RevenueCat API responded cleanly and did not confirm a new transaction: check if webhook already credited
            for (let attempt = 0; attempt < 2; attempt++) {
                const recent = await findRecentCreditedPayment();
                if (recent) {
                    const bal = parseInt(recent.balance, 10) || 0;
                    return res.json({
                        success: true,
                        already_processed: true,
                        message: 'Transaction already processed by webhook',
                        balance: bal,
                        hearts: bal,
                        vip_level: parseInt(recent.vip_level, 10) || 0,
                        coins_added: coinsToAdd,
                    });
                }
                if (attempt === 0) await new Promise((r) => setTimeout(r, 700));
            }
            return res.status(402).json({
                error: 'Satın alma RevenueCat tarafından doğrulanamadı. Ödeme tamamlandıysa bakiyeniz birkaç saniye içinde otomatik güncellenecektir.'
            });
        }

        // 3. Guard against unverified/unmatched calls when webhooks are enabled (let client poll while webhook credits)
        const webhooksActive = Boolean((process.env.REVENUECAT_WEBHOOK_SECRET || '').trim());
        const unmatchedInRevenueCat = rcResult.verified === true && !rcResult.matchedExact && !chosenTx;
        if (webhooksActive && ((rcResult.fallback && syntheticTx) || unmatchedInRevenueCat)) {
            for (let attempt = 0; attempt < 2; attempt++) {
                const recent = await findRecentCreditedPayment();
                if (recent) {
                    const bal = parseInt(recent.balance, 10) || 0;
                    return res.json({
                        success: true,
                        already_processed: true,
                        message: 'Transaction processed via webhook',
                        balance: bal,
                        hearts: bal,
                        vip_level: parseInt(recent.vip_level, 10) || 0,
                        coins_added: coinsToAdd,
                    });
                }
                if (attempt === 0) await new Promise((r) => setTimeout(r, 700));
            }

            const uRes = await db.query('SELECT balance, vip_level FROM users WHERE id::text = $1::text', [String(userId)]);
            const curBal = parseInt(uRes.rows[0]?.balance, 10) || 0;
            const curVip = parseInt(uRes.rows[0]?.vip_level, 10) || 0;
            return res.json({
                success: true,
                pending: true,
                balance: curBal,
                hearts: curBal,
                vip_level: curVip,
                coins_added: 0,
                message: 'Ödemeniz işleniyor, bakiyeniz birkaç saniye içinde otomatik güncellenecektir.'
            });
        }

        // 4. Credit atomically inside a single dedicated DB transaction with user row lock
        const canonicalTxId = chosenTx?.store_transaction_id || chosenTx?.id || cleanTxId || `manual_${Date.now()}`;
        const externalTxId = chosenTx?.id && chosenTx.id !== canonicalTxId
            ? chosenTx.id
            : (!syntheticTx && cleanTxId !== canonicalTxId ? cleanTxId : null);
        const alternateTxIds = [...new Set([
            chosenTx?.store_transaction_id,
            chosenTx?.id,
            syntheticTx ? null : cleanTxId,
        ].filter(Boolean))];

        const txResult = await withTransaction(db, (client) =>
            creditCoinPurchaseAtomic(client, {
                userId,
                coinsToAdd,
                price,
                packageId,
                packageName,
                primaryTxId: canonicalTxId,
                alternateTxIds,
                externalTxId,
                paymentMethod: chosenTx ? 'revenuecat_verified' : 'google_play',
                txDescription: `${packageName} satın alındı`,
                allowPairSourceMethods: ['revenuecat', 'revenuecat_autoclaim'],
                pairFromClientToCanonical: false,
            })
        );

        if (txResult.userNotFound) {
            return res.status(404).json({ error: 'Kullanıcı güncellenemedi.' });
        }

        if (txResult.alreadyProcessed) {
            console.log(`[PURCHASE ALREADY PROCESSED] Transaction ${canonicalTxId} for user ${userId}. Returning balance: ${txResult.balance}`);
            return res.json({
                success: true,
                already_processed: true,
                message: 'Transaction already processed',
                balance: txResult.balance,
                hearts: txResult.balance,
                vip_level: txResult.vipLevel,
                coins_added: coinsToAdd,
            });
        }

        console.log(`[PURCHASE SUCCESS] User ${txResult.resolvedUserId}: Added ${coinsToAdd} coins. New Balance: ${txResult.balance}. Total Spent: ${txResult.totalSpent}. VIP: ${txResult.vipLevel}`);
        onCoinPurchaseCompleted({ userId: txResult.resolvedUserId, paymentId: txResult.transactionId, amount: price }).catch(() => {});

        // Emit real-time update scoped strictly to purchasing user
        const io = req.app.get('io');
        if (io) {
            io.to(`user_${txResult.resolvedUserId}`).emit('balance_update', {
                userId: txResult.resolvedUserId,
                balance: txResult.balance,
                newBalance: txResult.balance,
                hearts: txResult.balance,
                vip_level: txResult.vipLevel,
                vip_xp: txResult.vipXp,
            });
            emitPaymentWithAttribution(io, {
                user_id: txResult.resolvedUserId,
                package_id: packageId,
                amount: price,
                transaction_id: txResult.transactionId,
                status: 'completed',
                created_at: new Date().toISOString()
            }).catch(() => {});
            io.emit('admin_payment_update', { type: 'purchase', user_id: txResult.resolvedUserId });
        }

        res.json({
            success: true,
            balance: txResult.balance,
            hearts: txResult.balance,
            vip_level: txResult.vipLevel,
            coins_added: coinsToAdd
        });
    } catch (err) {
        console.error('CRITICAL PURCHASE ERROR:', err);
        res.status(500).json({
            error: 'Satın alım işlenirken bir hata oluştu.',
            details: err.message,
            stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
        });
    }
});

// SAVE USER ADMIN NOTES
app.post('/api/admin/users/:userId/notes', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator', 'staff'), async (req, res) => {
    try {
        const { userId } = req.params;
        const { notes } = req.body;
        await db.query('UPDATE users SET admin_notes = $1 WHERE id = $2', [notes || '', userId]);
        res.json({ success: true, notes: notes || '' });
    } catch (err) {
        console.error('POST /api/admin/users/:userId/notes ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// --- AGENCY ROUTING MANAGED EXCLUSIVELY VIA ROUTES/AGENCY.JS ---

// FINAL DATABASE MIGRATION FOR DECIMAL SUPPORT (Temporarily unprotected for easy access)
app.get('/api/admin/fix-database-final', async (req, res) => {
    try {
        await db.query('BEGIN');
        
        console.log('[MIGRATION] Adding missing columns and converting to DECIMAL...');
        
        // 1. Add missing column first if it doesn't exist, then change types
        await db.query('ALTER TABLE operator_stats ADD COLUMN IF NOT EXISTS total_user_spend DECIMAL(12,2) DEFAULT 0');
        await db.query('ALTER TABLE operator_stats ADD COLUMN IF NOT EXISTS gift_coins_received NUMERIC DEFAULT 0');
        await db.query('ALTER TABLE operator_stats ALTER COLUMN coins_earned TYPE DECIMAL(12,2)');
        
        // 2. Ensure operators table is also updated (just in case)
        await db.query('ALTER TABLE operators ALTER COLUMN pending_balance TYPE DECIMAL(12,2)');
        await db.query('ALTER TABLE operators ALTER COLUMN lifetime_earnings TYPE DECIMAL(12,2)');
        
        // 3. AUTOMATIC PERSONNEL REPAIR
        // Ensure all staff/admin/moderators have an entry in the operators table so they can earn commission
        console.log('[MIGRATION] Repairing personnel records in operators table...');
        await db.query(`
            INSERT INTO operators (user_id, category, bio, photos, is_online, rating)
            SELECT id, 'Staff', 'Personnel account', '{}', false, 5.0
            FROM users
            WHERE role IN ('staff', 'admin', 'super_admin', 'moderator')
            AND id NOT IN (SELECT user_id FROM operators)
        `);

        await db.query('COMMIT');
        res.json({ success: true, message: 'VERİTABANI VE PERSONEL KAYITLARI BAŞARIYLA ONARILDI! Artık mesaj atabilirsiniz.' });
    } catch (err) {
        await db.query('ROLLBACK');
        console.error('[MIGRATION ERROR]:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/debug/admin-chats', async (req, res) => {
    const migrationResults = [];
    try {
        console.log("[DEBUG] Final migration attempt (relaxed constraints)...");
        
        const runMigration = async (label, sql) => {
            try { 
                await db.query(sql); 
                migrationResults.push({ label, status: "SUCCESS" });
            } catch (e) { 
                migrationResults.push({ label, status: "FAILED", error: e.message });
                console.error(`[DEBUG] ${label} FAILED:`, e.message);
            }
        };

        // 1. Detect ID Type
        const idTypeResult = await db.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'id' LIMIT 1");
        const idType = idTypeResult.rows[0]?.data_type === 'uuid' ? 'UUID' : 'TEXT';
        migrationResults.push({ step: "ID Detection", detected: idType });

        // 2. Force Create Tables (RELAXED CONSTRAINT - Removed REFERENCES for now)
        await runMigration("Create Operators Table", `
            CREATE TABLE IF NOT EXISTS operators (
                id SERIAL PRIMARY KEY,
                user_id ${idType} UNIQUE,
                commission_rate DECIMAL(5,2) DEFAULT 0.25,
                pending_balance INTEGER DEFAULT 0,
                lifetime_earnings INTEGER DEFAULT 0,
                last_active_at TIMESTAMP,
                last_payout_at TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await runMigration("Create Operator Stats Table", `
            CREATE TABLE IF NOT EXISTS operator_stats (
                id SERIAL PRIMARY KEY,
                operator_id ${idType},
                date DATE DEFAULT CURRENT_DATE,
                messages_sent INTEGER DEFAULT 0,
                coins_earned NUMERIC DEFAULT 0,
                UNIQUE(operator_id, date)
            )
        `);

        // Add granular stats columns to operator_stats - FORCED UPDATE v3
        await runMigration("Force Add Stats Columns v3", `
            ALTER TABLE operator_stats 
            ADD COLUMN IF NOT EXISTS text_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS image_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS audio_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS gift_count INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS text_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS image_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS audio_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS gift_earned NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS gift_coins_received NUMERIC DEFAULT 0,
            ADD COLUMN IF NOT EXISTS total_user_spend NUMERIC DEFAULT 0
        `);
        
        // Ensure coins_earned is numeric to avoid rounding errors
        await runMigration("Ensure coins_earned is NUMERIC", 'ALTER TABLE operator_stats ALTER COLUMN coins_earned TYPE NUMERIC');

        // 3. Columns
        await runMigration("Add managed_by", 'ALTER TABLE users ADD COLUMN IF NOT EXISTS managed_by TEXT'); 
        await runMigration("Add last_message", 'ALTER TABLE chats ADD COLUMN IF NOT EXISTS last_message TEXT');
        await runMigration("Add unread_count", 'ALTER TABLE chats ADD COLUMN IF NOT EXISTS unread_count INT DEFAULT 0');

        console.log("[DEBUG] Relaxed migration steps executed.");

        // 4. Test Personnel Query (Using casts for safety)
        const personnelQuery = `
            SELECT u.id FROM users u
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            WHERE u.role IN ('operator', 'moderator', 'admin', 'super_admin') 
            AND u.account_status = 'active'
            LIMIT 1
        `;
        const result = await db.query(personnelQuery);

        res.json({ 
            success: true, 
            migrations: migrationResults,
            message: "BAĞLANTI ZORUNLULUĞU KALDIRILDI VE TABLOLAR OLUŞTURULDU!", 
            test_query_success: result.rows.length >= 0
        });
    } catch (err) {
        res.status(500).json({ 
            success: false, 
            migrations: migrationResults,
            error: err.message, 
            stack: err.stack 
        });
    }
});

// GET PUBLIC COIN PACKAGES
app.get('/api/public/packages', async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM coin_packages ORDER BY price ASC');
        res.json(result.rows);
    } catch (err) {
        console.error('Fetch Packages Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// DEBUG: Temporary endpoint to update gender
app.post('/api/debug/update-gender', async (req, res) => {
    const { email, gender } = req.body;
    try {
        const result = await db.query(
            "UPDATE users SET gender = $1 WHERE email = $2 RETURNING *",
            [gender, email]
        );
        res.json({ success: true, user: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- STAFF TRACKING API ---
app.get('/api/admin/staff-activity', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const stats = await db.query(`
            SELECT 
                u.id, 
                u.username, 
                u.display_name, 
                u.avatar_url, 
                u.role,
                (
                    SELECT COUNT(*)::int 
                    FROM messages m 
                    WHERE m.sender_id = u.id AND m.created_at >= CURRENT_DATE
                ) as messages_today,
                (
                    SELECT COUNT(*)::int 
                    FROM messages m 
                    WHERE m.sender_id = u.id AND m.created_at >= NOW() - interval '7 days'
                ) as messages_week,
                (
                    SELECT COALESCE(ROUND(AVG(
                        cardinality(regexp_split_to_array(trim(m.content), '\\s+'))
                    ), 1), 0)::float
                    FROM messages m
                    WHERE m.sender_id = u.id 
                      AND m.content IS NOT NULL 
                      AND trim(m.content) != ''
                      AND (m.content_type = 'text' OR m.content_type IS NULL OR m.content_type = '')
                ) as avg_word_count,
                (
                    SELECT COALESCE(ROUND(AVG(
                        EXTRACT(EPOCH FROM (m.created_at - m_prev.prev_created_at))
                    )), 0)::int
                    FROM messages m
                    JOIN LATERAL (
                        SELECT created_at as prev_created_at
                        FROM messages m2
                        WHERE m2.chat_id = m.chat_id
                          AND m2.created_at < m.created_at
                          AND m2.sender_id != m.sender_id
                        ORDER BY m2.created_at DESC
                        LIMIT 1
                    ) m_prev ON TRUE
                    WHERE m.sender_id = u.id
                      AND m.created_at >= NOW() - interval '30 days'
                      AND EXTRACT(EPOCH FROM (m.created_at - m_prev.prev_created_at)) <= 86400
                ) as avg_response_time_seconds,
                COALESCE(os_today.messages_sent, 0) as messages_sent,
                COALESCE(os_today.coins_earned, 0) as coins_earned,
                COALESCE(os_today.text_earned, 0) as text_earned,
                COALESCE(os_today.image_earned, 0) as image_earned,
                COALESCE(os_today.audio_earned, 0) as audio_earned,
                COALESCE(os_today.gift_earned, 0) as gift_earned,
                CURRENT_DATE as date
            FROM users u
            LEFT JOIN LATERAL (
                SELECT 
                    SUM(messages_sent) as messages_sent,
                    SUM(coins_earned) as coins_earned,
                    SUM(text_earned) as text_earned,
                    SUM(image_earned) as image_earned,
                    SUM(audio_earned) as audio_earned,
                    SUM(gift_earned) as gift_earned
                FROM operator_stats
                WHERE operator_id::text = u.id::text AND date = CURRENT_DATE
            ) os_today ON TRUE
            WHERE u.role IN ('operator', 'moderator', 'admin', 'super_admin', 'staff')
            ORDER BY messages_today DESC, messages_week DESC
        `);
        res.json(stats.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/commission-logs', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const logs = await db.query(`
            SELECT 
                cl.*,
                u.username as operator_name,
                c.user_id as customer_id,
                cu.username as customer_name
            FROM commission_logs cl
            JOIN users u ON cl.operator_id = u.id
            JOIN chats c ON cl.chat_id = c.id
            JOIN users cu ON c.user_id = cu.id
            ORDER BY cl.created_at DESC
            LIMIT 200
        `);
        res.json(logs.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Referral System Endpoints ---
app.post('/api/admin/referrals/link', authenticateToken, async (req, res) => {
    if (!['admin', 'super_admin'].includes(req.user.role.toLowerCase())) return res.status(403).json({ error: 'Yetkisiz erişim' });
    
    const { userId, referrerId } = req.body;
    try {
        await db.query('UPDATE users SET affiliate_id = $1 WHERE id = $2', [referrerId, userId]);
        res.json({ success: true, message: 'Kullanıcı başarıyla personelle eşleştirildi' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// --- REPAIR DB ENDPOINT (DIAGNOSTIC) ---
app.get('/api/admin/repair-db-referred', authenticateToken, async (req, res) => {
    if (!['admin', 'super_admin'].includes(req.user.role.toLowerCase())) return res.status(403).json({ error: 'Yetkisiz erişim' });
    
    const diagnostics = [];
    try {
        diagnostics.push("Onarım başlatıldı...");
        
        // 1. Drop existing column if it's UUID or anything else (Force clean start)
        try {
            await db.query('ALTER TABLE users DROP COLUMN IF EXISTS referred_by CASCADE');
            await db.query('ALTER TABLE users DROP COLUMN IF EXISTS affiliate_id CASCADE');
            diagnostics.push("Eski sütunlar temizlendi.");
        } catch (e) { diagnostics.push("Temizleme hatası (önemsiz): " + e.message); }

        // 2. Add affiliate_id as INTEGER (Matching production ID type)
        await db.query('ALTER TABLE users ADD COLUMN affiliate_id INTEGER');
        diagnostics.push("affiliate_id sütunu INTEGER olarak oluşturuldu.");

        // 3. Verify
        const check = await db.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'affiliate_id'");
        diagnostics.push("Yeni durum: " + JSON.stringify(check.rows[0]));

        res.json({ 
            success: true, 
            message: "Veritabanı başarıyla onarıldı. Artık eşleştirme yapabilirsiniz.",
            diagnostics
        });
    } catch (err) {
        res.status(500).json({ error: err.message, diagnostics });
    }
});

app.get('/api/admin/referrals/stats', authenticateToken, async (req, res) => {
    if (!['admin', 'super_admin'].includes(req.user.role.toLowerCase())) return res.status(403).json({ error: 'Yetkisiz erişim' });
    
    try {
        const stats = await db.query(`
            SELECT 
                r.username as referrer_name,
                u.id as user_id,
                u.username as user_name,
                u.email as user_email,
                COALESCE(SUM(p.amount), 0) as total_deposit,
                u.created_at as joined_at
            FROM users u
            JOIN users r ON u.affiliate_id = r.id
            LEFT JOIN payments p ON u.id = p.user_id AND p.status = 'completed'
            GROUP BY r.username, u.id, u.username, u.email, u.created_at
            ORDER BY u.created_at DESC
        `);
        res.json(stats.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// --- MODERATION API ---

// File Upload Endpoint with Optimization
app.post('/api/media-upload', authenticateToken, upload.any(), async (req, res) => {
    try {
        console.log('[UPLOAD] Request handler started');

        // Handle both single('file') and any() formats
        const file = req.file || (req.files && req.files[0]);

        if (!file) {
            console.error('[UPLOAD] No file in request object');
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const filePath = file.path;
        const ext = path.extname(file.originalname).toLowerCase();

        console.log(`[UPLOAD] Processing file: ${file.filename}, ext: ${ext}, path: ${filePath}`);

        const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic'].includes(ext);
        const scope = String(req.body?.scope || req.query?.scope || '').trim().toLowerCase();
        const isPrivateUpload = (
            scope === 'chat'
            || scope === 'locked_pool'
            || scope === 'private'
            || req.body?.isPrivate === '1'
            || req.body?.isPrivate === 'true'
            || req.query?.private === '1'
        );
        const targetFolder = scope === 'locked_pool'
            ? 'locked_photo_pool'
            : (scope === 'chat'
                ? (isImage ? 'chat_images' : 'chat_media')
                : (isImage ? 'dating_app_avatars' : 'dating_app_media'));
        const uploadResult = await uploadMediaWithCloudFallback({
            file,
            folder: targetFolder,
            req,
            isPrivate: isPrivateUpload,
        });

        console.log(`[UPLOAD] Success! (${uploadResult.provider}) Final Ref: ${uploadResult.storedRef || uploadResult.url}`);
        res.json({
            url: uploadResult.url,
            storedRef: uploadResult.storedRef || uploadResult.url,
            isPrivate: Boolean(uploadResult.isPrivate),
            relativePath: uploadResult.relativePath,
            provider: uploadResult.provider,
        });
    } catch (err) {
        console.error('[UPLOAD] CRITICAL ROUTE ERROR:', err);
        res.status(500).json({
            error: 'Internal server error during upload',
            message: err.message,
            stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
        });
    }
});

// Submit a photo for moderation
app.post('/api/moderation/submit', async (req, res) => {
    const { userId, type, url } = req.body; // type: 'avatar' or 'album'
    console.log(`[MODERATION] Submit from ${userId}, type: ${type}, url: ${url}`);

    if (!userId || !url) {
        console.error('❌ [MODERATION] Missing data:', { userId, type, url });
        return res.status(400).json({ error: 'User ID ve URL gereklidir.' });
    }

    try {
        // 1. Run automatic security checks
        const scan = await checkPhotoSecurity(url);
        if (!scan.safe) {
            console.log(`[MODERATION] Auto-Rejected upload from ${userId}. Reason: ${scan.reason}`);
            
            // Insert rejected record in pending_photos so we have a log
            await db.query(
                'INSERT INTO pending_photos (user_id, type, url, status) VALUES ($1, $2, $3, \'rejected\')',
                [userId, type, url]
            );
            
            // Clean up avatar if they uploaded as avatar
            if (type === 'avatar') {
                await db.query('UPDATE users SET avatar_url = NULL WHERE id = $1 AND avatar_url = $2', [userId, url]);
            }
            
            return res.status(400).json({ error: scan.reason || 'Yüklediğiniz fotoğraf telefon numarası veya uygunsuz içerik barındırdığı için engellendi.' });
        }

        // 2. If Safe, mark as approved and apply updates directly
        const result = await db.query(
            'INSERT INTO pending_photos (user_id, type, url, status) VALUES ($1, $2, $3, \'approved\') RETURNING *',
            [userId, type, url]
        );

        const photo = result.rows[0];

        if (photo.type === 'avatar') {
            await db.query('UPDATE users SET avatar_url = $1 WHERE id = $2', [photo.url, photo.user_id]);
        } else if (photo.type === 'album') {
            // Append to users photos array
            await db.query(
                'UPDATE users SET photos = array_append(COALESCE(photos, \'{}\'), $1) WHERE id = $2',
                [photo.url, photo.user_id]
            );
            
            // Check if user is an operator
            const opRes = await db.query('SELECT 1 FROM operators WHERE user_id = $1', [photo.user_id]);
            if (opRes.rows.length > 0) {
                await db.query(
                    'UPDATE operators SET photos = array_append(COALESCE(photos, \'{}\'), $1) WHERE user_id = $2',
                    [photo.url, photo.user_id]
                );
            }
        }

        console.log(`[MODERATION] Auto-Approved upload from ${userId}. type: ${type}`);
        logActivity(io, photo.user_id, 'system', `${photo.type === 'avatar' ? 'Profil' : 'Albüm'} fotoğrafı otomatik onaylandı.`);

        res.json({ success: true, status: 'approved', photo });
    } catch (err) {
        console.error('❌ MODERATION SUBMIT ERROR [500]:', err.message, '| Data:', JSON.stringify(req.body));
        res.status(500).json({
            error: 'Modernasyon kaydı başarısız oldu.',
            details: err.message
        });
    }
});

// Get all pending photos (Admin)
app.get('/api/moderation/pending', async (req, res) => {
    try {
        const result = await db.query(
            'SELECT p.*, u.username FROM pending_photos p JOIN users u ON p.user_id = u.id WHERE p.status = \'pending\' ORDER BY p.created_at ASC'
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Approve a photo
app.post('/api/moderation/approve', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { photoId } = req.body;
    try {
        // 1. Get photo details
        const photoResult = await db.query('SELECT * FROM pending_photos WHERE id = $1', [photoId]);
        if (photoResult.rows.length === 0) return res.status(404).json({ error: 'Photo not found' });

        const photo = photoResult.rows[0];

        // 2. Update status
        await db.query('UPDATE pending_photos SET status = \'approved\' WHERE id = $1', [photoId]);

        // 3. Update User/Operator profile
        if (photo.type === 'avatar') {
            await db.query('UPDATE users SET avatar_url = $1 WHERE id = $2', [photo.url, photo.user_id]);
        } else if (photo.type === 'album') {
            // Append to array in both users and operators table (if exists)
            await db.query(
                'UPDATE users SET photos = array_append(COALESCE(photos, \'{}\'), $1) WHERE id = $2',
                [photo.url, photo.user_id]
            );
            
            // Check if user is an operator
            const opRes = await db.query('SELECT 1 FROM operators WHERE user_id = $1', [photo.user_id]);
            if (opRes.rows.length > 0) {
                await db.query(
                    'UPDATE operators SET photos = array_append(COALESCE(photos, \'{}\'), $1) WHERE user_id = $2',
                    [photo.url, photo.user_id]
                );
            }
        }

        // Log Activity
        logActivity(io, photo.user_id, 'admin', `${photo.type === 'avatar' ? 'Profil' : 'Albüm'} fotoğrafı onaylandı.`);

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Reject a photo
app.post('/api/moderation/reject', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { photoId } = req.body;
    try {
        const photoRes = await db.query('SELECT * FROM pending_photos WHERE id = $1', [photoId]);
        if (photoRes.rows.length === 0) return res.status(404).json({ error: 'Fotoğraf bulunamadı.' });

        const photo = photoRes.rows[0];

        await db.query('UPDATE pending_photos SET status = \'rejected\' WHERE id = $1', [photoId]);

        // --- NEW FIX: Clear from user profile if it was already set ---
        if (photo.type === 'avatar') {
            await db.query('UPDATE users SET avatar_url = NULL WHERE id = $1 AND avatar_url = $2', [photo.user_id, photo.url]);
        } else if (photo.type === 'album') {
            await db.query(
                'UPDATE users SET photos = array_remove(photos, $1) WHERE id = $2',
                [photo.url, photo.user_id]
            );
            // Also check operators table
            await db.query(
                'UPDATE operators SET photos = array_remove(photos, $1) WHERE user_id = $2',
                [photo.url, photo.user_id]
            );
        }

        // STORAGE PROTECTION: Delete the file physically if rejected
        if (photo.url && (photo.url.includes('cloudinary') || isR2Url(photo.url))) {
            const cldDel = await deleteCloudinaryUrlIfUnused(db, photo.url);
            console.log('Rejected remote photo cleanup:', photo.url, cldDel);
        } else if (photo.url && photo.url.includes('/uploads/')) {
            const fileName = photo.url.split('/').pop();
            const filePath = path.join(__dirname, 'uploads', fileName);
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
                console.log('Rejected photo deleted from local storage:', fileName);
            }
        }

        logActivity(io, photo.user_id, 'admin', 'Fotoğrafı reddedildi.');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- MAINTENANCE & OPTIMIZATION API ---

app.get('/api/admin/maintenance/stats', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const msgCount = await db.query('SELECT COUNT(*) FROM messages');
        const activityCount = await db.query('SELECT COUNT(*) FROM activities');
        const pendingCount = await db.query('SELECT COUNT(*) FROM pending_photos WHERE status = \'pending\'');

        // File stats
        const files = fs.readdirSync(uploadsDir);
        let totalSize = 0;
        files.forEach(f => {
            const stats = fs.statSync(path.join(uploadsDir, f));
            totalSize += stats.size;
        });

        res.json({
            messages: parseInt(msgCount.rows[0].count),
            activities: parseInt(activityCount.rows[0].count),
            pendingPhotos: parseInt(pendingCount.rows[0].count),
            fileCount: files.length,
            totalSizeMB: (totalSize / (1024 * 1024)).toFixed(2)
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/maintenance/cloudinary-audit', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const audit = await runCloudinaryOrphanCleanup(db, { dryRun: true });
        res.json({ success: true, ...audit });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/maintenance/cleanup', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { type } = req.body; // 'messages', 'activities', 'orphaned_files', 'cloudinary_orphans'
    try {
        if (type === 'messages') {
            // Delete messages older than 30 days
            const result = await db.query("DELETE FROM messages WHERE created_at < NOW() - INTERVAL '30 days'");
            res.json({ success: true, count: result.rowCount });
        } else if (type === 'activities') {
            // Keep only latest 500 logs
            const result = await db.query(`
                DELETE FROM activities 
                WHERE id NOT IN (
                    SELECT id FROM activities 
                    ORDER BY created_at DESC 
                    LIMIT 500
                )
            `);
            res.json({ success: true, count: result.rowCount });
        } else if (type === 'orphaned_files') {
            const rejected = await db.query("SELECT url FROM pending_photos WHERE status = 'rejected'");
            let count = 0;
            for (const row of rejected.rows) {
                if (row.url && row.url.includes('/uploads/')) {
                    const fileName = row.url.split('/').pop();
                    const filePath = path.join(uploadsDir, fileName);
                    if (fs.existsSync(filePath)) {
                        fs.unlinkSync(filePath);
                        count++;
                    }
                }
            }
            const cldCleanup = await cleanupExpiredMediaAndRejectedPhotos(db, { minRejectedAgeHours: 0 });
            count += cldCleanup.deletedStories + cldCleanup.deletedRejectedPhotos + (cldCleanup.expiredChatMediaMessages || 0);
            res.json({ success: true, count, details: cldCleanup });
        } else if (type === 'cloudinary_orphans') {
            const summary = await runCloudinaryOrphanCleanup(db, { dryRun: false });
            res.json({ success: true, count: summary.deletedCount, summary });
        } else {
            res.status(400).json({ error: 'Invalid cleanup type' });
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- OPERATOR PAYOUT & PERFORMANCE API (Admin) ---

// GET CURRENT OPERATOR/STAFF STATS
// DEBUG: Dump Users for ID verification
app.get('/api/debug/dump-users', async (req, res) => {
    try {
        const result = await db.query('SELECT id, username, role, managed_by FROM users WHERE role IN (\'staff\', \'admin\', \'operator\', \'moderator\') OR username = \'test\'');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Auto-claim any reached but unclaimed daily mission rewards from the past 7 days
async function autoClaimPendingMissions(userId) {
    if (!AGENCY_SYSTEM_ENABLED) return;
    try {
        const statsRes = await db.query(
            `SELECT date::text, 
                    COALESCE(coins_earned, 0) as coins_earned, 
                    COALESCE(image_count, 0) as image_count, 
                    COALESCE(audio_earned, 0) as audio_earned, 
                    COALESCE(video_earned, 0) as video_earned, 
                    COALESCE(gift_coins_received, 0) as gift_coins_received
             FROM operator_stats 
             WHERE operator_id::text = $1::text 
               AND date < CURRENT_DATE 
               AND date >= CURRENT_DATE - INTERVAL '7 days'`,
            [userId]
        );

        if (statsRes.rows.length === 0) return;

        const MISSION_TARGETS_MAP = {
            chat_earnings: [
                { value: 5000, reward: 1000 },
                { value: 10000, reward: 2000 },
                { value: 20000, reward: 6000 },
                { value: 30000, reward: 9000 },
                { value: 40000, reward: 14000 },
                { value: 50000, reward: 18000 }
            ],
            photo_unlocks: [
                { value: 10, reward: 1800 },
                { value: 20, reward: 5000 },
                { value: 30, reward: 8000 },
                { value: 40, reward: 12000 },
                { value: 50, reward: 16000 }
            ],
            gift_received: [
                { value: 2000, reward: 2000 },
                { value: 5000, reward: 5000 },
                { value: 10000, reward: 12000 },
                { value: 20000, reward: 26000 },
                { value: 40000, reward: 55000 },
                { value: 60000, reward: 85000 },
                { value: 100000, reward: 150000 }
            ],
            audio_calls: [
                { value: 5000, reward: 1000 },
                { value: 10000, reward: 2000 },
                { value: 20000, reward: 5000 },
                { value: 40000, reward: 12000 },
                { value: 70000, reward: 25000 }
            ],
            video_calls: [
                { value: 10000, reward: 2000 },
                { value: 25000, reward: 6000 },
                { value: 50000, reward: 14000 },
                { value: 100000, reward: 32000 },
                { value: 180000, reward: 65000 }
            ]
        };

        for (const row of statsRes.rows) {
            const dateStr = row.date;
            
            const checks = [
                { id: 'chat_earnings', val: parseFloat(row.coins_earned) },
                { id: 'photo_unlocks', val: parseInt(row.image_count) },
                { id: 'gift_received', val: parseFloat(row.gift_coins_received) },
                { id: 'audio_calls', val: parseFloat(row.audio_earned) },
                { id: 'video_calls', val: parseFloat(row.video_earned) }
            ];

            for (const check of checks) {
                const targets = MISSION_TARGETS_MAP[check.id];
                if (!targets) continue;

                // Find the highest reached milestone
                const reachedTargets = targets.filter(t => check.val >= t.value);
                if (reachedTargets.length === 0) continue;

                const maxTarget = reachedTargets.reduce((max, t) => t.value > max.value ? t : max, reachedTargets[0]);
                const logType = `mission_reward_${check.id}_${maxTarget.value}`;

                // Calculate already claimed amount for this day
                const claimedRes = await db.query(
                    `SELECT COALESCE(SUM(amount), 0) as total_claimed 
                     FROM commission_logs 
                     WHERE operator_id::text = $1::text 
                       AND type LIKE $2 
                       AND created_at::date = $3::date`,
                    [userId, `mission_reward_${check.id}_%`, dateStr]
                );
                const totalClaimedForDay = parseFloat(claimedRes.rows[0].total_claimed || 0);
                const netReward = maxTarget.reward - totalClaimedForDay;

                if (netReward > 0) {
                    await db.query('BEGIN');
                    
                    await db.query(
                        'INSERT INTO commission_logs (operator_id, amount, type, created_at) VALUES ($1, $2, $3, $4)',
                        [userId, netReward, logType, dateStr + ' 12:00:00']
                    );

                    const opRes = await db.query('SELECT user_id FROM operators WHERE user_id::text = $1::text', [userId]);
                    if (opRes.rows.length === 0) {
                        await db.query(
                            'INSERT INTO operators (user_id, pending_balance, lifetime_earnings, is_online, rating) VALUES ($1, $2, $2, true, 5.0)',
                            [userId, netReward]
                        );
                    } else {
                        await db.query(
                            'UPDATE operators SET pending_balance = COALESCE(pending_balance, 0) + $1, lifetime_earnings = COALESCE(lifetime_earnings, 0) + $1 WHERE user_id::text = $2::text',
                            [netReward, userId]
                        );
                    }

                    await db.query('COMMIT');
                    console.log(`[AUTO-CLAIM] Automatically claimed ${netReward} diamonds for operator ${userId} (${logType}) for date ${dateStr}`);
                }
            }
        }
    } catch (err) {
        console.error('[AUTO-CLAIM-ERROR] Failed to auto-claim missions:', err.message);
    }
}

// GET CURRENT OPERATOR/STAFF STATS
const getDetailedOperatorStats = async (req, res) => {
    try {
        const userId = req.user.id;
        
        // Check if the user is an operator or female
        const userRes = await db.query('SELECT role, gender FROM users WHERE id = $1', [userId]);
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }
        
        const user = userRes.rows[0];
        const isOperator = ['operator', 'moderator', 'admin', 'super_admin', 'staff'].includes(user.role);
        
        if (!isOperator) {
            return res.status(403).json({ error: 'Yetkiniz yok.' });
        }
        
        // Auto-claim reached but unclaimed rewards from the past 7 days
        await autoClaimPendingMissions(userId);

        console.log('[DEBUG] my-stats request for userId:', userId);
        
        const query = `
            SELECT 
                u.id, u.username, u.display_name, u.avatar_url, u.role,
                COALESCE(o.pending_balance, 0) as pending_balance, 
                COALESCE(o.lifetime_earnings, 0) as lifetime_earnings, 
                COALESCE(o.commission_rate, 0.25) as commission_rate, 
                o.last_payout_at,
                o.last_active_at,
                
                -- Today Stats
                (SELECT COALESCE(SUM(coins_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as earned_today,
                (SELECT COALESCE(SUM(messages_sent), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as messages_sent,
                (SELECT COALESCE(SUM(image_count), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as image_count,
                (SELECT COALESCE(SUM(gift_count), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as gift_count,
                (SELECT COALESCE(SUM(coins_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as coins_earned,
                (SELECT COALESCE(SUM(text_count), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as text_count_today,
                (SELECT COALESCE(SUM(image_count), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as image_count_today,
                (SELECT COALESCE(SUM(audio_count), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as audio_count_today,
                (SELECT COALESCE(SUM(gift_count), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as gift_count_today,
                (SELECT COALESCE(SUM(text_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as text_earned_today,
                (SELECT COALESCE(SUM(image_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as image_earned_today,
                (SELECT COALESCE(SUM(audio_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as audio_earned_today,
                (SELECT COALESCE(SUM(video_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as video_earned_today,
                (SELECT COALESCE(SUM(gift_earned), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as gift_earned_today,
                (SELECT COALESCE(SUM(gift_coins_received), 0) FROM operator_stats WHERE operator_id::text = $1::text AND date = CURRENT_DATE) as gift_coins_received_today,
                
                -- Global Stats
                (SELECT COALESCE(COUNT(*), 0) FROM chats WHERE managed_by::text = $1::text) as active_chats,
                (SELECT COALESCE(SUM(messages_sent), 0) FROM operator_stats WHERE operator_id::text = $1::text) as total_messages
            FROM users u
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            WHERE u.id::text = $1::text
        `;
        const result = await db.query(query, [userId]);
        
        if (result.rows.length === 0) return res.status(404).json({ error: 'Stats not found' });
        
        // Fetch Weekly Stats separately for clarity
        const weeklyRes = await db.query(`
            SELECT date, messages_sent, coins_earned, text_count, image_count, audio_count, gift_count
            FROM operator_stats
            WHERE operator_id::text = $1::text
            AND date >= CURRENT_DATE - INTERVAL '7 days'
            ORDER BY date DESC
        `, [userId]);

        // Fetch today's claimed mission rewards to determine claimable thresholds
        const claimsRes = await db.query(`
            SELECT type, amount 
            FROM commission_logs 
            WHERE operator_id::text = $1::text 
              AND type LIKE 'mission_reward_%' 
              AND created_at::date = CURRENT_DATE
        `, [userId]);

        const todayClaims = {
            chat_earnings: 0,
            photo_unlocks: 0,
            gift_received: 0,
            audio_calls: 0,
            video_calls: 0
        };

        for (const row of claimsRes.rows) {
            const amount = parseFloat(row.amount || 0);
            if (row.type.startsWith('mission_reward_chat_earnings_')) {
                todayClaims.chat_earnings += amount;
            } else if (row.type.startsWith('mission_reward_photo_unlocks_')) {
                todayClaims.photo_unlocks += amount;
            } else if (row.type.startsWith('mission_reward_gift_received_')) {
                todayClaims.gift_received += amount;
            } else if (row.type.startsWith('mission_reward_audio_calls_')) {
                todayClaims.audio_calls += amount;
            } else if (row.type.startsWith('mission_reward_video_calls_')) {
                todayClaims.video_calls += amount;
            }
        }

        const responseData = {
            ...result.rows[0],
            weekly_stats: weeklyRes.rows,
            today_claims: todayClaims
        };
        
        res.json(responseData);
    } catch (err) {
        console.error('my-stats error:', err.message);
        res.status(500).json({ error: err.message });
    }
};

app.get('/api/operator/my-stats', authenticateToken, getDetailedOperatorStats);

app.post('/api/operators/my/claim-mission', authenticateToken, async (req, res) => {
    if (!AGENCY_SYSTEM_ENABLED) {
        return res.status(410).json({ error: 'Elmas görevleri şu anda devre dışıdır.' });
    }
    const { missionId, milestoneValue, rewardAmount } = req.body;
    const userId = req.user.id;

    if (!missionId || milestoneValue === undefined || !rewardAmount) {
        return res.status(400).json({ error: 'Eksik parametreler.' });
    }

    try {
        await db.query('BEGIN');

        // Check if the user is an operator or female
        const userRes = await db.query('SELECT role, gender FROM users WHERE id = $1', [userId]);
        if (userRes.rows.length === 0) {
            throw new Error('Kullanıcı bulunamadı.');
        }
        
        const user = userRes.rows[0];
        const isOperator = ['operator', 'moderator', 'admin', 'super_admin', 'staff'].includes(user.role);
        
        if (!isOperator) {
            throw new Error('Yetkiniz yok.');
        }

        // Non-cumulative reward calculation: get sum of already claimed rewards for this mission today
        const claimedRes = await db.query(
            `SELECT COALESCE(SUM(amount), 0) as total_claimed 
             FROM commission_logs 
             WHERE operator_id::text = $1::text 
               AND type LIKE $2 
               AND created_at::date = CURRENT_DATE`,
            [userId, `mission_reward_${missionId}_%`]
        );
        const totalClaimedToday = parseFloat(claimedRes.rows[0].total_claimed || 0);
        const netReward = Math.max(0, parseFloat(rewardAmount) - totalClaimedToday);

        if (netReward > 0) {
            // Add to operator's pending_balance and lifetime_earnings
            const opRes = await db.query('SELECT user_id FROM operators WHERE user_id::text = $1::text', [userId]);
            if (opRes.rows.length === 0) {
                await db.query(
                    'INSERT INTO operators (user_id, pending_balance, lifetime_earnings, is_online, rating) VALUES ($1, $2, $2, true, 5.0)',
                    [userId, netReward]
                );
            } else {
                await db.query(
                    'UPDATE operators SET pending_balance = COALESCE(pending_balance, 0) + $1, lifetime_earnings = COALESCE(lifetime_earnings, 0) + $1 WHERE user_id::text = $2::text',
                    [netReward, userId]
                );
            }

            // Log this to commission_logs with the actual netReward
            await db.query(
                "INSERT INTO commission_logs (operator_id, amount, type) VALUES ($1, $2, $3)",
                [userId, netReward, `mission_reward_${missionId}_${milestoneValue}`]
            );
        }

        await db.query('COMMIT');
        res.json({ success: true, message: 'Ödül başarıyla eklendi!', claimedAmount: netReward });
    } catch (err) {
        await db.query('ROLLBACK');
        console.error('Claim mission reward error:', err.message);
        res.status(500).json({ error: err.message });
    }
});


// GET ALL PERSONNEL (Staff) for assignment and earnings
app.get('/api/admin/operators/earnings', authenticateToken, authorizeRole('admin', 'super_admin', 'operator', 'moderator'), async (req, res) => {
    try {
        const query = `
            SELECT 
                u.id, u.username, u.display_name, u.avatar_url, u.role,
                COALESCE(o.pending_balance, 0) as pending_balance, 
                COALESCE(o.lifetime_earnings, 0) as lifetime_earnings, 
                COALESCE(o.commission_rate, 0.25) as commission_rate, 
                o.last_payout_at,
                o.last_active_at,
                (SELECT COALESCE(SUM(coins_earned), 0) FROM operator_stats WHERE operator_id::text = u.id::text AND date = CURRENT_DATE) as earned_today,
                (SELECT COALESCE(SUM(messages_sent), 0) FROM operator_stats WHERE operator_id::text = u.id::text) as total_messages
            FROM users u
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            WHERE u.role IN ('operator', 'moderator', 'admin', 'super_admin', 'staff') AND u.account_status = 'active'
            ORDER BY o.pending_balance DESC NULLS LAST
        `;
        const result = await db.query(query);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- PUBLISHER SELF-SERVICE PAYOUT REQUEST API ---
app.post('/api/operators/payout-request', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    const { diamondAmount, iban, fullName, bankName } = req.body;

    const numDiamonds = parseFloat(diamondAmount);
    if (isNaN(numDiamonds) || numDiamonds < 2000) {
        return res.status(400).json({ error: 'Minimum çekim tutarı 2.000 Elmas (1 USD / 46 TL) olmalıdır.' });
    }

    if (!iban || !fullName) {
        return res.status(400).json({ error: 'Lütfen geçerli bir IBAN ve Alıcı Ad Soyad bilgisi giriniz.' });
    }

    const tryAmount = ((numDiamonds / 2000) * 46.00).toFixed(2);

    try {
        await db.query('BEGIN');

        const opRes = await db.query(
            'SELECT pending_balance FROM operators WHERE user_id::text = $1::text FOR UPDATE',
            [userId]
        );

        if (opRes.rows.length === 0) {
            await db.query('ROLLBACK');
            return res.status(404).json({ error: 'Yayıncı profili bulunamadı.' });
        }

        const currentPending = parseFloat(opRes.rows[0].pending_balance || 0);
        if (currentPending < numDiamonds) {
            await db.query('ROLLBACK');
            return res.status(400).json({ error: `Yetersiz bakiye. Mevcut bakiyeniz: ${currentPending} Elmas` });
        }

        // Deduct from operator's pending balance and hold
        await db.query(
            'UPDATE operators SET pending_balance = pending_balance - $1 WHERE user_id::text = $2::text',
            [numDiamonds, userId]
        );

        // Record payout request
        const insertRes = await db.query(
            `INSERT INTO payouts (operator_id, user_id, diamond_amount, try_amount, iban, full_name, bank_name, status, created_at)
             VALUES ($1, $1, $2, $3, $4, $5, $6, 'pending', NOW()) RETURNING *`,
            [userId, numDiamonds, tryAmount, iban, fullName, bankName || 'Banka']
        );

        await db.query('COMMIT');

        res.json({
            success: true,
            message: 'Çekim talebiniz başarıyla oluşturuldu ve incelemeye alındı.',
            payout: insertRes.rows[0]
        });
    } catch (err) {
        await db.query('ROLLBACK');
        console.error('[PAYOUT_REQUEST_ERROR]', err);
        res.status(500).json({ error: err.message || 'Çekim talebi oluşturulamadı.' });
    }
});

// GET OPERATOR PAYOUT HISTORY
app.get('/api/operators/payout-history', authenticateToken, async (req, res) => {
    try {
        const result = await db.query(
            'SELECT * FROM payouts WHERE operator_id::text = $1::text OR user_id::text = $1::text ORDER BY created_at DESC',
            [req.user.id]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET ADMIN PAYOUT REQUESTS LIST
app.get('/api/admin/payout-requests', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const statusFilter = req.query.status;
        let query = `
            SELECT p.*, u.username, u.display_name, u.avatar_url, o.pending_balance as current_balance
            FROM payouts p
            LEFT JOIN users u ON p.operator_id::text = u.id::text OR p.user_id::text = u.id::text
            LEFT JOIN operators o ON p.operator_id::text = o.user_id::text
        `;

        if (statusFilter) {
            query += ` WHERE p.status = $1`;
        }

        query += ` ORDER BY p.created_at DESC`;

        const result = statusFilter 
            ? await db.query(query, [statusFilter])
            : await db.query(query);

        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// COMPATIBILITY ENDPOINT FOR WEB ADMIN WITHDRAWALS.JSX APPROVE
app.post('/api/operators/admin/payouts/:id/approve', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    try {
        await db.query("UPDATE payouts SET status = 'paid', processed_at = NOW() WHERE id = $1", [id]);
        res.json({ success: true, message: 'Para çekme talebi onaylandı.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// COMPATIBILITY ENDPOINT FOR WEB ADMIN WITHDRAWALS.JSX REJECT
app.post('/api/operators/admin/payouts/:id/reject', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const { reason } = req.body;

    try {
        await db.query('BEGIN');
        const payoutRes = await db.query('SELECT * FROM payouts WHERE id = $1 FOR UPDATE', [id]);
        if (payoutRes.rows.length === 0) {
            await db.query('ROLLBACK');
            return res.status(404).json({ error: 'Çekim talebi bulunamadı.' });
        }

        const payout = payoutRes.rows[0];
        if (payout.status !== 'rejected') {
            await db.query(
                'UPDATE operators SET pending_balance = pending_balance + $1 WHERE user_id::text = $2::text',
                [payout.diamond_amount || payout.amount, payout.operator_id || payout.user_id]
            );
            await db.query(
                "UPDATE payouts SET status = 'rejected', admin_note = $1, processed_at = NOW() WHERE id = $2",
                [reason || 'Reddedildi.', id]
            );
        }

        await db.query('COMMIT');
        res.json({ success: true, message: 'Para çekme talebi reddedildi ve bakiye iade edildi.' });
    } catch (err) {
        await db.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    }
});

// --- INVENTORY & STORE ITEM SYSTEM (ÇANTA & MAĞAZA UNVAN SİSTEMİ) ---

// GET USER INVENTORY
app.get('/api/inventory/me', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    try {
        const result = await db.query(
            `SELECT * FROM user_inventory 
             WHERE user_id::text = $1::text 
             AND (expires_at IS NULL OR expires_at > NOW())
             ORDER BY is_equipped DESC, created_at DESC`,
            [userId]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// EQUIP / UNEQUIP INVENTORY ITEM
app.post('/api/inventory/equip', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    const { itemId, itemType, action } = req.body; // action: 'equip' or 'unequip'

    if (!itemId) {
        return res.status(400).json({ error: 'itemId parametresi gereklidir.' });
    }

    try {
        await db.query('BEGIN');

        const itemRes = await db.query(
            'SELECT * FROM user_inventory WHERE id = $1 AND user_id::text = $2::text',
            [itemId, userId]
        );

        if (itemRes.rows.length === 0) {
            await db.query('ROLLBACK');
            return res.status(404).json({ error: 'Öğe çantanızda bulunamadı.' });
        }

        const item = itemRes.rows[0];
        const targetType = itemType || item.item_type;

        if (action === 'unequip') {
            await db.query('UPDATE user_inventory SET is_equipped = FALSE WHERE id = $1', [itemId]);
        } else {
            // Unequip any active item of same type first
            await db.query(
                'UPDATE user_inventory SET is_equipped = FALSE WHERE user_id::text = $1::text AND item_type = $2',
                [userId, targetType]
            );
            // Equip selected item
            await db.query('UPDATE user_inventory SET is_equipped = TRUE WHERE id = $1', [itemId]);
        }

        await db.query('COMMIT');
        res.json({ success: true, message: action === 'unequip' ? 'Öğe çıkarıldı.' : 'Öğe kuşanıldı.' });

    } catch (err) {
        await db.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    }
});

// PURCHASE STORE ITEM TO INVENTORY
app.post('/api/inventory/purchase', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    const { itemType, itemKey, titleName, priceCoins, durationDays } = req.body;

    const price = parseInt(priceCoins, 10) || 0;
    const days = parseInt(durationDays, 10) || 30;

    if (!itemType || !itemKey || price <= 0) {
        return res.status(400).json({ error: 'Geçersiz ürün veya fiyat bilgisi.' });
    }

    try {
        await db.query('BEGIN');

        // Check user coin balance
        const userRes = await db.query('SELECT balance FROM users WHERE id::text = $1::text FOR UPDATE', [userId]);
        if (userRes.rows.length === 0) {
            await db.query('ROLLBACK');
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const currentBalance = userRes.rows[0].balance || 0;
        if (currentBalance < price) {
            await db.query('ROLLBACK');
            return res.status(400).json({ error: 'Yetersiz bakiye. Lütfen coin yükleyiniz.' });
        }

        // Deduct coins
        await db.query('UPDATE users SET balance = balance - $1 WHERE id::text = $2::text', [price, userId]);

        // Insert into inventory
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + days);

        const invRes = await db.query(
            `INSERT INTO user_inventory (user_id, item_type, item_key, title_name, is_equipped, expires_at)
             VALUES ($1, $2, $3, $4, TRUE, $5) RETURNING *`,
            [userId, itemType, itemKey, titleName || itemKey, expiresAt]
        );

        // Unequip other items of same type if equipped
        await db.query(
            'UPDATE user_inventory SET is_equipped = FALSE WHERE user_id::text = $1::text AND item_type = $2 AND id != $3',
            [userId, itemType, invRes.rows[0].id]
        );

        await db.query('COMMIT');

        res.json({
            success: true,
            message: 'Ürün başarıyla satın alındı ve çantanıza eklendi.',
            item: invRes.rows[0],
            newBalance: currentBalance - price
        });

    } catch (err) {
        await db.query('ROLLBACK');
        console.error('[INVENTORY_PURCHASE_ERROR]', err);
        res.status(500).json({ error: err.message });
    }
});

// --- PUBLISHER PERFORMANCE ANALYTICS API ---
app.get('/api/operators/my-stats', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    try {
        const opRes = await db.query(
            'SELECT pending_balance, lifetime_earnings, rating FROM operators WHERE user_id::text = $1::text',
            [userId]
        );
        const operator = opRes.rows[0] || { pending_balance: 0, lifetime_earnings: 0, rating: 5.0 };

        const todayEarningsRes = await db.query(
            `SELECT COALESCE(SUM(amount), 0) as today_diamonds 
             FROM commission_logs 
             WHERE operator_id::text = $1::text AND created_at >= CURRENT_DATE`,
            [userId]
        );

        const callStatsRes = await db.query(
            `SELECT COUNT(*) as total_calls, COALESCE(SUM(amount), 0) as call_diamonds 
             FROM commission_logs 
             WHERE operator_id::text = $1::text AND type = 'call'`,
            [userId]
        );

        const giftStatsRes = await db.query(
            `SELECT COUNT(*) as total_gifts, COALESCE(SUM(amount), 0) as gift_diamonds 
             FROM commission_logs 
             WHERE operator_id::text = $1::text AND type = 'gift'`,
            [userId]
        );

        res.json({
            pending_balance: parseFloat(operator.pending_balance || 0),
            lifetime_earnings: parseFloat(operator.lifetime_earnings || 0),
            today_diamonds: parseFloat(todayEarningsRes.rows[0].today_diamonds || 0),
            rating: parseFloat(operator.rating || 5.0),
            total_calls: parseInt(callStatsRes.rows[0].total_calls || 0),
            call_diamonds: parseFloat(callStatsRes.rows[0].call_diamonds || 0),
            total_gifts: parseInt(giftStatsRes.rows[0].total_gifts || 0),
            gift_diamonds: parseFloat(giftStatsRes.rows[0].gift_diamonds || 0)
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- ADMIN DEVICE FINGERPRINT BAN API ---
app.get('/api/admin/devices/banned', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM banned_devices ORDER BY created_at DESC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/devices/ban', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { deviceId, reason } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId gereklidir.' });

    try {
        const result = await db.query(
            `INSERT INTO banned_devices (device_id, reason, banned_by) 
             VALUES ($1, $2, $3) 
             ON CONFLICT (device_id) DO UPDATE SET reason = EXCLUDED.reason 
             RETURNING *`,
            [deviceId, reason || 'Güvenlik ihlali nedeniyle cihaz engellendi.', req.user.id]
        );
        res.json({ success: true, message: 'Cihaz engellendi.', device: result.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/devices/ban/:deviceId', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { deviceId } = req.params;
    try {
        await db.query('DELETE FROM banned_devices WHERE device_id = $1', [deviceId]);
        res.json({ success: true, message: 'Cihaz engeli kaldırıldı.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
app.post('/api/admin/payout-requests/:id/action', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const { action, adminNote } = req.body; // action: 'paid', 'approved', 'rejected'

    if (!['paid', 'approved', 'rejected'].includes(action)) {
        return res.status(400).json({ error: 'Geçersiz işlem türü. (paid, approved, rejected)' });
    }

    try {
        await db.query('BEGIN');

        const payoutRes = await db.query('SELECT * FROM payouts WHERE id = $1 FOR UPDATE', [id]);
        if (payoutRes.rows.length === 0) {
            await db.query('ROLLBACK');
            return res.status(404).json({ error: 'Çekim talebi bulunamadı.' });
        }

        const payout = payoutRes.rows[0];
        if (payout.status === 'paid' || payout.status === 'rejected') {
            await db.query('ROLLBACK');
            return res.status(400).json({ error: 'Bu talep daha önce sonuçlandırılmış.' });
        }

        if (action === 'rejected') {
            // Refund the held diamonds back to operator balance
            await db.query(
                'UPDATE operators SET pending_balance = pending_balance + $1 WHERE user_id::text = $2::text',
                [payout.diamond_amount, payout.operator_id || payout.user_id]
            );

            await db.query(
                `UPDATE payouts SET status = 'rejected', admin_note = $1, processed_at = NOW() WHERE id = $2`,
                [adminNote || 'Yönetim tarafından reddedildi.', id]
            );
        } else {
            // Action is paid or approved
            await db.query(
                `UPDATE payouts SET status = $1, admin_note = $2, processed_at = NOW() WHERE id = $3`,
                [action, adminNote || 'Ödeme tamamlandı.', id]
            );
        }

        await db.query('COMMIT');
        res.json({ success: true, message: `Çekim talebi '${action}' olarak güncellendi.` });

    } catch (err) {
        await db.query('ROLLBACK');
        console.error('[ADMIN_PAYOUT_ACTION_ERROR]', err);
        res.status(500).json({ error: err.message });
    }
});

// Process a payout for an operator
app.post('/api/admin/operators/:id/payout', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { id } = req.params;
    const { amount, method } = req.body; // amount in coins/currency to settle

    try {
        await db.query('BEGIN');

        // 1. Get current pending balance
        const opRes = await db.query('SELECT pending_balance FROM operators WHERE user_id = $1 FOR UPDATE', [id]);
        if (opRes.rows.length === 0) throw new Error('Operatör bulunamadı.');

        const pending = opRes.rows[0].pending_balance;
        const payoutAmount = amount || pending; // If no amount specified, settle all

        if (payoutAmount <= 0) throw new Error('Ödenecek tutar 0 olamaz.');
        if (payoutAmount > pending) throw new Error('Ödenmek istenen tutar bekleyen bakiyeden büyük olamaz.');

        // 2. Record the payout in payouts table
        await db.query(
            'INSERT INTO payouts (operator_id, amount, status, payment_method, processed_at) VALUES ($1, $2, $3, $4, NOW())',
            [id, payoutAmount, 'processed', method || 'Manual']
        );

        // 3. Update operator's pending balance
        await db.query(
            'UPDATE operators SET pending_balance = pending_balance - $1, last_payout_at = NOW() WHERE user_id = $2',
            [payoutAmount, id]
        );

        await db.query('COMMIT');
        res.json({ success: true, message: 'Ödeme başarıyla işlendi ve bakiye düşüldü.' });

    } catch (err) {
        await db.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    }
});

// Global agency payout stats are handled in routes/agency.js under /api/admin/payouts/summary

// --- VIP PROGRESSION SYSTEM ---

// --- SOCKET.IO REAL-TIME CHAT ---

// Gift Configuration
const initializeGifts = async () => {
    try {
        console.log('[GIFTS] Checking schema and data...');

        // 1. Check ID type
        const colRes = await db.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'gifts' AND column_name = 'id'");
        if (colRes.rows.length > 0) {
            const type = colRes.rows[0].data_type;
            if (type !== 'integer' && type !== 'int') {
                console.warn('[GIFTS] Schema mismatch (UUID detected). Dropping table to switch to INT IDs.');
                await db.query('DROP TABLE gifts');
            }
        }

        // 2. Ensure Table Exists
        await db.query(`
            CREATE TABLE IF NOT EXISTS gifts (
                id INT PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                cost INT NOT NULL,
                icon_url TEXT NOT NULL
            )
        `);

        // 3. Populate if empty
        const countRes = await db.query('SELECT COUNT(*) FROM gifts');
        const giftCount = parseInt(countRes?.rows?.[0]?.count || 0, 10);
        if (giftCount === 0) {
            console.log('[GIFTS] Seeding default gifts...');
            const DEFAULT_GIFTS = [
                { id: 1, name: 'Gül', cost: 50 },
                { id: 2, name: 'Kahve', cost: 100 },
                { id: 3, name: 'Çikolata', cost: 250 },
                { id: 4, name: 'Ayıcık', cost: 500 },
                { id: 5, name: 'Pırlanta', cost: 1000 },
                { id: 6, name: 'Yarış Arabası', cost: 2000 },
                { id: 7, name: 'Şato', cost: 5000 },
                { id: 8, name: 'Helikopter', cost: 10000 },
                { id: 9, name: 'Yat', cost: 15000 },
                { id: 10, name: 'Tac', cost: 20000 }
            ];

            for (const g of DEFAULT_GIFTS) {
                await db.query(
                    'INSERT INTO gifts (id, name, cost, icon_url) VALUES ($1, $2, $3, $4)',
                    [g.id, g.name, g.cost, 'gift_icon_default']
                );
            }
            console.log('[GIFTS] Seeded 10 gifts.');
        } else {
            console.log('[GIFTS] Table ready.');
        }

    } catch (err) {
        console.error('[GIFTS] Init Error:', err.message);
    }
};

// Call this after DB init
// Note: We need to hook this into the start sequence. 
// For now, I'll self-invoke it here or add to initializeDatabase if accessible, 
// but initializeDatabase is top-level. I'll just run it.
initializeGifts();

// Public Gifts Endpoint for Mobile App (useGiftStore)
app.get('/api/gifts', async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM gifts ORDER BY cost ASC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

const { initializeSockets } = require('./socket/socketHandler');

io.use(async (socket, next) => {
    if (!global.payoutLogs) global.payoutLogs = [];
    try {
        const token = socket.handshake.auth.token || socket.handshake.query.token;
        if (!token) {
            global.payoutLogs.push({ timestamp: new Date().toISOString(), type: 'AUTH_FAILED', reason: 'Token missing', socketId: socket.id });
            console.log(`[SOCKET] Authentication error: Token missing for socket ${socket.id}`);
            return next(new Error('Authentication error: Token required'));
        }

        const decoded = jwt.verify(token, SECRET_KEY);
        const result = await db.query('SELECT id, username, display_name, avatar_url, role, gender, account_status, ban_expires_at, balance, vip_level FROM users WHERE id = $1', [decoded.id]);

        if (result.rows.length === 0) {
            global.payoutLogs.push({ timestamp: new Date().toISOString(), type: 'AUTH_FAILED', reason: 'User not found', userId: decoded.id });
            return next(new Error('User not found'));
        }

        const user = result.rows[0];
        const banState = await checkAndResolveBanStatus(db, user);
        if (banState.banned) {
            global.payoutLogs.push({ timestamp: new Date().toISOString(), type: 'AUTH_FAILED', reason: 'Account banned', userId: user.id });
            const banErr = new Error(banState.message);
            banErr.data = { code: 'ACCOUNT_BANNED', message: banState.message, ban_expires_at: banState.ban_expires_at };
            return next(banErr);
        }
        if (user.account_status !== 'active') {
            global.payoutLogs.push({ timestamp: new Date().toISOString(), type: 'AUTH_FAILED', reason: 'Account inactive', userId: user.id });
            return next(new Error('Account not active'));
        }

        socket.user = user;
        global.payoutLogs.push({ timestamp: new Date().toISOString(), type: 'AUTH_SUCCESS', username: user.username, userId: user.id });
        console.log(`[SOCKET] Authenticated user: ${user.username} (${user.id}) on socket ${socket.id}`);
        next();
    } catch (err) {
        global.payoutLogs.push({ timestamp: new Date().toISOString(), type: 'AUTH_CRITICAL_ERROR', error: err.message });
        console.log(`[SOCKET] Auth failed: ${err.message}`);
        next(new Error('Authentication failed'));
    }
});

// Register modular 1-to-1 call and chat socket listeners
initializeSockets(io);

io.on('connection', (socket) => {
    registerSocketConnection(io, socket);
    const connLog = {
        timestamp: new Date().toISOString(),
        type: 'CLIENT_CONNECTED',
        socketId: socket.id,
        user: socket.user ? { id: socket.user.id, username: socket.user.username } : 'ANONYMOUS'
    };
    if (!global.payoutLogs) global.payoutLogs = [];
    global.payoutLogs.push(connLog);
    
    console.log(`[SOCKET] User connected: ${socket.id} (Authenticated: ${socket.user ? socket.user.username : 'NO'})`);

    // Join their own room for global notifications
    if (socket.user && socket.user.id) {
        const userRoom = socket.user.id.toString();
        socket.join(userRoom);
        console.log(`[SOCKET] User ${socket.user.username} joined personal room: ${userRoom}`);

        // Otomatik gerçekçi bot/operatör mesajlaşması (normal kullanıcılar için)
        if (socket.user.role === 'user') {
            startUserAutoEngagement(io, socket.user.id, socket.id);
            scheduleEveningActiveLockedPhoto({ io, userId: socket.user.id });
            onUserReconnectedOrLogin({ userId: socket.user.id });
        }
    }

    handleRoomsSockets(io, socket);
    handlePartyRoomSockets(io, socket);

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        if (socket.user && socket.user.id) {
            stopUserAutoEngagement(socket.user.id, socket.id);
        }
    });
});

// MANUAL ADMIN CREATION: Chameleon Fix - DISABLED
// app.get('/api/admin/force-create-admin', async (req, res) => {
//    // ... code ...
// });

// MANUAL EMERGENCY FIX V2: Chameleon Fix (UUID/INT Adaptive)
app.get('/api/admin/force-fix-schema-v2', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const logs = [];
    const log = (msg) => { console.log(msg); logs.push(msg); };

    try {
        log("⚠️ [MANUAL V2] Starting Smart Schema Repair (Type Adaptive)...");

        // 2. DETECT USERS ID TYPE (Crucial!)
        let userIdType = 'UUID'; // Default
        try {
            const userTypeCheck = await db.query(`
                SELECT data_type 
                FROM information_schema.columns 
                WHERE table_name = 'users' AND column_name = 'id'
            `);
            if (userTypeCheck.rows.length > 0) {
                const type = userTypeCheck.rows[0].data_type.toUpperCase();
                log(`ℹ️ [MANUAL V2] Detected users.id type: ${type}`);
                if (type === 'INTEGER' || type === 'INT') {
                    userIdType = 'INTEGER';
                }
            } else {
                log("⚠️ [MANUAL V2] Could not detect users.id type, defaulting to UUID.");
            }
        } catch (e) {
            log(`❌ [MANUAL V2] Failed to check users type: ${e.message}`);
        }

        // 3. Try Create if not exists with MATCHING TYPE
        try {
            await db.query(`CREATE TABLE IF NOT EXISTS pending_photos (
                id SERIAL PRIMARY KEY,
                user_id ${userIdType} REFERENCES users(id),
                type VARCHAR(50),
                url TEXT,
                status VARCHAR(50) DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT NOW()
            )`);
            log(`✅ [MANUAL V2] 'CREATE TABLE IF NOT EXISTS' executed with user_id: ${userIdType}.`);
        } catch (e) { log(`❌ [MANUAL V2] Create failed: ${e.message}`); }

        // 4. Force Add Columns (Safe, idempotent)
        const addCol = async (col, type) => {
            try {
                await db.query(`ALTER TABLE pending_photos ADD COLUMN IF NOT EXISTS ${col} ${type}`);
                log(`✅ [MANUAL V2] Checked/Added column: ${col}`);
            } catch (e) { log(`❌ [MANUAL V2] Failed to add ${col}: ${e.message}`); }
        };

        await addCol('type', 'VARCHAR(50)');
        await addCol('url', 'TEXT');
        await addCol('status', "VARCHAR(50) DEFAULT 'pending'");

        // 5. Verify Schema
        const check = await db.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name='pending_photos'`);

        res.json({
            status: 'success',
            message: 'Smart repair complete (V2).',
            logs: logs,
            detected_id_type: userIdType,
            final_schema: check.rows
        });

    } catch (err) {
        log(`❌ [MANUAL V2] Critical Error: ${err.message}`);
        res.json({ status: 'error', error: err.message, logs: logs });
    }
});

// SOCIAL SCHEMA REPAIR: Safe ALTER-based fix (never drops tables, never deletes data)
app.get('/api/admin/force-fix-social-schema', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const logs = [];
    const log = (msg) => { console.log(msg); logs.push(msg); };

    try {
        log("🔧 [SOCIAL REPAIR] Starting SAFE schema repair (no data loss)...");

        // 1. Extensions
        try {
            await db.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
            log("✅ [1] pgcrypto extension ready.");
        } catch (e) { log(`⚠️ [1] pgcrypto: ${e.message}`); }

        // 2. Detect users.id type
        let userIdType = 'INTEGER';
        try {
            const userTypeCheck = await db.query(`SELECT data_type FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'id'`);
            if (userTypeCheck.rows.length > 0) {
                userIdType = userTypeCheck.rows[0].data_type.toUpperCase() === 'INTEGER' ? 'INTEGER' : 'UUID';
                log(`✅ [2] users.id type detected: ${userIdType}`);
            }
        } catch (e) { log(`❌ [2] Type detection failed: ${e.message}`); }

        // Helper: fix a column type using ALTER (safe, no data loss)
        const safeAlterType = async (table, column, targetType, step) => {
            try {
                const check = await db.query(`SELECT data_type FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, [table, column]);
                if (check.rows.length === 0) {
                    log(`⏭️ [${step}] ${table}.${column} column not found (table may not exist yet)`);
                    return false;
                }
                const currentType = check.rows[0].data_type.toUpperCase();
                if (currentType === targetType || (targetType === 'INTEGER' && currentType === 'INT4') || (targetType === 'UUID' && currentType === 'UUID')) {
                    log(`✅ [${step}] ${table}.${column} already correct type (${currentType})`);
                    return true;
                }
                // Drop FK constraint first if exists
                const fkCheck = await db.query(`SELECT tc.constraint_name FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name WHERE tc.table_name = $1 AND tc.constraint_type = 'FOREIGN KEY' AND kcu.column_name = $2`, [table, column]);
                for (const fk of fkCheck.rows) {
                    await db.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS "${fk.constraint_name}"`);
                    log(`  ↳ Dropped FK: ${fk.constraint_name}`);
                }
                // Alter type
                if (targetType === 'INTEGER') {
                    await db.query(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE INTEGER USING ${column}::text::integer`);
                } else {
                    await db.query(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE UUID USING ${column}::text::uuid`);
                }
                log(`✅ [${step}] ${table}.${column} altered from ${currentType} to ${targetType}`);
                return true;
            } catch (e) {
                log(`❌ [${step}] Failed to alter ${table}.${column}: ${e.message}`);
                return false;
            }
        };

        // ... fix steps ...
        await safeAlterType('posts', 'operator_id', userIdType, '3A');
        await safeAlterType('stories', 'operator_id', userIdType, '3B');
        await safeAlterType('post_likes', 'user_id', userIdType, '3C');
        await safeAlterType('post_comments', 'user_id', userIdType, '3D');
        await safeAlterType('story_likes', 'user_id', userIdType, '3E');

        log("🎉 [DONE] Safe schema repair complete. No data was deleted.");
        res.json({ status: 'complete', userIdType, logs });

    } catch (err) {
        log(`❌ [CRITICAL] Repair failed: ${err.message}`);
        res.status(500).json({ status: 'error', error: err.message, logs });
    }
});

// --- NEW ADMIN FEATURES: ANALYTICS, NOTIFICATIONS, CAMPAIGNS, SCHEDULER ---

// 1. Analytics Summary
app.get('/api/admin/analytics/summary', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 7));
        const [result, pkgRes] = await Promise.all([
            db.query(`
                SELECT 
                    COALESCE(SUM(amount), 0) as total_revenue,
                    COUNT(*) as total_purchases,
                    COUNT(DISTINCT user_id) as unique_buyers,
                    COALESCE(AVG(amount), 0) as avg_order
                FROM payments 
                WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
                  AND created_at > NOW() - make_interval(days => $1)
            `, [days]),
            db.query(`
                SELECT
                    COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, CONCAT(COALESCE(p.coin_amount, cp.coins, 0), ' Coin')) AS name,
                    COUNT(*)::int AS orders,
                    COALESCE(SUM(p.amount), 0)::numeric(12,2) AS revenue,
                    COALESCE(SUM(COALESCE(p.coin_amount, cp.coins, 0)), 0)::int AS coins
                FROM payments p
                LEFT JOIN coin_packages cp ON p.package_id = cp.id
                WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                  AND p.created_at > NOW() - make_interval(days => $1)
                GROUP BY 1
                ORDER BY revenue DESC
                LIMIT 12
            `, [days])
        ]);
        const row = result.rows[0] || {};
        res.json({
            total_revenue: Number((parseFloat(row.total_revenue || 0) * 0.65).toFixed(2)),
            gross_revenue: Number(parseFloat(row.total_revenue || 0).toFixed(2)),
            total_purchases: row.total_purchases,
            unique_buyers: row.unique_buyers,
            avg_order: Number((parseFloat(row.avg_order || 0) * 0.65).toFixed(2)),
            package_breakdown: pkgRes.rows.map((r) => ({
                ...r,
                revenue: Number((parseFloat(r.revenue || 0) * 0.65).toFixed(2)),
                gross_revenue: parseFloat(r.revenue || 0)
            }))
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. Top Buyers
app.get('/api/admin/analytics/top-buyers', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const days = parseInt(req.query.days) || 30;
        const result = await db.query(`
            SELECT 
                p.user_id,
                u.username,
                u.display_name,
                SUM(p.amount) as total_spent,
                COUNT(*) as purchase_count,
                SUM(COALESCE(p.coin_amount, 0)) as total_coins
            FROM payments p
            JOIN users u ON p.user_id = u.id
            WHERE p.status = 'completed' AND p.created_at > NOW() - interval '${days} days'
            GROUP BY p.user_id, u.username, u.display_name
            ORDER BY total_spent DESC
            LIMIT 20
        `);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4. Notifications History
app.get('/api/admin/notifications/history', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM admin_notifications ORDER BY sent_at DESC LIMIT 50');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5. Send Notification (Bulk)
app.post('/api/admin/notifications/send', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { title, body, target } = req.body;
    try {
        let userQuery = `SELECT id FROM users WHERE role = 'user' AND ${PUSH_TOKEN_VALID_SQL('')}`;
        if (target === 'kadin') userQuery += " AND gender = 'kadin'";
        else if (target === 'erkek') userQuery += " AND gender = 'erkek'";
        else if (target === 'inactive') userQuery += " AND last_login_at < NOW() - interval '7 days'";

        const usersRes = await db.query(userQuery);
        const userIds = usersRes.rows.map(r => r.id);

        if (userIds.length > 0) {
            await db.query('INSERT INTO admin_notifications (title, body, target_group, sent_count) VALUES ($1, $2, $3, $4)', 
                [title, body, target, userIds.length]);
            
            // Send individually (normally you'd use a bulk service)
            for (const uid of userIds) {
                sendPushNotification(uid, { title, body, data: { type: 'admin_broadcast' } }).catch(() => {});
            }
        }
        
        res.json({ message: 'Bildirimler gönderildi.', sent_count: userIds.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6. Campaigns
app.get('/api/admin/campaigns', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM campaigns ORDER BY created_at DESC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/campaigns', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    const { title, description, bonus_percent, start_date, end_date, target, is_active } = req.body;
    try {
        const result = await db.query(
            'INSERT INTO campaigns (title, description, bonus_percent, start_date, end_date, target, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
            [title, description, bonus_percent, start_date, end_date, target, is_active]
        );
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/admin/campaigns/:id/toggle', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await db.query('UPDATE campaigns SET is_active = $1 WHERE id = $2', [req.body.is_active, req.params.id]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/admin/campaigns/:id', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await db.query('DELETE FROM campaigns WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// 7. Message Schedules
app.get('/api/admin/message-schedules', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const result = await db.query('SELECT * FROM message_schedules ORDER BY created_at DESC');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/message-schedules', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        const { operator_id, target, message_template, send_at_hour, send_at_minute, days_of_week } = req.body;
        const result = await db.query(
            'INSERT INTO message_schedules (operator_id, target, message_template, send_at_hour, send_at_minute, days_of_week) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
            [operator_id, target, message_template, send_at_hour, send_at_minute, days_of_week]
        );
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/admin/message-schedules/:id/toggle', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await db.query('UPDATE message_schedules SET is_active = $1 WHERE id = $2', [req.body.is_active, req.params.id]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/admin/message-schedules/:id', authenticateToken, authorizeRole('admin', 'super_admin'), async (req, res) => {
    try {
        await db.query('DELETE FROM message_schedules WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- MESSAGE SCHEDULER ENGINE ---
async function runMessageScheduler() {
    const now = new Date();
    const hour = now.getHours();
    const minute = Math.floor(now.getMinutes() / 5) * 5; // Check every 5 mins
    const day = now.getDay();

    try {
        const activeSchedules = await db.query(`
            SELECT s.*, u.gender as op_gender 
            FROM message_schedules s
            JOIN users u ON s.operator_id = u.id
            WHERE s.is_active = true 
            AND u.gender != 'coin_bayisi'
            AND s.send_at_hour = $1 
            AND s.send_at_minute = $2
            AND $3 = ANY(s.days_of_week)
        `, [hour, minute, day]);

        for (const sch of activeSchedules.rows) {
            console.log(`[SCHEDULER] Running schedule ${sch.id} (Op Gender: ${sch.op_gender})...`);
            
            const opGender = (sch.op_gender === 'male' || sch.op_gender === 'erkek') ? 'erkek' : 'kadin';
            const targetGender = opGender === 'kadin' ? 'erkek' : 'kadin';
            if (targetGender === 'kadin') {
                continue;
            }

            const activeOnlineIds = getActiveCustomerIds().map(String);
            let userQuery = `
                SELECT id FROM users 
                WHERE role = 'user' 
                AND gender = $1
                AND ${NON_FEMALE_USER_SQL('')}
                AND COALESCE(last_login_at, created_at) >= NOW() - INTERVAL '14 days'
                AND (${PUSH_TOKEN_VALID_SQL('')} OR id::text = ANY($2::text[]))
                AND id NOT IN (SELECT id FROM users WHERE role != 'user')
            `;
            
            if (sch.target === 'inactive') userQuery += " AND COALESCE(last_login_at, created_at) < NOW() - interval '3 days'";
            else if (sch.target === 'new') userQuery += " AND created_at > NOW() - interval '7 days'";
            
            const users = await db.query(userQuery + " ORDER BY RANDOM() LIMIT 20", [targetGender, activeOnlineIds]);

            const opInfoRes = await db.query("SELECT COALESCE(display_name, name, username) as display_name, avatar_url FROM users WHERE id = $1", [sch.operator_id]);
            const opName = opInfoRes.rows[0]?.display_name || 'Yeni Mesaj!';
            const opAvatar = opInfoRes.rows[0]?.avatar_url || null;
            
            for (const u of users.rows) {
                // Check if already has a chat
                let chatRes = await db.query(
                    'SELECT id FROM chats WHERE (user_id = $1 AND operator_id = $2) OR (user_id = $2 AND operator_id = $1) LIMIT 1',
                    [u.id, sch.operator_id]
                );
                let chatId;
                let createdNewChat = false;
                if (chatRes.rows.length === 0) {
                    const newChat = await db.query(
                        'INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING id',
                        [u.id, sch.operator_id]
                    );
                    chatId = newChat.rows[0].id;
                    createdNewChat = true;
                } else {
                    chatId = chatRes.rows[0].id;
                }

                // --- DUPLICATE PREVENTION ---
                // If this operator has already sent ANY message to this user in this chat, don't send another auto-message
                const msgCheck = await db.query(
                    'SELECT id FROM messages WHERE chat_id = $1 AND sender_id = $2 LIMIT 1',
                    [chatId, sch.operator_id]
                );
                
                if (msgCheck.rows.length > 0) {
                    console.log(`[SCHEDULER] Skipping schedule ${sch.id} for user ${u.id} - message already exists.`);
                    continue;
                }

                const isOnline = activeOnlineIds.includes(String(u.id));
                if (!isOnline) {
                    const pushResult = await sendPushNotification(u.id, {
                        title: opName,
                        body: sch.message_template,
                        data: {
                            chatId: chatId.toString(),
                            senderId: sch.operator_id.toString(),
                            senderName: opName,
                            senderAvatar: opAvatar,
                            type: 'message'
                        }
                    }).catch(() => ({ sent: false }));

                    if (isUninstalledPushResult(pushResult)) {
                        if (createdNewChat) {
                            await db.query('DELETE FROM chats WHERE id = $1', [chatId]).catch(() => {});
                        }
                        console.log(`[SCHEDULER] Skipping user ${u.id} - app uninstalled / invalid push token.`);
                        continue;
                    }
                }

                // Send message
                await db.query(
                    'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
                    [sch.message_template, chatId]
                );
                await ensureMessageAttributionColumns();
                await db.query(
                    'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW())',
                    [chatId, sch.operator_id, sch.message_template, 'text', 'scheduled']
                );
            }
        }
    } catch (e) {
        console.error('[SCHEDULER] Error:', e.message);
    }
}

// Start Scheduler (runs every 5 minutes). Do not keep test processes alive.
const messageScheduler = setInterval(runMessageScheduler, 5 * 60 * 1000);
messageScheduler.unref?.();

// Offline Hook Re-engagement Scheduler (runs every 15 minutes to bring inactive users back to the app)
const offlineHookScheduler = setInterval(() => runOfflineHookNotifications(io), 15 * 60 * 1000);
offlineHookScheduler.unref?.();



// Global Error Handler for Multer/Other
app.use((err, req, res, next) => {
    console.error('SERVER ERROR:', err);
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: 'Dosya boyutu 100MB sınırını aşıyor.' });
        }
        return res.status(400).json({ error: 'Yükleme hatası: ' + err.message });
    }
    if (err?.message && err.message.includes('Desteklenmeyen dosya türü')) {
        return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: err.message || 'Internal Server Error' });
});

app.get('/api/keep-alive', (req, res) => {
    res.json({ status: 'alive', timestamp: new Date().toISOString() });
});

// 2. Boost Status Route
app.get('/api/boost/status', authenticateToken, async (req, res) => {
    const userId = req.user.id;
    try {
        const result = await db.query(
            'SELECT *, end_time > NOW() as is_active FROM boosts WHERE user_id = $1 AND end_time > NOW() ORDER BY end_time DESC LIMIT 1',
            [userId]
        );
        res.json({
            is_boosted: result.rows.length > 0,
            boost: result.rows[0] || null
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- REPORTING SYSTEM (Required for Google Play Compliance / Phase 8 Specs) ---
app.post('/api/reports', authenticateToken, async (req, res) => {
    const { reportedUserId, targetUserId, reportedId, reason, details, description, roomId, room_id } = req.body;
    const reporterUserId = req.user.id;
    const targetId = targetUserId || reportedUserId || reportedId;
    const rId = roomId || room_id || null;
    const desc = description || details || '';

    if (!targetId || !reason) {
        return res.status(400).json({ error: 'Eksik bilgi (targetUserId veya reason).' });
    }

    try {
        await db.query(
            `INSERT INTO reports (reporter_id, reported_id, reporter_user_id, target_user_id, room_id, reason, details, description, status) 
             VALUES ($1, $2, $1, $2, $3, $4, $5, $5, 'pending')`,
            [reporterUserId, targetId, rId, reason, desc]
        );
        
        // Auto-flag reported users for review
        await db.query("UPDATE users SET account_status = 'under_review' WHERE id = $1", [targetId]).catch(() => {});

        // Log activity
        await logActivity(app.get('io'), reporterUserId, 'report', `User reported ${targetId} for ${reason}`).catch(() => {});
        
        res.json({ success: true, message: 'Şikayetiniz alındı ve moderasyon ekibine iletildi.' });
    } catch (err) {
        console.error('Report Error:', err);
        res.status(500).json({ error: 'Şikayet iletilirken bir hata oluştu.' });
    }
});

// --- END MISSING ROUTES ---


// SELF PINGER TO PREVENT RENDER SLEEP (Every 14 minutes)
const startPinger = () => {
    if (process.env.DISABLE_KEEP_ALIVE === 'true') {
        console.log('[KEEP-ALIVE] Disabled via DISABLE_KEEP_ALIVE environment variable (Render Paid Tier).');
        return;
    }

    const PING_INTERVAL = 14 * 60 * 1000; // 14 mins
    const URL = process.env.RENDER_EXTERNAL_URL 
        ? `${process.env.RENDER_EXTERNAL_URL}/api/keep-alive`
        : (process.env.NODE_ENV === 'production' 
            ? 'https://backend-kj17.onrender.com/api/keep-alive'
            : `http://localhost:${process.env.PORT || 5000}/api/keep-alive`);

    // Initial delay to let server settle
    setTimeout(() => {
        setInterval(async () => {
            try {
                await axios.get(URL);
                console.log('[KEEP-ALIVE] Self-ping successful');
            } catch (err) {
                console.error('[KEEP-ALIVE] Self-ping failed:', err.message);
            }
        }, PING_INTERVAL);
    }, 60000);
};


// --- PRIVACY POLICY REDIRECT ---
app.get('/privacy', (req, res) => {
    res.redirect('/privacy.html');
});

// Handle React routing, return all requests to React app
// DEBUG LOGS VIEW
app.get('/api/admin/schema-dump', async (req, res) => {
    try {
        const tables = ['users', 'chats', 'messages', 'operators', 'commission_logs', 'agencies', 'operator_stats'];
        const dump = {};
        for (const table of tables) {
            const columns = await db.query(`
                SELECT column_name, data_type 
                FROM information_schema.columns 
                WHERE table_name = $1
            `, [table]);
            dump[table] = columns.rows;
        }
        res.json(dump);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/debug-logs', (req, res) => {
    res.json(global.payoutLogs || []);
});

app.get('/api/admin/clear-logs', (req, res) => {
    global.payoutLogs = [];
    res.json({ success: true });
});

// Admin Panel Catch-all Route
app.get('*', (req, res) => {
    // Exclude API routes from being handled by React
    if (req.path.startsWith('/api')) {
        return res.status(404).json({ error: 'API route not found' });
    }
    const filePath = path.join(__dirname, 'public', 'admin', 'index.html');
    if (require('fs').existsSync(filePath)) {
        res.sendFile(filePath);
    } else {
        res.status(404).send('Admin Panel Not Found (File Missing on Server)');
    }
});

// Sentry Error Handler (must be registered before other error handlers)
if (process.env.SENTRY_DSN) {
    Sentry.setupExpressErrorHandler(app);
}

// Basic Global Error Handler (Phase 2 Stability)
app.use((err, req, res, next) => {
    const errorLog = `${req.method} ${req.url} - ERROR: ${err.message}\n${err.stack}`;
    logger.error(errorLog);
    
    if (process.env.SENTRY_DSN) {
        Sentry.captureException(err);
    }

    res.status(err.status || 500).json({
        error: 'Bir iç sunucu hatası oluştu.',
        message: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
});

const PORT = process.env.PORT || 5000;
if (require.main === module) {
    server.listen(PORT, '0.0.0.0', async () => {
        logger.info(`🚀 [BACKEND] Server listening on port ${PORT}`);

        // Initialize Database Schema and Packages
        await initializeDatabase();

        startPinger();
        startStaleSeatSweeper(io);
        startAiHookSweeper(io);
        startLockedPhotoPromoSweeper(io);
        startFirstBuyerPromiseSweeper(io);
        startCoinIdleSweeper(io);
        startCoinDepletedPhotoSweeper(io);
        startPendingChatReminderSweeper();
        startRetentionNotificationSweeper();
        startStaffDailyBonusSweeper(db);
        startDailySummaryScheduler(db);
        startCloudinaryCleanupScheduler(db);
    });
}

module.exports = { app, server };
