const db = require('../db');
const { sendPushNotification, PUSH_TOKEN_VALID_SQL, isUninstalledPushResult } = require('./notificationUtils');
const { ensureMessageAttributionColumns } = require('./paymentAttribution');
const { onChatMessagePersisted } = require('../services/chatEngagementHooks');
const { isFemaleGender, NON_FEMALE_USER_SQL } = require('./helpers');

/**
 * Otomatik Bot / Operatör Mesajlaşma Sistemi
 * 
 * Kurallar:
 * 1. Onboarding tamamlanmadan (onboarding_completed !== true) ASLA mesaj gitmez.
 * 2. Profil tamamlandıktan sonra ilk mesaj 45-60 saniye sonra gelir (yavaş ve doğal).
 * 3. Bir operatör bir kullanıcıya ASLA 2. kez otomatik mesaj atamaz; her mesaj kesinlikle farklı bir kişiden gelir.
 * 4. Mesajlar doğal, emojisiz ve noktalama işaretsiz sade günlük konuşma dilindedir.
 * 5. Kullanıcı uygulamadan çıkarsa (socket bağlantısı kesilirse) zamanlayıcılar anında durdurulur.
 */

// Aktif kullanıcı oturumları: userId -> { socketIds: Set, timers: Set, intervalId: Timer, usedOpIds: Set }
const activeUserSessions = new Map();

// Doğal ilk tanışma mesajları (emojisiz, noktalama işaretsiz)
const REALISTIC_FIRST_MESSAGES = [
    "Selam yenisin sanırım",
    "Profilin iyimiş bi selam vereyim dedim",
    "Selam günün nası geçiyor",
    "Buralarda yeni misin",
    "Selam fotoğrafın çok güzel nerede çekildin acaba",
    "Enerjin fotoğraflarından bile çok tatlı duruyor yazmadan duramadım",
    "Merhaba buralarda mısın biraz sohbet edelimmi",
    "Selam sende benim gibi sıcakladınmı",
    "Nerde yaşıyosun",
    "Sevgilin varmı",
    "Nerelisin",
    "Selam",
    "Selamm nabeerr"
];

// Doğal devam mesajları (emojisiz, noktalama işaretsiz)
const REALISTIC_ONGOING_MESSAGES = [
    "Naber nasıl gidiyor",
    "Napıyosun neler yapıyosun",
    "Sıkıldım biraz laflayalım mı",
    "Hangi şehirdesin bu arada",
    "Burcun ne senin",
    "Müzik dinliyorum öyle sen napıyosun",
    "Çok tatlı duruyosun yazayım dedim",
    "Buralarda mısın hala",
    "Uyumadın mı daha",
    "Nelerle uğraşıyosun günün nasıl geçti",
    "Senin gibi birine denk gelmek şaşırttı beni",
    "Konuşacak kafa dengi birini arıyodum",
    "Gözlerin çok güzelmiş bu arada",
    "Yaş kaçtı senin",
    "Kahve yaptım kendime sen napıyosun",
    "Burda mısın sohbet edelim biraz",
    "Tarzın çok hoşuma gitti",
    "Bi selam vereyim dedim naber",
    "Tanışalım mı ne dersin",
    "Bugün çok yoruldum biraz kafa dağıtalım",
    "Ne işle meşgulsün",
    "Mesajımı görmedin mi",
    "Dışarıdaydım yeni geldim sen napıyosun",
    "Sohbetin sarar gibi duruyor",
    "Boyun kaç merak ettim",
    "Gece kuşu musun sende benim gibi",
    "Sessiz buralar biraz konuşalım mı"
];

