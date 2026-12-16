const db = require('../db');
const { sanitizeUser } = require('../utils/helpers');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { SECRET_KEY } = require('../middleware/auth');
const { deleteCloudinaryUrlIfUnused } = require('../services/cloudinaryCleanupService');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_ID_REGEX = /^\d+$/;
const isValidEntityId = (val) => {
    if (val === undefined || val === null) return false;
    const s = String(val).trim();
    return UUID_REGEX.test(s) || INT_ID_REGEX.test(s);
};
let commentSchemaPromise = null;

async function ensureCommentInteractionsSchema() {
    if (!commentSchemaPromise) {
        commentSchemaPromise = (async () => {
            const typeRes = await db.query(`
                SELECT
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'post_comments'::regclass AND attname = 'id' AND NOT attisdropped) AS comment_id_type,
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'post_comments'::regclass AND attname = 'parent_id' AND NOT attisdropped) AS parent_id_type
            `);
            const commentIdType = (typeRes.rows[0]?.comment_id_type || 'UUID').trim();
            const existingParentType = typeRes.rows[0]?.parent_id_type ? typeRes.rows[0].parent_id_type.trim() : null;

            if (!existingParentType) {
                await db.query(`ALTER TABLE post_comments ADD COLUMN IF NOT EXISTS parent_id ${commentIdType}`);
            } else if (existingParentType.toLowerCase() !== commentIdType.toLowerCase()) {
                await db.query(
                    `ALTER TABLE post_comments ALTER COLUMN parent_id TYPE ${commentIdType} USING NULL`
                ).catch(() => {});
            }

            await db.query('ALTER TABLE post_comments ADD COLUMN IF NOT EXISTS reply_to_user_name TEXT');
            await db.query(`
                CREATE TABLE IF NOT EXISTS post_comment_likes (
                    comment_id ${commentIdType} REFERENCES post_comments(id) ON DELETE CASCADE,
                    user_id TEXT NOT NULL,
                    created_at TIMESTAMP DEFAULT NOW(),
                    PRIMARY KEY (comment_id, user_id)
                )
            `);
        })().catch((err) => {
            commentSchemaPromise = null;
            console.warn('[SOCIAL] Comment schema migration warning:', err.message);
            throw err;
        });
    }
    return commentSchemaPromise;
}

function getOptionalUserId(req) {
    if (req.user?.id) return String(req.user.id);
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
        try {
            const decoded = jwt.verify(token, SECRET_KEY);
            if (decoded?.id) return String(decoded.id);
        } catch (_) {}
    }
    return req.query?.userId ? String(req.query.userId) : '';
}

