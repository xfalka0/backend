import React from 'react';
import {
    View,
    Text,
    Modal,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { getIntimacyAppearance } from '../utils/intimacyTheme';

const DEFAULT_LEVELS = [
    { level: 1, key: 'tanisma', title: 'Tanışma', minXp: 0, bonusCoins: 0 },
    { level: 2, key: 'samimiyet', title: 'Samimiyet', minXp: 100, bonusCoins: 5 },
    { level: 3, key: 'yakinlasma', title: 'Yakınlaşma', minXp: 400, bonusCoins: 15 },
    { level: 4, key: 'ozel_bag', title: 'Özel Bağ', minXp: 1200, bonusCoins: 40 },
];

export default function IntimacyDetailModal({
    visible,
    onClose,
    intimacy,
    partnerName = '',
}) {
    if (!visible) return null;

    const rawScore = Number(intimacy?.preciseXp ?? intimacy?.xp ?? 0);
    const xp = Number(rawScore.toFixed(2));
    const level = Number(intimacy?.level || 1);
    const look = getIntimacyAppearance(level);
    const progressPercent = Math.max(0, Math.min(100, Number(intimacy?.progressPercent ?? 0)));
    const nextLevel = intimacy?.nextLevel || null;
    const levels = Array.isArray(intimacy?.levels) && intimacy.levels.length > 0
        ? intimacy.levels
        : DEFAULT_LEVELS.map(t => ({ ...t, unlocked: level >= t.level }));

    return (
        <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
            <View style={styles.overlay}>
                <BlurView intensity={85} tint="dark" style={StyleSheet.absoluteFill} />
                <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />

                <View style={styles.card}>
                    <LinearGradient
                        colors={['rgba(30, 27, 75, 0.98)', 'rgba(15, 23, 42, 0.98)']}
                        style={styles.cardInner}
                    >
                        <View style={styles.headerRow}>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.kicker}>SOHBET YAKINLIK SEVİYESİ</Text>
                                <Text style={styles.partnerTitle} numberOfLines={1}>
                                    {partnerName ? `${partnerName} ile Bağınız` : 'İlişki Seviyesi'}
                                </Text>
                            </View>
                            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                                <Ionicons name="close" size={20} color="#cbd5e1" />
                            </TouchableOpacity>
                        </View>

                        <LinearGradient
                            colors={look.colors}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={styles.heroBanner}
                        >
                            <View style={styles.heroLeft}>
                                <View style={styles.heroIconCircle}>
                                    <Ionicons name={look.icon} size={22} color="#fff" />
                                </View>
                                <View>
                                    <Text style={styles.heroLevel}>Seviye {level} • {look.title}</Text>
                                    <Text style={styles.heroXp}>{xp.toFixed(2)} XP</Text>
                                </View>
                            </View>
                            {nextLevel ? (
                                <View style={styles.nextPill}>
                                    <Text style={styles.nextPillText}>{nextLevel.remainingXp} XP kaldı</Text>
                                </View>
                            ) : (
                                <View style={styles.nextPill}>
                                    <Text style={styles.nextPillText}>Maksimum!</Text>
                                </View>
                            )}
                        </LinearGradient>

                        <View style={styles.progressWrap}>
                            <View style={styles.track}>
                                <LinearGradient
                                    colors={look.colors}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={[styles.fill, { width: `${Math.max(4, progressPercent)}%` }]}
                                />
                            </View>
                            <Text style={styles.progressHint}>
                                {nextLevel
                                    ? `Sonraki seviye (${nextLevel.title} • +${nextLevel.bonusCoins} Coin): ${xp.toFixed(2)} / ${nextLevel.minXp} XP`
                                    : 'Tebrikler! En yüksek yakınlık seviyesi olan Özel Bağ açıldı.'}
                            </Text>
                        </View>

                        <View style={styles.howToBox}>
                            <Text style={styles.howToTitle}>Yakınlık Puanı Nasıl Kazanılır?</Text>
                            <Text style={styles.howToLine}>
                                💬 Mesaj +10 XP • 📷 Ses/Foto +20 XP • 📞 Arama dk +30 XP • 🎁 Hediye = Coin tutarı XP
                            </Text>
                        </View>

                        <ScrollView style={{ maxHeight: 230 }} showsVerticalScrollIndicator={false}>
                            <View style={styles.tiersList}>
                                {levels.map((tier) => {
                                    const tierLook = getIntimacyAppearance(tier.level);
                                    const unlocked = Boolean(tier.unlocked || level >= tier.level);
                                    return (
                                        <View
                                            key={tier.level}
                                            style={[
                                                styles.tierRow,
                                                unlocked && {
                                                    borderColor: tierLook.borderColor,
                                                    backgroundColor: tierLook.badgeBg,
                                                },
                                            ]}
                                        >
                                            <View style={[styles.tierIcon, { backgroundColor: unlocked ? tierLook.badgeBg : 'rgba(255,255,255,0.06)' }]}>
                                                <Ionicons
                                                    name={tierLook.icon}
                                                    size={16}
                                                    color={unlocked ? tierLook.iconColor : '#64748b'}
                                                />
                                            </View>
                                            <View style={{ flex: 1 }}>
                                                <Text style={[styles.tierTitle, !unlocked && { color: '#94a3b8' }]}>
                                                    Sv.{tier.level} • {tier.title}
                                                </Text>
                                                <Text style={styles.tierReq}>
                                                    {tier.minXp} XP ve üzeri
                                                </Text>
                                            </View>
                                            <View style={styles.tierRight}>
                                                {tier.bonusCoins > 0 ? (
                                                    <View style={styles.coinChip}>
                                                        <Text style={styles.coinChipText}>+{tier.bonusCoins} Coin</Text>
                                                    </View>
                                                ) : (
                                                    <Text style={styles.starterLabel}>Başlangıç</Text>
                                                )}
                                                <Ionicons
                                                    name={unlocked ? 'checkmark-circle' : 'lock-closed'}
                                                    size={15}
                                                    color={unlocked ? '#34d399' : '#64748b'}
                                                />
                                            </View>
                                        </View>
                                    );
                                })}
                            </View>
                        </ScrollView>
                    </LinearGradient>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 18,
        backgroundColor: 'rgba(0,0,0,0.55)',
    },
    card: {
        width: '100%',
        maxWidth: 400,
        borderRadius: 24,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.14)',
    },
    cardInner: {
        padding: 18,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 14,
    },
    kicker: {
        color: '#f472b6',
        fontSize: 10.5,
        fontWeight: '900',
        letterSpacing: 1.2,
        marginBottom: 2,
    },
    partnerTitle: {
        color: '#fff',
        fontSize: 18,
        fontWeight: '800',
    },
    closeBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: 'rgba(255,255,255,0.08)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    heroBanner: {
        borderRadius: 18,
        padding: 14,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
    },
    heroLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    heroIconCircle: {
        width: 42,
        height: 42,
        borderRadius: 21,
        backgroundColor: 'rgba(255,255,255,0.2)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    heroLevel: {
        color: '#fff',
        fontSize: 15,
        fontWeight: '900',
    },
    heroXp: {
        color: 'rgba(255,255,255,0.9)',
        fontSize: 12,
        fontWeight: '700',
        marginTop: 1,
    },
    nextPill: {
        backgroundColor: 'rgba(0,0,0,0.26)',
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 12,
    },
    nextPillText: {
        color: '#fff',
        fontSize: 11,
        fontWeight: '800',
    },
    progressWrap: {
        marginBottom: 12,
    },
    track: {
        height: 8,
        borderRadius: 99,
        backgroundColor: 'rgba(255,255,255,0.1)',
        overflow: 'hidden',
        marginBottom: 6,
    },
    fill: {
        height: '100%',
        borderRadius: 99,
    },
    progressHint: {
        color: '#cbd5e1',
        fontSize: 11.5,
        fontWeight: '600',
    },
    howToBox: {
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderRadius: 14,
        padding: 10,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    howToTitle: {
        color: '#f8fafc',
        fontSize: 11.5,
        fontWeight: '800',
        marginBottom: 3,
    },
    howToLine: {
        color: '#94a3b8',
        fontSize: 11,
        lineHeight: 16,
    },
    tiersList: {
        gap: 8,
    },
    tierRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 10,
        borderRadius: 14,
        backgroundColor: 'rgba(255,255,255,0.04)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    tierIcon: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    tierTitle: {
        color: '#fff',
        fontSize: 13,
        fontWeight: '800',
    },
    tierReq: {
        color: '#94a3b8',
        fontSize: 11,
        marginTop: 1,
    },
    tierRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    coinChip: {
        backgroundColor: 'rgba(245, 158, 11, 0.18)',
        borderWidth: 1,
        borderColor: 'rgba(251, 191, 36, 0.35)',
        paddingHorizontal: 7,
        paddingVertical: 3,
        borderRadius: 9,
    },
    coinChipText: {
        color: '#fde68a',
        fontSize: 10.5,
        fontWeight: '800',
    },
    starterLabel: {
        color: '#64748b',
        fontSize: 10.5,
        fontWeight: '600',
    },
});

