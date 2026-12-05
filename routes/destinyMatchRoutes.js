const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const {
    getDestinyMatchStatus,
    drawDestinyMatchForUser,
} = require('../services/destinyMatchService');

// GET /api/destiny-match/status
router.get('/status', authenticateToken, async (req, res) => {
    try {
        const status = await getDestinyMatchStatus(req.user.id);
        res.json(status);
    } catch (err) {
        console.error('[DESTINY_MATCH] Status error:', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Eşleşme durumu alınamadı.' });
    }
});

// POST /api/destiny-match/draw
router.post('/draw', authenticateToken, async (req, res) => {
    try {
        const excludeIds = Array.isArray(req.body?.excludeIds) ? req.body.excludeIds : [];
        const result = await drawDestinyMatchForUser(req.user.id, { excludeIds }, req);
        res.json(result);
    } catch (err) {
        console.error('[DESTINY_MATCH] Draw error:', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Eşleşme bulunamadı.' });
    }
});

module.exports = router;