// GET EXPLORE DATA (Stories & Posts)
exports.getExplore = async (req, res) => {
    try {
        let currentUserId = req.query.user_id;
        const userIdType = req.app?.get('user_id_type') || 'INTEGER';

        if (userIdType === 'INTEGER') {
            if (currentUserId && isNaN(parseInt(currentUserId, 10))) {
                currentUserId = null;
            }
        }


        // 1. Fetch active stories - Filtered by blocks
        let stories = [];
        try {
            const storiesRes = await db.query(`
                SELECT s.*, u.display_name as name, u.avatar_url as avatar, u.vip_level as level,
                EXISTS(SELECT 1 FROM stories s2 WHERE s2.operator_id::TEXT = u.id::TEXT AND s2.expires_at > NOW()) as "hasStory",
                CASE WHEN $1::TEXT IS NOT NULL AND $1::TEXT <> '' AND EXISTS(SELECT 1 FROM story_likes WHERE story_id::TEXT = s.id::TEXT AND user_id::TEXT = $1::TEXT) THEN true ELSE false END as "liked"
                FROM stories s
                JOIN users u ON s.operator_id::TEXT = u.id::TEXT
                WHERE s.expires_at > NOW()
                AND ($1::TEXT IS NULL OR $1::TEXT = '' OR NOT EXISTS (
                    SELECT 1 FROM blocks 
                    WHERE (blocker_id::TEXT = $1::TEXT AND blocked_id::TEXT = u.id::TEXT)
                       OR (blocker_id::TEXT = u.id::TEXT AND blocked_id::TEXT = $1::TEXT)
                ))
                ORDER BY s.created_at DESC
            `, [currentUserId]);
            stories = storiesRes.rows.map(s => sanitizeUser(s, req));
        } catch (sErr) {
            console.error('[SOCIAL] Stories Fetch Error:', sErr.message);
        }

        // 2. Fetch latest posts - Filtered by blocks
        let posts = [];
        try {
            const postsRes = await db.query(`
                SELECT 
                    p.*, 
                    u.display_name as "userName", 
                    u.avatar_url as avatar, 
                    COALESCE(op.category, u.job) as "jobTitle", 
                    u.vip_level as level, 
                    u.age, 
                    u.gender,
                    (SELECT COUNT(*) FROM post_likes WHERE post_id = p.id) as "likes_count",
                    (SELECT COUNT(*) FROM post_comments WHERE post_id = p.id) as "comments_count",
                    COALESCE((
                        SELECT json_agg(comment_row ORDER BY comment_row.created_at ASC)
                        FROM (
                            SELECT c.id, c.content, c.created_at, u2.display_name as "userName", u2.avatar_url as "avatar"
                            FROM post_comments c
                            JOIN users u2 ON c.user_id::TEXT = u2.id::TEXT
                            WHERE c.post_id = p.id
                            ORDER BY c.created_at DESC
                            LIMIT 2
                        ) comment_row
                    ), '[]'::json) as "preview_comments",
                    CASE WHEN $1::TEXT IS NOT NULL AND $1::TEXT <> '' AND EXISTS(SELECT 1 FROM post_likes WHERE post_id::TEXT = p.id::TEXT AND user_id::TEXT = $1::TEXT) THEN true ELSE false END as "liked",
                    EXISTS(SELECT 1 FROM stories s WHERE s.operator_id::TEXT = u.id::TEXT AND s.expires_at > NOW()) as "hasStory"
                FROM posts p
                JOIN users u ON p.operator_id::TEXT = u.id::TEXT
                LEFT JOIN operators op ON u.id::TEXT = op.user_id::TEXT
                WHERE ($1::TEXT IS NULL OR $1::TEXT = '' OR NOT EXISTS (
                    SELECT 1 FROM blocks 
                    WHERE (blocker_id::TEXT = $1::TEXT AND blocked_id::TEXT = u.id::TEXT)
                       OR (blocker_id::TEXT = u.id::TEXT AND blocked_id::TEXT = $1::TEXT)
                ))
                ORDER BY p.created_at DESC
                LIMIT 50
            `, [currentUserId]);
            posts = postsRes.rows.map(p => sanitizeUser(p, req));
        } catch (pErr) {
            console.error('[SOCIAL] Posts Fetch Error:', pErr.message);
            posts = [{
                id: 'debug-error-' + Date.now(),
                image_url: 'https://via.placeholder.com/150/FF0000/FFFFFF?text=ERROR',
                content: `DEBUG ERROR: ${pErr.message}`,
                userName: 'SYSTEM ERROR',
                avatar: '',
                created_at: new Date()
            }];
        }

        res.json({ stories, posts });
    } catch (err) {
        console.error('[SOCIAL] Critical Explore Error:', err.message);
        res.status(500).json({
            error: 'Keşfet verileri alınamadı.',
            details: process.env.NODE_ENV === 'development' ? err.message : undefined
        });
    }
};

// TOGGLE POST LIKE
exports.toggleLike = async (req, res) => {
    const postId = req.params.id;
    const user_id = req.user?.id || req.body?.user_id;

    if (!user_id) return res.status(401).json({ error: 'User ID gerekli' });

    try {
        const check = await db.query('SELECT 1 FROM post_likes WHERE post_id = $1 AND user_id = $2', [postId, user_id]);

        if (check.rows.length > 0) {
            await db.query('DELETE FROM post_likes WHERE post_id = $1 AND user_id = $2', [postId, user_id]);
            res.json({ liked: false });
        } else {
            await db.query('INSERT INTO post_likes (post_id, user_id) VALUES ($1, $2)', [postId, user_id]);
            res.json({ liked: true });
        }
    } catch (err) {
        console.error('[SOCIAL] Like toggle error:', err.message);
        res.status(500).json({ error: 'Beğeni işlemi başarısız.' });
    }
};

