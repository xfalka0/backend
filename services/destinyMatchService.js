const db = require('../db');
const { sanitizeUser } = require('../utils/helpers');
const { isProfileOnline } = require('../utils/presenceManager');

const TR_TZ = 'Europe/Istanbul';

const RELATIONSHIP_LABELS = {
    sohbet: 'Sohbet',
    flort: 'Flört',
    ciddi: 'Ciddi İlişki',
    arkadaslik: 'Arkadaşlık',
    sesli: 'Sesli Odalar',
    eglence: 'Eğlence',
};

const INTEREST_ICEBREAKERS = {
    'müzik': 'Selam! İkimizin de müzik tutkusu varmış, şu sıralar en çok ne dinliyorsun? 🎵',
    'spor': 'Selam! Spor ortak noktamızmış, düzenli yaptığın bir branş var mı? ⚽',
    'seyahat': 'Selam! İkimiz de gezmeyi seviyormuşuz, son gittiğin en güzel yer neresiydi? ✈️',
    'sinema': 'Selam! Sinema ortak ilgi alanımızmış, son zamanlarda mutlaka izle dediğin bir film var mı? 🎬',
    'yemek': 'Selam! Yemek keyfi ortak noktamız çıktı, en iyi yaptığın ya da bayıldığın yemek hangisi? 🍽️',
    'dans': 'Selam! Dansa olan ilgin dikkatimi çekti, hangi tarz daha çok hoşuna gidiyor? 💃',
    'oyun': 'Selam! Oyun ortak noktamızmış, bu aralar en çok ne oynuyorsun? 🎮',
    'sanat': 'Selam! Sanata ilgin olması çok hoş, en çok hangi alan seni çekiyor? 🎨',
    'kitap': 'Selam! Kitap ortak noktamızmış, şu sıralar elinde hangi kitap var? 📚',
    'doğa': 'Selam! Doğayı seven biriyle eşleşmek güzel, hafta sonları kaçamak yapmayı sever misin? 🌿',
    'karaoke': 'Selam! Karaoke ortak noktamızmış, sahneye çıksan ilk söyleyeceğin şarkı hangisi olurdu? 🎤',
    'anime': 'Selam! Anime ortak ilgi alanımız çıktı, favori serin hangisi? ✨',
    'fitness': 'Selam! Fitness ortak noktamızmış, antrenman tempon nasıl gidiyor? 💪',
    'motor': 'Selam! Motor tutkusu ortak noktamızmış, sürüş rotaların nereler genelde? 🏍️',
    'gece sohbeti': 'Selam! Gece sohbeti seven biriyle eşleşmek harika, bu gece uykun kaçmış gibi mi? 🌙',
};

let destinySchemaPromise = null;

async function ensureDestinyMatchSchema() {
    if (!destinySchemaPromise) {
        destinySchemaPromise = (async () => {
            try {
                await db.query(`
                    CREATE TABLE IF NOT EXISTS destiny_match_logs (
                        id SERIAL PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        matched_user_id TEXT NOT NULL,
                        compatibility_score INTEGER NOT NULL DEFAULT 75,
                        common_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
                        match_date TEXT NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_destiny_match_logs_user_created
                    ON destiny_match_logs (user_id, created_at DESC)
                `);
                await db.query(`
                    CREATE INDEX IF NOT EXISTS idx_destiny_match_logs_user_date
                    ON destiny_match_logs (user_id, match_date)
                `);
            } catch (err) {
                destinySchemaPromise = null;
                throw err;
            }
        })();
    }
    return destinySchemaPromise;
}

function normalizeTr(value) {
    return String(value || '').trim().toLocaleLowerCase('tr-TR');
}

function formatTagDisplay(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const lower = normalizeTr(trimmed);
    return RELATIONSHIP_LABELS[lower] || trimmed;
}

