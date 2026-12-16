import React from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    ScrollView,
} from 'react-native';
import FioraLoader from './ui/FioraLoader';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';

const REWARD_COINS = 30;

const ITEM_ICONS = {
    avatar: 'person-circle-outline',
    album: 'images-outline',
    bio: 'document-text-outline',
    city: 'location-outline',
    interests: 'sparkles-outline',
    job_edu: 'briefcase-outline',
    relationship: 'heart-outline',
};

const isRealAvatar = (url) => {
    const raw = String(url || '').trim().toLowerCase();
    if (!raw) return false;
    if (raw.includes('via.placeholder.com')) return false;
    if (raw.includes('ui-avatars.com')) return false;
    return true;
};

const parseInterests = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.map(v => String(v || '').trim()).filter(Boolean);
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                return Array.isArray(parsed) ? parsed.map(v => String(v || '').trim()).filter(Boolean) : [];
            } catch (_) {}
        }
        return trimmed.split(',').map(v => v.trim()).filter(Boolean);
    }
    return [];
};

export function buildLocalProfileCompletionStatus(user = {}, userPhotos = [], pendingPhotos = []) {
    if (!user || !user.id) return null;
    const role = String(user.role || 'user').trim().toLowerCase();
    if (['operator', 'moderator', 'admin', 'super_admin', 'staff'].includes(role)) {
        return { visible: false, rewardCoins: REWARD_COINS };
    }

    const approvedCount = Array.isArray(userPhotos) ? userPhotos.filter(Boolean).length : 0;
    const pendingCount = Array.isArray(pendingPhotos) ? pendingPhotos.length : 0;
    const totalAlbumPhotos = approvedCount + pendingCount;

    const hasAvatar = isRealAvatar(user.avatar_url || user.profile_image);
    const hasTwoAlbum = totalAlbumPhotos >= 2;
    const hasOneAlbum = totalAlbumPhotos === 1;
    const hasBio = String(user.bio || '').trim().length >= 5;
    const hasCity = Boolean(String(user.city || '').trim());
    const hasInterests = parseInterests(user.interests).length > 0;
    const hasJobOrEdu = Boolean(String(user.job || '').trim() || String(user.edu || '').trim());
    const hasRelationship = Boolean(String(user.relationship || '').trim());

    const items = [
        {
            key: 'avatar',
            label: 'Profil fotoğrafı',
            shortHint: 'profil fotoğrafı',
            earnedWeight: hasAvatar ? 15 : 0,
            completed: hasAvatar,
            action: 'pick_avatar',
            progressText: hasAvatar ? '1/1' : '0/1',
        },
        {
            key: 'album',
            label: '2 galeri fotoğrafı',
            shortHint: hasOneAlbum ? '2. fotoğraf' : '2 galeri fotoğrafı',
            earnedWeight: hasTwoAlbum ? 20 : (hasOneAlbum ? 10 : 0),
            completed: hasTwoAlbum,
            action: 'pick_album',
            progressText: `${Math.min(2, totalAlbumPhotos)}/2`,
        },
        {
            key: 'bio',
            label: 'Biyografi',
            shortHint: 'biyografi',
            earnedWeight: hasBio ? 15 : 0,
            completed: hasBio,
            action: 'edit_bio',
            progressText: hasBio ? 'Tamam' : 'Eksik',
        },
        {
            key: 'city',
            label: 'Şehir',
            shortHint: 'şehir',
            earnedWeight: hasCity ? 15 : 0,
            completed: hasCity,
            action: 'edit_city',
            progressText: hasCity ? 'Tamam' : 'Eksik',
        },
        {
            key: 'interests',
            label: 'İlgi alanları',
            shortHint: 'ilgi alanı',
            earnedWeight: hasInterests ? 15 : 0,
            completed: hasInterests,
            action: 'edit_interests',
            progressText: hasInterests ? 'Tamam' : 'Eksik',
        },
        {
            key: 'job_edu',
            label: 'Meslek / Eğitim',
            shortHint: 'meslek veya eğitim',
            earnedWeight: hasJobOrEdu ? 10 : 0,
            completed: hasJobOrEdu,
            action: 'edit_details',
            progressText: hasJobOrEdu ? 'Tamam' : 'Eksik',
        },
        {
            key: 'relationship',
            label: 'İlişki tercihi',
            shortHint: 'ilişki tercihi',
            earnedWeight: hasRelationship ? 10 : 0,
            completed: hasRelationship,
            action: 'edit_details',
            progressText: hasRelationship ? 'Tamam' : 'Eksik',
        },
    ];

    const percentage = Math.min(100, items.reduce((sum, item) => sum + item.earnedWeight, 0));
    const missingItems = items.filter(item => !item.completed);
    const isComplete = missingItems.length === 0;

    let summaryMessage = `Harika! Profilin %100 tamamlandı — +${REWARD_COINS} Coin ödülünü al!`;
    if (missingItems.length === 1) {
        const first = missingItems[0].shortHint;
        const cap = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1);
        summaryMessage = `${cap} ekle, +${REWARD_COINS} Coin kazan!`;
    } else if (missingItems.length > 1) {
        const first = missingItems[0].shortHint;
        const cap = first.charAt(0).toLocaleUpperCase('tr-TR') + first.slice(1);
        summaryMessage = `${cap} ve ${missingItems[1].shortHint} ekle, +${REWARD_COINS} Coin kazan!`;
    }

    return {
        visible: true,
        rewardCoins: REWARD_COINS,
        percentage,
        isComplete,
        claimed: false,
        canClaim: isComplete,
        items,
        missingItems,
        summaryMessage,
    };
}

