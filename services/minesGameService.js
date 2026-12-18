const crypto = require('crypto');

const TOTAL_CELLS = 25; // 5x5 grid

const DEFAULT_SETTINGS = {
    enabled: false,
    rtp_percent: 92,
    min_bet: 10,
    max_bet: 500,
    bet_options: [10, 25, 50, 100, 250],
    mine_options: [1, 3, 5, 10, 15],
    max_payout_multiplier: 100,
    daily_profit_cap: 15000,
};

let schemaReady = false;

async function ensureMinesGameSchema(db) {
    if (schemaReady) return;
    await db.query(`
        CREATE TABLE IF NOT EXISTS mines_game_settings (
            id INTEGER PRIMARY KEY DEFAULT 1,
            enabled BOOLEAN NOT NULL DEFAULT FALSE,
            rtp_percent INTEGER NOT NULL DEFAULT 92,
            min_bet INTEGER NOT NULL DEFAULT 10,
            max_bet INTEGER NOT NULL DEFAULT 500,
            bet_options JSONB NOT NULL DEFAULT '[10, 25, 50, 100, 250]'::jsonb,
            mine_options JSONB NOT NULL DEFAULT '[1, 3, 5, 10, 15]'::jsonb,
            max_payout_multiplier INTEGER NOT NULL DEFAULT 100,
            daily_profit_cap INTEGER NOT NULL DEFAULT 15000,
            updated_at TIMESTAMP DEFAULT NOW()
        )
    `);
    await db.query(`
        INSERT INTO mines_game_settings (id) VALUES (1)
        ON CONFLICT (id) DO NOTHING
    `);
    await db.query(`
        CREATE TABLE IF NOT EXISTS mines_game_sessions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id TEXT NOT NULL,
            bet_amount INTEGER NOT NULL,
            mine_count INTEGER NOT NULL,
            mine_positions JSONB NOT NULL,
            revealed_indices JSONB NOT NULL DEFAULT '[]'::jsonb,
            status VARCHAR(20) NOT NULL DEFAULT 'active',
            current_multiplier NUMERIC(10,2) NOT NULL DEFAULT 1.00,
            win_amount INTEGER NOT NULL DEFAULT 0,
            rtp_snapshot INTEGER NOT NULL DEFAULT 92,
            created_at TIMESTAMP DEFAULT NOW(),
            settled_at TIMESTAMP
        )
    `);
    await db.query(`CREATE INDEX IF NOT EXISTS idx_mines_sessions_user_status ON mines_game_sessions (user_id, status, created_at DESC)`);
    await db.query(`CREATE INDEX IF NOT EXISTS idx_mines_sessions_created ON mines_game_sessions (created_at DESC)`);
    await db.query(`ALTER TABLE mines_game_settings ADD COLUMN IF NOT EXISTS logs_reset_at TIMESTAMP`);
    schemaReady = true;
}

function normalizeSettings(row) {
    const src = row || {};
    let betOpts = DEFAULT_SETTINGS.bet_options;
    if (Array.isArray(src.bet_options)) {
        const cleaned = src.bet_options.map(n => parseInt(n, 10)).filter(n => Number.isFinite(n) && n > 0);
        if (cleaned.length > 0) betOpts = [...new Set(cleaned)].sort((a, b) => a - b);
    }
    let mineOpts = DEFAULT_SETTINGS.mine_options;
    if (Array.isArray(src.mine_options)) {
        const cleaned = src.mine_options.map(n => parseInt(n, 10)).filter(n => Number.isFinite(n) && n >= 1 && n <= 24);
        if (cleaned.length > 0) mineOpts = [...new Set(cleaned)].sort((a, b) => a - b);
    }
    return {
        enabled: src.enabled !== false,
        rtp_percent: Math.min(98, Math.max(50, parseInt(src.rtp_percent ?? DEFAULT_SETTINGS.rtp_percent, 10) || 92)),
        min_bet: Math.max(1, parseInt(src.min_bet ?? DEFAULT_SETTINGS.min_bet, 10) || 10),
        max_bet: Math.max(10, parseInt(src.max_bet ?? DEFAULT_SETTINGS.max_bet, 10) || 500),
        bet_options: betOpts,
        mine_options: mineOpts,
        max_payout_multiplier: Math.min(500, Math.max(5, parseInt(src.max_payout_multiplier ?? DEFAULT_SETTINGS.max_payout_multiplier, 10) || 100)),
        daily_profit_cap: Math.max(100, parseInt(src.daily_profit_cap ?? DEFAULT_SETTINGS.daily_profit_cap, 10) || 15000),
        logs_reset_at: src.logs_reset_at || null,
        updated_at: src.updated_at || null,
    };
}

async function getMinesGameSettings(db) {
    await ensureMinesGameSchema(db);
    const res = await db.query('SELECT * FROM mines_game_settings WHERE id = 1');
    return normalizeSettings(res.rows[0]);
}

/**
 * Exact combinatorics fair multiplier scaled by configured RTP %:
 * Multiplier(k) = (rtp_percent / 100) * Product_{i=0..k-1} ((25 - i) / (25 - mineCount - i))
 */
function computeMinesMultiplier(revealedCount, mineCount, rtpPercent = 92, maxMultiplier = 100) {
    const safeTotal = TOTAL_CELLS - mineCount;
    if (revealedCount <= 0) return 1.0;
    if (revealedCount > safeTotal) revealedCount = safeTotal;

    let probInverse = 1.0;
    for (let i = 0; i < revealedCount; i++) {
        probInverse *= (TOTAL_CELLS - i) / (safeTotal - i);
    }
    const rtpRatio = Math.min(0.98, Math.max(0.5, (Number(rtpPercent) || 92) / 100));
    const raw = probInverse * rtpRatio;
    const clamped = Math.min(maxMultiplier || 100, Math.max(1.01, raw));
    return Number(clamped.toFixed(2));
}

function generateMinePositions(mineCount) {
    const pool = Array.from({ length: TOTAL_CELLS }, (_, idx) => idx);
    // Fisher-Yates shuffle with CSPRNG
    for (let i = pool.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
    }
    return pool.slice(0, mineCount).sort((a, b) => a - b);
}

module.exports = {
    TOTAL_CELLS,
    DEFAULT_SETTINGS,
    ensureMinesGameSchema,
    normalizeSettings,
    getMinesGameSettings,
    computeMinesMultiplier,
    generateMinePositions,
};

