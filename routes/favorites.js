const express = require('express');
const router = express.Router();
const pool = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { isUserVipActive } = require('../utils/vipUtils');
const { isProfileOnline } = require('../utils/presenceManager');

// Add a user to favorites
router.post('/', async (req, res) => {
    let { userId, targetUserId } = req.body;

    // Fallback to token if userId is missing in body
    if (!userId && req.headers['authorization']) {
        try {
            const jwt = require('jsonwebtoken');
            const { SECRET_KEY } = require('../middleware/auth');
            const token = req.headers['authorization'].split(' ')[1];
            const decoded = jwt.verify(token, SECRET_KEY);
            if (decoded) userId = decoded.id;
        } catch (_) {}
    }

    try {
        if (!userId || !targetUserId) {
            return res.status(400).json({ error: 'Missing userId or targetUserId' });
        }
        if (userId.toString() === targetUserId.toString()) {
            return res.status(400).json({ error: 'Cannot favorite yourself' });
        }

        const newFav = await pool.query(
            'INSERT INTO favorites (user_id, target_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *',
            [userId, targetUserId]
        );

        if (newFav.rows.length === 0) {
            return res.status(400).json({ error: 'Already favorited or action failed' });
        }

        // Send push notification to target user (non-blocking)
        try {
            const { sendPushNotification } = require('../utils/notificationUtils');
            const followerRes = await pool.query('SELECT username, display_name FROM users WHERE id::text = $1::text', [userId]);
            const followerName = followerRes.rows[0]?.display_name || followerRes.rows[0]?.username || 'Biri';
            sendPushNotification(targetUserId, {
                title: '❤️ Yeni bir takipçin var!',
                body: `${followerName} seni takip etmeye başladı.`,
                data: { type: 'new_follower', followerId: userId }
            }).catch(() => {});
        } catch (_) {}

        res.status(201).json({ message: 'Added to favorites', favorite: newFav.rows[0] });
    } catch (err) {
        console.error('Add Favorite Error:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// Remove a user from favorites
router.delete('/:targetUserId', async (req, res) => {
    const { targetUserId } = req.params;
    let uid = req.body?.userId || req.query?.userId;

    if (!uid && req.headers['authorization']) {
        try {
            const jwt = require('jsonwebtoken');
            const { SECRET_KEY } = require('../middleware/auth');
            const token = req.headers['authorization'].split(' ')[1];
            const decoded = jwt.verify(token, SECRET_KEY);
            if (decoded) uid = decoded.id;
        } catch (_) {}
    }

    try {
        if (!uid || !targetUserId) {
            return res.status(400).json({ error: 'Missing userId or targetUserId' });
        }

        await pool.query(
            'DELETE FROM favorites WHERE user_id::text = $1::text AND target_user_id::text = $2::text',
            [uid, targetUserId]
        );

        res.json({ message: 'Removed from favorites' });
    } catch (err) {
        console.error('Remove Favorite Error:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// Check if a specific user is favorited by the current user
router.get('/check/:userId/:targetUserId', async (req, res) => {
    const { userId, targetUserId } = req.params;
    try {
        const check = await pool.query(
            'SELECT id FROM favorites WHERE user_id::text = $1::text AND target_user_id::text = $2::text',
            [userId, targetUserId]
        );
        res.json({ isFavorited: check.rows.length > 0 });
    } catch (err) {
        console.error('Check Favorite Error:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// Get follow/follower counts
router.get('/stats/:userId', async (req, res) => {
    const { userId } = req.params;
    try {
        const following = await pool.query('SELECT COUNT(*) FROM favorites WHERE user_id::text = $1::text', [userId]);
        const followers = await pool.query('SELECT COUNT(*) FROM favorites WHERE target_user_id::text = $1::text', [userId]);
        
        res.json({
            following: parseInt(following.rows[0].count),
            followers: parseInt(followers.rows[0].count)
        });
    } catch (err) {
        console.error('Get Stats Error:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// Get users I have favorited
router.get('/:userId', async (req, res) => {
    const { userId } = req.params;
    try {
        const favorites = await pool.query(`
            SELECT u.id, COALESCE(u.display_name, u.username) as name, u.username as raw_username, u.avatar_url, u.gender, u.job, u.is_vip, u.role,
                   (o.user_id IS NOT NULL) as is_operator, o.category
            FROM favorites f
            JOIN users u ON f.target_user_id::text = u.id::text
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            WHERE f.user_id::text = $1::text
            ORDER BY f.created_at DESC
        `, [userId]);

        res.json(favorites.rows.map(row => ({
            ...row,
            is_online: isProfileOnline(row),
        })));
    } catch (err) {
        console.error('Get Favorites Error:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// Get users who favorited me (Fans)
// Centralized VIP fans check
router.get('/:userId/fans', authenticateToken, async (req, res) => {
    const { userId } = req.params;

    if (req.user.id.toString() !== userId.toString() && req.user.role !== 'admin' && req.user.role !== 'super_admin' && req.user.role !== 'operator') {
        return res.status(403).json({ error: 'Yetkisiz işlem.' });
    }

    try {
        const userCheck = await pool.query(
            'SELECT id, role, is_vip, vip_expire_date, gender, vip_level FROM users WHERE id::text = $1::text',
            [userId]
        );

        if (userCheck.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        const user = userCheck.rows[0];
        const isVip = isUserVipActive(user);

        const fans = await pool.query(`
            SELECT u.id, COALESCE(u.display_name, u.username) as name, u.username, u.avatar_url, u.gender, u.is_vip, u.role, f.created_at,
                   (o.user_id IS NOT NULL) as is_operator
            FROM favorites f
            JOIN users u ON f.user_id::text = u.id::text
            LEFT JOIN operators o ON u.id::text = o.user_id::text
            WHERE f.target_user_id::text = $1::text
            ORDER BY f.created_at DESC
        `, [userId]);

        const allFans = fans.rows;
        const sortedFans = allFans.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

        const processedFans = sortedFans.map(fan => {
            if (isVip) {
                return {
                    ...fan,
                    is_online: isProfileOnline(fan),
                };
            } else {
                return {
                    id: fan.id,
                    name: 'Gizli Kullanıcı',
                    username: 'Gizli Kullanıcı',
                    avatar_url: null,
                    gender: fan.gender,
                    created_at: fan.created_at,
                    is_online: false,
                    is_blurred: true
                };
            }
        });

        res.json({
            isVIP: isVip,
            vipLevel: parseInt(user.vip_level || 0, 10),
            fans: processedFans
        });
    } catch (err) {
        console.error('Get Fans Error:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

module.exports = router;
