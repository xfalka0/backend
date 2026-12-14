const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { GoogleAuth } = require('google-auth-library');
const { Expo } = require('expo-server-sdk');
const db = require('../db');

const expo = new Expo();
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

const TR_TZ = 'Europe/Istanbul';
const MESSAGE_PUSH_COOLDOWN_MS = 8 * 60 * 60 * 1000; // İki mesaj bildirimi arası en az 8 saat
const MESSAGE_PUSH_DAILY_MAX = 2; // Günde en fazla 2 özet mesaj bildirimi

let cachedServiceAccount = undefined;
let cachedGoogleAuth = null;
let pushThrottleColumnsPromise = null;

async function ensurePushThrottleColumns() {
    if (!pushThrottleColumnsPromise) {
        pushThrottleColumnsPromise = (async () => {
            try {
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_msg_push_at TIMESTAMPTZ');
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS msg_push_day TEXT');
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS msg_push_day_count INTEGER DEFAULT 0');
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS push_permission_status VARCHAR(32)');
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS push_permission_updated_at TIMESTAMPTZ');
                await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS push_unregistered_at TIMESTAMPTZ');
            } catch (err) {
                pushThrottleColumnsPromise = null;
                throw err;
            }
        })();
    }
    return pushThrottleColumnsPromise;
}

function getIstanbulClockNow() {
    const trNow = new Date(new Date().toLocaleString('en-US', { timeZone: TR_TZ }));
    const y = trNow.getFullYear();
    const m = String(trNow.getMonth() + 1).padStart(2, '0');
    const d = String(trNow.getDate()).padStart(2, '0');
    return {
        hour: trNow.getHours(),
        todayStr: `${y}-${m}-${d}`,
    };
}

/**
 * Loads Firebase Service Account credentials from env vars or gitignored local JSON file.
 */
function loadFirebaseServiceAccount() {
    if (cachedServiceAccount !== undefined) {
        return cachedServiceAccount;
    }

    const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    if (rawJson) {
        try {
            const parsed = JSON.parse(rawJson);
            if (parsed.project_id && parsed.client_email && parsed.private_key) {
                cachedServiceAccount = {
                    ...parsed,
                    private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
                };
                return cachedServiceAccount;
            }
        } catch (err) {
            console.error('[NOTIFY ERROR] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:', err.message);
        }
    }

    const envProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
    const envClientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
    const envPrivateKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
    if (envProjectId && envClientEmail && envPrivateKey) {
        cachedServiceAccount = {
            project_id: envProjectId,
            client_email: envClientEmail,
            private_key: envPrivateKey.replace(/\\n/g, '\n'),
        };
        return cachedServiceAccount;
    }

    const candidatePaths = [
        process.env.FIREBASE_SERVICE_ACCOUNT_PATH,
        path.join(__dirname, '../firebase-service-account.json'),
    ].filter(Boolean);

    for (const filePath of candidatePaths) {
        try {
            if (fs.existsSync(filePath)) {
                const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                if (parsed.project_id && parsed.client_email && parsed.private_key) {
                    cachedServiceAccount = {
                        ...parsed,
                        private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
                    };
                    return cachedServiceAccount;
                }
            }
        } catch (err) {
            console.error('[NOTIFY ERROR] Failed reading Firebase JSON file:', err.message);
        }
    }

    cachedServiceAccount = null;
    return null;
}

/**
 * Acquires an OAuth2 Bearer access token for Firebase Cloud Messaging HTTP v1 API.
 */
async function getFcmAccessToken(serviceAccount) {
    if (!cachedGoogleAuth) {
        cachedGoogleAuth = new GoogleAuth({
            credentials: {
                client_email: serviceAccount.client_email,
                private_key: serviceAccount.private_key,
            },
            scopes: [FCM_SCOPE],
        });
    }
    const client = await cachedGoogleAuth.getClient();
    const tokenResponse = await client.getAccessToken();
    return typeof tokenResponse === 'string' ? tokenResponse : tokenResponse?.token;
}

/**
 * Serializes notification payload data values to strings as required by FCM HTTP v1.
 */
function sanitizeFcmData(data) {
    const clean = {};
    if (!data || typeof data !== 'object') return clean;
    for (const [key, val] of Object.entries(data)) {
        if (val !== undefined && val !== null) {
            clean[String(key)] = typeof val === 'string' ? val : String(val);
        }
    }
    return clean;
}

