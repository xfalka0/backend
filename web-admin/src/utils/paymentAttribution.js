/**
 * Shared attribution presentation helpers for Payments, Dashboard, and live purchase toasts.
 */

export function formatAttributionMessage(type, content) {
    const t = String(type || 'text').toLowerCase();
    const text = String(content || '').trim();
    if (t === 'locked_image') return '🔒 Kilitli Fotoğraf';
    if (t === 'locked_video') return '🔒 Kilitli Video';
    if (t === 'image' || text.includes('{"assetId"')) return '📷 Fotoğraf';
    if (t === 'video' || text.includes('{"type":"video"')) return '🎥 Video';
    if (t === 'audio' || text.includes('{"duration"')) return '🎤 Sesli Mesaj';
    if (t === 'location' || text.includes('{"latitude"')) return '📍 Konum';
    if (t === 'gift') return '🎁 Hediye';
    if (!text) return 'Mesaj içeriği yok';
    return text;
}

export function getAttributionSenderMeta(row) {
    if (!row) return null;
    const source = String(row.attr_source || '').toLowerCase();
    const staffIdentity = row.attr_staff_email || row.attr_staff_username || row.attr_staff_name;
    if (staffIdentity) {
        return {
            icon: '👤',
            label: staffIdentity,
            badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
            subLabel: 'Personel',
        };
    }
    if (source === 'system' || source === 'organic') {
        return {
            icon: '🌐',
            label: 'Sistem',
            badgeClass: 'bg-slate-700/60 text-slate-300 border-white/10',
        };
    }
    if (source === 'ai') {
        return {
            icon: '🤖',
            label: 'AI Asistan',
            badgeClass: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
        };
    }
    if (source === 'auto_message') {
        return {
            icon: '⚡',
            label: 'Oto Mesaj',
            badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        };
    }
    if (source === 'locked_promo') {
        return {
            icon: '🔒',
            label: 'Kilitli Foto Promo',
            badgeClass: 'bg-pink-500/15 text-pink-300 border-pink-500/30',
        };
    }
    if (source === 'numara_hook') {
        return {
            icon: '📞',
            label: 'Numara Onay',
            badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
        };
    }
    if (source === 'top_buyers') {
        return {
            icon: '🎯',
            label: 'VIP Dürtme',
            badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        };
    }
    if (source === 'scheduled') {
        return {
            icon: '⏰',
            label: 'Zamanlanmış',
            badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
        };
    }
    const managerIdentity = row.attr_manager_email || row.attr_manager_name;
    if (managerIdentity) {
        return {
            icon: '👤',
            label: `${managerIdentity} (Atanan)`,
            badgeClass: 'bg-slate-700/60 text-slate-300 border-white/10',
        };
    }
    return null;
}