// 0 Coin kalmış (alım yapmış veya yapmamış) aktif kullanıcılar için dürtme mesajları
const ZERO_COIN_NUDGE_MESSAGES = [
    "şuan çok ateşliyim numaranı versene",
    "evim boş bugün buluşalım mı",
    "tek başımayım evde çok canım sıkılıyor gelsene",
    "numaranı yazsana whatsapp tan görüntülü arayayım",
    "bu akşam müsait misin seninle buluşmak istiyorum",
    "yataktayım şimdi keşke yanımda olsan",
    "özel fotoğraf atıcam sana ama önce cevap ver",
    "canım çok çekti seni sesini duymak istiyorum arasana",
    "buralarda mısın hala numaranı bekliyorum bak",
    "evde yalnızım sıkıldım gel biraz yakınlaşalım",
    "bi sesini duysam yeter aslında numaranı atsana",
    "seni çok beğendim şu an buluşsak gelir misin"
];

let nudgeColumnPromise = null;
async function ensureZeroCoinNudgeColumn() {
    if (!nudgeColumnPromise) {
        nudgeColumnPromise = db
            .query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_zero_coin_nudge_at TIMESTAMPTZ')
            .catch((err) => {
                nudgeColumnPromise = null;
                throw err;
            });
    }
    return nudgeColumnPromise;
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
    } catch (_) {
        // DB hatasında rastgele havuzdan devam et
    }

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
 * Kullanıcıya tek bir otomatik bot/operatör mesajı gönderir
 * Kural: Kesinlikle daha önce bu kullanıcıya mesaj atmamış FARKLI bir operatör seçilir.
 */
