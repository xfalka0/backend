const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const {
    getProfileCompletionStatus,
    claimProfileCompletionReward,
} = require('../services/profileCompletionService');

// GET /api/profile-completion/status
router.get('/status', authenticateToken, async (req, res) => {
    try {
        const status = await getProfileCompletionStatus(req.user.id);
        res.json(status);
    } catch (err) {
        console.error('[PROFILE_COMPLETION] Status error:', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Profil durumu alınamadı.' });
    }
});

// POST /api/profile-completion/claim
router.post('/claim', authenticateToken, async (req, res) => {
    try {
        const result = await claimProfileCompletionReward(req.user.id, req.app.get('io'));
        res.json(result);
    } catch (err) {
        console.error('[PROFILE_COMPLETION] Claim error:', err.message);
        res.status(err.status || 500).json({
            error: err.message || 'Profil tamamlama ödülü alınamadı.',
            ...(err.payload || {}),
        });
    }
});

module.exports = router;

