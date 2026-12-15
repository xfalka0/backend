const fs = require('fs');
const path = require('path');
const cloudinary = require('cloudinary').v2;
const { isR2Url, extractR2KeyFromUrl, deleteR2ObjectByUrl } = require('./r2StorageService');

const DEFAULT_CHAT_MEDIA_TTL_DAYS = Math.max(1, parseInt(process.env.CHAT_MEDIA_TTL_DAYS || '14', 10) || 14);
const EXPIRED_CHAT_MEDIA_TEXT = `⏳ Bu medyanın ${DEFAULT_CHAT_MEDIA_TTL_DAYS} günlük saklama süresi doldu.`;

const PROTECTED_URL_SOURCES = [
    { name: 'users.avatar_url', sql: "SELECT avatar_url AS val FROM users WHERE avatar_url ILIKE '%cloudinary%'" },
    { name: 'users.photos', sql: "SELECT photos::text AS val FROM users WHERE photos::text ILIKE '%cloudinary%'" },
    { name: 'users.profile_image', sql: "SELECT profile_image AS val FROM users WHERE profile_image ILIKE '%cloudinary%'" },
    { name: 'operators.image', sql: "SELECT image AS val FROM operators WHERE image ILIKE '%cloudinary%'" },
    { name: 'operators.photos', sql: "SELECT photos::text AS val FROM operators WHERE photos::text ILIKE '%cloudinary%'" },
    { name: 'posts', sql: "SELECT COALESCE(image_url, '') || ' ' || COALESCE(content, '') AS val FROM posts WHERE image_url ILIKE '%cloudinary%' OR content ILIKE '%cloudinary%'" },
    { name: 'stories', sql: "SELECT image_url AS val FROM stories WHERE image_url ILIKE '%cloudinary%'" },
    { name: 'locked_photo_pool', sql: "SELECT image_url AS val FROM locked_photo_pool WHERE image_url ILIKE '%cloudinary%'" },
    { name: 'messages', sql: "SELECT content AS val FROM messages WHERE content ILIKE '%cloudinary%'" },
    { name: 'voice_messages', sql: "SELECT audio_url AS val FROM voice_messages WHERE audio_url ILIKE '%cloudinary%'" },
    { name: 'pending_photos', sql: "SELECT url AS val FROM pending_photos WHERE url ILIKE '%cloudinary%'" },
    { name: 'gifts', sql: "SELECT icon_url AS val FROM gifts WHERE icon_url ILIKE '%cloudinary%'" },
    { name: 'nobility_titles', sql: "SELECT badge_url AS val FROM nobility_titles WHERE badge_url ILIKE '%cloudinary%'" },
    { name: 'store_items', sql: "SELECT COALESCE(asset_url,'') || ' ' || COALESCE(preview_url,'') || ' ' || COALESCE(thumbnail_url,'') AS val FROM store_items WHERE asset_url ILIKE '%cloudinary%' OR preview_url ILIKE '%cloudinary%' OR thumbnail_url ILIKE '%cloudinary%'" },
    { name: 'party_rooms', sql: "SELECT background_url AS val FROM party_rooms WHERE background_url ILIKE '%cloudinary%'" },
    { name: 'families', sql: "SELECT badge_url AS val FROM families WHERE badge_url ILIKE '%cloudinary%'" },
];

function ensureCloudinaryConfigured() {
    const cfg = cloudinary.config();
    if (cfg.cloud_name && cfg.api_key && cfg.api_secret) return true;
    if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
        cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET,
        });
        return true;
    }
    return false;
}

function parseCloudinaryAssetRef(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const cleanUrl = rawUrl.split('?')[0].split('#')[0];
    const uploadIdx = cleanUrl.indexOf('/upload/');
    if (uploadIdx === -1 || !cleanUrl.includes('cloudinary')) return null;

    let resourceType = 'image';
    if (cleanUrl.includes('/video/upload/')) resourceType = 'video';
    else if (cleanUrl.includes('/raw/upload/')) resourceType = 'raw';

    const tail = cleanUrl.slice(uploadIdx + '/upload/'.length);
    const segments = tail.split('/').filter(Boolean);
    const vIdx = segments.findIndex((s) => /^v\d{6,}$/.test(s));

    let pidSegments;
    if (vIdx !== -1) {
        pidSegments = segments.slice(vIdx + 1);
    } else {
        let start = 0;
        while (
            start < segments.length - 1 &&
            (segments[start].includes(',') || /^(w|h|c|f|q|g|e|so|eo|ar|bo|b|r|vc|ac)_/.test(segments[start]))
        ) {
            start++;
        }
        pidSegments = segments.slice(start);
    }

    if (pidSegments.length === 0) return null;
    const joined = pidSegments.join('/');
    const publicId = joined.replace(/\.[a-z0-9]{2,5}$/i, '');
    return { publicId, withExt: joined, resourceType };
}