async function sendSingleAutoMessage(io, userId, isFirstRound = false, options = {}) {
    try {
        await ensureZeroCoinNudgeColumn();
        const userIdStr = userId.toString();
        const session = activeUserSessions.get(userIdStr);
        if (!session || session.socketIds.size === 0) {
            return; // Kullanıcı artık uygulamada değil
        }

        // 1. Kullanıcının durumunu ve onboarding kontrolünü yap
        const userRes = await db.query(
            "SELECT id, username, display_name, gender, role, balance, onboarding_completed, account_status, last_zero_coin_nudge_at, last_auto_message_at FROM users WHERE id = $1",
            [userId]
        );
        if (userRes.rows.length === 0) return;

        const user = userRes.rows[0];
        if (user.role !== 'user' || user.account_status !== 'active') return;
        if (isFemaleGender(user.gender)) return;

        // KRİTİK: Kullanıcı onboarding'i tamamlamadıysa ("Sen kimsin?" vs. ekranındaysa) ASLA mesaj gönderme!
        if (user.onboarding_completed !== true) {
            console.log(`[AUTO-MSG] Kullanıcı ${userId} henüz onboarding'i bitirmedi, mesaj gönderimi iptal edildi.`);
            return;
        }

        // Spam önleme: Aynı kullanıcıya en az 10 dakika dolmadan yeni oto mesaj atma
        const MIN_AUTO_MSG_COOLDOWN_MS = 10 * 60 * 1000;
        const lastAutoAt = user.last_auto_message_at ? new Date(user.last_auto_message_at).getTime() : 0;
        if (lastAutoAt > 0 && (Date.now() - lastAutoAt < MIN_AUTO_MSG_COOLDOWN_MS)) {
            return;
        }

        const isZeroCoin = parseFloat(user.balance || 0) <= 0;
        if (options.forceZeroCoinNudge && !isZeroCoin) {
            return;
        }

        // Cinsiyet kontrolü
        const userGenderRaw = (user.gender || 'erkek').toLowerCase();
        const userGender = (userGenderRaw === 'male' || userGenderRaw === 'erkek') ? 'erkek' : 'kadin';
        const targetGender = userGender === 'kadin' ? 'erkek' : 'kadin';

        // 2. KESİN KURAL: Mümkünse bu kullanıcıya DAHA ÖNCE MESAJ ATMAMIŞ FARKLI bir operatör seç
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

        // 0 coin dürtme modunda: Tüm operatörler daha önce yazmışsa bile aktif bir profilden dürtme at
        if (opsRes.rows.length === 0 && isZeroCoin) {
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
            return;
        }

        // Bu oturumda hafızada bekleyen veya yeni kullanılan operatörleri de filtrele
        const unusedOps = opsRes.rows.filter(op => !session.usedOpIds.has(op.id.toString()));
        const candidateOps = unusedOps.length > 0 ? unusedOps : opsRes.rows;

        // Rastgele 1 operatör seç
        const selectedOp = candidateOps[Math.floor(Math.random() * candidateOps.length)];
        session.usedOpIds.add(selectedOp.id.toString());

        // 3. Mesaj metnini seç (0 coinde coin aldırmaya yönelik doğal dürtme mesajı - aynı kullanıcıya asla tekrar atma)
        const messagePool = isZeroCoin
            ? ZERO_COIN_NUDGE_MESSAGES
            : (isFirstRound ? REALISTIC_FIRST_MESSAGES : REALISTIC_ONGOING_MESSAGES);
        const backupPool = isZeroCoin
            ? REALISTIC_ONGOING_MESSAGES
            : (isFirstRound ? REALISTIC_ONGOING_MESSAGES : REALISTIC_FIRST_MESSAGES);
        const msgText = await pickUnusedMessageForUser(userId, messagePool, backupPool);

        if (isZeroCoin) {
            await db.query('UPDATE users SET last_zero_coin_nudge_at = NOW() WHERE id = $1', [userId]).catch(() => {});
        }

        // 4. Sohbet kaydı oluştur veya bul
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

        // 5. Mesajı veritabanına ekle
        await ensureMessageAttributionColumns();
        const msgResult = await db.query(
            'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
            [chatId, selectedOp.id, msgText, 'text', 'auto_message']
        );
        const savedMsg = msgResult.rows[0];

        // 6. Sohbeti ve son otomatik mesaj zamanını güncelle
        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [msgText, chatId]
        );
        await db.query(
            'UPDATE users SET last_auto_message_at = NOW() WHERE id = $1',
            [userId]
        );

        // 7. Socket.IO Canlı Bildirimleri
        if (io) {
            const msgToEmit = {
                ...savedMsg,
                chat_id: chatId.toString(),
                sender_name: selectedOp.display_name,
                sender_username: selectedOp.username,
                sender_avatar: selectedOp.avatar_url,
                created_at: savedMsg.created_at || new Date().toISOString()
            };

            // Sohbet odasındaysa mesaj anında düşer
            io.to(chatId.toString()).emit('receive_message', msgToEmit);

            // Sohbetler listesindeyse konuşma en üste zıplar, okunmamış rozeti güncellenir
            io.to(userIdStr).emit('new_message', msgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatId.toString(),
                last_message: msgText,
                last_message_at: new Date()
            });

            console.log(`[AUTO-MSG] Gönderildi: [${selectedOp.display_name}] (${selectedOp.id}) -> Kullanıcı ${user.username} (${userId}): "${msgText}"`);
        }
        onChatMessagePersisted({ chatId, senderId: selectedOp.id, contentType: 'text', io }).catch(() => {});

        // 8. Push Bildirimi (Yalnızca kullanıcı aktif sokette değilse gönder; uygulama içindeyken boğma)
        if (!activeUserSessions.has(userIdStr)) {
            sendPushNotification(userId, {
                title: selectedOp.display_name,
                body: msgText,
                data: {
                    chatId: chatId.toString(),
                    senderId: selectedOp.id.toString(),
                    senderName: selectedOp.display_name,
                    senderAvatar: selectedOp.avatar_url,
                    type: 'message'
                }
            }).catch(() => {});
        }

    } catch (err) {
        console.error('[AUTO-MSG ERROR]:', err.message);
    }
}

/**
 * Kullanıcı ana uygulamadayken süreci başlatır
 * Yalnızca onboarding tamamlandıysa ve kullanıcı gerçekten uygulamadaysa çalışır.
 */
