import { useEffect, useRef } from 'react';
import io from 'socket.io-client';
import { useAuth } from '../context/AuthContext';
import { canAccessChatsRole } from '../utils/mobile';
import {
    isMessageSoundEnabled,
    playMessageNotificationSound,
    unlockPaymentAudio,
} from '../utils/paymentSound';

const SOCKET_URL =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? 'http://localhost:5000'
        : window.location.origin;

/**
 * Plays a crisp notification chime across the admin/staff panel when a customer
 * sends a message that requires human attention.
 * Strictly SILENT when:
 *  - AI replies (`sender_source === 'ai'`)
 *  - Staff/system/auto messages are emitted (`sender_source !== 'user'` or `sent_by_staff_id != null`)
 *  - The incoming customer message will be auto-answered by AI (`will_be_answered_by_ai === true`)
 */
export default function MessageSoundListener() {
    const { user, token } = useAuth();
    const canHearMessages = canAccessChatsRole(user?.role);
    const seenMsgIdsRef = useRef(new Set());
    const lastPlayedAtRef = useRef(0);

    useEffect(() => {
        if (!canHearMessages) return;
        const unlock = () => unlockPaymentAudio();
        window.addEventListener('pointerdown', unlock, { passive: true });
        window.addEventListener('keydown', unlock, { passive: true });
        return () => {
            window.removeEventListener('pointerdown', unlock);
            window.removeEventListener('keydown', unlock);
        };
    }, [canHearMessages]);

    useEffect(() => {
        if (!canHearMessages || !token) return;

        const socket = io(SOCKET_URL, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            auth: { token, client: 'web-admin' },
            query: { token, client: 'web-admin' },
        });

        socket.on('admin_notification', (msg) => {
            if (!msg) return;
            if (!isMessageSoundEnabled()) return;

            // Never chime for AI replies, staff replies, auto messages, or any non-customer message
            const src = String(msg.sender_source || '').toLowerCase();
            if (src && src !== 'user') return;
            if (msg.sent_by_staff_id != null) return;
            if (msg.is_from_customer === false) return;

            // Never chime if AI will automatically reply to this customer message
            if (msg.will_be_answered_by_ai === true) return;

            const msgId = msg.id != null ? String(msg.id) : null;
            if (msgId) {
                if (seenMsgIdsRef.current.has(msgId)) return;
                seenMsgIdsRef.current.add(msgId);
                if (seenMsgIdsRef.current.size > 150) {
                    const first = seenMsgIdsRef.current.values().next().value;
                    seenMsgIdsRef.current.delete(first);
                }
            }

            // Soft throttle so rapid burst messages don't stack loudly
            const now = Date.now();
            if (now - lastPlayedAtRef.current < 700) return;
            lastPlayedAtRef.current = now;

            playMessageNotificationSound();
        });

        return () => {
            socket.off('admin_notification');
            socket.disconnect();
        };
    }, [canHearMessages, token]);

    return null;
}

