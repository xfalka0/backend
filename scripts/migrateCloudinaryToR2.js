require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const db = require('../db');
const { parseCloudinaryAssetRef } = require('../services/cloudinaryCleanupService');
const {
    isR2Configured,
    getR2Config,
    resolveContentType,
    uploadBufferToR2,
    r2ObjectExists,
} = require('../services/r2StorageService');

const TEXT_COLUMN_TARGETS = [
    { table: 'users', column: 'avatar_url' },
    { table: 'users', column: 'profile_image' },
    { table: 'operators', column: 'image' },
    { table: 'posts', column: 'image_url' },
    { table: 'posts', column: 'content' },
    { table: 'stories', column: 'image_url' },
    { table: 'locked_photo_pool', column: 'image_url' },
    { table: 'messages', column: 'content' },
    { table: 'voice_messages', column: 'audio_url' },
    { table: 'pending_photos', column: 'url' },
    { table: 'gifts', column: 'icon_url' },
    { table: 'nobility_titles', column: 'badge_url' },
    { table: 'store_items', column: 'asset_url' },
    { table: 'store_items', column: 'preview_url' },
    { table: 'store_items', column: 'thumbnail_url' },
    { table: 'party_rooms', column: 'background_url' },
    { table: 'families', column: 'badge_url' },
];

const ARRAY_COLUMN_TARGETS = [
    { table: 'users', column: 'photos' },
    { table: 'operators', column: 'photos' },
];

const URL_REGEX = /https?:\/\/res\.cloudinary\.com\/[^\s"'<>\\)}\]]+/gi;

function buildLocalFileIndex(rootDir) {
    const byRelativeNoExt = new Map();
    const byBasenameNoExt = new Map();
    if (!rootDir || !fs.existsSync(rootDir)) {
        return { byRelativeNoExt, byBasenameNoExt };
    }

    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                const rel = path.relative(rootDir, full).replace(/\\/g, '/');
                const ext = path.extname(rel);
                const relNoExt = ext ? rel.slice(0, -ext.length) : rel;
                const baseNoExt = path.basename(rel, ext);
                byRelativeNoExt.set(relNoExt, full);
                if (!byBasenameNoExt.has(baseNoExt)) {
                    byBasenameNoExt.set(baseNoExt, full);
                }
            }
        }
    };
    walk(rootDir);
    return { byRelativeNoExt, byBasenameNoExt };
}

function findLocalFileForPublicId(index, publicId) {
    if (!publicId) return null;
    if (index.byRelativeNoExt.has(publicId)) {
        return index.byRelativeNoExt.get(publicId);
    }
    const base = path.posix.basename(publicId);
    if (index.byBasenameNoExt.has(base)) {
        return index.byBasenameNoExt.get(base);
    }
    return null;
}

async function collectUniqueCloudinaryUrls() {
    const urls = new Set();

    for (const t of TEXT_COLUMN_TARGETS) {
        try {
            const res = await db.query(
                `SELECT ${t.column} AS val FROM ${t.table} WHERE ${t.column} ILIKE '%res.cloudinary.com%'`
            );
            for (const row of res.rows) {
                const matches = String(row.val || '').match(URL_REGEX) || [];
                matches.forEach((m) => urls.add(m));
            }
        } catch (err) {
            console.warn(`[MIGRATE] Skip ${t.table}.${t.column}:`, err.message);
        }
    }

    for (const a of ARRAY_COLUMN_TARGETS) {
        try {
            const res = await db.query(
                `SELECT ${a.column}::text AS val FROM ${a.table} WHERE ${a.column}::text ILIKE '%res.cloudinary.com%'`
            );
            for (const row of res.rows) {
                const matches = String(row.val || '').match(URL_REGEX) || [];
                matches.forEach((m) => urls.add(m));
            }
        } catch (err) {
            console.warn(`[MIGRATE] Skip ${a.table}.${a.column}:`, err.message);
        }
    }

    return [...urls];
}

function buildTargetR2Key(rawUrl) {
    const clean = rawUrl.split('?')[0].split('#')[0];
    const ref = parseCloudinaryAssetRef(clean);
    const urlExt = path.posix.extname(clean).toLowerCase();
    const fallbackExt = ref?.resourceType === 'video' ? '.mp4' : '.jpg';
    const ext = urlExt && urlExt.length <= 6 ? urlExt : fallbackExt;

    if (ref?.publicId) {
        return `${ref.publicId}${ext}`;
    }
    const fallbackName = path.posix.basename(clean) || `asset_${Date.now()}${ext}`;
    return `migrated/${fallbackName}`;
}