async function startUserAutoEngagement(io, userId, socketId) {
    if (!userId) return;
    const userIdStr = userId.toString();

    try {
        await ensureZeroCoinNudgeColumn();
        // Kullanıcının onboarding ve bakiye durumunu kontrol et
        const check = await db.query(
            'SELECT onboarding_completed, role, gender, balance, last_zero_coin_nudge_at FROM users WHERE id = $1',
            [userId]
        );
        if (check.rows.length === 0) return;
        if (check.rows[0].role !== 'user') return;
        if (isFemaleGender(check.rows[0].gender)) return;

        // Henüz profil açma adımlarındaysa başlatma!
        if (check.rows[0].onboarding_completed !== true) {
            console.log(`[AUTO-ENGAGEMENT] Kullanıcı ${userIdStr} onboarding tamamlamadığı için bekletiliyor.`);
            return;
        }

        const isZeroCoin = parseFloat(check.rows[0].balance || 0) <= 0;
        const lastNudgeAt = check.rows[0].last_zero_coin_nudge_at ? new Date(check.rows[0].last_zero_coin_nudge_at).getTime() : 0;
        const canSendFastNudge = isZeroCoin && (Date.now() - lastNudgeAt >= 60 * 60 * 1000);

        let session = activeUserSessions.get(userIdStr);
        if (!session) {
            session = {
                socketIds: new Set(),
                timers: new Set(),
                intervalId: null,
                usedOpIds: new Set()
            };
            activeUserSessions.set(userIdStr, session);
        }

        session.socketIds.add(socketId);

        // Eğer zaten zamanlayıcılar çalışıyorsa tekrar başlatma
        if (session.timers.size > 0 || session.intervalId) {
            return;
        }

        console.log(`[AUTO-ENGAGEMENT] Başlatıldı (${isZeroCoin ? '0 Coin Dürtme' : 'Doğal Akış'}): Kullanıcı ID ${userIdStr}`);

        // --- 0 COİN AKTİF KULLANICI DÜRTME ---
        if (canSendFastNudge) {
            const nudgeDelay = Math.floor(Math.random() * 45000) + 45000; // 45 - 90 saniye
            const nudgeTimer = setTimeout(async () => {
                session.timers.delete(nudgeTimer);
                if (activeUserSessions.has(userIdStr)) {
                    await sendSingleAutoMessage(io, userIdStr, false, { forceZeroCoinNudge: true });
                }
            }, nudgeDelay);
            session.timers.add(nudgeTimer);
        }

        // --- 1. AŞAMA: DOĞAL VE BOĞMAYAN BAŞLANGIÇ ---
        // 1. Mesaj: 2 - 3 dakika sonra
        // 2. Mesaj: 12 - 16 dakika sonra (farklı kişiden)
        const initialDelays = canSendFastNudge
            ? [
                Math.floor(Math.random() * 240000) + 720000  // 12 - 16 dakika
              ]
            : [
                Math.floor(Math.random() * 60000) + 120000,  // 2 - 3 dakika
                Math.floor(Math.random() * 240000) + 720000  // 12 - 16 dakika
              ];

        initialDelays.forEach((delay) => {
            const timer = setTimeout(async () => {
                session.timers.delete(timer);
                if (activeUserSessions.has(userIdStr)) {
                    await sendSingleAutoMessage(io, userIdStr, true);
                }
            }, delay);
            session.timers.add(timer);
        });

        // --- 2. AŞAMA: UYGULAMADA KALDIĞI SÜRECE SAKİN AKIŞ ---
        // Her 20 - 30 dakikada bir, tek bir yeni ve farklı kişiden mesaj
        const ONGOING_INTERVAL = (Math.floor(Math.random() * 11) + 20) * 60 * 1000; // 20 - 30 dakika

        session.intervalId = setInterval(async () => {
            if (!activeUserSessions.has(userIdStr) || session.socketIds.size === 0) {
                clearInterval(session.intervalId);
                session.intervalId = null;
                return;
            }

            console.log(`[AUTO-ENGAGEMENT] Devam döngüsü tetiklendi: Kullanıcı ID ${userIdStr}`);
            await sendSingleAutoMessage(io, userIdStr, false);

        }, ONGOING_INTERVAL);

    } catch (err) {
        console.error('[AUTO-ENGAGEMENT START ERROR]:', err.message);
    }
}

/**
 * Kullanıcı onboarding'i bitirdiğinde (PUT /profile) tetiklenebilir
 */