/**
 * Sends a notification directly via Firebase Cloud Messaging HTTP v1 API using a raw FCM device token.
 */
async function sendDirectFcmNotification(userId, fcmToken, { title, body, data, channelId = 'default', collapseTag = null }) {
    const serviceAccount = loadFirebaseServiceAccount();
    if (!serviceAccount) {
        console.error('[NOTIFY ERROR] Firebase service account credentials missing for direct FCM push.');
        return { sent: false, reason: 'missing_firebase_credentials' };
    }

    try {
        const accessToken = await getFcmAccessToken(serviceAccount);
        if (!accessToken) {
            return { sent: false, reason: 'fcm_access_token_unavailable' };
        }

        const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(serviceAccount.project_id)}/messages:send`;
        const payload = {
            message: {
                token: fcmToken,
                notification: {
                    title: String(title || ''),
                    body: String(body || ''),
                },
                android: {
                    priority: 'HIGH',
                    ttl: '86400s',
                    notification: {
                        icon: 'notification_icon',
                        color: '#EC4899',
                        channel_id: String(channelId || 'default'),
                        sound: 'default',
                        ...(collapseTag ? { tag: String(collapseTag) } : {}),
                    },
                },
                apns: {
                    payload: {
                        aps: {
                            sound: 'default',
                        },
                    },
                },
                data: sanitizeFcmData(data),
            },
        };

        const response = await axios.post(url, payload, {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            timeout: 8000,
        });

        return { sent: true, provider: 'fcm_v1', messageName: response.data?.name };
    } catch (err) {
        const errData = err.response?.data?.error;
        const details = Array.isArray(errData?.details) ? errData.details : [];
        const fcmErrorCode = details.find((d) => d.errorCode)?.errorCode || errData?.status;

        console.error(`[NOTIFY ERROR] FCM v1 error for user ${userId}:`, errData?.message || err.message, fcmErrorCode || '');

        const isUninstalled = fcmErrorCode === 'UNREGISTERED' || fcmErrorCode === 'NOT_FOUND';
        if (isUninstalled) {
            await ensurePushThrottleColumns().catch(() => {});
            await db.query('UPDATE users SET push_token = NULL, push_unregistered_at = NOW() WHERE id::text = $1::text', [String(userId)]).catch(() => {});
            await db.query(
                `INSERT INTO activities (user_id, action_type, description)
                 VALUES ($1, 'push_unregistered', $2)`,
                [userId, `FCM push token geçersiz/silindi (${fcmErrorCode})`]
            ).catch(() => {});
            console.log(`[NOTIFY] Cleared unregistered FCM token for user ${userId}`);
        }

        return { sent: false, uninstalled: isUninstalled, provider: 'fcm_v1', error: errData?.message || err.message, errorCode: fcmErrorCode };
    }
}

/**
 * Sends a push notification to a user.
 * Uses direct Firebase FCM HTTP v1 for native device tokens and Expo Push Service for legacy ExpoPushToken values.
 */
const sendPushNotification = async (userId, { title, body, data, channelId = 'default', bypassThrottle = false, rawContent = false }) => {
    try {
        const isMessagePush = (data?.type || 'message') === 'message' && channelId !== 'calls';

        if (isMessagePush && !bypassThrottle) {
            const { hour, todayStr } = getIstanbulClockNow();
            // 00:00 - 09:00 TR sessiz saatler: gece bildirim gönderme
            if (hour >= 0 && hour < 9) {
                return { sent: false, reason: 'quiet_hours' };
            }

            await ensurePushThrottleColumns();
            const userRes = await db.query(
                'SELECT push_token, last_msg_push_at, msg_push_day, COALESCE(msg_push_day_count, 0) AS msg_push_day_count FROM users WHERE id::text = $1::text',
                [String(userId)]
            );
            const row = userRes.rows[0];
            const pushToken = row?.push_token;
            if (!pushToken || typeof pushToken !== 'string' || !pushToken.trim()) {
                return { sent: false, reason: 'invalid_or_missing_token' };
            }

            const lastPushMs = row.last_msg_push_at ? new Date(row.last_msg_push_at).getTime() : 0;
            if (lastPushMs > 0 && (Date.now() - lastPushMs < MESSAGE_PUSH_COOLDOWN_MS)) {
                return { sent: false, reason: 'cooldown_8h' };
            }
            const todayCount = row.msg_push_day === todayStr ? parseInt(row.msg_push_day_count || 0, 10) : 0;
            if (todayCount >= MESSAGE_PUSH_DAILY_MAX) {
                return { sent: false, reason: 'daily_cap_reached' };
            }

            // Tek özet bildirim metni ("Yeni mesajın var 💬") + tek bildirim etiketi (tekrarları ezer)
            const finalTitle = rawContent ? title : 'Fiora';
            const finalBody = rawContent ? body : 'Yeni mesajın var 💬';
            const cleanToken = pushToken.trim();

            const result = !Expo.isExpoPushToken(cleanToken)
                ? await sendDirectFcmNotification(userId, cleanToken, {
                    title: finalTitle,
                    body: finalBody,
                    data,
                    channelId,
                    collapseTag: 'fiora_messages',
                })
                : await sendExpoPush(userId, cleanToken, {
                    title: finalTitle,
                    body: finalBody,
                    data,
                    channelId,
                });

            if (result?.sent) {
                await db.query(
                    `UPDATE users
                     SET last_msg_push_at = NOW(),
                         msg_push_day = $2,
                         msg_push_day_count = CASE WHEN msg_push_day = $2 THEN COALESCE(msg_push_day_count, 0) + 1 ELSE 1 END
                     WHERE id::text = $1::text`,
                    [String(userId), todayStr]
                ).catch(() => {});
            }

            return result;
        }

        const res = await db.query('SELECT push_token FROM users WHERE id::text = $1::text', [String(userId)]);
        const pushToken = res.rows[0]?.push_token;

        if (!pushToken || typeof pushToken !== 'string' || !pushToken.trim()) {
            return { sent: false, reason: 'invalid_or_missing_token' };
        }

        const cleanToken = pushToken.trim();

        // Direct FCM token (Android/iOS native device token, does not require Expo servers)
        if (!Expo.isExpoPushToken(cleanToken)) {
            return sendDirectFcmNotification(userId, cleanToken, { title, body, data, channelId });
        }

        return sendExpoPush(userId, cleanToken, { title, body, data, channelId });
    } catch (err) {
        console.error('[NOTIFY ERROR] Critical error:', err.message);
        return { sent: false, error: err.message };
    }
};

async function sendExpoPush(userId, cleanToken, { title, body, data, channelId = 'default' }) {
        const messages = [{
            to: cleanToken,
            sound: 'default',
            title,
            body,
            data: data || {},
            channelId,
            priority: 'high',
            ttl: 86400
        }];

        const chunks = expo.chunkPushNotifications(messages);
        const tickets = [];

        for (const chunk of chunks) {
            try {
                const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
                tickets.push(...ticketChunk);
            } catch (error) {
                console.error('[NOTIFY ERROR] Chunk send error:', error.message);
            }
        }

        let uninstalled = false;
        for (const ticket of tickets) {
            if (ticket.status === 'error') {
                console.error(`[NOTIFY ERROR] Expo ticket error for user ${userId}: ${ticket.message}`, ticket.details || '');
                if (ticket.details?.error === 'DeviceNotRegistered') {
                    uninstalled = true;
                    await ensurePushThrottleColumns().catch(() => {});
                    await db.query('UPDATE users SET push_token = NULL, push_unregistered_at = NOW() WHERE id::text = $1::text', [String(userId)]).catch(() => {});
                    await db.query(
                        `INSERT INTO activities (user_id, action_type, description)
                         VALUES ($1, 'push_unregistered', $2)`,
                        [userId, 'Expo push token geçersiz/silindi (DeviceNotRegistered)']
                    ).catch(() => {});
                    console.log(`[NOTIFY] Cleared unregistered push_token for user ${userId}`);
                }
            }
        }

        const anySent = tickets.some((t) => t.status === 'ok');
        return { sent: anySent, uninstalled: uninstalled && !anySent, provider: 'expo', tickets };
}

function PUSH_TOKEN_VALID_SQL(alias = 'u') {
    const prefix = alias ? `${alias}.` : '';
    return `${prefix}push_token IS NOT NULL AND BTRIM(${prefix}push_token) <> ''`;
}

function isUninstalledPushResult(pushResult) {
    return Boolean(
        pushResult &&
        !pushResult.sent &&
        (pushResult.uninstalled || pushResult.reason === 'invalid_or_missing_token')
    );
}

module.exports = {
    sendPushNotification,
    sendDirectFcmNotification,
    loadFirebaseServiceAccount,
    getFcmAccessToken,
    ensurePushThrottleColumns,
    PUSH_TOKEN_VALID_SQL,
    isUninstalledPushResult,
};
