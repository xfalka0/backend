const db = require('../db');
const { sendPushNotification, PUSH_TOKEN_VALID_SQL, isUninstalledPushResult } = require('./notificationUtils');
const { ensureMessageAttributionColumns } = require('./paymentAttribution');
const { onChatMessagePersisted } = require('../services/chatEngagementHooks');
const { isFemaleGender, NON_FEMALE_USER_SQL } = require('./helpers');

/**
 * Yeni Kullanıcı Karşılama & Otomatik Etkileşim Sistemi
 *
 * Kurallar:
 * 1. Onboarding tamamlanmadan (onboarding_completed !== true) ASLA mesaj gitmez.
 * 2. Onboarding tamamlanıp ana sayfaya düşüldüğünde 1. mesaj anında (~2 sn) gelir.
 * 3. Ardından sırasıyla: 2. mesaj 2-3 dk sonra, 3. mesaj 5-10 dk sonra, 4. mesaj 30 dk sonra, 5. mesaj 30 dk sonra gelir.
 * 4. Bir operatör bir kullanıcıya ASLA 2. kez otomatik mesaj atamaz; her mesaj farklı profilden gelir.
 * 5. Kullanıcı uygulamadan çıkarsa (socket bağlantısı kesilirse) aktif oturum zamanlayıcıları durdurulur.
 */

// Aktif kullanıcı oturumları: userId -> { socketIds: Set, timers: Set, intervalId: Timer, usedOpIds: Set, awaitingOnboarding: boolean }
const activeUserSessions = new Map();

const REALISTIC_FIRST_MESSAGES = [
    'Selam yenisin sanırım',
    'Profilin iyimiş bi selam vereyim dedim',
    'Selam günün nası geçiyor',
    'Buralarda yeni misin',
    'Selam fotoğrafın çok güzel nerede çekildin acaba',
    'Enerjin fotoğraflarından bile çok tatlı duruyor yazmadan duramadım',
    'Merhaba buralarda mısın biraz sohbet edelimmi',
    'Selam sende benim gibi sıcakladınmı',
    'Nerde yaşıyosun',
    'Sevgilin varmı',
    'Nerelisin',
    'Selam',
    'Selamm nabeerr',
];

const REALISTIC_ONGOING_MESSAGES = [
    'Naber nasıl gidiyor',
    'Napıyosun neler yapıyosun',
    'Sıkıldım biraz laflayalım mı',
    'Hangi şehirdesin bu arada',
    'Burcun ne senin',
    'Müzik dinliyorum öyle sen napıyosun',
    'Çok tatlı duruyosun yazayım dedim',
    'Buralarda mısın hala',
    'Uyumadın mı daha',
    'Nelerle uğraşıyosun günün nasıl geçti',
    'Senin gibi birine denk gelmek şaşırttı beni',
    'Konuşacak kafa dengi birini arıyodum',
    'Gözlerin çok güzelmiş bu arada',
    'Yaş kaçtı senin',
    'Kahve yaptım kendime sen napıyosun',
    'Burda mısın sohbet edelim biraz',
    'Tarzın çok hoşuma gitti',
    'Bi selam vereyim dedim naber',
    'Tanışalım mı ne dersin',
    'Bugün çok yoruldum biraz kafa dağıtalım',
    'Ne işle meşgulsün',
    'Mesajımı görmedin mi',
    'Dışarıdaydım yeni geldim sen napıyosun',
    'Sohbetin sarar gibi duruyor',
    'Boyun kaç merak ettim',
    'Gece kuşu musun sende benim gibi',
    'Sessiz buralar biraz konuşalım mı',
];

const ZERO_COIN_NUDGE_MESSAGES = [
    'şuan çok ateşliyim numaranı versene',
    'evim boş bugün buluşalım mı',
    'tek başımayım evde çok canım sıkılıyor gelsene',
    'numaranı yazsana whatsapp tan görüntülü arayayım',
    'bu akşam müsait misin seninle buluşmak istiyorum',
    'yataktayım şimdi keşke yanımda olsan',
    'özel fotoğraf atıcam sana ama önce cevap ver',
    'canım çok çekti seni sesini duymak istiyorum arasana',
    'buralarda mısın hala numaranı bekliyorum bak',
    'evde yalnızım sıkıldım gel biraz yakınlaşalım',
    'bi sesini duysam yeter aslında numaranı atsana',
    'seni çok beğendim şu an buluşsak gelir misin',
];