function onUserCompletedOnboarding(io, userId) {
    if (!userId) return;
    const userIdStr = userId.toString();
    const session = activeUserSessions.get(userIdStr);
    // Eğer socket açıksa hemen zamanlayıcıları başlat
    if (session && session.socketIds.size > 0) {
        startUserAutoEngagement(io, userId, Array.from(session.socketIds)[0]);
    }
}

// Dışarıdaki (uygulamada olmayan) kullanıcıları geri çağırmak için kanca (hook) mesajları
const OFFLINE_HOOK_MESSAGES = [
    "selam buralarda mısın seni merak ettim",
    "profilin aklımda kaldı hala uyanık mısın",
    "nerelerdesin ya biraz sohbet edelim mi",
    "az önce fotoğrafına baktım çok tatlısın",
    "buralar sensiz çok sıkıcı geldi bi yazsana",
    "uyumadıysan biraz konuşalım mı çok sıkıldım"
];

/**
 * Uygulamada olmayan kullanıcılara periyodik olarak kanca (hook) bildirimi gönderir.
 * Kullanıcıyı uygulamaya geri çekmek için operatör ağzından mesaj + push atar.
 */
async function runOfflineHookNotifications(io) {
    try {
        // En az 2 saattir uygulamada olmayan, son 24 saatte otomatik hook almamış, push_token sahibi aktif kullanıcılar
        const usersRes = await db.query(`
            SELECT id, username, display_name, gender, push_token
            FROM users
            WHERE role = 'user'
              AND account_status = 'active'
              AND onboarding_completed = true
              AND ${NON_FEMALE_USER_SQL('')}
              AND ${PUSH_TOKEN_VALID_SQL('')}
              AND COALESCE(last_login_at, created_at) < NOW() - INTERVAL '2 hours'
              AND (last_auto_message_at IS NULL OR last_auto_message_at < NOW() - INTERVAL '24 hours')
            ORDER BY last_auto_message_at ASC NULLS FIRST
            LIMIT 25
        `);

        if (usersRes.rows.length === 0) return { processed: 0, sent: 0 };

        let sentCount = 0;

        for (const u of usersRes.rows) {
            if (isFemaleGender(u.gender)) continue;
            const userIdStr = u.id.toString();
            // Halen aktif socket oturumu varsa (uygulamadaysa) offline hook gönderme
            const activeSession = activeUserSessions.get(userIdStr);
            if (activeSession && activeSession.socketIds.size > 0) continue;

            const userGenderRaw = (u.gender || 'erkek').toLowerCase();
            const userGender = (userGenderRaw === 'male' || userGenderRaw === 'erkek') ? 'erkek' : 'kadin';
            const targetGender = userGender === 'kadin' ? 'erkek' : 'kadin';

            // Bu kullanıcıya daha önce mesaj atmamış aktif operatörü seç; yoksa herhangi aktif operatörü al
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
            const hookText = await pickUnusedMessageForUser(u.id, OFFLINE_HOOK_MESSAGES, REALISTIC_FIRST_MESSAGES);

            // Sohbeti bul veya aç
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

            // Önce Push Bildirimi dene; uygulama silinmişse mesaj/sohbet yazmadan çık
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

            // Sohbet son mesajını güncelle ve mesajı veritabanına yaz
            await db.query(
                'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
                [hookText, chatId]
            );
            await ensureMessageAttributionColumns();
            await db.query(
                'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW())',
                [chatId, op.id, hookText, 'text', 'auto_message']
            );
            onChatMessagePersisted({ chatId, senderId: op.id, contentType: 'text', io: null }).catch(() => {});

            // Spam önleme zaman damgasını güncelle
            await db.query('UPDATE users SET last_auto_message_at = NOW() WHERE id = $1', [u.id]);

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
    startUserAutoEngagement,
    stopUserAutoEngagement,
    onUserCompletedOnboarding,
    sendSingleAutoMessage,
    runOfflineHookNotifications,
    getActiveCustomerIds
};