// TOGGLE STORY LIKE
exports.toggleStoryLike = async (req, res) => {
    const storyId = req.params.id;
    const user_id = req.user?.id || req.body?.user_id;

    if (!user_id) return res.status(401).json({ error: 'User ID gerekli' });

    try {
        const check = await db.query('SELECT 1 FROM story_likes WHERE story_id = $1 AND user_id = $2', [storyId, user_id]);

        if (check.rows.length > 0) {
            await db.query('DELETE FROM story_likes WHERE story_id = $1 AND user_id = $2', [storyId, user_id]);
            res.json({ liked: false });
        } else {
            await db.query('INSERT INTO story_likes (story_id, user_id) VALUES ($1, $2)', [storyId, user_id]);
            res.json({ liked: true });
        }
    } catch (err) {
        console.error('[SOCIAL] Story Like toggle error:', err.message);
        res.status(500).json({ error: 'Beğeni işlemi başarısız.' });
    }
};

// GET POST COMMENTS
exports.getPostComments = async (req, res) => {
    const postId = req.params.id;
    if (!isValidEntityId(postId)) return res.json([]);
    const viewerId = getOptionalUserId(req);
    try {
        await ensureCommentInteractionsSchema();
        const result = await db.query(`
            SELECT c.*,
                   u.display_name as "userName",
                   u.avatar_url as avatar,
                   COALESCE((SELECT COUNT(*)::int FROM post_comment_likes l WHERE l.comment_id::TEXT = c.id::TEXT), 0) as likes_count,
                   CASE
                       WHEN $2::TEXT <> '' AND EXISTS(
                           SELECT 1 FROM post_comment_likes l WHERE l.comment_id::TEXT = c.id::TEXT AND l.user_id::TEXT = $2::TEXT
                       ) THEN true
                       ELSE false
                   END as liked
            FROM post_comments c
            JOIN users u ON c.user_id::TEXT = u.id::TEXT
            WHERE c.post_id::TEXT = $1::TEXT
            ORDER BY c.created_at ASC
        `, [String(postId), viewerId]);
        res.json(result.rows.map(r => sanitizeUser(r, req)));
    } catch (err) {
        console.error('[SOCIAL] Get comments error:', err.message);
        res.status(500).json({ error: 'Yorumlar yüklenemedi.' });
    }
};