const OFFLINE_HOOK_MESSAGES = [
    'selam buralarda mısın seni merak ettim',
    'profilin aklımda kaldı hala uyanık mısın',
    'nerelerdesin ya biraz sohbet edelim mi',
    'az önce fotoğrafına baktım çok tatlısın',
    'buralar sensiz çok sıkıcı geldi bi yazsana',
    'uyumadıysan biraz konuşalım mı çok sıkıldım',
];

let schemaPromise = null;

function normalizeTemplateList(list, fallback) {
    if (!Array.isArray(list)) return [...fallback];
    const cleaned = [...new Set(list.map((s) => String(s || '').trim()).filter(Boolean))];
    return cleaned.length > 0 ? cleaned : [...fallback];
}

async function ensureAutoEngagementSchema() {
    if (!schemaPromise) {
        schemaPromise = (async () => {
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_zero_coin_nudge_at TIMESTAMPTZ');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS auto_welcome_stage INTEGER NOT NULL DEFAULT 0');

            await db.query(`
                CREATE TABLE IF NOT EXISTS admin_auto_engagement_settings (
                    id INTEGER PRIMARY KEY DEFAULT 1,
                    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    wave1_delay_seconds INTEGER NOT NULL DEFAULT 2,
                    wave2_min_seconds INTEGER NOT NULL DEFAULT 120,
                    wave2_max_seconds INTEGER NOT NULL DEFAULT 180,
                    wave3_min_seconds INTEGER NOT NULL DEFAULT 300,
                    wave3_max_seconds INTEGER NOT NULL DEFAULT 600,
                    wave4_delay_minutes INTEGER NOT NULL DEFAULT 30,
                    wave5_delay_minutes INTEGER NOT NULL DEFAULT 30,
                    continue_ongoing BOOLEAN NOT NULL DEFAULT TRUE,
                    ongoing_min_minutes INTEGER NOT NULL DEFAULT 20,
                    ongoing_max_minutes INTEGER NOT NULL DEFAULT 30,
                    zero_coin_nudge_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    offline_hook_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    first_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
                    ongoing_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
                    nudge_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
                    offline_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    CONSTRAINT uq_admin_auto_engagement_settings_singleton CHECK (id = 1)
                )
            `);

            await db.query(`
                INSERT INTO admin_auto_engagement_settings
                    (id, first_templates, ongoing_templates, nudge_templates, offline_templates)
                VALUES (1, $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb)
                ON CONFLICT (id) DO NOTHING
            `, [
                JSON.stringify(REALISTIC_FIRST_MESSAGES),
                JSON.stringify(REALISTIC_ONGOING_MESSAGES),
                JSON.stringify(ZERO_COIN_NUDGE_MESSAGES),
                JSON.stringify(OFFLINE_HOOK_MESSAGES),
            ]);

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
                CREATE TABLE IF NOT EXISTS auto_engagement_deliveries (
                    id SERIAL PRIMARY KEY,
                    user_id ${uidType} NOT NULL,
                    operator_id ${uidType} NOT NULL,
                    chat_id ${cidType} NOT NULL,
                    message_id ${midType},
                    wave INTEGER,
                    trigger_type VARCHAR(32) NOT NULL DEFAULT 'welcome_wave',
                    message_text TEXT NOT NULL,
                    push_sent BOOLEAN NOT NULL DEFAULT FALSE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            `);

            await db.query('CREATE INDEX IF NOT EXISTS idx_auto_engagement_deliveries_user ON auto_engagement_deliveries (user_id, created_at DESC)');
            await db.query('CREATE INDEX IF NOT EXISTS idx_auto_engagement_deliveries_created ON auto_engagement_deliveries (created_at DESC)');
        })().catch((err) => {
            schemaPromise = null;
            throw err;
        });
    }
    return schemaPromise;
}

async function getAutoEngagementSettings() {
    await ensureAutoEngagementSchema();
    const res = await db.query('SELECT * FROM admin_auto_engagement_settings WHERE id = 1');
    const row = res.rows[0] || {};
    return {
        id: 1,
        is_enabled: row.is_enabled !== false,
        wave1_delay_seconds: Number(row.wave1_delay_seconds ?? 2),
        wave2_min_seconds: Number(row.wave2_min_seconds ?? 120),
        wave2_max_seconds: Number(row.wave2_max_seconds ?? 180),
        wave3_min_seconds: Number(row.wave3_min_seconds ?? 300),
        wave3_max_seconds: Number(row.wave3_max_seconds ?? 600),
        wave4_delay_minutes: Number(row.wave4_delay_minutes ?? 30),
        wave5_delay_minutes: Number(row.wave5_delay_minutes ?? 30),
        continue_ongoing: row.continue_ongoing !== false,
        ongoing_min_minutes: Number(row.ongoing_min_minutes ?? 20),
        ongoing_max_minutes: Number(row.ongoing_max_minutes ?? 30),
        zero_coin_nudge_enabled: row.zero_coin_nudge_enabled !== false,
        offline_hook_enabled: row.offline_hook_enabled !== false,
        first_templates: normalizeTemplateList(row.first_templates, REALISTIC_FIRST_MESSAGES),
        ongoing_templates: normalizeTemplateList(row.ongoing_templates, REALISTIC_ONGOING_MESSAGES),
        nudge_templates: normalizeTemplateList(row.nudge_templates, ZERO_COIN_NUDGE_MESSAGES),
        offline_templates: normalizeTemplateList(row.offline_templates, OFFLINE_HOOK_MESSAGES),
        updated_at: row.updated_at || null,
    };
}

async function pickUnusedMessageForUser(userId, primaryPool, secondaryPool = null) {
    const sentSet = new Set();
    try {
        const sentRes = await db.query(
            `SELECT m.content
             FROM messages m
             JOIN chats c ON m.chat_id = c.id
             WHERE c.user_id = $1
               AND m.sender_id::text <> $1::text
               AND m.content_type = 'text'
               AND m.content IS NOT NULL`,
            [userId]
        );
        for (const row of sentRes.rows) {
            const norm = String(row.content || '').toLocaleLowerCase('tr-TR').trim();
            if (norm) sentSet.add(norm);
        }
    } catch (_) {}

    const unusedPrimary = primaryPool.filter(m => !sentSet.has(m.toLocaleLowerCase('tr-TR').trim()));
    if (unusedPrimary.length > 0) {
        return unusedPrimary[Math.floor(Math.random() * unusedPrimary.length)];
    }
    if (Array.isArray(secondaryPool) && secondaryPool.length > 0) {
        const unusedSecondary = secondaryPool.filter(m => !sentSet.has(m.toLocaleLowerCase('tr-TR').trim()));
        if (unusedSecondary.length > 0) {
            return unusedSecondary[Math.floor(Math.random() * unusedSecondary.length)];
        }
    }
    return primaryPool[Math.floor(Math.random() * primaryPool.length)];
}

/**
 * Kullanıcıya tek bir otomatik bot/operatör mesajı gönderir.
 * Kural: Daha önce bu kullanıcıya mesaj atmamış FARKLI bir operatör seçilir.
 */
async function sendSingleAutoMessage(io, userId, isFirstRound = false, options = {}) {
    const {
        forceZeroCoinNudge = false,
        bypassCooldown = false,
        bypassSessionCheck = false,
        wave = null,
        triggerType = null,
    } = options;

    try {
        const settings = await getAutoEngagementSettings();
        if (!bypassSessionCheck && !settings.is_enabled) {
            return { sent: false, reason: 'disabled' };
        }

        const userIdStr = userId.toString();
        const session = activeUserSessions.get(userIdStr);
        if (!bypassSessionCheck && (!session || session.socketIds.size === 0)) {
            return { sent: false, reason: 'user_offline' };
        }

        const userRes = await db.query(
            `SELECT id, username, display_name, gender, role, balance,
                    onboarding_completed, account_status,
                    last_zero_coin_nudge_at, last_auto_message_at,
                    COALESCE(auto_welcome_stage, 0)::int AS auto_welcome_stage
             FROM users WHERE id = $1`,
            [userId]
        );
        if (userRes.rows.length === 0) return { sent: false, reason: 'user_not_found' };

        const user = userRes.rows[0];
        if (user.role !== 'user' || user.account_status !== 'active') {
            return { sent: false, reason: 'inactive_or_non_customer' };
        }
        if (isFemaleGender(user.gender)) {
            return { sent: false, reason: 'female_excluded' };
        }
        if (!bypassSessionCheck && user.onboarding_completed !== true) {
            console.log(`[AUTO-MSG] Kullanıcı ${userId} henüz onboarding'i bitirmedi, mesaj gönderimi iptal edildi.`);
            return { sent: false, reason: 'onboarding_incomplete' };
        }

        if (!bypassCooldown) {
            const MIN_AUTO_MSG_COOLDOWN_MS = 10 * 60 * 1000;
            const lastAutoAt = user.last_auto_message_at ? new Date(user.last_auto_message_at).getTime() : 0;
            if (lastAutoAt > 0 && (Date.now() - lastAutoAt < MIN_AUTO_MSG_COOLDOWN_MS)) {
                return { sent: false, reason: 'cooldown' };
            }
        }

        const isZeroCoin = parseFloat(user.balance || 0) <= 0;
        if (forceZeroCoinNudge && !isZeroCoin) {
            return { sent: false, reason: 'has_coins' };
        }

        const userGenderRaw = (user.gender || 'erkek').toLowerCase();
        const userGender = (userGenderRaw === 'male' || userGenderRaw === 'erkek') ? 'erkek' : 'kadin';
        const targetGender = userGender === 'kadin' ? 'erkek' : 'kadin';

        const opQuery = `
            SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) as display_name,
                   u.avatar_url, u.gender, u.vip_level, u.is_verified
            FROM users u
            JOIN operators o ON u.id = o.user_id
            WHERE u.account_status = 'active'
              AND u.role = 'operator'
              AND u.gender = $1
              AND u.gender != 'coin_bayisi'
              AND u.id NOT IN (
                  SELECT sender_id FROM messages m
                  JOIN chats c ON m.chat_id = c.id
                  WHERE (c.user_id = $2 OR c.operator_id = $2)
              )
            ORDER BY RANDOM()
            LIMIT 10
        `;

        let opsRes = await db.query(opQuery, [targetGender, userId]);

        if (opsRes.rows.length === 0 && (isZeroCoin || bypassSessionCheck)) {
            opsRes = await db.query(
                `SELECT u.id, u.username, COALESCE(u.display_name, u.name, u.username) as display_name,
                        u.avatar_url, u.gender, u.vip_level, u.is_verified
                 FROM users u
                 JOIN operators o ON u.id = o.user_id
                 WHERE u.account_status = 'active'
                   AND u.role = 'operator'
                   AND u.gender = $1
                   AND u.gender != 'coin_bayisi'
                 ORDER BY RANDOM()
                 LIMIT 10`,
                [targetGender]
            );
        }

        if (opsRes.rows.length === 0) {
            console.log(`[AUTO-MSG] Kullanıcı ${userId} için daha önce mesaj atmamış uygun ${targetGender} operatör kalmadı.`);
            return { sent: false, reason: 'no_eligible_operator' };
        }

        const usedOpIds = session?.usedOpIds || new Set();
        const unusedOps = opsRes.rows.filter(op => !usedOpIds.has(op.id.toString()));
        const candidateOps = unusedOps.length > 0 ? unusedOps : opsRes.rows;

        const selectedOp = candidateOps[Math.floor(Math.random() * candidateOps.length)];
        session?.usedOpIds?.add(selectedOp.id.toString());

        const useFirstPool = isFirstRound || wave === 1 || wave === 2;
        const messagePool = forceZeroCoinNudge
            ? settings.nudge_templates
            : (useFirstPool ? settings.first_templates : settings.ongoing_templates);
        const backupPool = forceZeroCoinNudge
            ? settings.ongoing_templates
            : (useFirstPool ? settings.ongoing_templates : settings.first_templates);
        const msgText = await pickUnusedMessageForUser(userId, messagePool, backupPool);

        if (forceZeroCoinNudge) {
            await db.query('UPDATE users SET last_zero_coin_nudge_at = NOW() WHERE id = $1', [userId]).catch(() => {});
        }

        let chatRes = await db.query(
            'SELECT id FROM chats WHERE (user_id = $1 AND operator_id = $2) OR (user_id = $2 AND operator_id = $1)',
            [userId, selectedOp.id]
        );

        let chatId;
        if (chatRes.rows.length === 0) {
            const newChat = await db.query(
                'INSERT INTO chats (user_id, operator_id, last_message, last_message_at) VALUES ($1, $2, $3, NOW()) RETURNING id',
                [userId, selectedOp.id, msgText]
            );
            chatId = newChat.rows[0].id;
        } else {
            chatId = chatRes.rows[0].id;
        }

        await ensureMessageAttributionColumns();
        const msgResult = await db.query(
            'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
            [chatId, selectedOp.id, msgText, 'text', 'auto_message']
        );
        const savedMsg = msgResult.rows[0];

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [msgText, chatId]
        );

        const nextStageSql = wave && wave >= 1 && wave <= 5
            ? 'GREATEST(COALESCE(auto_welcome_stage, 0), $2)'
            : 'COALESCE(auto_welcome_stage, 0)';
        await db.query(
            `UPDATE users
             SET last_auto_message_at = NOW(),
                 auto_welcome_stage = ${nextStageSql}
             WHERE id = $1`,
            wave && wave >= 1 && wave <= 5 ? [userId, wave] : [userId]
        );

        const resolvedTrigger = triggerType || (forceZeroCoinNudge ? 'zero_coin_nudge' : (wave ? 'welcome_wave' : 'ongoing'));

        if (io) {
            const msgToEmit = {
                ...savedMsg,
                chat_id: chatId.toString(),
                sender_name: selectedOp.display_name,
                sender_username: selectedOp.username,
                sender_avatar: selectedOp.avatar_url,
                created_at: savedMsg.created_at || new Date().toISOString()
            };

            io.to(chatId.toString()).emit('receive_message', msgToEmit);
            io.to(userIdStr).emit('new_message', msgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatId.toString(),
                last_message: msgText,
                last_message_at: new Date()
            });

            console.log(`[AUTO-MSG] (${resolvedTrigger}${wave ? ` D${wave}` : ''}) [${selectedOp.display_name}] -> ${user.username}: "${msgText}"`);
        }
        onChatMessagePersisted({ chatId, senderId: selectedOp.id, contentType: 'text', io }).catch(() => {});

        let pushSent = false;
        if (!activeUserSessions.has(userIdStr) || bypassSessionCheck) {
            const pRes = await sendPushNotification(userId, {
                title: selectedOp.display_name,
                body: msgText,
                data: {
                    chatId: chatId.toString(),
                    senderId: selectedOp.id.toString(),
                    senderName: selectedOp.display_name,
                    senderAvatar: selectedOp.avatar_url,
                    type: 'message'
                }
            }).catch(() => ({ sent: false }));
            pushSent = Boolean(pRes?.sent);
        }

        await db.query(`
            INSERT INTO auto_engagement_deliveries
                (user_id, operator_id, chat_id, message_id, wave, trigger_type, message_text, push_sent)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `, [userId, selectedOp.id, chatId, savedMsg.id, wave || null, resolvedTrigger, msgText, pushSent]).catch(() => {});

        return {
            sent: true,
            wave: wave || null,
            triggerType: resolvedTrigger,
            operatorId: selectedOp.id,
            operatorName: selectedOp.display_name,
            chatId,
            messageText: msgText,
        };
    } catch (err) {
        console.error('[AUTO-MSG ERROR]:', err.message);
        return { sent: false, reason: 'error', error: err.message };
    }
}

