const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { S3Client, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

let cachedClient = null;
let cachedConfigKey = '';

function getR2Config() {
    const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
    const bucket = (process.env.R2_BUCKET_NAME || '').trim();
    const publicUrl = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
    return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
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

function isR2Url(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    const { publicUrl } = getR2Config();
    if (publicUrl && trimmed.startsWith(publicUrl)) return true;
    return /^https:\/\/[^/]+\.r2\.dev\//i.test(trimmed);
}

function extractR2KeyFromUrl(rawUrl) {
    if (!isR2Url(rawUrl)) return null;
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

async function uploadBufferToR2({ buffer, key, contentType = 'application/octet-stream' }) {
    const { client, cfg } = getR2Client();
    const cleanKey = String(key || '').replace(/^\/+/, '');
    if (!cleanKey) throw new Error('R2 key is required');

    await client.send(new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: cleanKey,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
    }));

    return {
        url: `${cfg.publicUrl}/${cleanKey}`,
        key: cleanKey,
        contentType,
        bytes: buffer.length,
    };
}

async function r2ObjectExists(key) {
    const { client, cfg } = getR2Client();
    const cleanKey = String(key || '').replace(/^\/+/, '');
    try {
        await client.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: cleanKey }));
        return true;
    } catch {
        return false;
    }
}

async function uploadFileToR2({ filePath, originalName = '', mimeType = '', folder = 'dating_app_media', optimizeImages = true }) {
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

    const cleanFolder = sanitizeFolderName(folder);
    const uniqueName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${finalExt}`;
    const key = `${cleanFolder}/${uniqueName}`;

    return uploadBufferToR2({
        buffer: finalBuffer,
        key,
        contentType: finalContentType,
    });
}

async function deleteR2ObjectByUrl(rawUrl) {
    if (!isR2Configured()) return { deleted: false, reason: 'r2_unconfigured' };
    const key = extractR2KeyFromUrl(rawUrl);
    if (!key) return { deleted: false, reason: 'not_r2_url' };

    const { client, cfg } = getR2Client();
    await client.send(new DeleteObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
    }));
    return { deleted: true, key };
}

module.exports = {
    getR2Config,
    isR2Configured,
    getR2Client,
    getR2PublicOrigin,
    isR2Url,
    extractR2KeyFromUrl,
    resolveContentType,
    optimizeImageBuffer,
    uploadBufferToR2,
    uploadFileToR2,
    r2ObjectExists,
    deleteR2ObjectByUrl,
};