// ADD POST COMMENT
exports.addPostComment = async (req, res) => {
    const postId = req.params.id;
    const actorId = req.user?.id || req.body.user_id;
    const { content, parent_id, reply_to_user_name } = req.body;

    if (!actorId || !isValidEntityId(postId) || !content || !String(content).trim()) {
        return res.status(400).json({ error: 'Eksik bilgi.' });
    }

    const cleanParentId = isValidEntityId(parent_id) ? String(parent_id).trim() : null;
    const cleanReplyName = reply_to_user_name ? String(reply_to_user_name).trim().slice(0, 80) : null;

    try {
        await ensureCommentInteractionsSchema();
        const result = await db.query(
            `INSERT INTO post_comments (post_id, user_id, content, parent_id, reply_to_user_name)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [postId, actorId, String(content).trim(), cleanParentId, cleanReplyName]
        );

        const userRes = await db.query(
            'SELECT display_name as "userName", avatar_url as avatar FROM users WHERE id::TEXT = $1::TEXT',
            [actorId]
        );
        const comment = {
            ...result.rows[0],
            ...(userRes.rows[0] || {}),
            likes_count: 0,
            liked: false,
        };

        res.json(sanitizeUser(comment, req));
    } catch (err) {
        console.error('[SOCIAL] Add comment error:', err.message);
        res.status(500).json({ error: 'Yorum eklenemedi.' });
    }
};

// TOGGLE COMMENT LIKE
exports.toggleCommentLike = async (req, res) => {
    const commentId = req.params.id;
    const actorId = (req.user?.id || req.body?.user_id || '').toString();

    if (!actorId || !isValidEntityId(commentId)) {
        return res.status(400).json({ error: 'Geçersiz yorum veya kullanıcı bilgisi.' });
    }

    try {
        await ensureCommentInteractionsSchema();
        const existing = await db.query(
            'SELECT 1 FROM post_comment_likes WHERE comment_id::TEXT = $1::TEXT AND user_id::TEXT = $2::TEXT',
            [commentId, actorId]
        );

        let liked = false;
        if (existing.rows.length > 0) {
            await db.query(
                'DELETE FROM post_comment_likes WHERE comment_id::TEXT = $1::TEXT AND user_id::TEXT = $2::TEXT',
                [commentId, actorId]
            );
            liked = false;
        } else {
            await db.query(
                'INSERT INTO post_comment_likes (comment_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [commentId, actorId]
            );
            liked = true;
        }

        const countRes = await db.query(
            'SELECT COUNT(*)::int as cnt FROM post_comment_likes WHERE comment_id::TEXT = $1::TEXT',
            [commentId]
        );
        res.json({
            liked,
            likes_count: countRes.rows[0]?.cnt || 0,
        });
    } catch (err) {
        console.error('[SOCIAL] Comment like error:', err.message);
        res.status(500).json({ error: 'Yorum beğenilemedi.' });
    }
};

// ADMIN: Create Post
exports.adminCreatePost = async (req, res) => {
    const { operator_id, image_url, content } = req.body;
    const logFile = path.join(__dirname, '../debug_social.log');

    const log = (msg) => {
        const timestamp = new Date().toISOString();
        const logMsg = `[${timestamp}] ${msg}\n`;
        console.log(logMsg.trim());
        try { fs.appendFileSync(logFile, logMsg); } catch (e) { /* ignore */ }
    };

    log(`[REQUEST] /api/admin/social/post - Body: ${JSON.stringify(req.body)}`);

    if (!operator_id || !image_url) {
        log('[ERROR] Missing fields operator_id or image_url');
        return res.status(400).json({ error: 'Operator ve görsel gerekli.' });
    }

    try {
        const result = await db.query(
            'INSERT INTO posts (operator_id, image_url, content) VALUES ($1, $2, $3) RETURNING *',
            [operator_id, image_url, content]
        );
        log(`[SUCCESS] Post Inserted ID: ${result.rows[0].id}`);
        try { req.app?.get('io')?.emit('new_social_post', { postId: result.rows[0].id }); } catch (e) {}
        res.json(result.rows[0]);
    } catch (err) {
        log(`[DB ERROR] ${err.message}`);
        res.status(500).json({
            error: 'Veritabanı hatası oluştu.',
            details: err.message
        });
    }
};

// ADMIN: Create Story
exports.adminCreateStory = async (req, res) => {
    const { operator_id, image_url } = req.body;
    if (!operator_id || !image_url) return res.status(400).json({ error: 'Operator ve görsel gerekli.' });
    try {
        const result = await db.query(
            "INSERT INTO stories (operator_id, image_url, expires_at) VALUES ($1, $2, NOW() + INTERVAL '24 hours') RETURNING *",
            [operator_id, image_url]
        );
        try { req.app?.get('io')?.emit('new_social_story', { storyId: result.rows[0].id }); } catch (e) {}
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

// USER: Create Post
exports.userCreatePost = async (req, res) => {
    const { image_url, content } = req.body;
    const userId = req.user.id;

    if (!image_url) return res.status(400).json({ error: 'Görsel gerekli.' });

    try {
        const result = await db.query(
            'INSERT INTO posts (operator_id, image_url, content) VALUES ($1, $2, $3) RETURNING *',
            [userId, image_url, content || '']
        );
        try { req.app?.get('io')?.emit('new_social_post', { postId: result.rows[0].id, userId }); } catch (e) {}
        res.json(result.rows[0]);
    } catch (err) {
        console.error('[SOCIAL] User Create Post Error:', err.message);
        res.status(500).json({ error: 'Paylaşım yapılamadı: ' + err.message });
    }
};

// USER: Create Story
exports.userCreateStory = async (req, res) => {
    const { image_url } = req.body;
    const userId = req.user.id;

    if (!image_url) return res.status(400).json({ error: 'Görsel gerekli.' });

    try {
        const result = await db.query(
            "INSERT INTO stories (operator_id, image_url, expires_at) VALUES ($1, $2, NOW() + INTERVAL '24 hours') RETURNING *",
            [userId, image_url]
        );
        try { req.app?.get('io')?.emit('new_social_story', { storyId: result.rows[0].id, userId }); } catch (e) {}
        res.json(result.rows[0]);
    } catch (err) {
        console.error('[SOCIAL] User Create Story Error:', err.message);
        res.status(500).json({ error: 'Hikaye paylaşılamadı: ' + err.message });
    }
};

// UPDATE Social Content (image and optional post caption)
exports.updateSocialContent = async (req, res) => {
    const { type, id } = req.params;
    const table = type === 'story' ? 'stories' : (type === 'post' ? 'posts' : null);
    if (!table) {
        return res.status(400).json({ error: 'Geçersiz içerik türü.' });
    }
    if (!isValidEntityId(id)) {
        return res.status(400).json({ error: 'Geçersiz içerik ID.' });
    }

    const { image_url, content } = req.body || {};
    const nextImageUrl = typeof image_url === 'string' ? image_url.trim() : undefined;
    if (nextImageUrl !== undefined && !nextImageUrl) {
        return res.status(400).json({ error: 'Görsel URL boş olamaz.' });
    }

    try {
        const existingRes = await db.query(`SELECT * FROM ${table} WHERE id::text = $1::text LIMIT 1`, [String(id)]);
        if (existingRes.rows.length === 0) {
            return res.status(404).json({ error: 'İçerik bulunamadı.' });
        }
        const existing = existingRes.rows[0];
        const finalImageUrl = nextImageUrl !== undefined ? nextImageUrl : existing.image_url;

        let updatedRow;
        if (table === 'posts') {
            const finalContent = content !== undefined ? String(content) : existing.content;
            const updRes = await db.query(
                'UPDATE posts SET image_url = $1, content = $2 WHERE id::text = $3::text RETURNING *',
                [finalImageUrl, finalContent, String(id)]
            );
            updatedRow = updRes.rows[0];
        } else {
            const updRes = await db.query(
                'UPDATE stories SET image_url = $1 WHERE id::text = $2::text RETURNING *',
                [finalImageUrl, String(id)]
            );
            updatedRow = updRes.rows[0];
        }

        if (existing.image_url && existing.image_url !== finalImageUrl) {
            deleteCloudinaryUrlIfUnused(db, existing.image_url).catch(() => {});
        }
        try {
            req.app?.get('io')?.emit(
                table === 'stories' ? 'new_social_story' : 'new_social_post',
                table === 'stories' ? { storyId: updatedRow.id } : { postId: updatedRow.id }
            );
        } catch (e) {}

        res.json({ success: true, item: updatedRow });
    } catch (err) {
        console.error('[SOCIAL] Update Content Error:', err.message);
        res.status(500).json({ error: 'İçerik güncellenemedi: ' + err.message });
    }
};

// DELETE Social Content
exports.deleteSocialContent = async (req, res) => {
    const { type, id } = req.params;
    const table = type === 'story' ? 'stories' : 'posts';

    try {
        const delRes = await db.query(`DELETE FROM ${table} WHERE id = $1 RETURNING image_url`, [id]);
        const deletedUrl = delRes.rows[0]?.image_url;
        if (deletedUrl) {
            deleteCloudinaryUrlIfUnused(db, deletedUrl).catch(() => {});
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};