function getWaveDelayMs(wave, settings) {
    const randBetween = (minMs, maxMs) => minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs + 1));

    if (wave === 1) {
        return Math.max(1, Number(settings.wave1_delay_seconds ?? 2)) * 1000;
    }
    if (wave === 2) {
        const minS = Math.max(10, Number(settings.wave2_min_seconds ?? 120));
        const maxS = Math.max(minS, Number(settings.wave2_max_seconds ?? 180));
        return randBetween(minS * 1000, maxS * 1000);
    }
    if (wave === 3) {
        const minS = Math.max(30, Number(settings.wave3_min_seconds ?? 300));
        const maxS = Math.max(minS, Number(settings.wave3_max_seconds ?? 600));
        return randBetween(minS * 1000, maxS * 1000);
    }
    if (wave === 4) {
        return Math.max(1, Number(settings.wave4_delay_minutes ?? 30)) * 60 * 1000;
    }
    if (wave === 5) {
        return Math.max(1, Number(settings.wave5_delay_minutes ?? 30)) * 60 * 1000;
    }
    return 30 * 60 * 1000;
}

function startCalmOngoingLoop(io, userIdStr, session, settings) {
    if (session.intervalId || !settings.continue_ongoing) return;
    const minM = Math.max(5, Number(settings.ongoing_min_minutes ?? 20));
    const maxM = Math.max(minM, Number(settings.ongoing_max_minutes ?? 30));
    const intervalMs = (minM + Math.floor(Math.random() * (maxM - minM + 1))) * 60 * 1000;

    session.intervalId = setInterval(async () => {
        if (!activeUserSessions.has(userIdStr) || session.socketIds.size === 0) {
            clearInterval(session.intervalId);
            session.intervalId = null;
            return;
        }
        await sendSingleAutoMessage(io, userIdStr, false, { triggerType: 'ongoing' });
    }, intervalMs);
    session.intervalId.unref?.();
}

