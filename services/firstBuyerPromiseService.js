const db = require('../db');
const { sendPushNotification, PUSH_TOKEN_VALID_SQL, isUninstalledPushResult } = require('../utils/notificationUtils');
const { ensureMessageAttributionColumns } = require('../utils/paymentAttribution');
const { getOnlineSocketUserIds } = require('../utils/presenceManager');
const { onChatMessagePersisted } = require('./chatEngagementHooks');
const { isFemaleGender, NON_FEMALE_USER_SQL } = require('../utils/helpers');

const TR_TZ = 'Europe/Istanbul';

const DEFAULT_TEMPLATES = {
    wave1: {
        city: [
            "{sehirde} yaşıyosan yarın evim boş akşam 7 gibi gelebileceksen yaz bana",
            "{sehir} tarafındaysan yarın akşam tek başımayım saat 7 gibi müsait olursan yazsana",
            "profilinde {sehir} gördüm ben de burdayım yarın akşam ev boş gelebilirsen haber ver",
            "{sehirde} oturuyosan yarın akşam 7den sonra evde kimse yok gelebileceksen yaz bana"
        ],
        generic: [
            "yakınlardaysan yarın evim boş akşam 7 gibi gelebileceksen yaz bana",
            "neredesin bilmiyorum ama yarın akşam tek başımayım saat 7 gibi müsait olursan yazsana",
            "yarın akşam evde kimse yok kafa dengi birini arıyodum gelebilirsen yaz bana"
        ]
    },
    wave2: {
        city: [
            "{sehirde} misin sen de burdan çok bakamıyorum numaramı vereyim wpden konuşalım mı",
            "az önce profilin çıktı karşıma {sehirde} olmana sevindim sesli ya da görüntülü konuşalım mı",
            "{sehir} civarındaysan akşam çıkmadan bi görüntülü arayayım mı seni müsait misin"
        ],
        generic: [
            "burdan çok bakamıyorum profilin dikkatimi çekti numaramı atayım wpden yazsana bana",
            "az önce profilini gördüm hoşuma gitti müsaitsen biraz görüntülü ya da sesli konuşalım mı",
            "şimdi duştan çıktım canım sıkılıyo biraz sohbet edelim mi burdaysan yaz bana"
        ]
    },
    wave3: {
        city: [
            "dün profiline baktım {sehirde} yaşadığını görünce yazmak istedim bugün buluşmaya ne dersin",
            "{sehir} içinde misin hala yarın boşum vaktin varsa bi kahve içelim mi yaz bana",
            "merak ettim seni {sehirde} yaşıyosan biraz konuşup tanışalım mı buralardaysan yaz"
        ],
        generic: [
            "dün profilin dikkatimi çekmişti hala aklımdasın buralardaysan bi merhaba yazsana",
            "selam çok nadir giriyorum buraya ama profilin hoşuma gitti konuşalım mı biraz",
            "bugün evdeyim canım çok sıkıldı kafa dengi birini arıyorum müsaitsen yaz bana"
        ]
    }
};

// Completed real-money coin/starter-pack purchase predicate (excludes VIP subscriptions)
const COIN_PURCHASE_SQL = `
    COALESCE(NULLIF(LOWER(BTRIM(p.status)), ''), 'completed') IN ('completed', 'success', 'paid')
    AND (COALESCE(p.coin_amount, 0) > 0 OR p.package_id IS NOT NULL)
`;

const inFlightUsers = new Set();
const pendingWave1Timers = new Map();
let schemaPromise = null;
let sweeperStarted = false;

