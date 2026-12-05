export function getIntimacyAppearance(level = 1) {
    const safeLevel = Math.max(1, Number(level || 1));

    if (safeLevel >= 4) {
        return {
            level: 4,
            key: 'ozel_bag',
            title: 'Özel Bağ',
            icon: 'sparkles',
            colors: ['#f59e0b', '#ec4899'],
            badgeBg: 'rgba(245, 158, 11, 0.16)',
            borderColor: 'rgba(251, 191, 36, 0.55)',
            textColor: '#fde68a',
            iconColor: '#fbbf24',
        };
    }

    if (safeLevel === 3) {
        return {
            level: 3,
            key: 'yakinlasma',
            title: 'Yakınlaşma',
            icon: 'heart',
            colors: ['#a855f7', '#ec4899'],
            badgeBg: 'rgba(168, 85, 247, 0.16)',
            borderColor: 'rgba(192, 132, 252, 0.55)',
            textColor: '#f3e8ff',
            iconColor: '#f472b6',
        };
    }

    if (safeLevel === 2) {
        return {
            level: 2,
            key: 'samimiyet',
            title: 'Samimiyet',
            icon: 'heart-half',
            colors: ['#ec4899', '#f472b6'],
            badgeBg: 'rgba(236, 72, 153, 0.16)',
            borderColor: 'rgba(244, 114, 182, 0.5)',
            textColor: '#fce7f3',
            iconColor: '#f472b6',
        };
    }

    return {
        level: 1,
        key: 'tanisma',
        title: 'Tanışma',
        icon: 'heart-outline',
        colors: ['#64748b', '#94a3b8'],
        badgeBg: 'rgba(148, 163, 184, 0.14)',
        borderColor: 'rgba(148, 163, 184, 0.35)',
        textColor: '#e2e8f0',
        iconColor: '#cbd5e1',
    };
}

