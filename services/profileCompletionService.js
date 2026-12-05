const db = require('../db');
const { parseTagList } = require('./destinyMatchService');

const PROFILE_COMPLETION_REWARD_COINS = 30;
const MANAGEMENT_ROLES = new Set(['operator', 'moderator', 'admin', 'super_admin', 'staff']);

let schemaPromise = null;

async function ensureProfileCompletionSchema() {
    if (!schemaPromise) {
        schemaPromise = (async () => {
            try {
                await db.query(`
                    CREATE TABLE IF NOT EXISTS profile_completion_claims (
                        user_id TEXT PRIMARY KEY,
                        coins_awarded INTEGER NOT NULL DEFAULT 30,
                        claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
            } catch (err) {
                schemaPromise = null;
                throw err;
            }
        })();
    }
    return schemaPromise;
}

function isRealAvatarUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return false;
    const lower = raw.toLowerCase();
    if (lower.includes('via.placeholder.com')) return false;
    if (lower.includes('ui-avatars.com')) return false;
    return true;
}

function parsePhotosList(photosRaw) {
    if (!photosRaw) return [];
    if (Array.isArray(photosRaw)) return photosRaw.map(p => String(p || '').trim()).filter(Boolean);
    if (typeof photosRaw === 'string') {
        const trimmed = photosRaw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                return Array.isArray(parsed) ? parsed.map(p => String(p || '').trim()).filter(Boolean) : [];
            } catch (_) {
                return [];
            }
        }
        return trimmed
            .replace(/[{}]/g, '')
            .split(',')
            .map(s => s.trim().replace(/^"|"$/g, ''))
            .filter(Boolean);
    }
    return [];
}

function isManagementRole(role) {
    return MANAGEMENT_ROLES.has(String(role || 'user').trim().toLowerCase());
}

function evaluateProfileCompletion(userRow = {}, pendingAlbumCount = 0) {
    const approvedPhotos = parsePhotosList(userRow.photos);
    const totalAlbumPhotos = approvedPhotos.length + Math.max(0, parseInt(pendingAlbumCount || 0, 10));

    const hasAvatar = isRealAvatarUrl(userRow.avatar_url);
    const hasTwoAlbumPhotos = totalAlbumPhotos >= 2;
    const hasOneAlbumPhoto = totalAlbumPhotos === 1;
    const hasBio = String(userRow.bio || '').trim().length >= 5;
    const hasCity = Boolean(String(userRow.city || '').trim());
    const hasInterests = parseTagList(userRow.interests).length > 0;
    const hasJobOrEdu = Boolean(String(userRow.job || '').trim() || String(userRow.edu || '').trim());
    const hasRelationship = parseTagList(userRow.relationship).length > 0;

    const albumMissingHint = hasOneAlbumPhoto ? '2. fotoğraf' : '2 galeri fotoğrafı';

    const items = [
        {
            key: 'avatar',
            label: 'Profil fotoğrafı',
            shortHint: 'profil fotoğrafı',
            weight: 15,
            earnedWeight: hasAvatar ? 15 : 0,
            completed: hasAvatar,
            action: 'pick_avatar',
            progressText: hasAvatar ? '1/1' : '0/1',
        },
        {
            key: 'album',
            label: '2 galeri fotoğrafı',
            shortHint: albumMissingHint,
            weight: 20,
            earnedWeight: hasTwoAlbumPhotos ? 20 : (hasOneAlbumPhoto ? 10 : 0),
            completed: hasTwoAlbumPhotos,
            action: 'pick_album',
            progressText: `${Math.min(2, totalAlbumPhotos)}/2`,
        },
        {
            key: 'bio',
            label: 'Biyografi',
            shortHint: 'biyografi',
            weight: 15,
            earnedWeight: hasBio ? 15 : 0,
            completed: hasBio,
            action: 'edit_bio',
            progressText: hasBio ? 'Tamam' : 'Eksik',
        },
        {
            key: 'city',
            label: 'Şehir',
            shortHint: 'şehir',
            weight: 15,
            earnedWeight: hasCity ? 15 : 0,
            completed: hasCity,
            action: 'edit_city',
            progressText: hasCity ? 'Tamam' : 'Eksik',
        },
        {
            key: 'interests',
            label: 'İlgi alanları',
            shortHint: 'ilgi alanı',
            weight: 15,
            earnedWeight: hasInterests ? 15 : 0,
            completed: hasInterests,
            action: 'edit_interests',
            progressText: hasInterests ? 'Tamam' : 'Eksik',
        },
        {
            key: 'job_edu',
            label: 'Meslek / Eğitim',
            shortHint: 'meslek veya eğitim',
            weight: 10,
            earnedWeight: hasJobOrEdu ? 10 : 0,
            completed: hasJobOrEdu,
            action: 'edit_details',
            progressText: hasJobOrEdu ? 'Tamam' : 'Eksik',
        },
        {
            key: 'relationship',
            label: 'İlişki tercihi',
            shortHint: 'ilişki tercihi',
            weight: 10,
            earnedWeight: hasRelationship ? 10 : 0,
            completed: hasRelationship,
            action: 'edit_details',
            progressText: hasRelationship ? 'Tamam' : 'Eksik',
        },
    ];

    const percentage = Math.min(100, items.reduce((sum, item) => sum + item.earnedWeight, 0));
    const missingItems = items.filter(item => !item.completed);
    const isComplete = missingItems.length === 0;

    let summaryMessage = `Harika! Profilin %100 tamamlandı — +${PROFILE_COMPLETION_REWARD_COINS} Coin ödülünü al!`;
    if (missingItems.length === 1) {
        const first = missingItems[0].shortHint;
        const capitalized = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1);
        summaryMessage = `${capitalized} ekle, +${PROFILE_COMPLETION_REWARD_COINS} Coin kazan!`;
    } else if (missingItems.length > 1) {
        const first = missingItems[0].shortHint;
        const capitalized = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1);
        const second = missingItems[1].shortHint;
        summaryMessage = `${capitalized} ve ${second} ekle, +${PROFILE_COMPLETION_REWARD_COINS} Coin kazan!`;
    }

    return {
        percentage,
        completedCount: items.length - missingItems.length,
        totalCount: items.length,
        isComplete,
        items,
        missingItems,
        summaryMessage,
    };
}

async function getPendingAlbumCount(clientOrDb, userIdStr) {
    try {
        const res = await clientOrDb.query(
            `SELECT COUNT(*)::int AS cnt
             FROM pending_photos
             WHERE user_id::text = $1::text AND type = 'album' AND status = 'pending'`,
            [userIdStr]
        );
        return parseInt(res.rows[0]?.cnt || 0, 10);
    } catch (_) {
        return 0;
    }
}

async function getProfileCompletionStatus(userId) {
    await ensureProfileCompletionSchema();
    const userIdStr = String(userId);

    const [userRes, pendingCount, claimRes] = await Promise.all([
        db.query(
            `SELECT id, role, avatar_url, photos, bio, city, interests, job, edu, relationship
             FROM users
             WHERE id::text = $1::text
             LIMIT 1`,
            [userIdStr]
        ),
        getPendingAlbumCount(db, userIdStr),
        db.query(
            'SELECT coins_awarded, claimed_at FROM profile_completion_claims WHERE user_id = $1 LIMIT 1',
            [userIdStr]
        ),
    ]);

    const userRow = userRes.rows[0];
    if (!userRow) {
        const err = new Error('Kullanıcı bulunamadı.');
        err.status = 404;
        throw err;
    }

    if (isManagementRole(userRow.role)) {
        return {
            visible: false,
            rewardCoins: PROFILE_COMPLETION_REWARD_COINS,
            claimed: false,
            canClaim: false,
        };
    }

    const evaluation = evaluateProfileCompletion(userRow, pendingCount);
    const claimed = claimRes.rows.length > 0;

    return {
        visible: !claimed,
        rewardCoins: PROFILE_COMPLETION_REWARD_COINS,
        claimed,
        canClaim: evaluation.isComplete && !claimed,
        ...evaluation,
    };
}

async function claimProfileCompletionReward(userId, io = null) {
    await ensureProfileCompletionSchema();
    const userIdStr = String(userId);
    const client = await db.pool.connect();

    try {
        await client.query('BEGIN');

        const userRes = await client.query(
            `SELECT id, role, avatar_url, photos, bio, city, interests, job, edu, relationship, balance
             FROM users
             WHERE id::text = $1::text
             FOR UPDATE`,
            [userIdStr]
        );

        const userRow = userRes.rows[0];
        if (!userRow) {
            await client.query('ROLLBACK');
            const err = new Error('Kullanıcı bulunamadı.');
            err.status = 404;
            throw err;
        }

        if (isManagementRole(userRow.role)) {
            await client.query('ROLLBACK');
            const err = new Error('Bu ödül yalnızca standart kullanıcılar içindir.');
            err.status = 403;
            throw err;
        }

        const pendingCount = await getPendingAlbumCount(client, userIdStr);
        const evaluation = evaluateProfileCompletion(userRow, pendingCount);

        if (!evaluation.isComplete) {
            await client.query('ROLLBACK');
            const err = new Error(`Ödülü almak için profilini %100 tamamlamalısın (Şu an %${evaluation.percentage}).`);
            err.status = 400;
            err.payload = { visible: true, rewardCoins: PROFILE_COMPLETION_REWARD_COINS, claimed: false, canClaim: false, ...evaluation };
            throw err;
        }

        const claimInsert = await client.query(
            `INSERT INTO profile_completion_claims (user_id, coins_awarded)
             VALUES ($1, $2)
             ON CONFLICT (user_id) DO NOTHING
             RETURNING user_id`,
            [userIdStr, PROFILE_COMPLETION_REWARD_COINS]
        );

        if (claimInsert.rows.length === 0) {
            await client.query('ROLLBACK');
            const err = new Error('Profil tamamlama ödülünü zaten aldın!');
            err.status = 400;
            err.payload = { alreadyClaimed: true, claimed: true, canClaim: false, visible: false };
            throw err;
        }

        const balRes = await client.query(
            `UPDATE users
             SET balance = COALESCE(balance, 0) + $1
             WHERE id::text = $2::text
             RETURNING balance`,
            [PROFILE_COMPLETION_REWARD_COINS, userIdStr]
        );

        const newBalance = parseFloat(balRes.rows[0]?.balance || 0);

        await client.query(
            'INSERT INTO transactions (user_id, amount, type, description) VALUES ($1, $2, $3, $4)',
            [userRow.id, PROFILE_COMPLETION_REWARD_COINS, 'profile_completion', 'Profil %100 Tamamlama Ödülü']
        );

        await client.query('COMMIT');

        if (io) {
            io.to(userIdStr).emit('balance_update', { userId: userRow.id, newBalance });
            io.emit('admin_balance_update', { userId: userRow.id, newBalance });
        }

        return {
            success: true,
            visible: false,
            claimed: true,
            canClaim: false,
            coinsAwarded: PROFILE_COMPLETION_REWARD_COINS,
            rewardCoins: PROFILE_COMPLETION_REWARD_COINS,
            newBalance,
            percentage: 100,
            message: `Tebrikler! Profilini %100 tamamladığın için +${PROFILE_COMPLETION_REWARD_COINS} Coin hesabına eklendi.`,
        };
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    PROFILE_COMPLETION_REWARD_COINS,
    isRealAvatarUrl,
    parsePhotosList,
    evaluateProfileCompletion,
    getProfileCompletionStatus,
    claimProfileCompletionReward,
};

