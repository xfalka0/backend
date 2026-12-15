require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const db = require('../db');

const PATTERN = '%res.cloudinary.com%';

async function safeRun(label, fn) {
    try {
        return await fn();
    } catch (err) {
        if (err.code === '42P01' || err.code === '42703') {
            return { label, skipped: true, reason: err.message };
        }
        throw err;
    }
}

async function runPurge({ execute = false } = {}) {
    const report = {};

    // 1. users (avatar_url, profile_image, photos[])
    report.users_avatar = await safeRun('users.avatar_url', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM users WHERE avatar_url ILIKE $1', [PATTERN]);
            return { wouldClear: r.rows[0].cnt };
        }
        const r = await db.query('UPDATE users SET avatar_url = NULL WHERE avatar_url ILIKE $1', [PATTERN]);
        return { cleared: r.rowCount };
    });

    report.users_profile_image = await safeRun('users.profile_image', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM users WHERE profile_image ILIKE $1', [PATTERN]);
            return { wouldClear: r.rows[0].cnt };
        }
        const r = await db.query('UPDATE users SET profile_image = NULL WHERE profile_image ILIKE $1', [PATTERN]);
        return { cleared: r.rowCount };
    });

    report.users_photos = await safeRun('users.photos', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM users WHERE photos::text ILIKE $1', [PATTERN]);
            return { wouldUpdate: r.rows[0].cnt };
        }
        const r = await db.query(`
            UPDATE users
            SET photos = ARRAY(
                SELECT el FROM UNNEST(photos) AS el
                WHERE el NOT ILIKE $1
            )
            WHERE photos::text ILIKE $1
        `, [PATTERN]);
        return { updated: r.rowCount };
    });

    // 2. operators (image, photos[])
    report.operators_image = await safeRun('operators.image', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM operators WHERE image ILIKE $1', [PATTERN]);
            return { wouldClear: r.rows[0].cnt };
        }
        const r = await db.query('UPDATE operators SET image = NULL WHERE image ILIKE $1', [PATTERN]);
        return { cleared: r.rowCount };
    });

    report.operators_photos = await safeRun('operators.photos', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM operators WHERE photos::text ILIKE $1', [PATTERN]);
            return { wouldUpdate: r.rows[0].cnt };
        }
        const r = await db.query(`
            UPDATE operators
            SET photos = ARRAY(
                SELECT el FROM UNNEST(photos) AS el
                WHERE el NOT ILIKE $1
            )
            WHERE photos::text ILIKE $1
        `, [PATTERN]);
        return { updated: r.rowCount };
    });

    // 3. locked_photo_pool
    report.locked_photo_pool = await safeRun('locked_photo_pool', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM locked_photo_pool WHERE image_url ILIKE $1', [PATTERN]);
            return { wouldDelete: r.rows[0].cnt };
        }
        const r = await db.query('DELETE FROM locked_photo_pool WHERE image_url ILIKE $1', [PATTERN]);
        return { deleted: r.rowCount };
    });

    // 4. stories & posts & pending_photos & voice_messages
    report.stories = await safeRun('stories', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM stories WHERE image_url ILIKE $1', [PATTERN]);
            return { wouldDelete: r.rows[0].cnt };
        }
        const r = await db.query('DELETE FROM stories WHERE image_url ILIKE $1', [PATTERN]);
        return { deleted: r.rowCount };
    });

    report.posts = await safeRun('posts', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM posts WHERE image_url ILIKE $1 OR content ILIKE $1', [PATTERN]);
            return { wouldDelete: r.rows[0].cnt };
        }
        const r = await db.query('DELETE FROM posts WHERE image_url ILIKE $1 OR content ILIKE $1', [PATTERN]);
        return { deleted: r.rowCount };
    });

    report.pending_photos = await safeRun('pending_photos', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM pending_photos WHERE url ILIKE $1', [PATTERN]);
            return { wouldDelete: r.rows[0].cnt };
        }
        const r = await db.query('DELETE FROM pending_photos WHERE url ILIKE $1', [PATTERN]);
        return { deleted: r.rowCount };
    });

    report.voice_messages = await safeRun('voice_messages', async () => {
        if (!execute) {
            const r = await db.query('SELECT COUNT(*)::int AS cnt FROM voice_messages WHERE audio_url ILIKE $1', [PATTERN]);
            return { wouldDelete: r.rows[0].cnt };
        }
        const r = await db.query('DELETE FROM voice_messages WHERE audio_url ILIKE $1', [PATTERN]);
        return { deleted: r.rowCount };
    });

    // 5. Dead media messages (keeps normal text messages intact)
    report.media_messages = await safeRun('messages', async () => {
        if (!execute) {
            const r = await db.query(
                `SELECT COUNT(*)::int AS cnt FROM messages
                 WHERE content_type IN ('image', 'locked_image', 'audio', 'video')
                   AND content ILIKE $1`,
                [PATTERN]
            );
            return { wouldDelete: r.rows[0].cnt };
        }
        const r = await db.query(
            `DELETE FROM messages
             WHERE content_type IN ('image', 'locked_image', 'audio', 'video')
               AND content ILIKE $1`,
            [PATTERN]
        );
        return { deleted: r.rowCount };
    });

    // 6. Misc asset URL columns
    const nullTargets = [
        ['gifts', 'icon_url'],
        ['nobility_titles', 'badge_url'],
        ['store_items', 'asset_url'],
        ['store_items', 'preview_url'],
        ['store_items', 'thumbnail_url'],
        ['party_rooms', 'background_url'],
        ['families', 'badge_url'],
    ];
    for (const [tbl, col] of nullTargets) {
        report[`${tbl}.${col}`] = await safeRun(`${tbl}.${col}`, async () => {
            if (!execute) {
                const r = await db.query(`SELECT COUNT(*)::int AS cnt FROM ${tbl} WHERE ${col} ILIKE $1`, [PATTERN]);
                return { wouldClear: r.rows[0].cnt };
            }
            const r = await db.query(`UPDATE ${tbl} SET ${col} = NULL WHERE ${col} ILIKE $1`, [PATTERN]);
            return { cleared: r.rowCount };
        });
    }

    return report;
}

if (require.main === module) {
    const execute = process.argv.includes('--execute');
    runPurge({ execute })
        .then(async (report) => {
            console.log(execute ? '[PURGE EXECUTED]' : '[PURGE DRY RUN]', JSON.stringify(report, null, 2));
            await db.pool?.end?.();
            process.exit(0);
        })
        .catch((err) => {
            console.error('[PURGE ERROR]:', err.message);
            process.exit(1);
        });
}

module.exports = { runPurge };
