/**
 * Moderation & Security Content Filter
 * Detects Turkish phone numbers (e.g. 05xx, +90, spaced/formatted digits),
 * links, external social media handles (instagram, whatsapp, t.me), and prohibited words.
 */

// Turkish Phone Number Patterns (05xx, +90, 5xx with spaces, dots, dashes)
const PHONE_REGEX = /(?:\+?90\s*|0)?\s*5\d{2}[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/gi;

// Digit sequence detection (e.g., 0 5 5 5 1 2 3 4 5 6 7 or masked numbers)
const MASKED_PHONE_REGEX = /(?:0\s*5|5)\s*(?:\d\s*){9}/gi;

// Social media & external messaging links
const SOCIAL_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:instagram\.com|ig:|wa\.me|t\.me|telegram\.me|whatsapp|kik|snapchat|snap:)/gi;

// General URL regex
const URL_REGEX = /(?:https?:\/\/|www\.)[^\s/$.?#].[^\s]*/gi;

/**
 * Validates text for security violations (phone numbers, social handles, URLs).
 * @param {string} text Input text (e.g., bio, display name, status)
 * @returns {{ isClean: boolean, reason: string | null }} Validation result
 */
function checkProfileText(text) {
    if (!text || typeof text !== 'string') {
        return { safe: true, reason: null };
    }

    const cleanText = text.trim();
    if (!cleanText) {
        return { safe: true, reason: null };
    }

    // Check direct phone numbers
    if (PHONE_REGEX.test(cleanText) || MASKED_PHONE_REGEX.test(cleanText)) {
        return {
            safe: false,
            reason: 'Profilinizde telefon numarası paylaşılması güvenlik kuralları gereği yasaktır.'
        };
    }

    // Check social media handles and links
    if (SOCIAL_LINK_REGEX.test(cleanText) || URL_REGEX.test(cleanText)) {
        return {
            safe: false,
            reason: 'Profilinizde harici platform linki veya iletişim bilgisi paylaşılması yasaktır.'
        };
    }

    return { safe: true, reason: null };
}

const { getGeminiApiKeys } = require('../services/aiChatService');

const NSFW_REJECT_REASON = 'Topluluk kurallarına aykırı (+18 / müstehcen içerik) tespit edildiği için bu fotoğraf yüklenemez.';
const SAFE_AVATAR_HOSTS = ['ui-avatars.com', 'via.placeholder.com', 'api.dicebear.com'];

async function fetchImageInlineData(imageUrl, timeoutMs = 5000) {
    if (!imageUrl || typeof imageUrl !== 'string') return null;
    const trimmed = imageUrl.trim();

    if (trimmed.startsWith('data:image/')) {
        const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) return null;
        return { mimeType: match[1], data: match[2] };
    }

    if (!/^https?:\/\//i.test(trimmed)) return null;
    if (SAFE_AVATAR_HOSTS.some((h) => trimmed.toLowerCase().includes(h))) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(trimmed, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) return null;
        const contentType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
        if (!contentType.startsWith('image/')) return null;
        const arrayBuf = await res.arrayBuffer();
        if (!arrayBuf || arrayBuf.byteLength === 0 || arrayBuf.byteLength > 6 * 1024 * 1024) return null;
        return {
            mimeType: contentType,
            data: Buffer.from(arrayBuf).toString('base64')
        };
    } catch (_) {
        clearTimeout(timer);
        return null;
    }
}

async function checkImageNsfwWithGemini(imageUrl) {
    const keys = typeof getGeminiApiKeys === 'function' ? getGeminiApiKeys() : [];
    if (!keys || keys.length === 0) return { safe: true, reason: null };

    const inlineData = await fetchImageInlineData(imageUrl);
    if (!inlineData) return { safe: true, reason: null };

    const models = ['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
    const requestBody = {
        contents: [{
            role: 'user',
            parts: [
                {
                    text: 'Sen bir sosyal uygulama profil fotoğrafı moderasyon filtresisin. Bu görseli analiz et. Görselde cinsel organ, +18 pornografik içerik, tamamen çıplaklık, açık meme/kalça teşhiri veya müstehcen cinsel eylem varsa {"safe": false, "reason": "kısa açıklama"} döndür. Normal yüz, selfie, günlük kıyafetli poz veya normal mayo/bikini plaj fotoğrafı güvenlidir: {"safe": true, "reason": null}. Sadece JSON döndür.'
                },
                { inlineData }
            ]
        }],
        generationConfig: {
            temperature: 0,
            maxOutputTokens: 120,
            responseMimeType: 'application/json'
        },
        safetySettings: [
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_LOW_AND_ABOVE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' }
        ]
    };

    for (const key of keys) {
        for (const model of models) {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            try {
                const res = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: controller.signal,
                    body: JSON.stringify(requestBody)
                });
                clearTimeout(timer);
                if (!res.ok) continue;

                const data = await res.json();
                const blockReason = data?.promptFeedback?.blockReason;
                const finishReason = data?.candidates?.[0]?.finishReason;
                if (
                    blockReason === 'SEXUALLY_EXPLICIT' ||
                    blockReason === 'PROHIBITED_CONTENT' ||
                    blockReason === 'SAFETY' ||
                    finishReason === 'SAFETY' ||
                    finishReason === 'PROHIBITED_CONTENT'
                ) {
                    return { safe: false, reason: NSFW_REJECT_REASON };
                }

                const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
                const jsonMatch = text.match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                    const parsed = JSON.parse(jsonMatch[0]);
                    if (parsed && parsed.safe === false) {
                        return { safe: false, reason: NSFW_REJECT_REASON };
                    }
                    if (parsed && parsed.safe === true) {
                        return { safe: true, reason: null };
                    }
                }
            } catch (err) {
                clearTimeout(timer);
                console.warn('[MODERATION] Gemini vision scan skipped:', err.message);
            }
        }
    }

    return { safe: true, reason: null };
}

/**
 * Validates image URL, metadata, and AI +18/NSFW vision safety.
 * @param {string} imageUrl URL of the uploaded image
 * @returns {Promise<{ safe: boolean, reason: string | null }>} Validation result
 */
async function checkPhotoSecurity(imageUrl) {
    if (!imageUrl || typeof imageUrl !== 'string') {
        return { safe: true, reason: null };
    }

    const trimmedUrl = imageUrl.trim().toLowerCase();
    
    // Check supported image formats
    const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.heic'];
    const hasValidExt = validExtensions.some(ext => trimmedUrl.includes(ext)) || trimmedUrl.startsWith('data:image/') || trimmedUrl.includes('cloudinary') || trimmedUrl.includes('ui-avatars.com');

    if (!hasValidExt) {
        return {
            safe: false,
            reason: 'Lütfen yalnızca geçerli bir görsel dosyası (JPG, PNG, WEBP) yükleyiniz.'
        };
    }

    // Check for suspicious non-image script injection
    if (trimmedUrl.includes('<script>') || trimmedUrl.includes('javascript:')) {
        return {
            safe: false,
            reason: 'Geçersiz görsel formatı taptandı.'
        };
    }

    return await checkImageNsfwWithGemini(imageUrl);
}

module.exports = {
    checkProfileText,
    checkPhotoSecurity,
    checkImageNsfwWithGemini,
    PHONE_REGEX,
    SOCIAL_LINK_REGEX
};