async function ensureFirstBuyerPromiseSchema() {
    if (!schemaPromise) {
        schemaPromise = (async () => {
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS promise_hook_stage INTEGER NOT NULL DEFAULT 0');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS promise_hook_due_at TIMESTAMPTZ');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS promise_hook_disabled BOOLEAN NOT NULL DEFAULT FALSE');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS promise_hook_activated_at TIMESTAMPTZ');

            await db.query(`
                CREATE TABLE IF NOT EXISTS admin_first_buyer_promise_settings (
                    id INTEGER PRIMARY KEY DEFAULT 1,
                    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    low_balance_threshold INTEGER NOT NULL DEFAULT 10,
                    wave1_min_seconds INTEGER NOT NULL DEFAULT 30,
                    wave1_max_seconds INTEGER NOT NULL DEFAULT 60,
                    wave2_min_minutes INTEGER NOT NULL DEFAULT 180,
                    wave2_max_minutes INTEGER NOT NULL DEFAULT 240,
                    wave3_delay_minutes INTEGER NOT NULL DEFAULT 1440,
                    quiet_start_hour INTEGER NOT NULL DEFAULT 1,
                    quiet_end_hour INTEGER NOT NULL DEFAULT 9,
                    lookback_days INTEGER NOT NULL DEFAULT 7,
                    templates JSONB NOT NULL DEFAULT '${JSON.stringify(DEFAULT_TEMPLATES).replace(/'/g, "''")}'::jsonb,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    CONSTRAINT uq_admin_first_buyer_promise_settings_singleton CHECK (id = 1)
                )
            `);

            await db.query(`
                INSERT INTO admin_first_buyer_promise_settings (id)
                VALUES (1)
                ON CONFLICT (id) DO NOTHING
            `);

            const typeRes = await db.query(`
                SELECT
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'users'::regclass AND attname = 'id' AND NOT attisdropped) AS uid_type,
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'chats'::regclass AND attname = 'id' AND NOT attisdropped) AS cid_type,
                    (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'messages'::regclass AND attname = 'id' AND NOT attisdropped) AS mid_type
            `);

            const uidType = typeRes.rows[0]?.uid_type || 'UUID';
            const cidType = typeRes.rows[0]?.cid_type || 'UUID';
            const midType = typeRes.rows[0]?.mid_type || 'UUID';

            await db.query(`
                CREATE TABLE IF NOT EXISTS first_buyer_promise_deliveries (
                    id BIGSERIAL PRIMARY KEY,
                    user_id ${uidType} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    operator_id ${uidType} REFERENCES users(id) ON DELETE SET NULL,
                    chat_id ${cidType} REFERENCES chats(id) ON DELETE SET NULL,
                    message_id ${midType} REFERENCES messages(id) ON DELETE SET NULL,
                    wave SMALLINT NOT NULL,
                    trigger_type VARCHAR(32) NOT NULL DEFAULT 'auto',
                    template_key TEXT,
                    city_used VARCHAR(120),
                    message_text TEXT NOT NULL,
                    converted_to_purchase BOOLEAN NOT NULL DEFAULT FALSE,
                    converted_payment_id TEXT,
                    converted_amount NUMERIC(12, 2),
                    converted_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            `);

            await db.query('CREATE INDEX IF NOT EXISTS idx_fbp_deliveries_user_wave ON first_buyer_promise_deliveries(user_id, wave)');
            await db.query('CREATE INDEX IF NOT EXISTS idx_fbp_deliveries_user_date ON first_buyer_promise_deliveries(user_id, created_at DESC)');
            await db.query('CREATE INDEX IF NOT EXISTS idx_users_promise_due ON users(promise_hook_due_at) WHERE promise_hook_due_at IS NOT NULL AND promise_hook_disabled = FALSE');
        })().catch((err) => {
            schemaPromise = null;
            throw err;
        });
    }
    return schemaPromise;
}

function getIstanbulClock(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: TR_TZ,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(date);

    const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const minuteRaw = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    const hour = hourRaw === 24 ? 0 : hourRaw;
    return { hour, minute: minuteRaw, minutesOfDay: hour * 60 + minuteRaw };
}

function isHourInQuietWindow(hour, quietStartHour, quietEndHour) {
    const start = Number(quietStartHour ?? 1);
    const end = Number(quietEndHour ?? 9);
    if (start === end) return false;
    if (start < end) return hour >= start && hour < end;
    return hour >= start || hour < end;
}

/**
 * If a follow-up wave lands inside quiet hours (default 01:00–09:00 TR), defer it to quietEndHour TR + small jitter.
 */
function applyQuietHoursTR(targetDate, quietStartHour = 1, quietEndHour = 9) {
    const d = new Date(targetDate.getTime());
    const clock = getIstanbulClock(d);
    if (!isHourInQuietWindow(clock.hour, quietStartHour, quietEndHour)) {
        return d;
    }

    const endHour = Number(quietEndHour ?? 9);
    let hoursUntilEnd = endHour - clock.hour;
    if (hoursUntilEnd <= 0) hoursUntilEnd += 24;
    const jitterMin = 5 + Math.floor(Math.random() * 16);
    const addMinutes = hoursUntilEnd * 60 - clock.minute + jitterMin;
    return new Date(d.getTime() + addMinutes * 60 * 1000);
}

