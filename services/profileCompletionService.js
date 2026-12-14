const db = require('../db');
const { parseTagList } = require('./destinyMatchService');

const PROFILE_COMPLETION_REWARD_COINS = 0;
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

    let summaryMessage = 'Harika! Profilin %100 tamamlandı.';
    if (missingItems.length === 1) {
        const first = missingItems[0].shortHint;
        const capitalized = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1);
        summaryMessage = `${capitalized} ekleyerek profilini tamamlayabilirsin.`;
    } else if (missingItems.length > 1) {
        const first = missingItems[0].shortHint;
        const capitalized = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1);
        const second = missingItems[1].shortHint;
        summaryMessage = `${capitalized} ve ${second} ekleyerek profilini tamamlayabilirsin.`;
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

    // Free profile completion coin reward is disabled; hide card cleanly
    return {
        visible: false,
        disabled: true,
        rewardCoins: 0,
        claimed: true,
        canClaim: false,
        ...evaluation,
    };
}

async function claimProfileCompletionReward() {
    const err = new Error('Profil tamamlama coin ödülü kaldırılmıştır.');
    err.status = 410;
    err.payload = { visible: false, disabled: true, rewardCoins: 0, claimed: true, canClaim: false };
    throw err;
}

module.exports = {
    PROFILE_COMPLETION_REWARD_COINS,
    isRealAvatarUrl,
    parsePhotosList,
    evaluateProfileCompletion,
    getProfileCompletionStatus,
    claimProfileCompletionReward,
};