function scheduleWelcomeWave(io, userIdStr, session, wave, settings) {
    if (!activeUserSessions.has(userIdStr) || session.socketIds.size === 0) return;

    if (wave > 5) {
        startCalmOngoingLoop(io, userIdStr, session, settings);
        return;
    }

    const delayMs = getWaveDelayMs(wave, settings);
    const timer = setTimeout(async () => {
        session.timers.delete(timer);
        if (!activeUserSessions.has(userIdStr) || session.socketIds.size === 0) return;

        const latestSettings = await getAutoEngagementSettings().catch(() => settings);
        if (!latestSettings.is_enabled) return;

        await sendSingleAutoMessage(io, userIdStr, wave <= 2, {
            bypassCooldown: true,
            wave,
            triggerType: 'welcome_wave',
        });

        scheduleWelcomeWave(io, userIdStr, session, wave + 1, latestSettings);
    }, delayMs);
    timer.unref?.();
    session.timers.add(timer);
}

/**
 * Kullanıcı ana uygulamadayken süreci başlatır.
 * Onboarding tamamlanmadıysa bile socketId oturuma kaydedilir; onboarding bittiği an zamanlayıcılar başlar.
 */
async function startUserAutoEngagement(io, userId, socketId) {
    if (!userId) return;
    const userIdStr = userId.toString();

    try {
        const settings = await getAutoEngagementSettings();

        const check = await db.query(
            `SELECT onboarding_completed, role, gender, balance,
                    last_zero_coin_nudge_at, last_auto_message_at,
                    COALESCE(auto_welcome_stage, 0)::int AS auto_welcome_stage
             FROM users WHERE id = $1`,
            [userId]
        );
        if (check.rows.length === 0) return;
        const u = check.rows[0];
        if (u.role !== 'user') return;
        if (isFemaleGender(u.gender)) return;

        let session = activeUserSessions.get(userIdStr);
        if (!session) {
            session = {
                socketIds: new Set(),
                timers: new Set(),
                intervalId: null,
                usedOpIds: new Set(),
                awaitingOnboarding: false,
            };
            activeUserSessions.set(userIdStr, session);
        }

        if (socketId) {
            session.socketIds.add(socketId);
        }

        if (u.onboarding_completed !== true) {
            session.awaitingOnboarding = true;
            console.log(`[AUTO-ENGAGEMENT] Kullanıcı ${userIdStr} onboarding tamamlamadığı için soket kaydedildi ve bekleniyor.`);
            return;
        }

        session.awaitingOnboarding = false;

        if (!settings.is_enabled) {
            return;
        }

        if (session.timers.size > 0 || session.intervalId) {
            return;
        }

        const isZeroCoin = parseFloat(u.balance || 0) <= 0;
        const lastNudgeAt = u.last_zero_coin_nudge_at ? new Date(u.last_zero_coin_nudge_at).getTime() : 0;
        const canSendFastNudge = settings.zero_coin_nudge_enabled && isZeroCoin && (Date.now() - lastNudgeAt >= 60 * 60 * 1000);

        // Determine starting wave: brand-new users (never received an auto-message) start at Wave 1 (instant)
        let currentWelcomeStage = Number(u.auto_welcome_stage || 0);
        if (currentWelcomeStage === 0 && u.last_auto_message_at) {
            // Existing user from before auto_welcome_stage column existed
            currentWelcomeStage = 5;
            await db.query('UPDATE users SET auto_welcome_stage = 5 WHERE id = $1', [userId]).catch(() => {});
        }

        console.log(`[AUTO-ENGAGEMENT] Başlatıldı (${isZeroCoin ? '0 Coin' : 'Standart'} | Dalga ${Math.min(5, currentWelcomeStage + 1)}): Kullanıcı ID ${userIdStr}`);

        if (canSendFastNudge && currentWelcomeStage >= 5) {
            const nudgeDelay = Math.floor(Math.random() * 45000) + 45000;
            const nudgeTimer = setTimeout(async () => {
                session.timers.delete(nudgeTimer);
                if (activeUserSessions.has(userIdStr)) {
                    await sendSingleAutoMessage(io, userIdStr, false, { forceZeroCoinNudge: true, triggerType: 'zero_coin_nudge' });
                }
            }, nudgeDelay);
            nudgeTimer.unref?.();
            session.timers.add(nudgeTimer);
        }

        if (currentWelcomeStage < 5) {
            scheduleWelcomeWave(io, userIdStr, session, currentWelcomeStage + 1, settings);
        } else {
            startCalmOngoingLoop(io, userIdStr, session, settings);
        }
    } catch (err) {
        console.error('[AUTO-ENGAGEMENT START ERROR]:', err.message);
    }
}