async function replaceUrlAcrossDb(oldUrl, newUrl) {
    let updatedRows = 0;

    for (const t of TEXT_COLUMN_TARGETS) {
        try {
            const res = await db.query(
                `UPDATE ${t.table}
                 SET ${t.column} = REPLACE(${t.column}, $1, $2)
                 WHERE ${t.column} LIKE '%' || $1 || '%'`,
                [oldUrl, newUrl]
            );
            updatedRows += res.rowCount || 0;
        } catch (err) {
            console.warn(`[MIGRATE] Update err ${t.table}.${t.column}:`, err.message);
        }
    }

    for (const a of ARRAY_COLUMN_TARGETS) {
        try {
            const res = await db.query(
                `UPDATE ${a.table}
                 SET ${a.column} = ARRAY(
                     SELECT REPLACE(el, $1, $2) FROM UNNEST(${a.column}) AS el
                 )
                 WHERE ${a.column}::text LIKE '%' || $1 || '%'`,
                [oldUrl, newUrl]
            );
            updatedRows += res.rowCount || 0;
        } catch (err) {
            console.warn(`[MIGRATE] Update array err ${a.table}.${a.column}:`, err.message);
        }
    }

    return updatedRows;
}

async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const localArg = args.find((a) => a.startsWith('--local-dir='));
    const localDir = localArg ? localArg.slice('--local-dir='.length).trim() : null;

    if (!dryRun && !isR2Configured()) {
        console.error('[MIGRATE] HATA: R2 environment değişkenleri eksik (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_URL).');
        process.exit(1);
    }

    const r2Cfg = getR2Config();
    const localIndex = localDir ? buildLocalFileIndex(localDir) : null;
    if (localDir) {
        console.log(`[MIGRATE] Yerel klasör indekslendi: ${localDir} (${localIndex.byRelativeNoExt.size} dosya)`);
    }

    const urls = await collectUniqueCloudinaryUrls();
    console.log(`[MIGRATE] Veritabanında ${urls.length} adet benzersiz Cloudinary URL bulundu. (dryRun=${dryRun})`);

    let migrated = 0;
    let dbUpdatedRows = 0;
    let failed = 0;
    let blocked401 = 0;

    for (let i = 0; i < urls.length; i++) {
        const oldUrl = urls[i];
        const ref = parseCloudinaryAssetRef(oldUrl);
        const key = buildTargetR2Key(oldUrl);
        const newUrl = `${r2Cfg.publicUrl || 'https://R2_PUBLIC_URL'}/${key}`;

        try {
            let buffer = null;
            let contentType = resolveContentType(path.posix.extname(key));

            if (localIndex) {
                const localFile = findLocalFileForPublicId(localIndex, ref?.publicId);
                if (!localFile) {
                    failed++;
                    continue;
                }
                if (dryRun) {
                    migrated++;
                    continue;
                }
                buffer = fs.readFileSync(localFile);
                contentType = resolveContentType(path.extname(localFile));
            } else {
                if (dryRun) {
                    migrated++;
                    continue;
                }
                const already = await r2ObjectExists(key);
                if (!already) {
                    const resp = await axios.get(oldUrl, { responseType: 'arraybuffer', timeout: 25000 });
                    buffer = Buffer.from(resp.data);
                    contentType = resp.headers['content-type'] || contentType;
                }
            }

            if (buffer) {
                await uploadBufferToR2({ buffer, key, contentType });
            }

            const rows = await replaceUrlAcrossDb(oldUrl, newUrl);
            dbUpdatedRows += rows;
            migrated++;
            if ((i + 1) % 25 === 0 || i === urls.length - 1) {
                console.log(`[MIGRATE] İlerleme: ${i + 1}/${urls.length} | Taşınan: ${migrated} | Başarısız: ${failed}`);
            }
        } catch (err) {
            failed++;
            if (err.response?.status === 401) blocked401++;
            if (failed <= 10) {
                console.warn(`[MIGRATE] Hata (${oldUrl}):`, err.response?.status || err.message);
            }
        }
    }

    console.log('[MIGRATE] TAMAMLANDI:', JSON.stringify({
        totalUniqueUrls: urls.length,
        migrated,
        dbUpdatedRows,
        failed,
        blocked401,
        dryRun,
    }));

    await db.pool?.end?.();
    process.exit(0);
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[MIGRATE] Kritik hata:', err);
        process.exit(1);
    });
}

module.exports = {
    buildTargetR2Key,
    buildLocalFileIndex,
    findLocalFileForPublicId,
};

