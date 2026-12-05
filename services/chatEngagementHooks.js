const { recordChatStreakOnMessage } = require('./chatStreakService');
const { recordChatIntimacyOnMessage } = require('./chatIntimacyService');

/**
 * Unified post-message engagement hook so every message source (socket, REST, AI, promo)
 * updates chat streaks and intimacy levels consistently without blocking delivery.
 */
async function onChatMessagePersisted({ chatId, senderId, contentType = 'text', giftCost = 0, contentLength = 0, io = null }) {
    try {
        await Promise.all([
            recordChatStreakOnMessage({
                chatId,
                senderId,
                contentType,
                giftCost,
                io,
            }),
            recordChatIntimacyOnMessage({
                chatId,
                contentType,
                giftCost,
                contentLength,
                io,
            }),
        ]);
    } catch (err) {
        console.error('[CHAT_HOOK] Error in onChatMessagePersisted:', err.message);
    }
}

module.exports = {
    onChatMessagePersisted,
};