function parseTagList(raw) {
    if (!raw) return [];
    let items = [];
    if (Array.isArray(raw)) {
        items = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) items = parsed;
            } catch (_) {
                items = trimmed.split(/[,;|]+/);
            }
        } else if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
            items = trimmed.slice(1, -1).split(',');
        } else {
            items = trimmed.split(/[,;|]+/);
        }
    }

    const seen = new Set();
    const out = [];
    for (const item of items) {
        const clean = String(item || '').replace(/^["']|["']$/g, '').trim();
        if (!clean) continue;
        const key = normalizeTr(clean);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
    }
    return out;
}

function parsePhotos(photosRaw) {
    if (!photosRaw) return [];
    if (Array.isArray(photosRaw)) return photosRaw.filter(Boolean);
    if (typeof photosRaw === 'string') {
        const trimmed = photosRaw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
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

function buildIcebreakers(me, candidate, { sharedInterests, sharedCity, sharedRelationships, isOnline }) {
    const firstName = String(candidate?.name || candidate?.display_name || '').trim().split(/\s+/)[0] || '';
    const suggestions = [];
    const seen = new Set();

    const pushUnique = (text) => {
        const clean = String(text || '').trim();
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        suggestions.push(clean);
    };

    for (const interest of sharedInterests) {
        const mapped = INTEREST_ICEBREAKERS[normalizeTr(interest)];
        if (mapped) {
            pushUnique(mapped);
        } else {
            pushUnique(`Selam! İkimizin de ${interest} ilgisi ortakmış, bu aralar neler yapıyorsun? ✨`);
        }
        if (suggestions.length >= 2) break;
    }

    if (sharedCity) {
        pushUnique(`Selam${firstName ? ` ${firstName}` : ''}! Ben de ${sharedCity}'dayım, en sevdiğin yer neresi? 📍`);
    }

    if (sharedRelationships.length > 0) {
        const rel = sharedRelationships[0];
        pushUnique(`Selam${firstName ? ` ${firstName}` : ''}! İkimiz de ${rel.toLocaleLowerCase('tr-TR')} için buradayız gibi görünüyor, tanışalım mı? 💫`);
    }

    if (isOnline) {
        pushUnique(`Şu an çevrimiçi olduğunu görünce selam vermeden geçemedim${firstName ? ` ${firstName}` : ''}, günün nasıl geçiyor? 😊`);
    }

    if (candidate?.job && String(candidate.job).trim()) {
        pushUnique(`Selam${firstName ? ` ${firstName}` : ''}! ${String(candidate.job).trim()} olarak günlerin nasıl geçiyor? ✨`);
    }

    pushUnique(`Selam${firstName ? ` ${firstName}` : ''}! Kader eşleşmesinde seni yakaladım, sohbete nereden başlayalım? 💖`);
    pushUnique(`Merhaba${firstName ? ` ${firstName}` : ''}! Bugün enerjin nasıl, biraz sohbet edelim mi? 🌸`);

    return suggestions.slice(0, 3);
}

function computeCompatibility(me, candidate) {
    const myInterests = parseTagList(me?.interests);
    const candInterests = parseTagList(candidate?.interests);
    const candCategory = candidate?.category ? String(candidate.category).trim() : '';

    const candInterestMap = new Map();
    for (const item of candInterests) {
        candInterestMap.set(normalizeTr(item), item);
    }
    if (candCategory && normalizeTr(candCategory) !== 'genel' && !candInterestMap.has(normalizeTr(candCategory))) {
        candInterestMap.set(normalizeTr(candCategory), candCategory);
    }

    const sharedInterests = [];
    for (const mine of myInterests) {
        const hit = candInterestMap.get(normalizeTr(mine));
        if (hit) {
            sharedInterests.push(mine);
        }
    }

    const myCity = String(me?.city || '').trim();
    const candCity = String(candidate?.city || '').trim();
    const sharedCity = (myCity && candCity && normalizeTr(myCity) === normalizeTr(candCity))
        ? candCity
        : null;

    const myRels = parseTagList(me?.relationship);
    const candRels = parseTagList(candidate?.relationship);
    const candRelKeys = new Set(candRels.map(normalizeTr));
    const sharedRelationships = [];
    for (const rel of myRels) {
        if (candRelKeys.has(normalizeTr(rel))) {
            sharedRelationships.push(formatTagDisplay(rel));
        }
    }

    const isOnline = Boolean(candidate?.is_online);
    const isBoosted = Boolean(candidate?.is_boosted);
    const hasAvatar = Boolean(candidate?.avatar_url && String(candidate.avatar_url).trim());

    let score = 58;
    score += Math.min(sharedInterests.length, 3) * 8;
    if (sharedCity) score += 10;
    if (sharedRelationships.length > 0) score += 8;
    if (isOnline) score += 12;
    if (isBoosted) score += 4;
    score += hasAvatar ? 4 : -15;

    const compatibilityScore = Math.max(64, Math.min(98, Math.round(score)));

    const commonTags = [];
    for (const interest of sharedInterests.slice(0, 3)) {
        commonTags.push({ type: 'interest', label: interest });
    }
    if (sharedCity) {
        commonTags.push({ type: 'city', label: sharedCity });
    }
    for (const rel of sharedRelationships.slice(0, 1)) {
        commonTags.push({ type: 'relationship', label: rel });
    }
    if (isOnline) {
        commonTags.push({ type: 'online', label: 'Şu an çevrimiçi' });
    }

    const primaryOverlapLabels = [
        ...sharedInterests,
        ...(sharedCity ? [sharedCity] : []),
        ...sharedRelationships,
    ];

    const summaryText = primaryOverlapLabels.length > 0
        ? `Ortak Noktalarınız (%${compatibilityScore} Uyum - ${primaryOverlapLabels.slice(0, 3).join(', ')})`
        : (isOnline
            ? `%${compatibilityScore} Uyum • Şu an çevrimiçi seninle eşleşmeye hazır`
            : `%${compatibilityScore} Uyum • Sana özel seçildi`);

    const icebreakers = buildIcebreakers(me, candidate, {
        sharedInterests,
        sharedCity,
        sharedRelationships,
        isOnline,
    });

    return {
        compatibilityScore,
        commonTags,
        sharedInterests,
        sharedCity,
        sharedRelationships,
        summaryText,
        icebreakers,
    };
}

function getTargetGender(rawGender) {
    const normalized = normalizeTr(rawGender);
    if (['kadin', 'kadın', 'female', 'woman'].includes(normalized)) return 'erkek';
    return 'kadin';
}

async function getTodayDateStr() {
    const res = await db.query(
        `SELECT TO_CHAR((NOW() AT TIME ZONE '${TR_TZ}')::date, 'YYYY-MM-DD') AS today_str`
    );
    return res.rows[0]?.today_str || new Date().toISOString().slice(0, 10);
}

async function getDestinyMatchStatus(userId) {
    await ensureDestinyMatchSchema();
    const userIdStr = String(userId);
    const [todayStr, userRes] = await Promise.all([
        getTodayDateStr(),
        db.query(
            'SELECT id, interests, relationship, city FROM users WHERE id::text = $1::text LIMIT 1',
            [userIdStr]
        ),
    ]);

    const userRow = userRes.rows[0];
    if (!userRow) {
        const err = new Error('Kullanıcı bulunamadı.');
        err.status = 404;
        throw err;
    }

    const countRes = await db.query(
        'SELECT COUNT(*)::int AS cnt FROM destiny_match_logs WHERE user_id = $1 AND match_date = $2',
        [userIdStr, todayStr]
    );

    const ownInterests = parseTagList(userRow.interests);
    const ownCity = String(userRow.city || '').trim() || null;
    const ownRelationships = parseTagList(userRow.relationship).map(formatTagDisplay);

    return {
        isFree: true,
        todayMatchCount: parseInt(countRes.rows[0]?.cnt || 0, 10),
        hasOwnInterests: ownInterests.length > 0,
        hasOwnCity: Boolean(ownCity),
        ownInterestsCount: ownInterests.length,
        ownCity,
        ownRelationships,
    };
}

async function drawDestinyMatchForUser(userId, options = {}, req = null) {
    await ensureDestinyMatchSchema();
    const userIdStr = String(userId);
    const sessionExcludeIds = Array.isArray(options.excludeIds)
        ? options.excludeIds.slice(0, 50).map(String)
        : [];

    const [todayStr, meRes, recentRes] = await Promise.all([
        getTodayDateStr(),
        db.query(
            'SELECT id, gender, interests, relationship, city, age, zodiac, role FROM users WHERE id::text = $1::text LIMIT 1',
            [userIdStr]
        ),
        db.query(
            `SELECT matched_user_id
             FROM destiny_match_logs
             WHERE user_id = $1
               AND created_at >= NOW() - INTERVAL '24 hours'
             ORDER BY created_at DESC
             LIMIT 60`,
            [userIdStr]
        ),
    ]);

    const me = meRes.rows[0];
    if (!me) {
        const err = new Error('Kullanıcı bulunamadı.');
        err.status = 404;
        throw err;
    }

    const targetGender = getTargetGender(me.gender);
    const [candidatesRes, todayCountRes] = await Promise.all([
        db.query(
        `SELECT
            u.id,
            COALESCE(u.display_name, u.username) AS name,
            u.avatar_url,
            u.gender,
            u.age,
            u.vip_level,
            u.job,
            u.relationship,
            u.zodiac,
            u.interests,
            u.role,
            u.boy,
            u.city,
            o.category,
            o.rating,
            o.is_online,
            COALESCE(o.bio, u.bio) AS bio,
            o.photos,
            CASE WHEN o.user_id IS NOT NULL THEN TRUE ELSE FALSE END AS is_operator,
            COALESCE(active_boosts.val, FALSE) AS is_boosted,
            nt.key AS nobility_key,
            nt.name AS nobility_name,
            nt.name_color AS nobility_name_color
         FROM users u
         LEFT JOIN operators o ON u.id = o.user_id
         LEFT JOIN user_nobility un ON u.id = un.user_id AND un.is_active = TRUE AND un.expires_at > NOW()
         LEFT JOIN nobility_titles nt ON un.title_id = nt.id
         LEFT JOIN LATERAL (
             SELECT TRUE AS val FROM boosts b WHERE b.user_id = u.id AND b.end_time > NOW() LIMIT 1
         ) active_boosts ON TRUE
         WHERE (
                LOWER(u.gender) = LOWER($1)
                OR (LOWER($1) = 'kadin' AND LOWER(u.gender) IN ('kadin', 'kadın', 'female'))
                OR (LOWER($1) = 'erkek' AND LOWER(u.gender) IN ('erkek', 'male'))
         )
           AND COALESCE(LOWER(u.gender), '') <> 'coin_bayisi'
           AND u.role NOT IN ('admin', 'super_admin', 'moderator', 'staff')
           AND (u.gender_confirmed_at IS NOT NULL OR u.role = 'operator')
           AND u.id::text <> $2::text
           AND u.account_status = 'active'
           AND NOT EXISTS (
               SELECT 1 FROM blocks b
               WHERE (b.blocker_id::text = $2::text AND b.blocked_id::text = u.id::text)
                  OR (b.blocked_id::text = $2::text AND b.blocker_id::text = u.id::text)
           )
         ORDER BY
           o.is_online DESC NULLS LAST,
           COALESCE(active_boosts.val, FALSE) DESC,
           u.vip_level DESC NULLS LAST,
           (u.avatar_url IS NOT NULL AND u.avatar_url <> '') DESC,
           u.created_at DESC
         LIMIT 120`,
        [targetGender, userIdStr]
    ),
        db.query(
            'SELECT COUNT(*)::int AS cnt FROM destiny_match_logs WHERE user_id = $1 AND match_date = $2',
            [userIdStr, todayStr]
        ),
    ]);

    const rawCandidates = (candidatesRes.rows || []).map(row => {
        const photos = parsePhotos(row.photos);
        return {
            ...row,
            is_online: isProfileOnline(row),
            photos,
            avatar_url: row.avatar_url || (photos.length > 0 ? photos[0] : null),
        };
    });

    if (rawCandidates.length === 0) {
        const err = new Error('Şu an uygun bir eşleşme adayı bulunamadı.');
        err.status = 404;
        throw err;
    }

    const recentIds = recentRes.rows.map(r => String(r.matched_user_id));
    const fullExcludeSet = new Set([...recentIds, ...sessionExcludeIds]);
    const lastSeenId = sessionExcludeIds[sessionExcludeIds.length - 1] || recentIds[0] || null;

    let pool = rawCandidates.filter(c => !fullExcludeSet.has(String(c.id)));
    let poolRotated = false;
    if (pool.length === 0) {
        poolRotated = true;
        const sessionOnlySet = new Set(sessionExcludeIds);
        pool = rawCandidates.filter(c => !sessionOnlySet.has(String(c.id)));
    }
    if (pool.length === 0) {
        pool = rawCandidates.filter(c => String(c.id) !== String(lastSeenId));
        if (pool.length === 0) pool = rawCandidates;
    }

    const scored = pool.map(candidate => {
        const analysis = computeCompatibility(me, candidate);
        const rankScore = analysis.compatibilityScore + (candidate.is_online ? 3 : 0);
        return { candidate, analysis, rankScore };
    });

    scored.sort((a, b) => b.rankScore - a.rankScore);

    const bestScore = scored[0].rankScore;
    const topBand = scored.filter(item => item.rankScore >= bestScore - 6).slice(0, 5);
    const pickedPool = topBand.length > 0 ? topBand : scored.slice(0, 3);
    const chosen = pickedPool[Math.floor(Math.random() * pickedPool.length)];

    const sanitizedMatch = sanitizeUser(chosen.candidate, req);
    const prevCount = parseInt(todayCountRes.rows[0]?.cnt || 0, 10);

    await db.query(
        `INSERT INTO destiny_match_logs (user_id, matched_user_id, compatibility_score, common_tags, match_date)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [
            userIdStr,
            String(chosen.candidate.id),
            chosen.analysis.compatibilityScore,
            JSON.stringify(chosen.analysis.commonTags),
            todayStr,
        ]
    );

    const ownInterests = parseTagList(me.interests);
    const hasOwnProfileDetails = ownInterests.length > 0 || Boolean(String(me.city || '').trim());

    return {
        success: true,
        isFree: true,
        match: sanitizedMatch,
        compatibilityScore: chosen.analysis.compatibilityScore,
        commonTags: chosen.analysis.commonTags,
        summaryText: chosen.analysis.summaryText,
        icebreakers: chosen.analysis.icebreakers,
        todayMatchCount: prevCount + 1,
        poolRotated,
        missingOwnProfileHint: !hasOwnProfileDetails,
    };
}

module.exports = {
    parseTagList,
    computeCompatibility,
    buildIcebreakers,
    getDestinyMatchStatus,
    drawDestinyMatchForUser,
};
