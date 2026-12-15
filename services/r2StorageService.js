const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { S3Client, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const PRIVATE_MEDIA_SCHEME = 'r2-private://';
const DEFAULT_SIGNED_TTL_SECONDS = 900; // 15 dakika
const signedUrlCache = new Map();

let cachedClient = null;
let cachedConfigKey = '';

function getR2Config() {
    const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
    const bucket = (process.env.R2_BUCKET_NAME || '').trim();
    const privateBucket = (process.env.R2_PRIVATE_BUCKET_NAME || '').trim();
    const publicUrl = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
    return { accountId, accessKeyId, secretAccessKey, bucket, privateBucket, publicUrl };
}

function getEffectivePrivateBucket(cfg = getR2Config()) {
    return cfg.privateBucket || cfg.bucket;
}

function isR2Configured() {
    const cfg = getR2Config();
    return Boolean(cfg.accountId && cfg.accessKeyId && cfg.secretAccessKey && cfg.bucket && cfg.publicUrl);
}

function getR2Client() {
    const cfg = getR2Config();
    if (!isR2Configured()) {
        throw new Error('Cloudflare R2 not configured: missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, or R2_PUBLIC_URL');
    }
    const key = `${cfg.accountId}:${cfg.accessKeyId}:${cfg.bucket}`;
    if (!cachedClient || cachedConfigKey !== key) {
        cachedClient = new S3Client({
            region: 'auto',
            endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
            credentials: {
                accessKeyId: cfg.accessKeyId,
                secretAccessKey: cfg.secretAccessKey,
            },
        });
        cachedConfigKey = key;
    }
    return { client: cachedClient, cfg };
}

function getR2PublicOrigin() {
    const { publicUrl } = getR2Config();
    if (!publicUrl) return null;
    try {
        return new URL(publicUrl).origin;
    } catch {
        return null;
    }
}

function isPrivateR2Ref(rawValue) {
    return typeof rawValue === 'string' && rawValue.trim().startsWith(PRIVATE_MEDIA_SCHEME);
}

function parsePrivateR2Ref(ref) {
    if (!isPrivateR2Ref(ref)) return null;
    const body = ref.trim().slice(PRIVATE_MEDIA_SCHEME.length).replace(/^\/+/, '');
    if (!body) return null;
    const slashIdx = body.indexOf('/');
    const cfg = getR2Config();
    if (slashIdx <= 0) {
        return { bucket: getEffectivePrivateBucket(cfg), key: body };
    }
    const bucket = body.slice(0, slashIdx);
    const key = body.slice(slashIdx + 1).replace(/^\/+/, '');
    if (!key) return null;
    return { bucket, key };
}

function toStoredMediaRef(rawValue) {
    if (!rawValue || typeof rawValue !== 'string') return rawValue;
    const trimmed = rawValue.trim();
    if (!trimmed) return rawValue;
    if (isPrivateR2Ref(trimmed)) return trimmed;

    if (trimmed.includes('.r2.cloudflarestorage.com')) {
        try {
            const u = new URL(trimmed);
            if (u.hostname.endsWith('.r2.cloudflarestorage.com')) {
                const hostParts = u.hostname.split('.');
                const pathClean = u.pathname.replace(/^\/+/, '');
                // Path-style: <accountId>.r2.cloudflarestorage.com/<bucket>/<key>
                if (hostParts.length === 3) {
                    const slashIdx = pathClean.indexOf('/');
                    if (slashIdx > 0) {
                        const bucket = pathClean.slice(0, slashIdx);
                        const key = pathClean.slice(slashIdx + 1);
                        if (bucket && key) return `${PRIVATE_MEDIA_SCHEME}${bucket}/${key}`;
                    }
                } else if (hostParts.length >= 4 && pathClean) {
                    // Virtual-hosted style: <bucket>.<accountId>.r2.cloudflarestorage.com/<key>
                    const bucket = hostParts[0];
                    if (bucket) return `${PRIVATE_MEDIA_SCHEME}${bucket}/${pathClean}`;
                }
            }
        } catch {
            // Keep original if URL parsing fails
        }
    }

    return rawValue;
}

function isR2Url(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (isPrivateR2Ref(trimmed)) return true;
    const { publicUrl } = getR2Config();
    if (publicUrl && trimmed.startsWith(publicUrl)) return true;
    if (/^https:\/\/[^/]+\.r2\.dev\//i.test(trimmed)) return true;
    return /^https:\/\/[^/]+\.r2\.cloudflarestorage\.com\//i.test(trimmed);
}

function extractR2KeyFromUrl(rawUrl) {
    if (!isR2Url(rawUrl)) return null;
    const normalized = toStoredMediaRef(rawUrl);
    if (isPrivateR2Ref(normalized)) {
        const parsed = parsePrivateR2Ref(normalized);
        return parsed?.key || null;
    }
    const trimmed = rawUrl.trim().split('?')[0].split('#')[0];
    const { publicUrl } = getR2Config();
    if (publicUrl && trimmed.startsWith(publicUrl)) {
        return trimmed.slice(publicUrl.length).replace(/^\/+/, '');
    }
    try {
        const u = new URL(trimmed);
        return u.pathname.replace(/^\/+/, '');
    } catch {
        return null;
    }
}

function sanitizeFolderName(folder) {
    return String(folder || 'dating_app_media')
        .replace(/\\/g, '/')
        .replace(/[^a-zA-Z0-9/_-]/g, '')
        .replace(/^\/+|\/+$/g, '') || 'dating_app_media';
}

function resolveContentType(ext, fallbackMime = 'application/octet-stream') {
    const map = {
        '.webp': 'image/webp',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.heic': 'image/heic',
        '.mp3': 'audio/mpeg',
        '.m4a': 'audio/mp4',
        '.aac': 'audio/aac',
        '.wav': 'audio/wav',
        '.ogg': 'audio/ogg',
        '.mp4': 'video/mp4',
        '.mov': 'video/quicktime',
        '.webm': 'video/webm',
        '.mkv': 'video/x-matroska',
        '.avi': 'video/x-msvideo',
        '.m4v': 'video/x-m4v',
        '.3gp': 'video/3gpp',
    };
    return map[ext.toLowerCase()] || fallbackMime || 'application/octet-stream';
}

/**
 * Compresses and resizes raster images (except animated GIFs) with sharp to WebP to minimize storage & egress.
 */
async function optimizeImageBuffer(inputBuffer, ext, mimeType) {
    const lowerExt = String(ext || '').toLowerCase();
    if (lowerExt === '.gif' || mimeType === 'image/gif') {
        return {
            buffer: inputBuffer,
            ext: '.gif',
            contentType: 'image/gif',
        };
    }

    try {
        const optimized = await sharp(inputBuffer)
            .rotate()
            .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer();

        return {
            buffer: optimized,
            ext: '.webp',
            contentType: 'image/webp',
        };
    } catch (err) {
        // Fallback to raw bytes if sharp cannot decode (e.g. exotic HEIC variant)
        return {
            buffer: inputBuffer,
            ext: lowerExt || '.jpg',
            contentType: resolveContentType(lowerExt || '.jpg', mimeType),
        };
    }
}

async function getSignedPrivateR2Url(refOrUrl, { expiresIn = DEFAULT_SIGNED_TTL_SECONDS, inline = true } = {}) {
    if (!refOrUrl || typeof refOrUrl !== 'string') return null;
    const normalized = toStoredMediaRef(refOrUrl);
    if (!isPrivateR2Ref(normalized)) return refOrUrl;

    const parsed = parsePrivateR2Ref(normalized);
    if (!parsed) return null;
    if (!isR2Configured()) return null;

    const ttl = Math.max(60, Math.min(3600, Number(expiresIn) || DEFAULT_SIGNED_TTL_SECONDS));
    const cacheKey = `${parsed.bucket}/${parsed.key}:${inline ? 1 : 0}:${ttl}`;
    const minRemainingMs = Math.min(300000, Math.floor(ttl * 333));
    const cached = signedUrlCache.get(cacheKey);
    if (cached && (cached.expiresAtMs - Date.now()) > minRemainingMs) {
        return cached.url;
    }

    const { client } = getR2Client();
    const command = new GetObjectCommand({
        Bucket: parsed.bucket,
        Key: parsed.key,
        ResponseContentDisposition: inline ? 'inline' : undefined,
        ResponseCacheControl: 'private, no-store, no-cache, must-revalidate',
    });
    const signedUrl = await getSignedUrl(client, command, { expiresIn: ttl });

    if (signedUrlCache.size >= 2000) {
        const firstKey = signedUrlCache.keys().next().value;
        if (firstKey) signedUrlCache.delete(firstKey);
    }
    signedUrlCache.set(cacheKey, {
        url: signedUrl,
        expiresAtMs: Date.now() + ttl * 1000,
    });
    return signedUrl;
}

async function resolveMediaUrlForClient(rawValue, options = {}) {
    if (!rawValue || typeof rawValue !== 'string') return rawValue;
    const trimmed = rawValue.trim();
    if (!trimmed) return rawValue;
    if (isPrivateR2Ref(trimmed) || trimmed.includes('.r2.cloudflarestorage.com')) {
        try {
            return await getSignedPrivateR2Url(trimmed, options);
        } catch (err) {
            console.warn('[R2_SIGN] Signed URL error:', err.message);
            return null;
        }
    }
    return rawValue;
}

async function resolveMessageForClient(msg, options = {}) {
    if (!msg || typeof msg !== 'object') return msg;
    const rawContent = msg.content;
    if (typeof rawContent !== 'string') return msg;
    if (!isPrivateR2Ref(rawContent) && !rawContent.includes('.r2.cloudflarestorage.com')) {
        return msg;
    }
    const signedContent = await resolveMediaUrlForClient(rawContent, options);
    return {
        ...msg,
        content: signedContent || '',
    };
}

async function resolveMessagesForClient(rows, options = {}) {
    if (!Array.isArray(rows) || rows.length === 0) return rows;
    return Promise.all(rows.map((row) => resolveMessageForClient(row, options)));
}

async function uploadBufferToR2({ buffer, key, contentType = 'application/octet-stream', isPrivate = false }) {
    const { client, cfg } = getR2Client();
    const cleanKey = String(key || '').replace(/^\/+/, '');
    if (!cleanKey) throw new Error('R2 key is required');

    const targetBucket = isPrivate ? getEffectivePrivateBucket(cfg) : cfg.bucket;
    await client.send(new PutObjectCommand({
        Bucket: targetBucket,
        Key: cleanKey,
        Body: buffer,
        ContentType: contentType,
        CacheControl: isPrivate
            ? 'private, no-store, no-cache, must-revalidate'
            : 'public, max-age=31536000, immutable',
    }));

    if (isPrivate) {
        const storedRef = `${PRIVATE_MEDIA_SCHEME}${targetBucket}/${cleanKey}`;
        const signedUrl = await getSignedPrivateR2Url(storedRef);
        return {
            url: signedUrl,
            storedRef,
            key: cleanKey,
            bucket: targetBucket,
            contentType,
            bytes: buffer.length,
            isPrivate: true,
        };
    }

    const publicUrl = `${cfg.publicUrl}/${cleanKey}`;
    return {
        url: publicUrl,
        storedRef: publicUrl,
        key: cleanKey,
        bucket: targetBucket,
        contentType,
        bytes: buffer.length,
        isPrivate: false,
    };
}

async function r2ObjectExists(key, bucketOverride = null) {
    const { client, cfg } = getR2Client();
    const parsed = isPrivateR2Ref(key) ? parsePrivateR2Ref(key) : null;
    const cleanKey = parsed ? parsed.key : String(key || '').replace(/^\/+/, '');
    const targetBucket = parsed?.bucket || bucketOverride || cfg.bucket;
    try {
        await client.send(new HeadObjectCommand({ Bucket: targetBucket, Key: cleanKey }));
        return true;
    } catch {
        return false;
    }
}

async function uploadFileToR2({ filePath, originalName = '', mimeType = '', folder = 'dating_app_media', optimizeImages = true, isPrivate = false }) {
    const rawExt = path.extname(originalName || filePath || '').toLowerCase();
    const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic'].includes(rawExt) || String(mimeType).startsWith('image/');
    const rawBuffer = fs.readFileSync(filePath);

    let finalBuffer = rawBuffer;
    let finalExt = rawExt || '.bin';
    let finalContentType = resolveContentType(finalExt, mimeType);

    if (isImage && optimizeImages) {
        const opt = await optimizeImageBuffer(rawBuffer, rawExt, mimeType);
        finalBuffer = opt.buffer;
        finalExt = opt.ext;
        finalContentType = opt.contentType;
    }

    const cfg = getR2Config();
    const baseFolder = sanitizeFolderName(folder);
    const cleanFolder = (isPrivate && !cfg.privateBucket && !baseFolder.startsWith('private/'))
        ? `private/${baseFolder}`
        : baseFolder;
    const uniqueName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${finalExt}`;
    const key = `${cleanFolder}/${uniqueName}`;

    return uploadBufferToR2({
        buffer: finalBuffer,
        key,
        contentType: finalContentType,
        isPrivate,
    });
}

async function deleteR2ObjectByUrl(rawUrl) {
    if (!isR2Configured()) return { deleted: false, reason: 'r2_unconfigured' };
    const normalized = toStoredMediaRef(rawUrl);
    const { client, cfg } = getR2Client();

    if (isPrivateR2Ref(normalized)) {
        const parsed = parsePrivateR2Ref(normalized);
        if (!parsed) return { deleted: false, reason: 'invalid_private_r2_ref' };
        await client.send(new DeleteObjectCommand({
            Bucket: parsed.bucket,
            Key: parsed.key,
        }));
        return { deleted: true, key: parsed.key, bucket: parsed.bucket };
    }

    const key = extractR2KeyFromUrl(rawUrl);
    if (!key) return { deleted: false, reason: 'not_r2_url' };

    await client.send(new DeleteObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
    }));
    return { deleted: true, key, bucket: cfg.bucket };
}

module.exports = {
    PRIVATE_MEDIA_SCHEME,
    getR2Config,
    getEffectivePrivateBucket,
    isR2Configured,
    getR2Client,
    getR2PublicOrigin,
    isPrivateR2Ref,
    parsePrivateR2Ref,
    toStoredMediaRef,
    isR2Url,
    extractR2KeyFromUrl,
    getSignedPrivateR2Url,
    resolveMediaUrlForClient,
    resolveMessageForClient,
    resolveMessagesForClient,
    resolveContentType,
    optimizeImageBuffer,
    uploadBufferToR2,
    uploadFileToR2,
    r2ObjectExists,
    deleteR2ObjectByUrl,
};