/**
 * Kullanıcı onboarding'i bitirdiğinde (PUT /profile) tetiklenir ve anında Wave 1'i başlatır.
 */
async function onUserCompletedOnboarding(io, userId) {
    if (!userId) return;
    const userIdStr = userId.toString();

    let session = activeUserSessions.get(userIdStr);
    if (session && session.socketIds.size > 0) {
        await startUserAutoEngagement(io, userId, Array.from(session.socketIds)[0]);
        return;
    }

    // Fallback: Check Socket.IO room directly in case socket connected during onboarding
    if (io && typeof io.in === 'function') {
        try {
            const sockets = await io.in(userIdStr).fetchSockets();
            if (sockets && sockets.length > 0) {
                await startUserAutoEngagement(io, userId, sockets[0].id);
            }
        } catch (_) {}
    }
}

/**
 * Uygulamada olmayan kullanıcılara periyodik olarak kanca (hook) bildirimi gönderir.
 */
async function runOfflineHookNotifications(io) {
    try {
        const settings = await getAutoEngagementSettings();
        if (!settings.is_enabled || !settings.offline_hook_enabled) {
            return { processed: 0, sent: 0, skipped: 'disabled' };
        }

        const usersRes = await db.query(`
            SELECT id, username, display_name, gender, push_token
            FROM users
            WHERE role = 'user'
              AND account_status = 'active'
              AND onboarding_completed = true
              AND ${NON_FEMALE_USER_SQL('')}
              AND ${PUSH_TOKEN_VALID_SQL('')}
              AND COALESCE(last_login_at, created_at) < NOW() - INTERVAL '2 hours'
              AND COALESCE(last_login_at, created_at) >= NOW() - INTERVAL '14 days'
              AND (last_auto_message_at IS NULL OR last_auto_message_at < NOW() - INTERVAL '24 hours')
            ORDER BY last_auto_message_at ASC NULLS FIRST
            LIMIT 25
        `);

        if (usersRes.rows.length === 0) return { processed: 0, sent: 0 };

        let sentCount = 0;

        for (const u of usersRes.rows) {
            if (isFemaleGender(u.gender)) continue;
            const userIdStr = u.id.toString();
            const activeSession = activeUserSessions.get(userIdStr);
            if (activeSession && activeSession.socketIds.size > 0) continue;

            const userGenderRaw = (u.gender || 'erkek').toLowerCase();
            const userGender = (userGenderRaw === 'male' || userGenderRaw === 'erkek') ? 'erkek' : 'kadin';
            const targetGender = userGender === 'kadin' ? 'erkek' : 'kadin';

            let opRes = await db.query(`
                SELECT u.id, COALESCE(u.display_name, u.name, u.username) as display_name, u.avatar_url
                FROM users u
                JOIN operators o ON u.id = o.user_id
                WHERE u.account_status = 'active'
                  AND u.role = 'operator'
                  AND u.gender = $1
                  AND u.gender != 'coin_bayisi'
                  AND u.id NOT IN (
                      SELECT sender_id FROM messages m
                      JOIN chats c ON m.chat_id = c.id
                      WHERE c.user_id = $2
                  )
                ORDER BY RANDOM()
                LIMIT 1
            `, [targetGender, u.id]);

            if (opRes.rows.length === 0) {
                opRes = await db.query(`
                    SELECT u.id, COALESCE(u.display_name, u.name, u.username) as display_name, u.avatar_url
                    FROM users u
                    JOIN operators o ON u.id = o.user_id
                    WHERE u.account_status = 'active'
                      AND u.role = 'operator'
                      AND u.gender = $1
                      AND u.gender != 'coin_bayisi'
                    ORDER BY RANDOM()
                    LIMIT 1
                `, [targetGender]);
            }

            if (opRes.rows.length === 0) continue;
            const op = opRes.rows[0];
            const hookText = await pickUnusedMessageForUser(u.id, settings.offline_templates, settings.first_templates);

            let chatRes = await db.query(
                'SELECT id FROM chats WHERE (user_id = $1 AND operator_id = $2) OR (user_id = $2 AND operator_id = $1) LIMIT 1',
                [u.id, op.id]
            );
            let chatId;
            let createdNewChat = false;
            if (chatRes.rows.length === 0) {
                const newChat = await db.query(
                    'INSERT INTO chats (user_id, operator_id, last_message_at) VALUES ($1, $2, NOW()) RETURNING id',
                    [u.id, op.id]
                );
                chatId = newChat.rows[0].id;
                createdNewChat = true;
            } else {
                chatId = chatRes.rows[0].id;
            }

            const pushResult = await sendPushNotification(u.id, {
                title: op.display_name,
                body: hookText,
                data: {
                    chatId: chatId.toString(),
                    senderId: op.id.toString(),
                    senderName: op.display_name,
                    senderAvatar: op.avatar_url,
                    type: 'reengagement'
                }
            }).catch(() => ({ sent: false }));

            if (isUninstalledPushResult(pushResult)) {
                if (createdNewChat) {
                    await db.query('DELETE FROM chats WHERE id = $1', [chatId]).catch(() => {});
                }
                console.log(`[OFFLINE-HOOK] Atlandı (uygulama silinmiş/token geçersiz): ${u.username} (${u.id})`);
                continue;
            }

            await db.query(
                'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
                [hookText, chatId]
            );
            await ensureMessageAttributionColumns();
            const msgIns = await db.query(
                'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING id',
                [chatId, op.id, hookText, 'text', 'auto_message']
            );
            onChatMessagePersisted({ chatId, senderId: op.id, contentType: 'text', io: null }).catch(() => {});

            await db.query('UPDATE users SET last_auto_message_at = NOW() WHERE id = $1', [u.id]);

            await db.query(`
                INSERT INTO auto_engagement_deliveries
                    (user_id, operator_id, chat_id, message_id, wave, trigger_type, message_text, push_sent)
                VALUES ($1, $2, $3, $4, NULL, 'offline_hook', $5, $6)
            `, [u.id, op.id, chatId, msgIns.rows[0]?.id || null, hookText, Boolean(pushResult?.sent)]).catch(() => {});

            if (pushResult?.sent) sentCount++;
            console.log(`[OFFLINE-HOOK] Gönderildi: [${op.display_name}] -> ${u.username} (${u.id}): "${hookText}"`);
        }

        return { processed: usersRes.rows.length, sent: sentCount };
    } catch (err) {
        console.error('[OFFLINE-HOOK ERROR]:', err.message);
        return { processed: 0, sent: 0, error: err.message };
    }
}

