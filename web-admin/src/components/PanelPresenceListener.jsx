import { useEffect } from 'react';
import io from 'socket.io-client';
import { useAuth } from '../context/AuthContext';
import { canAccessChatsRole } from '../utils/mobile';

const SOCKET_URL =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? 'http://localhost:5000'
        : window.location.origin;

export default function PanelPresenceListener() {
    const { user, token } = useAuth();
    const isPanelMember = canAccessChatsRole(user?.role);

    useEffect(() => {
        if (!isPanelMember || !token) return;

        const socket = io(SOCKET_URL, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            auth: { token, client: 'web-admin' },
            query: { token, client: 'web-admin' },
        });

        const sendHeartbeat = () => {
            if (socket.connected) {
                socket.emit('panel_heartbeat');
            }
        };

        socket.on('connect', () => {
            socket.emit('panel_active');
        });

        const intervalId = setInterval(sendHeartbeat, 25000);
        const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
                sendHeartbeat();
            }
        };

        window.addEventListener('focus', sendHeartbeat);
        document.addEventListener('visibilitychange', handleVisibility);

        return () => {
            clearInterval(intervalId);
            window.removeEventListener('focus', sendHeartbeat);
            document.removeEventListener('visibilitychange', handleVisibility);
            if (socket.connected) {
                socket.emit('panel_inactive');
            }
            socket.disconnect();
        };
    }, [isPanelMember, token]);

    return null;
}
