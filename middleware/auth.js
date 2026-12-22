const jwt = require('jsonwebtoken');
const db = require('../db');
const { checkAndResolveBanStatus } = require('../utils/banEnforcement');

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
    console.error('⚠️ [CRITICAL] JWT_SECRET is missing in environment variables!');
}
const SECRET_KEY = process.env.JWT_SECRET || 'your_super_secret_key_change_in_prod';

const authenticateToken = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
        return res.status(401).json({ error: 'Erişim reddedildi. Token bulunamadı.' });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, SECRET_KEY);
    } catch (jwtErr) {
        console.error("[AUTH] 403: Invalid token error:", jwtErr.message);
        return res.status(403).json({ error: 'Geçersiz token.' });
    }

    try {
        // Verify user still exists and is active
        const result = await db.query('SELECT id, username, email, role, account_status, ban_expires_at, display_name, avatar_url, gender, onboarding_completed FROM users WHERE id::text = $1::text', [decoded.id]);

        if (result.rows.length === 0) {
            console.warn(`[AUTH] 403: User not found for ID: ${decoded.id}`);
            return res.status(403).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const user = result.rows[0];

        const banState = await checkAndResolveBanStatus(db, user);
        if (banState.banned) {
            console.warn(`[AUTH] 403: User banned for ID: ${user.id}`);
            return res.status(403).json({
                error: banState.message,
                code: 'ACCOUNT_BANNED',
                account_status: 'banned',
                ban_expires_at: banState.ban_expires_at,
            });
        }

        if (user.account_status !== 'active') {
            console.warn(`[AUTH] 403: User account not active for ID: ${user.id}, status: ${user.account_status}`);
            return res.status(403).json({ error: 'Hesap aktif değil.' });
        }

        // Check if device_id header is banned
        const deviceIdHeader = req.headers['x-device-id'];
        if (deviceIdHeader) {
            const banRes = await db.query('SELECT reason FROM banned_devices WHERE device_id = $1', [deviceIdHeader]);
            if (banRes.rows.length > 0) {
                console.warn(`[AUTH] 403: Banned device attempt: ${deviceIdHeader}`);
                return res.status(403).json({ error: 'Cihazınız güvenlik nedeniyle engellenmiştir: ' + (banRes.rows[0].reason || '') });
            }
        }

        req.user = user;
        next();
    } catch (dbErr) {
        // Never return 403 on transient DB/pool errors — 403 logs users out on mobile & admin!
        console.error("[AUTH] 503: Database check failed:", dbErr.message);
        return res.status(503).json({ error: 'Sunucu geçici olarak meşgul, lütfen tekrar deneyin.' });
    }
};

const authorizeRole = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ error: 'Bu işlem için yetkiniz yok.' });
        }
        next();
    };
};

module.exports = { authenticateToken, authorizeRole, SECRET_KEY };