/**
 * Kullanıcı uygulamadan çıktığında (socket koptuğunda) durdurur
 */
function stopUserAutoEngagement(userId, socketId) {
    if (!userId) return;
    const userIdStr = userId.toString();

    const session = activeUserSessions.get(userIdStr);
    if (!session) return;

    if (socketId) {
        session.socketIds.delete(socketId);
    }

    if (session.socketIds.size === 0) {
        console.log(`[AUTO-ENGAGEMENT] Kullanıcı çevrimdışı, zamanlayıcılar durduruluyor: ${userIdStr}`);

        session.timers.forEach(t => clearTimeout(t));
        session.timers.clear();

        if (session.intervalId) {
            clearInterval(session.intervalId);
            session.intervalId = null;
        }

        activeUserSessions.delete(userIdStr);
        db.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [userId]).catch(() => {});
    }
}

function getActiveCustomerIds() {
    const ids = [];
    for (const [uid, sess] of activeUserSessions.entries()) {
        if (sess && sess.socketIds && sess.socketIds.size > 0) {
            ids.push(uid.toString());
        }
    }
    return ids;
}

module.exports = {
    REALISTIC_FIRST_MESSAGES,
    REALISTIC_ONGOING_MESSAGES,
    ZERO_COIN_NUDGE_MESSAGES,
    OFFLINE_HOOK_MESSAGES,
    ensureAutoEngagementSchema,
    getAutoEngagementSettings,
    normalizeTemplateList,
    getWaveDelayMs,
    startUserAutoEngagement,
    stopUserAutoEngagement,
    onUserCompletedOnboarding,
    sendSingleAutoMessage,
    runOfflineHookNotifications,
    getActiveCustomerIds,
};