function sanitizePromiseText(text, preservePlaceholders = false) {
    if (!text) return '';
    const lower = String(text).toLocaleLowerCase('tr-TR');
    const noApostrophes = lower.replace(/['’‘"“”`]/g, '');
    const stripped = preservePlaceholders
        ? noApostrophes.replace(/[^\p{L}\p{N}\s{}]/gu, ' ')
        : noApostrophes.replace(/[^\p{L}\p{N}\s]/gu, ' ');
    return stripped.replace(/\s+/g, ' ').trim();
}

function normalizeCityName(rawCity) {
    if (!rawCity || typeof rawCity !== 'string') return '';
    const cleaned = sanitizePromiseText(rawCity);
    if (cleaned.length < 2) return '';
    if (['belirtilmemiş', 'belirtilmemis', 'yok', 'unknown', 'null', 'none', 'türkiye', 'turkiye'].includes(cleaned)) {
        return '';
    }
    return cleaned;
}

function buildTurkishCityLocative(cityName) {
    const lower = String(cityName || '').toLocaleLowerCase('tr-TR');
    const cleanAlpha = lower.replace(/[^a-zçğıöşü]/g, '');
    const lastChar = cleanAlpha.slice(-1);
    const vowels = cleanAlpha.match(/[aeıioöuü]/g) || [];
    const lastVowel = vowels[vowels.length - 1] || 'a';
    const hardConsonant = 'fstkçşhp'.includes(lastChar);
    const consonant = hardConsonant ? 't' : 'd';
    const vowel = 'aıou'.includes(lastVowel) ? 'a' : 'e';
    return `${lower}${consonant}${vowel}`;
}

function renderPromiseMessage(template, rawCity) {
    const city = normalizeCityName(rawCity);
    const rawText = String(template || '');
    const replaced = city
        ? rawText
            .replace(/\{sehirde\}/gi, buildTurkishCityLocative(city))
            .replace(/\{sehir\}/gi, city)
        : rawText
            .replace(/\{sehirde\}/gi, 'yakınlarda')
            .replace(/\{sehir\}/gi, 'buralarda');
    return sanitizePromiseText(replaced, false);
}

function normalizeTemplatesPayload(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    for (const waveKey of ['wave1', 'wave2', 'wave3']) {
        const defaults = DEFAULT_TEMPLATES[waveKey];
        const incoming = src[waveKey] && typeof src[waveKey] === 'object' ? src[waveKey] : {};
        const cleanList = (arr, fallback) => {
            if (!Array.isArray(arr)) return fallback.map((s) => sanitizePromiseText(s, true));
            const filtered = arr.map((s) => sanitizePromiseText(s, true)).filter(Boolean);
            return filtered.length > 0 ? filtered : fallback.map((s) => sanitizePromiseText(s, true));
        };
        out[waveKey] = {
            city: cleanList(incoming.city, defaults.city),
            generic: cleanList(incoming.generic, defaults.generic),
        };
    }
    return out;
}

async function getPromiseSettings() {
    await ensureFirstBuyerPromiseSchema();
    const res = await db.query('SELECT * FROM admin_first_buyer_promise_settings WHERE id = 1');
    const row = res.rows[0] || {};
    return {
        id: 1,
        is_enabled: row.is_enabled !== false,
        low_balance_threshold: Number(row.low_balance_threshold ?? 10),
        wave1_min_seconds: Number(row.wave1_min_seconds ?? 30),
        wave1_max_seconds: Number(row.wave1_max_seconds ?? 60),
        wave2_min_minutes: Number(row.wave2_min_minutes ?? 180),
        wave2_max_minutes: Number(row.wave2_max_minutes ?? 240),
        wave3_delay_minutes: Number(row.wave3_delay_minutes ?? 1440),
        quiet_start_hour: Number(row.quiet_start_hour ?? 1),
        quiet_end_hour: Number(row.quiet_end_hour ?? 9),
        lookback_days: Number(row.lookback_days ?? 7),
        templates: normalizeTemplatesPayload(row.templates),
        updated_at: row.updated_at || null,
    };
}

function resolveTargetOperatorGender(userGenderRaw) {
    const g = String(userGenderRaw || 'erkek').toLocaleLowerCase('tr-TR');
    return (g === 'kadin' || g === 'kadın' || g === 'female') ? 'erkek' : 'kadin';
}

async function selectUnusedOperatorForPromise(userId, userGenderRaw, userCityRaw) {
    const targetGender = resolveTargetOperatorGender(userGenderRaw);
    const cleanCity = normalizeCityName(userCityRaw).toLocaleLowerCase('tr-TR');

    // Priority 1: Active opposite-gender operator user has NEVER chatted with and never got a promise from (prefer same city)
    const freshOpRes = await db.query(`
        SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) AS display_name, u.avatar_url, u.city
        FROM users u
        JOIN operators o ON u.id = o.user_id
        WHERE u.account_status = 'active'
          AND u.role = 'operator'
          AND LOWER(COALESCE(u.gender, '')) = $2
          AND COALESCE(u.gender, '') != 'coin_bayisi'
          AND NOT EXISTS (
              SELECT 1 FROM chats c
              WHERE c.user_id = $1 AND c.operator_id = u.id
          )
          AND NOT EXISTS (
              SELECT 1 FROM first_buyer_promise_deliveries d
              WHERE d.user_id = $1 AND d.operator_id = u.id
          )
        ORDER BY (CASE WHEN $3 <> '' AND LOWER(COALESCE(u.city, '')) = $3 THEN 0 ELSE 1 END), RANDOM()
        LIMIT 1
    `, [userId, targetGender, cleanCity]);

    if (freshOpRes.rows.length > 0) {
        return freshOpRes.rows[0];
    }

    // Fallback: any active opposite-gender operator not already used in promise deliveries & not the most recent chat operator
    const fallbackRes = await db.query(`
        SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) AS display_name, u.avatar_url, u.city
        FROM users u
        JOIN operators o ON u.id = o.user_id
        WHERE u.account_status = 'active'
          AND u.role = 'operator'
          AND LOWER(COALESCE(u.gender, '')) = $2
          AND COALESCE(u.gender, '') != 'coin_bayisi'
          AND NOT EXISTS (
              SELECT 1 FROM first_buyer_promise_deliveries d
              WHERE d.user_id = $1 AND d.operator_id = u.id
          )
          AND u.id IS DISTINCT FROM (
              SELECT c.operator_id FROM chats c WHERE c.user_id = $1 ORDER BY c.last_message_at DESC NULLS LAST LIMIT 1
          )
        ORDER BY (CASE WHEN $3 <> '' AND LOWER(COALESCE(u.city, '')) = $3 THEN 0 ELSE 1 END), RANDOM()
        LIMIT 1
    `, [userId, targetGender, cleanCity]);

    return fallbackRes.rows[0] || null;
}

async function pickDistinctWaveTemplate(userId, wave, rawCity, settings) {
    const waveKey = `wave${wave}`;
    const wavePool = settings.templates[waveKey] || DEFAULT_TEMPLATES[waveKey] || DEFAULT_TEMPLATES.wave1;
    const city = normalizeCityName(rawCity);
    const pool = city && wavePool.city.length > 0 ? wavePool.city : wavePool.generic;

    const usedRes = await db.query(
        'SELECT template_key, message_text FROM first_buyer_promise_deliveries WHERE user_id = $1',
        [userId]
    );
    const usedKeys = new Set(usedRes.rows.map((r) => r.template_key).filter(Boolean));
    const usedTexts = new Set(usedRes.rows.map((r) => String(r.message_text || '').trim().toLowerCase()));

    const candidates = pool
        .map((tpl) => ({ tpl, rendered: renderPromiseMessage(tpl, rawCity) }))
        .filter((item) => !usedKeys.has(item.tpl) && !usedTexts.has(item.rendered.toLowerCase()));

    const finalPool = candidates.length > 0
        ? candidates
        : pool.map((tpl) => ({ tpl, rendered: renderPromiseMessage(tpl, rawCity) }));

    const chosen = finalPool[Math.floor(Math.random() * finalPool.length)];
    return { templateKey: chosen.tpl, cityUsed: city || null, messageText: chosen.rendered };
}

function computeNextWaveDueAt(completedWave, settings) {
    const now = Date.now();
    if (completedWave === 1) {
        const minM = Math.max(10, Number(settings.wave2_min_minutes || 180));
        const maxM = Math.max(minM, Number(settings.wave2_max_minutes || 240));
        const delayMin = minM + Math.floor(Math.random() * (maxM - minM + 1));
        return applyQuietHoursTR(new Date(now + delayMin * 60 * 1000), settings.quiet_start_hour, settings.quiet_end_hour);
    }
    if (completedWave === 2) {
        const delayMin = Math.max(60, Number(settings.wave3_delay_minutes || 1440));
        return applyQuietHoursTR(new Date(now + delayMin * 60 * 1000), settings.quiet_start_hour, settings.quiet_end_hour);
    }
    return null;
}

/**
 * Checks whether user has exactly 1 completed coin/starter-pack purchase (never VIP, never 2+)
 * within lookback_days (or already inside the active promise cycle) and low balance.
 */
async function getUserPromiseEligibility(userId, settings, { bypassTiming = false, forceWave = null } = {}) {
    const lookbackDays = Math.max(1, Number(settings.lookback_days || 7));
    const threshold = Math.max(1, Number(settings.low_balance_threshold || 10));

    const res = await db.query(`
        SELECT
            u.id, u.username, u.display_name, u.gender, u.city, u.balance, u.push_token,
            u.role, u.account_status, u.promise_hook_stage, u.promise_hook_due_at,
            u.promise_hook_disabled, u.promise_hook_activated_at,
            COALESCE(pa.coin_purchases, 0)::int AS coin_purchases,
            pa.last_coin_purchase_at
        FROM users u
        LEFT JOIN LATERAL (
            SELECT COUNT(*)::int AS coin_purchases, MAX(p.created_at) AS last_coin_purchase_at
            FROM payments p
            WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
        ) pa ON TRUE
        WHERE u.id = $1
        LIMIT 1
    `, [userId]);

    if (res.rows.length === 0) return { eligible: false, reason: 'user_not_found' };
    const u = res.rows[0];

    if (bypassTiming) {
        return { eligible: true, user: u, targetWave: forceWave || Math.min(3, Math.max(1, Number(u.promise_hook_stage || 0) + 1)) };
    }

    if (!['user', 'customer'].includes(String(u.role || '').toLowerCase()) || u.account_status !== 'active') {
        return { eligible: false, reason: 'inactive_or_non_customer' };
    }
    if (isFemaleGender(u.gender)) {
        return { eligible: false, reason: 'female_excluded' };
    }
    if (u.promise_hook_disabled) {
        return { eligible: false, reason: 'permanently_disabled' };
    }
    if (u.coin_purchases !== 1) {
        return { eligible: false, reason: u.coin_purchases >= 2 ? 'repeat_buyer' : 'no_coin_purchase' };
    }
    const bal = parseFloat(u.balance || 0);
    if (bal >= threshold) {
        return { eligible: false, reason: 'balance_not_depleted' };
    }

    const stage = Number(u.promise_hook_stage || 0);
    if (stage >= 3) {
        return { eligible: false, reason: 'all_waves_completed' };
    }

    if (stage === 0) {
        const lastBuyMs = u.last_coin_purchase_at ? new Date(u.last_coin_purchase_at).getTime() : 0;
        if (!lastBuyMs || Date.now() - lastBuyMs > lookbackDays * 24 * 60 * 60 * 1000) {
            return { eligible: false, reason: 'outside_lookback_window' };
        }
    }

    return { eligible: true, user: u, targetWave: stage + 1 };
}

/**
 * Schedules Wave 1 (30–60s) immediately when an eligible first-time coin buyer runs out of coins.
 */
async function onUserBalanceDepleted({ io = null, userId }) {
    if (!userId) return { scheduled: false, reason: 'missing_user_id' };
    const userIdStr = String(userId);

    // Also notify the Coin-Depleted Locked Photo automation (independent of promise enable state)
    try {
        const { onUserCoinDepleted } = require('./coinDepletedPhotoService');
        onUserCoinDepleted({ io, userId }).catch(() => {});
    } catch (_) {}

    try {
        const settings = await getPromiseSettings();
        if (!settings.is_enabled) return { scheduled: false, reason: 'disabled' };

        const check = await getUserPromiseEligibility(userId, settings);
        if (!check.eligible) {
            return { scheduled: false, reason: check.reason };
        }

        // Only schedule immediate Wave 1 when stage === 0 and not already scheduled
        if (check.targetWave !== 1) {
            return { scheduled: false, reason: 'already_in_later_stage' };
        }
        if (check.user.promise_hook_due_at || pendingWave1Timers.has(userIdStr)) {
            return { scheduled: false, reason: 'already_scheduled' };
        }

        const minSec = Math.max(5, Number(settings.wave1_min_seconds || 30));
        const maxSec = Math.max(minSec, Number(settings.wave1_max_seconds || 60));
        const delayMs = (minSec + Math.floor(Math.random() * (maxSec - minSec + 1))) * 1000;
        const dueAt = new Date(Date.now() + delayMs);

        await db.query(`
            UPDATE users
            SET promise_hook_due_at = COALESCE(promise_hook_due_at, $2),
                promise_hook_activated_at = COALESCE(promise_hook_activated_at, NOW())
            WHERE id = $1
              AND COALESCE(promise_hook_stage, 0) = 0
              AND COALESCE(promise_hook_disabled, FALSE) = FALSE
        `, [userId, dueAt]);

        const timer = setTimeout(() => {
            pendingWave1Timers.delete(userIdStr);
            deliverPromiseWave({ io, userId, targetWave: 1, triggerType: 'auto' }).catch(() => {});
        }, delayMs);
        timer.unref?.();
        pendingWave1Timers.set(userIdStr, timer);

        return { scheduled: true, delayMs, dueAt };
    } catch (err) {
        console.error('[FIRST_BUYER_PROMISE] onUserBalanceDepleted error:', err.message);
        return { scheduled: false, reason: 'error' };
    }
}

async function deliverPromiseWave({ io = null, userId, targetWave = null, triggerType = 'auto', bypassChecks = false }) {
    if (!userId) return { sent: false, reason: 'missing_user_id' };
    const userIdStr = String(userId);
    if (inFlightUsers.has(userIdStr)) return { sent: false, reason: 'in_flight' };
    inFlightUsers.add(userIdStr);

    try {
        const settings = await getPromiseSettings();
        if (!bypassChecks && !settings.is_enabled) {
            return { sent: false, reason: 'disabled' };
        }

        const check = await getUserPromiseEligibility(userId, settings, {
            bypassTiming: bypassChecks,
            forceWave: targetWave,
        });
        if (!check.eligible) {
            if (['repeat_buyer', 'permanently_disabled'].includes(check.reason)) {
                await db.query('UPDATE users SET promise_hook_disabled = TRUE, promise_hook_due_at = NULL WHERE id = $1', [userId]);
            } else if (check.reason === 'balance_not_depleted' && check.user?.promise_hook_due_at) {
                await db.query('UPDATE users SET promise_hook_due_at = NULL WHERE id = $1', [userId]);
            }
            return { sent: false, reason: check.reason };
        }

        const wave = targetWave || check.targetWave;
        const userRow = check.user;

        const operator = await selectUnusedOperatorForPromise(userId, userRow.gender, userRow.city);
        if (!operator) {
            return { sent: false, reason: 'no_eligible_operator' };
        }

        const { templateKey, cityUsed, messageText } = await pickDistinctWaveTemplate(userId, wave, userRow.city, settings);

        const isOnline = getOnlineSocketUserIds().includes(userIdStr);
        if (!bypassChecks && !isOnline && (!userRow.push_token || !String(userRow.push_token).trim())) {
            return { sent: false, reason: 'invalid_or_missing_token' };
        }

        // Ensure chat between user and this new operator exists
        let chatId;
        let createdNewChat = false;
        const existingChat = await db.query(
            'SELECT id FROM chats WHERE (user_id = $1 AND operator_id = $2) OR (user_id = $2 AND operator_id = $1) LIMIT 1',
            [userId, operator.id]
        );
        if (existingChat.rows.length > 0) {
            chatId = existingChat.rows[0].id;
        } else {
            const createdChat = await db.query(
                'INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING id',
                [userId, operator.id]
            );
            chatId = createdChat.rows[0].id;
            createdNewChat = true;
        }

        const opIdStr = String(operator.id);
        const chatIdStr = String(chatId);
        const opDisplayName = operator.display_name || operator.username || 'Fiora';

        let offlinePushSentEarly = false;
        if (!bypassChecks && !isOnline) {
            const earlyPushRes = await sendPushNotification(userId, {
                title: opDisplayName,
                body: messageText,
                data: {
                    chatId: chatIdStr,
                    senderId: opIdStr,
                    senderName: opDisplayName,
                    senderAvatar: operator.avatar_url,
                    type: 'message',
                },
            }).catch(() => ({ sent: false }));

            if (isUninstalledPushResult(earlyPushRes)) {
                if (createdNewChat) {
                    await db.query('DELETE FROM chats WHERE id = $1', [chatId]).catch(() => {});
                }
                return { sent: false, reason: 'app_uninstalled' };
            }
            offlinePushSentEarly = true;
        }

        if (!bypassChecks) {
            const nextDueAt = computeNextWaveDueAt(wave, settings);
            const claimRes = await db.query(`
                UPDATE users
                SET promise_hook_stage = $2,
                    promise_hook_due_at = $3,
                    promise_hook_activated_at = COALESCE(promise_hook_activated_at, NOW())
                WHERE id = $1
                  AND COALESCE(promise_hook_stage, 0) = $4
                  AND COALESCE(promise_hook_disabled, FALSE) = FALSE
                RETURNING id
            `, [userId, wave, nextDueAt, wave - 1]);

            if (claimRes.rows.length === 0) {
                if (createdNewChat) {
                    await db.query('DELETE FROM chats WHERE id = $1', [chatId]).catch(() => {});
                }
                return { sent: false, reason: 'already_claimed_or_disabled' };
            }
        }

        if (io) {
            io.to(chatIdStr).emit('display_typing', { userId: opIdStr, chatId: chatIdStr });
            await new Promise((r) => setTimeout(r, 2000));
            io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
        }

        await ensureMessageAttributionColumns();
        const msgRes = await db.query(
            'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
            [chatId, operator.id, messageText, 'text', 'first_buyer_promise']
        );
        const savedMsg = msgRes.rows[0];

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [messageText, chatId]
        );

        await db.query(`
            INSERT INTO first_buyer_promise_deliveries
                (user_id, operator_id, chat_id, message_id, wave, trigger_type, template_key, city_used, message_text)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [userId, operator.id, chatId, savedMsg.id, wave, triggerType, templateKey, cityUsed, messageText]);

        const msgToEmit = {
            ...savedMsg,
            chat_id: chatIdStr,
            type: 'text',
            sender_id: opIdStr,
            sender_name: opDisplayName,
            sender_username: operator.username,
            sender_avatar: operator.avatar_url,
            created_at: savedMsg.created_at || new Date().toISOString(),
        };

        if (io) {
            io.to(chatIdStr).emit('receive_message', msgToEmit);
            io.to(userIdStr).emit('new_message', msgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: messageText,
                last_message_at: new Date(),
            });
            io.emit('admin_notification', msgToEmit);
        }
        onChatMessagePersisted({ chatId, senderId: operator.id, contentType: 'text', io }).catch(() => {});

        const isOnlineNow = getOnlineSocketUserIds().includes(userIdStr);
        if (!offlinePushSentEarly && (!isOnlineNow || triggerType === 'manual_test')) {
            await sendPushNotification(userId, {
                title: opDisplayName,
                body: messageText,
                data: {
                    chatId: chatIdStr,
                    senderId: opIdStr,
                    senderName: opDisplayName,
                    senderAvatar: operator.avatar_url,
                    type: 'message',
                },
            }).catch(() => {});
        }

        console.log(`[FIRST_BUYER_PROMISE] Dalga ${wave} (${triggerType}) [${opDisplayName} -> ${userRow.username}${cityUsed ? ` (${cityUsed})` : ''}]: "${messageText}"`);

        return {
            sent: true,
            wave,
            operatorId: operator.id,
            operatorName: opDisplayName,
            chatId,
            cityUsed,
            messageText,
        };
    } catch (err) {
        console.error('[FIRST_BUYER_PROMISE] deliverPromiseWave error:', err.message);
        return { sent: false, reason: 'error', error: err.message };
    } finally {
        inFlightUsers.delete(userIdStr);
    }
}

/**
 * Called whenever a coin/starter purchase completes.
 * Permanently disables promise system once user reaches >= 2 coin purchases and records conversion.
 */
async function onCoinPurchaseCompleted({ userId, paymentId = null, amount = 0 }) {
    if (!userId) return;
    const userIdStr = String(userId);
    try {
        await ensureFirstBuyerPromiseSchema();
        const cntRes = await db.query(
            `SELECT COUNT(*)::int AS c FROM payments p WHERE p.user_id::text = $1::text AND ${COIN_PURCHASE_SQL}`,
            [userIdStr]
        );
        const coinPurchases = Number(cntRes.rows[0]?.c || 0);
        if (coinPurchases < 2) return;

        // Permanently disable system for repeat coin buyer & cancel pending timer
        const existingTimer = pendingWave1Timers.get(userIdStr);
        if (existingTimer) {
            clearTimeout(existingTimer);
            pendingWave1Timers.delete(userIdStr);
        }

        await db.query(
            `UPDATE users
             SET promise_hook_disabled = TRUE,
                 promise_hook_due_at = NULL
             WHERE id::text = $1::text`,
            [userIdStr]
        );

        // Attribute latest promise delivery to this 2nd coin conversion if any exists within 7 days
        const numericAmount = parseFloat(amount) || 0;
        await db.query(`
            WITH target AS (
                SELECT id FROM first_buyer_promise_deliveries
                WHERE user_id::text = $1::text
                  AND converted_to_purchase = FALSE
                  AND created_at > NOW() - INTERVAL '7 days'
                ORDER BY created_at DESC
                LIMIT 1
            )
            UPDATE first_buyer_promise_deliveries d
            SET converted_to_purchase = TRUE,
                converted_payment_id = $2,
                converted_amount = $3,
                converted_at = NOW()
            FROM target
            WHERE d.id = target.id
        `, [userIdStr, paymentId ? String(paymentId) : null, numericAmount]);
    } catch (err) {
        console.warn('[FIRST_BUYER_PROMISE] onCoinPurchaseCompleted warn:', err.message);
    }
}

/**
 * Background sweeper:
 * 1) Processes any due Waves 1/2/3 (`promise_hook_due_at <= NOW()`).
 * 2) Catches eligible first-time coin buyers whose balance already dropped (< threshold) without an active due date.
 * 3) Auto-disables any users who made a 2nd coin purchase.
 */
async function runFirstBuyerPromiseSweep(io = null) {
    try {
        const settings = await getPromiseSettings();
        if (!settings.is_enabled) {
            return { skipped: 'disabled', sentCount: 0, waveCounts: { 1: 0, 2: 0, 3: 0 } };
        }

        const threshold = Math.max(1, Number(settings.low_balance_threshold || 10));
        const lookbackDays = Math.max(1, Number(settings.lookback_days || 7));

        // 0. Cleanly auto-disable any user with >= 2 coin purchases
        await db.query(`
            UPDATE users u
            SET promise_hook_disabled = TRUE,
                promise_hook_due_at = NULL
            WHERE COALESCE(u.promise_hook_disabled, FALSE) = FALSE
              AND (
                  SELECT COUNT(*)::int FROM payments p
                  WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
              ) >= 2
        `);

        const activeOnlineIds = getOnlineSocketUserIds().map(String);

        // 1. Users whose scheduled wave is now due OR eligible stage-0 depleted users in lookback window
        const candidates = await db.query(`
            SELECT u.id, COALESCE(u.promise_hook_stage, 0)::int AS stage
            FROM users u
            WHERE u.role IN ('user', 'customer')
              AND ${NON_FEMALE_USER_SQL('u')}
              AND u.account_status = 'active'
              AND (${PUSH_TOKEN_VALID_SQL('u')} OR u.id::text = ANY($3::text[]))
              AND COALESCE(u.promise_hook_disabled, FALSE) = FALSE
              AND COALESCE(u.balance, 0) < $1
              AND COALESCE(u.promise_hook_stage, 0) < 3
              AND (
                  SELECT COUNT(*)::int FROM payments p
                  WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
              ) = 1
              AND (
                  (u.promise_hook_due_at IS NOT NULL AND u.promise_hook_due_at <= NOW())
                  OR (
                      COALESCE(u.promise_hook_stage, 0) = 0
                      AND u.promise_hook_due_at IS NULL
                      AND (
                          SELECT MAX(p.created_at) FROM payments p
                          WHERE p.user_id::text = u.id::text AND ${COIN_PURCHASE_SQL}
                      ) >= NOW() - ($2 || ' days')::interval
                  )
              )
            ORDER BY COALESCE(u.promise_hook_due_at, NOW()) ASC
            LIMIT 40
        `, [threshold, String(lookbackDays), activeOnlineIds]);

        const waveCounts = { 1: 0, 2: 0, 3: 0 };
        let sentCount = 0;
        for (const row of candidates.rows) {
            const targetWave = row.stage + 1;
            const res = await deliverPromiseWave({ io, userId: row.id, targetWave, triggerType: 'auto' });
            if (res.sent) {
                sentCount++;
                waveCounts[targetWave] = (waveCounts[targetWave] || 0) + 1;
            }
        }

        return { sentCount, waveCounts };
    } catch (err) {
        console.error('[FIRST_BUYER_PROMISE] Sweeper error:', err.message);
        return { sentCount: 0, waveCounts: { 1: 0, 2: 0, 3: 0 }, error: err.message };
    }
}

function startFirstBuyerPromiseSweeper(io) {
    if (sweeperStarted) return;
    sweeperStarted = true;

    ensureFirstBuyerPromiseSchema().catch((err) => {
        console.error('[FIRST_BUYER_PROMISE] Initial schema init error:', err.message);
    });

    const interval = setInterval(() => {
        runFirstBuyerPromiseSweep(io).catch(() => {});
    }, 60 * 1000);
    interval.unref?.();

    const bootTimer = setTimeout(() => {
        runFirstBuyerPromiseSweep(io).catch(() => {});
    }, 25000);
    bootTimer.unref?.();
}

module.exports = {
    DEFAULT_TEMPLATES,
    COIN_PURCHASE_SQL,
    ensureFirstBuyerPromiseSchema,
    buildTurkishCityLocative,
    renderPromiseMessage,
    normalizeTemplatesPayload,
    applyQuietHoursTR,
    getPromiseSettings,
    onUserBalanceDepleted,
    deliverPromiseWave,
    onCoinPurchaseCompleted,
    runFirstBuyerPromiseSweep,
    startFirstBuyerPromiseSweeper,
};