function extractPublicIdsFromText(text, outSet) {
    if (!text) return;
    const matches = String(text).match(/https?:\/\/res\.cloudinary\.com\/[^\s"',{}\[\]\\]+/gi);
    if (!matches) return;

    for (const rawUrl of matches) {
        const ref = parseCloudinaryAssetRef(rawUrl);
        if (!ref) continue;
        outSet.add(ref.publicId);
        outSet.add(ref.withExt);
        try {
            outSet.add(decodeURIComponent(ref.publicId));
            outSet.add(decodeURIComponent(ref.withExt));
        } catch {
            // Ignore malformed URI encoding
        }
    }
}

async function isCloudinaryPublicIdReferenced(database, publicId) {
    if (!publicId) return false;
    const likePattern = `%${publicId}%`;
    const checkRes = await database.query(
        `SELECT (
            EXISTS (SELECT 1 FROM users WHERE avatar_url ILIKE $1 OR photos::text ILIKE $1 OR profile_image ILIKE $1)
            OR EXISTS (SELECT 1 FROM operators WHERE image ILIKE $1 OR photos::text ILIKE $1)
            OR EXISTS (SELECT 1 FROM posts WHERE image_url ILIKE $1 OR content ILIKE $1)
            OR EXISTS (SELECT 1 FROM stories WHERE image_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM locked_photo_pool WHERE image_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM messages WHERE content ILIKE $1)
            OR EXISTS (SELECT 1 FROM voice_messages WHERE audio_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM pending_photos WHERE url ILIKE $1)
            OR EXISTS (SELECT 1 FROM gifts WHERE icon_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM nobility_titles WHERE badge_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM store_items WHERE asset_url ILIKE $1 OR preview_url ILIKE $1 OR thumbnail_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM party_rooms WHERE background_url ILIKE $1)
            OR EXISTS (SELECT 1 FROM families WHERE badge_url ILIKE $1)
        ) AS is_used`,
        [likePattern]
    );
    return Boolean(checkRes.rows[0]?.is_used);
}

async function deleteCloudinaryUrlIfUnused(database, rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return { deleted: false, reason: 'invalid_url' };

    if (isR2Url(rawUrl)) {
        const key = extractR2KeyFromUrl(rawUrl);
        if (!key) return { deleted: false, reason: 'invalid_r2_url' };
        const stillUsed = await isCloudinaryPublicIdReferenced(database, key);
        if (stillUsed) return { deleted: false, reason: 'still_referenced' };
        try {
            return await deleteR2ObjectByUrl(rawUrl);
        } catch (err) {
            console.warn('[R2_CLEANUP] Delete error:', key, err.message);
            return { deleted: false, reason: err.message };
        }
    }

    if (!rawUrl.includes('cloudinary')) return { deleted: false, reason: 'not_cloudinary' };
    if (!ensureCloudinaryConfigured()) return { deleted: false, reason: 'cloudinary_unconfigured' };

    const ref = parseCloudinaryAssetRef(rawUrl);
    if (!ref?.publicId) return { deleted: false, reason: 'invalid_url' };

    const stillUsed = await isCloudinaryPublicIdReferenced(database, ref.publicId);
    if (stillUsed) return { deleted: false, reason: 'still_referenced' };

    try {
        const res = await cloudinary.uploader.destroy(ref.publicId, {
            resource_type: ref.resourceType,
            invalidate: true,
        });
        return { deleted: res?.result === 'ok' || res?.result === 'not found', result: res?.result, publicId: ref.publicId };
    } catch (err) {
        console.warn('[CLOUDINARY_CLEANUP] Destroy error:', ref.publicId, err.message);
        return { deleted: false, reason: err.message };
    }
}

async function cleanupExpiredMediaAndRejectedPhotos(database, { minRejectedAgeHours = 24, chatMediaTtlDays = DEFAULT_CHAT_MEDIA_TTL_DAYS } = {}) {
    let deletedStories = 0;
    let deletedRejectedPhotos = 0;
    let expiredChatMediaMessages = 0;
    let destroyedCloudinaryAssets = 0;

    // 1. Expired stories (past 1h grace window)
    try {
        const expiredRes = await database.query(
            `DELETE FROM stories
             WHERE expires_at IS NOT NULL
               AND expires_at < NOW() - INTERVAL '1 hour'
             RETURNING image_url`
        );
        deletedStories = expiredRes.rowCount || 0;
        for (const row of expiredRes.rows) {
            if (row.image_url && (row.image_url.includes('cloudinary') || isR2Url(row.image_url))) {
                const delRes = await deleteCloudinaryUrlIfUnused(database, row.image_url);
                if (delRes.deleted) destroyedCloudinaryAssets++;
            }
        }
    } catch (err) {
        console.warn('[CLOUDINARY_CLEANUP] Expired stories cleanup warning:', err.message);
    }

    // 2. Rejected pending_photos (aged >= minRejectedAgeHours, or all when 0)
    try {
        const rejRes = minRejectedAgeHours > 0
            ? await database.query(
                `DELETE FROM pending_photos
                 WHERE status = 'rejected'
                   AND created_at < NOW() - ($1 || ' hours')::interval
                 RETURNING url`,
                [String(minRejectedAgeHours)]
            )
            : await database.query(
                `DELETE FROM pending_photos
                 WHERE status = 'rejected'
                 RETURNING url`
            );
        deletedRejectedPhotos = rejRes.rowCount || 0;
        for (const row of rejRes.rows) {
            if (row.url && (row.url.includes('cloudinary') || isR2Url(row.url))) {
                const delRes = await deleteCloudinaryUrlIfUnused(database, row.url);
                if (delRes.deleted) destroyedCloudinaryAssets++;
            }
        }
    } catch (err) {
        console.warn('[CLOUDINARY_CLEANUP] Rejected photos cleanup warning:', err.message);
    }

    // 3. Expired chat visual media (TTL: default 14 days)
    const ttlDays = Math.max(1, parseInt(chatMediaTtlDays, 10) || DEFAULT_CHAT_MEDIA_TTL_DAYS);
    const expiredText = ttlDays === DEFAULT_CHAT_MEDIA_TTL_DAYS
        ? EXPIRED_CHAT_MEDIA_TEXT
        : `⏳ Bu medyanın ${ttlDays} günlük saklama süresi doldu.`;
    try {
        const expChatRes = await database.query(
            `WITH expired_targets AS (
                SELECT id, content
                FROM messages
                WHERE content_type IN ('image', 'video', 'locked_image', 'locked_video')
                  AND created_at < NOW() - ($1 || ' days')::interval
                  AND content IS NOT NULL
                  AND BTRIM(content) <> ''
                  AND (
                      content LIKE 'r2-private://%'
                      OR content LIKE 'http://%'
                      OR content LIKE 'https://%'
                      OR content LIKE '/uploads/%'
                  )
                ORDER BY created_at ASC
                LIMIT 500
            ),
            updated AS (
                UPDATE messages m
                SET content = $2,
                    content_type = 'text',
                    is_unlocked = TRUE,
                    unlock_cost = 0
                FROM expired_targets et
                WHERE m.id = et.id
                RETURNING et.content AS old_content
            )
            SELECT old_content FROM updated`,
            [String(ttlDays), expiredText]
        );
        expiredChatMediaMessages = expChatRes.rowCount || 0;

        const uniqueExpiredUrls = Array.from(
            new Set(expChatRes.rows.map((r) => String(r.old_content || '').trim()).filter(Boolean))
        );
        const uploadsDir = path.join(__dirname, '..', 'uploads');

        for (const mediaUrl of uniqueExpiredUrls) {
            if (isR2Url(mediaUrl) || mediaUrl.includes('cloudinary')) {
                const delRes = await deleteCloudinaryUrlIfUnused(database, mediaUrl);
                if (delRes.deleted) destroyedCloudinaryAssets++;
            } else if (mediaUrl.includes('/uploads/')) {
                try {
                    const fileName = mediaUrl.split('/uploads/').pop()?.split('?')[0];
                    if (fileName && !fileName.includes('..') && !fileName.includes('/')) {
                        const stillUsed = await isCloudinaryPublicIdReferenced(database, fileName);
                        if (!stillUsed) {
                            const localPath = path.join(uploadsDir, fileName);
                            if (fs.existsSync(localPath)) {
                                fs.unlinkSync(localPath);
                                destroyedCloudinaryAssets++;
                            }
                        }
                    }
                } catch (localErr) {
                    console.warn('[CHAT_MEDIA_TTL] Local file cleanup warning:', localErr.message);
                }
            }
        }
    } catch (err) {
        console.warn('[CHAT_MEDIA_TTL] Chat media cleanup warning:', err.message);
    }

    return { deletedStories, deletedRejectedPhotos, expiredChatMediaMessages, destroyedCloudinaryAssets };
}

async function collectProtectedPublicIds(database) {
    const protectedIds = new Set();
    const breakdown = {};

    for (const src of PROTECTED_URL_SOURCES) {
        const before = protectedIds.size;
        const res = await database.query(src.sql);
        for (const row of res.rows) {
            extractPublicIdsFromText(row.val, protectedIds);
        }
        breakdown[src.name] = {
            rows: res.rowCount,
            newProtectedIds: protectedIds.size - before,
        };
    }

    return { protectedIds, breakdown };
}

async function listAllCloudinaryAssets() {
    const all = [];
    for (const resourceType of ['image', 'video', 'raw']) {
        let nextCursor;
        do {
            const resp = await cloudinary.api.resources({
                type: 'upload',
                resource_type: resourceType,
                max_results: 500,
                next_cursor: nextCursor,
            });
            for (const item of resp.resources || []) {
                all.push({
                    public_id: item.public_id,
                    resource_type: resourceType,
                    bytes: Number(item.bytes || 0),
                    created_at: item.created_at,
                    format: item.format,
                });
            }
            nextCursor = resp.next_cursor;
        } while (nextCursor);
    }
    return all;
}

async function runCloudinaryOrphanCleanup(database, { dryRun = true } = {}) {
    if (!ensureCloudinaryConfigured()) {
        throw new Error('Cloudinary API ayarları eksik (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET).');
    }

    const [{ protectedIds, breakdown }, assets] = await Promise.all([
        collectProtectedPublicIds(database),
        listAllCloudinaryAssets(),
    ]);

    const totalBytes = assets.reduce((s, a) => s + a.bytes, 0);
    const protectedAssets = [];
    const orphanedAssets = [];

    for (const asset of assets) {
        const fullWithExt = asset.format ? `${asset.public_id}.${asset.format}` : asset.public_id;
        if (protectedIds.has(asset.public_id) || protectedIds.has(fullWithExt)) {
            protectedAssets.push(asset);
        } else {
            orphanedAssets.push(asset);
        }
    }

    const orphanBytes = orphanedAssets.reduce((s, a) => s + a.bytes, 0);
    const orphanedByType = { image: 0, video: 0, raw: 0 };
    for (const a of orphanedAssets) orphanedByType[a.resource_type] = (orphanedByType[a.resource_type] || 0) + 1;

    let deletedCount = 0;
    if (!dryRun && orphanedAssets.length > 0) {
        for (const resourceType of ['image', 'video', 'raw']) {
            const ids = orphanedAssets.filter((a) => a.resource_type === resourceType).map((a) => a.public_id);
            for (let i = 0; i < ids.length; i += 100) {
                const batch = ids.slice(i, i + 100);
                await cloudinary.api.delete_resources(batch, { resource_type: resourceType, type: 'upload' });
                deletedCount += batch.length;
            }
        }
    }

    return {
        dryRun,
        totalAssets: assets.length,
        totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        protectedCount: protectedAssets.length,
        orphanedCount: orphanedAssets.length,
        orphanedMB: Number((orphanBytes / (1024 * 1024)).toFixed(2)),
        orphanedByType,
        deletedCount,
        breakdown,
        sampleOrphans: orphanedAssets.slice(0, 8).map((a) => ({
            public_id: a.public_id,
            type: a.resource_type,
            kb: Math.round(a.bytes / 1024),
            created_at: a.created_at,
        })),
    };
}

let schedulerStarted = false;
function startCloudinaryCleanupScheduler(database) {
    if (schedulerStarted) return;
    schedulerStarted = true;

    const runSweep = async () => {
        try {
            const res = await cleanupExpiredMediaAndRejectedPhotos(database, {
                minRejectedAgeHours: 24,
                chatMediaTtlDays: DEFAULT_CHAT_MEDIA_TTL_DAYS,
            });
            if (res.deletedStories > 0 || res.deletedRejectedPhotos > 0 || res.expiredChatMediaMessages > 0 || res.destroyedCloudinaryAssets > 0) {
                console.log('[MEDIA_TTL_CLEANUP] Scheduled cleanup:', res);
            }
        } catch (err) {
            console.warn('[MEDIA_TTL_CLEANUP] Scheduler error:', err.message);
        }
    };

    const initTimer = setTimeout(runSweep, 90 * 1000);
    initTimer.unref?.();
    const interval = setInterval(runSweep, 6 * 60 * 60 * 1000);
    interval.unref?.();
}

module.exports = {
    DEFAULT_CHAT_MEDIA_TTL_DAYS,
    parseCloudinaryAssetRef,
    extractPublicIdsFromText,
    isCloudinaryPublicIdReferenced,
    deleteCloudinaryUrlIfUnused,
    cleanupExpiredMediaAndRejectedPhotos,
    runCloudinaryOrphanCleanup,
    startCloudinaryCleanupScheduler,
};