export default function ProfileCompletionCard({
    status,
    claiming = false,
    onClaim,
    onItemPress,
}) {
    if (!status || status.visible === false || status.claimed) {
        return null;
    }

    const percentage = Math.max(0, Math.min(100, Number(status.percentage || 0)));
    const rewardCoins = Number(status.rewardCoins || REWARD_COINS);
    const missingItems = Array.isArray(status.missingItems) ? status.missingItems : [];
    const canClaim = Boolean(status.canClaim);

    return (
        <View style={styles.wrapper}>
            <LinearGradient
                colors={
                    canClaim
                        ? ['rgba(245, 158, 11, 0.22)', 'rgba(236, 72, 153, 0.18)', 'rgba(24, 16, 46, 0.95)']
                        : ['rgba(139, 92, 246, 0.18)', 'rgba(236, 72, 153, 0.14)', 'rgba(20, 14, 38, 0.95)']
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.card}
            >
                <View style={styles.headerRow}>
                    <View style={styles.titleBlock}>
                        <View style={styles.titleRow}>
                            <Ionicons
                                name={canClaim ? 'gift' : 'rocket-outline'}
                                size={16}
                                color={canClaim ? '#fbbf24' : '#f472b6'}
                            />
                            <Text style={styles.titleText}>
                                Profilin %{percentage} tamamlandı
                            </Text>
                        </View>
                        <Text style={styles.subtitleText} numberOfLines={2}>
                            {status.summaryMessage || `Profilini tamamla, +${rewardCoins} Coin kazan!`}
                        </Text>
                    </View>

                    <View style={styles.rewardPill}>
                        <Text style={styles.rewardPillText}>+{rewardCoins} Coin</Text>
                    </View>
                </View>

                <View style={styles.track}>
                    <LinearGradient
                        colors={canClaim ? ['#fbbf24', '#f59e0b', '#ec4899'] : ['#ec4899', '#8b5cf6']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={[styles.fill, { width: `${Math.max(4, percentage)}%` }]}
                    />
                </View>

                {canClaim ? (
                    <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={onClaim}
                        disabled={claiming}
                        style={styles.claimBtnWrap}
                    >
                        <LinearGradient
                            colors={['#fbbf24', '#f59e0b']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={styles.claimBtn}
                        >
                            {claiming ? (
                                <FioraLoader size="small" color="#451a03" />
                            ) : (
                                <>
                                    <Ionicons name="sparkles" size={16} color="#451a03" />
                                    <Text style={styles.claimBtnText}>+{rewardCoins} Coin Ödülünü Al</Text>
                                </>
                            )}
                        </LinearGradient>
                    </TouchableOpacity>
                ) : (
                    missingItems.length > 0 && (
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.chipsRow}
                        >
                            {missingItems.map((item) => {
                                const iconName = ITEM_ICONS[item.key] || 'add-circle-outline';
                                return (
                                    <TouchableOpacity
                                        key={item.key}
                                        activeOpacity={0.78}
                                        style={styles.missingChip}
                                        onPress={() => onItemPress?.(item.action, item)}
                                    >
                                        <Ionicons name={iconName} size={13} color="#f472b6" />
                                        <Text style={styles.missingChipText}>
                                            {item.label}
                                            {item.key === 'album' && item.progressText ? ` (${item.progressText})` : ''}
                                        </Text>
                                        <Ionicons name="chevron-forward" size={12} color="rgba(255,255,255,0.45)" />
                                    </TouchableOpacity>
                                );
                            })}
                        </ScrollView>
                    )
                )}
            </LinearGradient>
        </View>
    );
}

const styles = StyleSheet.create({
    wrapper: {
        marginHorizontal: 16,
        marginBottom: 14,
        borderRadius: 22,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(236, 72, 153, 0.34)',
    },
    card: {
        padding: 15,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 10,
        marginBottom: 11,
    },
    titleBlock: {
        flex: 1,
    },
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginBottom: 4,
    },
    titleText: {
        color: '#ffffff',
        fontSize: 15,
        fontWeight: '800',
        letterSpacing: -0.2,
    },
    subtitleText: {
        color: 'rgba(255,255,255,0.8)',
        fontSize: 12,
        lineHeight: 16.5,
    },
    rewardPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: 'rgba(245, 158, 11, 0.18)',
        borderWidth: 1,
        borderColor: 'rgba(251, 191, 36, 0.4)',
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 12,
    },
    rewardPillText: {
        color: '#fde68a',
        fontSize: 11.5,
        fontWeight: '800',
    },
    track: {
        height: 8,
        borderRadius: 99,
        backgroundColor: 'rgba(255,255,255,0.1)',
        overflow: 'hidden',
        marginBottom: 12,
    },
    fill: {
        height: '100%',
        borderRadius: 99,
    },
    chipsRow: {
        gap: 8,
        paddingRight: 4,
    },
    missingChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: 'rgba(255,255,255,0.09)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.16)',
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 14,
    },
    missingChipText: {
        color: '#f8fafc',
        fontSize: 11.5,
        fontWeight: '600',
    },
    claimBtnWrap: {
        borderRadius: 14,
        overflow: 'hidden',
    },
    claimBtn: {
        height: 42,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },
    claimBtnText: {
        color: '#451a03',
        fontSize: 13.5,
        fontWeight: '900',
        letterSpacing: 0.2,
    },
});
