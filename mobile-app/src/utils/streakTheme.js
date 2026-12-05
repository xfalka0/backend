export function getStreakAppearance(streakCount = 0, tier = null) {
    const count = Number(streakCount || 0);
    if (count < 1) return null;

    const resolvedTier = tier || (
        count >= 14 ? 'diamond'
        : count >= 7 ? 'gold'
        : count >= 3 ? 'fire'
        : 'spark'
    );

    if (resolvedTier === 'diamond') {
        return {
            tier: 'diamond',
            colors: ['#0ea5e9', '#6366f1'],
            borderColor: 'rgba(56, 189, 248, 0.6)',
            glowBg: 'rgba(56, 189, 248, 0.14)',
            textColor: '#e0f2fe',
            icon: 'diamond',
            iconColor: '#7dd3fc',
            label: `${count}g`,
            title: `${count} Günlük Elmas Seri`,
        };
    }
    if (resolvedTier === 'gold') {
        return {
            tier: 'gold',
            colors: ['#f59e0b', '#ea580c'],
            borderColor: 'rgba(251, 191, 36, 0.6)',
            glowBg: 'rgba(245, 158, 11, 0.14)',
            textColor: '#fef3c7',
            icon: 'flame',
            iconColor: '#fde68a',
            label: `${count}g`,
            title: `${count} Günlük Altın Seri`,
        };
    }
    if (resolvedTier === 'fire') {
        return {
            tier: 'fire',
            colors: ['#f97316', '#ec4899'],
            borderColor: 'rgba(249, 115, 22, 0.55)',
            glowBg: 'rgba(249, 115, 22, 0.12)',
            textColor: '#ffedd5',
            icon: 'flame',
            iconColor: '#fdba74',
            label: `${count}g`,
            title: `${count} Günlük Ateş Seri`,
        };
    }

    return {
        tier: 'spark',
        colors: ['#fb7185', '#f43f5e'],
        borderColor: 'rgba(251, 113, 133, 0.45)',
        glowBg: 'rgba(244, 63, 94, 0.1)',
        textColor: '#ffe4e6',
        icon: 'flame',
        iconColor: '#fda4af',
        label: `${count}g`,
        title: `${count} Günlük Seri`,
    };
}

