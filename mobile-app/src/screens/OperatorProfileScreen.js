import React, { useState, useEffect } from 'react';
import { View, Text, Image, StyleSheet, TouchableOpacity, Dimensions, Pressable, Platform, InteractionManager, Alert, BackHandler } from 'react-native';
import axios from 'axios';
import { API_URL } from '../config';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    useAnimatedScrollHandler,
    interpolate,
    Extrapolate
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Ionicons, Feather } from '@expo/vector-icons';
import GlassCard from '../components/ui/GlassCard';
import { useTheme } from '../contexts/ThemeContext';
// import { Motion } from '../components/motion/MotionSystem';
import VipFrame from '../components/ui/VipFrame';
import VipBadge from '../components/ui/VipBadge';
import AgencyBadge from '../components/ui/AgencyBadge';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ImageViewing from 'react-native-image-viewing';
import { resolveImageUrl } from '../utils/imageUtils';
import { maskContactInfo } from '../utils/textUtils';
import IntimacyDetailModal from '../components/IntimacyDetailModal';
import { getIntimacyAppearance } from '../utils/intimacyTheme';

const { width } = Dimensions.get('window');
const HEADER_HEIGHT = width * 1.2;

export default function OperatorProfileScreen({ route, navigation }) {
    const insets = useSafeAreaInsets();
    const { theme, themeMode } = useTheme();
    const { operator: initialOperator, user } = route.params;

    const [operator, setOperator] = useState(initialOperator || {});
    const [isFavorited, setIsFavorited] = useState(false);
    const [isImageViewerVisible, setIsImageViewerVisible] = useState(false);
    const [currentImageIndex, setCurrentImageIndex] = useState(0);
    const [followerStats, setFollowerStats] = useState({ followers: 0, following: 0 });
    const [intimacyInfo, setIntimacyInfo] = useState(null);
    const [showIntimacyModal, setShowIntimacyModal] = useState(false);

    useEffect(() => {
        const onBackPress = () => {
            if (navigation.canGoBack()) {
                navigation.goBack();
            } else {
                navigation.navigate('Main');
            }
            return true;
        };

        const backSub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
        return () => backSub.remove();
    }, [navigation]);

    useEffect(() => {
        const targetId = initialOperator?.user_id || initialOperator?.id;
        if (!targetId) return;

        // Fetch complete user profile data from database
        axios.get(`${API_URL}/users/${targetId}`)
            .then(res => {
                if (res.data) {
                    const fullData = res.data;
                    setOperator(prev => ({
                        ...prev,
                        ...fullData,
                        name: fullData.display_name || fullData.name || fullData.username || prev.display_name || prev.username || prev.name || 'Kullanıcı',
                        avatar_url: fullData.avatar_url || prev.avatar_url || prev.avatar,
                        photos: (fullData.photos && Array.isArray(fullData.photos) && fullData.photos.length > 0) ? fullData.photos : (prev.photos || []),
                        bio: fullData.bio || prev.bio,
                        city: fullData.city || prev.city,
                        age: fullData.age || prev.age,
                        job: fullData.job || prev.job,
                        edu: fullData.edu || prev.edu,
                        boy: fullData.boy || prev.boy,
                        kilo: fullData.kilo || prev.kilo,
                        interests: fullData.interests || prev.interests
                    }));
                }
            })
            .catch(e => console.log('[OperatorProfileScreen] Fetch full user profile err:', e.message));

        if (user?.id && String(user.id) !== String(targetId)) {
            AsyncStorage.getItem('token').then(token => {
                if (!token) return;
                axios.get(`${API_URL}/chats/intimacy/partner/${targetId}`, {
                    headers: { Authorization: `Bearer ${token}` },
                    timeout: 6000,
                }).then(res => {
                    if (res.data) setIntimacyInfo(res.data);
                }).catch(() => {});
            }).catch(() => {});
        }
    }, [initialOperator?.user_id || initialOperator?.id]);

    const submitReport = async (reason) => {
        try {
            const token = await AsyncStorage.getItem('token');
            const targetId = operator.user_id || operator.id;
            await axios.post(`${API_URL}/reports`, {
                reportedUserId: targetId,
                reason: reason,
                details: `Reported via OperatorProfileScreen header.`
            }, {
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            Alert.alert('Teşekkürler', 'Şikayetiniz incelenmek üzere moderasyon ekibine iletildi. Güvenli bir topluluk oluşturmamıza yardım ettiğiniz için teşekkür ederiz.');
        } catch (e) {
            console.error('Report submit err', e);
            Alert.alert('Hata', 'Şikayet iletilemedi. Lütfen daha sonra tekrar deneyin.');
        }
    };

    const handleBlockUser = async () => {
        Alert.alert(
            'Kullanıcıyı Engelle',
            'Bu kullanıcıyı engellemek istediğinize emin misiniz? Engelledikten sonra Keşfet ve Sohbetlerinizde bu profili görmeyeceksiniz.',
            [
                { text: 'Vazgeç', style: 'cancel' },
                {
                    text: 'Engelle',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            const token = await AsyncStorage.getItem('token');
                            const targetId = operator.user_id || operator.id;
                            await axios.post(`${API_URL}/block`, {
                                blockedId: targetId
                            }, {
                                headers: token ? { Authorization: `Bearer ${token}` } : {}
                            });
                            Alert.alert('Engellendi', 'Kullanıcı başarıyla engellendi.', [
                                { text: 'Tamam', onPress: () => navigation.goBack() }
                            ]);
                        } catch (e) {
                            Alert.alert('Hata', 'Engelleme işlemi gerçekleştirilemedi.');
                        }
                    }
                }
            ]
        );
    };

    useEffect(() => {
        // Track Profile View
        if (user && operator) {
            axios.post(`${API_URL}/views`, {
                viewerId: user.id,
                viewedUserId: operator.user_id || operator.id // Handle operator vs user objects
            }).catch(e => console.log('View track err', e));
        }

        // Check if favorited
        const targetId = operator.user_id || operator.id;
        if (user && targetId) {
            axios.get(`${API_URL}/favorites/check/${user.id}/${targetId}`)
                .then(res => setIsFavorited(res.data.isFavorited))
                .catch(e => console.log('Fav check err', e));
        }
        // Fetch follower stats
        const fetchFollowerStats = async () => {
            try {
                const res = await axios.get(`${API_URL}/favorites/stats/${targetId}`);
                setFollowerStats(res.data);
            } catch (e) { console.log('Stat fetch err', e); }
        };

        if (targetId) fetchFollowerStats();
    }, [user, operator?.user_id || operator?.id]);

    const handleFavorite = async () => {
        if (!user || !operator) {
            console.log('[DEBUG] handleFavorite: user or operator missing', { user: !!user, operator: !!operator });
            return;
        }
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        try {
            const targetId = operator.user_id || operator.id;
            const token = await AsyncStorage.getItem('token');
            const headers = token ? { Authorization: `Bearer ${token}` } : {};
            const url = isFavorited ? `${API_URL}/favorites/${targetId}` : `${API_URL}/favorites`;
            console.log(`[DEBUG] Follow Action: ${isFavorited ? 'DELETE' : 'POST'} to ${url}`, { userId: user.id, targetId });
            
            if (isFavorited) {
                await axios.delete(url, { data: { userId: user.id }, headers });
                setIsFavorited(false);
                setFollowerStats(prev => ({ ...prev, followers: Math.max(0, prev.followers - 1) }));
            } else {
                await axios.post(url, { userId: user.id, targetUserId: targetId }, { headers });
                setIsFavorited(true);
                setFollowerStats(prev => ({ ...prev, followers: prev.followers + 1 }));
            }
        } catch (e) {
            console.log('[DEBUG] Follow action error:', e.message, e.config?.url);
        }
    };

    // 1. Scroll pozisyonunu takip etmek için bir sharedValue oluşturuyoruz.
    // Bu değer, sayfa her kaydırıldığında Reanimated tarafından güncellenecek.
    const scrollY = useSharedValue(0);

    // 2. Scroll event'lerini SharedValue'ya aktaran handler.
    const scrollHandler = useAnimatedScrollHandler({
        onScroll: (event) => {
            scrollY.value = event.contentOffset.y;
        },
    });

    // 3. Header resmi için animasyonlu stil.
    // interpolate() fonksiyonu ile scroll değerini (0'dan HEADER_HEIGHT'a) 
    // resmin boyutuna (1'den 1.2'ye) veya pozisyonuna bağlıyoruz.
    const animatedImageStyle = useAnimatedStyle(() => {
        return {
            transform: [
                {
                    // Daha derin bir bounce efekti için input range'i artırdık (-300)
                    scale: interpolate(
                        scrollY.value,
                        [-300, 0],
                        [2, 1],
                        Extrapolate.CLAMP
                    ),
                },
                {
                    // Sayfayı yukarı kaydırdığımızda resmin parallax efektiyle yavaşça yukarı kaymasını sağladık
                    translateY: interpolate(
                        scrollY.value,
                        [0, HEADER_HEIGHT],
                        [0, -HEADER_HEIGHT * 0.4],
                        Extrapolate.CLAMP
                    ),
                }
            ],
            // Resim yukarı çıktıkça yavaşça solmasını sağlıyoruz
            opacity: interpolate(
                scrollY.value,
                [0, HEADER_HEIGHT * 0.8],
                [1, 0.4],
                Extrapolate.CLAMP
            )
        };
    });

    // 4. Header resminin üzerine binen bulanıklık efekti.
    // Sayfa yukarı kaydırıldıkça resim yavaşça solar ve bulanıklaşır.
    const animatedBlurStyle = useAnimatedStyle(() => {
        return {
            opacity: interpolate(
                scrollY.value,
                [0, HEADER_HEIGHT * 0.8],
                [0, 1],
                Extrapolate.CLAMP
            ),
        };
    });

    return (
        <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
            {/* Animasyonlu Header Arka Planı */}
            <Animated.View
                pointerEvents="none"
                style={[styles.imageContainer, animatedImageStyle]}
            >
                <Image
                    source={{ uri: resolveImageUrl(operator.avatar_url || operator.avatar || operator.photos?.[0], 'large') }}
                    onError={(e) => console.log(`[DEBUG MainImage Error] URI: ${resolveImageUrl(operator.avatar_url || operator.avatar || operator.photos?.[0], 'large')}, Error:`, e.nativeEvent.error)}
                    onLoad={() => console.log(`[DEBUG MainImage Success] URI: ${resolveImageUrl(operator.avatar_url || operator.avatar || operator.photos?.[0], 'large')} loaded successfully`)}
                    style={styles.mainImage}
                />
                <LinearGradient
                    colors={themeMode === 'dark'
                        ? ['rgba(21, 14, 48, 0.2)', 'rgba(21, 14, 48, 0.5)', theme.colors.background]
                        : ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.3)', theme.colors.background]}
                    style={styles.gradientOverlay}
                />

                {/* Scroll ile aktive olan Blur efekti */}
                <Animated.View style={[StyleSheet.absoluteFill, animatedBlurStyle]}>
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: themeMode === 'dark' ? 'rgba(21, 14, 48, 0.7)' : 'rgba(255, 255, 255, 0.7)' }]} />
                </Animated.View>
            </Animated.View>

            {/* Modern Floating Header */}
            <View style={[styles.floatingHeader, { paddingTop: insets.top + 10 }]}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    style={styles.headerIconButton}
                >
                    <View style={[styles.iconBlur, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
                        <Ionicons name="chevron-back" size={24} color="white" />
                    </View>
                </TouchableOpacity>

                <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                        onPress={() => {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                            Alert.alert(
                                'Kullanıcıyı Bildir',
                                'Bu kullanıcıyı hangi nedenle şikayet etmek istiyorsunuz?',
                                [
                                    { text: 'Taciz / Rahatsız Edici Davranış', onPress: () => submitReport('Harassment') },
                                    { text: 'Uygunsuz İçerik / Müstehcenlik', onPress: () => submitReport('Inappropriate Content') },
                                    { text: 'Çocuk Güvenliği İhlali (CSAE)', onPress: () => submitReport('CSAE') },
                                    { text: 'Sahte Profil / Dolandırıcılık', onPress: () => submitReport('Scam') },
                                    { text: 'Vazgeç', style: 'cancel' }
                                ]
                            );
                        }}
                        style={styles.headerIconButton}
                    >
                        <View style={[styles.iconBlur, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
                            <Ionicons name="flag-outline" size={20} color="white" />
                        </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                        onPress={handleBlockUser}
                        style={styles.headerIconButton}
                        accessibilityLabel="Kullanıcıyı Engelle"
                    >
                        <View style={[styles.iconBlur, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
                            <Ionicons name="ban-outline" size={20} color="#f87171" />
                        </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                        onPress={handleFavorite}
                        style={styles.headerIconButton}
                    >
                        <View style={[styles.iconBlur, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
                            <Ionicons
                                name={isFavorited ? "heart" : "heart-outline"}
                                size={24}
                                color={isFavorited ? "#ef4444" : "white"}
                            />
                        </View>
                    </TouchableOpacity>
                </View>
            </View>

            <Animated.ScrollView
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}
            >
                {/* Header için boşluk bırakıyoruz çünkü resim statik olarak arkada duruyor */}
                <View style={{ height: HEADER_HEIGHT - 90 }} />

                {/* Profil Aksiyon Butonları (Eski Yeri - Kaldırıldı) */}
                <View />

                {/* İçerik Alanı: Glassmorphism kullanarak arka planı hafif gösteriyoruz */}
                <View>
                    <GlassCard
                        style={[
                            styles.contentCard,
                            { backgroundColor: themeMode === 'dark' ? theme.colors.surface : theme.colors.surface }
                        ]}
                        intensity={70}
                        tint={themeMode === 'dark' ? 'dark' : 'light'}
                    >
                        <View style={styles.nameRow}>
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <View style={{ marginRight: 15 }}>
                                    <VipFrame
                                        level={operator.gender === 'coin_bayisi' ? 'dealer' : operator.vip_level}
                                        avatar={resolveImageUrl(operator.avatar_url || operator.avatar)}
                                        gender={operator.gender}
                                        size={95}
                                    />
                                </View>
                                <View>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 2 }}>
                                        <Text
                                            style={[styles.name, { flexShrink: 1, marginRight: 6 }]}
                                            numberOfLines={1}
                                            adjustsFontSizeToFit
                                            minimumFontScale={0.8}
                                        >
                                            {operator.name || operator.display_name || operator.username || 'Kullanıcı'}
                                        </Text>
                                        {operator.age && (
                                            <View style={[
                                                styles.ageBadge,
                                                { backgroundColor: (operator.gender === 'erkek' || operator.gender === 'male') ? '#3b82f6' : '#f472b6' }
                                            ]}>
                                                <Ionicons name={(operator.gender === 'erkek' || operator.gender === 'male') ? "male" : "female"} size={10} color="white" />
                                                <Text style={styles.ageBadgeText}>{operator.age}</Text>
                                            </View>
                                        )}
                                        <VipBadge level={operator.vip_level} style={{ marginLeft: 2 }} />
                                        {(operator.is_vip === true || operator.is_vip === 'true' || operator.is_vip === 1 || operator.is_premium || parseInt(operator.vip_level || 0, 10) > 0) && (
                                            <LinearGradient
                                                colors={['#FFDF00', '#F59E0B', '#D97706']}
                                                start={{ x: 0, y: 0 }}
                                                end={{ x: 1, y: 0 }}
                                                style={styles.premiumBadgePill}
                                            >
                                                <Ionicons name="diamond" size={9} color="#FFFFFF" style={{ marginRight: 2 }} />
                                                <Text style={styles.premiumBadgeText}>PREMIUM</Text>
                                            </LinearGradient>
                                        )}
                                        {(operator.agency_name || operator.agencyName) && (
                                            <AgencyBadge agencyName={operator.agency_name || operator.agencyName} size={16} style={{ marginLeft: 4 }} />
                                        )}
                                    </View>

                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                        {operator.is_online && (
                                            <View style={[styles.onlineBadge, { alignSelf: 'flex-start' }]}>
                                                <View style={styles.onlineDot} />
                                                <Text style={styles.onlineText}>Çevrimiçi</Text>
                                            </View>
                                        )}
                                        <View style={styles.idBadge}>
                                            <Ionicons name="id-card-outline" size={12} color="rgba(255,255,255,0.5)" />
                                            <Text style={styles.idBadgeText}>ID: {operator.id?.toString().slice(-4) || operator.user_id?.toString().slice(-4)}</Text>
                                        </View>
                                    </View>

                                    {/* Follow Stats in Operator Profile */}
                                    <View style={{ flexDirection: 'row', gap: 15, marginTop: 10 }}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                            <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 14 }}>{followerStats.followers}</Text>
                                            <Text style={{ color: 'rgba(255,255,255,0.4)', fontSize: 11, fontWeight: '500' }}>Takipçi</Text>
                                        </View>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                            <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 14 }}>{followerStats.following}</Text>
                                            <Text style={{ color: 'rgba(255,255,255,0.4)', fontSize: 11, fontWeight: '500' }}>Takip</Text>
                                        </View>
                                    </View>

                                    {/* Profile Specific Info Chips */}
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                                        <View style={styles.profileInfoChip}>
                                            <Ionicons name="location-sharp" size={11} color="#a855f7" style={{ marginRight: 3 }} />
                                            <Text style={styles.profileInfoChipText}>{operator.city || 'İstanbul'}</Text>
                                        </View>
                                        
                                        {operator.age && (
                                            <View style={styles.profileInfoChip}>
                                                <Ionicons 
                                                    name={(operator.gender === 'erkek' || operator.gender === 'male') ? "male" : "female"} 
                                                    size={11} 
                                                    color="#ec4899" 
                                                    style={{ marginRight: 3 }} 
                                                />
                                                <Text style={styles.profileInfoChipText}>{operator.age}y</Text>
                                            </View>
                                        )}
                                        
                                        {operator.boy && (
                                            <View style={styles.profileInfoChip}>
                                                <Ionicons name="body" size={11} color="#06b6d4" style={{ marginRight: 3 }} />
                                                <Text style={styles.profileInfoChipText}>{operator.boy} cm</Text>
                                            </View>
                                        )}
                                    </View>
                                </View>
                            </View>
                        </View>

                        <View>
                            {/* Yakınlık Seviyesi Bilgi Kartı */}
                            {intimacyInfo && (() => {
                                const look = getIntimacyAppearance(intimacyInfo.level || 1);
                                const pct = Math.max(0, Math.min(100, Number(intimacyInfo.progressPercent ?? 0)));
                                return (
                                    <TouchableOpacity
                                        activeOpacity={0.85}
                                        onPress={() => setShowIntimacyModal(true)}
                                        style={[styles.intimacyCard, { borderColor: look.borderColor }]}
                                    >
                                        <View style={styles.intimacyTopRow}>
                                            <View style={styles.intimacyTitleRow}>
                                                <View style={[styles.intimacyIconBox, { backgroundColor: look.badgeBg }]}>
                                                    <Ionicons name={look.icon} size={15} color={look.iconColor} />
                                                </View>
                                                <View>
                                                    <Text style={styles.intimacyTitle}>
                                                        Yakınlık: Sv.{look.level} {look.title}
                                                    </Text>
                                                    <Text style={styles.intimacySub}>
                                                        {intimacyInfo.nextLevel
                                                            ? `${Number(intimacyInfo.preciseXp ?? intimacyInfo.xp ?? 0).toFixed(2)} / ${intimacyInfo.nextLevel.minXp} XP • Sonraki: ${intimacyInfo.nextLevel.title}`
                                                            : `${Number(intimacyInfo.preciseXp ?? intimacyInfo.xp ?? 0).toFixed(2)} XP • En Yüksek Seviye Açık!`}
                                                    </Text>
                                                </View>
                                            </View>
                                            <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.5)" />
                                        </View>
                                        <View style={styles.intimacyTrack}>
                                            <LinearGradient
                                                colors={look.colors}
                                                start={{ x: 0, y: 0 }}
                                                end={{ x: 1, y: 0 }}
                                                style={[styles.intimacyFill, { width: `${Math.max(4, pct)}%` }]}
                                            />
                                        </View>
                                    </TouchableOpacity>
                                );
                            })()}

                            {/* 1. Fotoğraf Albümü (En Üstte) */}
                            {operator.photos && operator.photos.length > 0 && (
                                <View style={styles.section}>
                                    <Text style={styles.sectionTitle}>Fotoğraf Albümü</Text>
                                    <Animated.ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.albumScroll}>
                                        {operator.photos && operator.photos.filter(p => p).map((photo, index) => (
                                            <Pressable key={index} onPress={() => {
                                                setCurrentImageIndex(index);
                                                setIsImageViewerVisible(true);
                                            }}>
                                                <Image 
                                                    source={{ uri: resolveImageUrl(photo) }} 
                                                    onError={(e) => console.log(`[DEBUG AlbumPhoto Error] Index: ${index}, URI: ${resolveImageUrl(photo)}, Error:`, e.nativeEvent.error)}
                                                    onLoad={() => console.log(`[DEBUG AlbumPhoto Success] Index: ${index}, URI: ${resolveImageUrl(photo)} loaded successfully`)}
                                                    style={styles.albumPhoto} 
                                                />
                                            </Pressable>
                                        ))}
                                    </Animated.ScrollView>
                                </View>
                            )}

                            {/* 2. Hakkımda */}
                            {operator.bio ? (
                                <View style={styles.section}>
                                    <Text style={styles.sectionTitle}>Hakkımda</Text>
                                    <Text style={styles.bioText}>{maskContactInfo(operator.bio)}</Text>
                                </View>
                            ) : null}

                            {/* 3. Temel Bilgiler */}
                            <View style={styles.section}>
                                <Text style={styles.sectionTitle}>Temel Bilgiler</Text>
                                <View style={styles.infoTagsContainer}>
                                    {operator.city && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(6, 182, 212, 0.15)', borderColor: 'rgba(6, 182, 212, 0.3)' }]}>
                                            <Ionicons name="location" size={10} color="#06b6d4" />
                                            <Text style={[styles.infoTagText, { color: '#cffaff' }]}>{operator.city}</Text>
                                        </View>
                                    )}
                                    {operator.age && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(249, 115, 22, 0.15)', borderColor: 'rgba(249, 115, 22, 0.3)' }]}>
                                            <Ionicons name="calendar" size={10} color="#f97316" />
                                            <Text style={[styles.infoTagText, { color: '#ffedd5' }]}>{operator.age} Yaş</Text>
                                        </View>
                                    )}
                                    {operator.job && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(59, 130, 246, 0.15)', borderColor: 'rgba(59, 130, 246, 0.3)' }]}>
                                            <Ionicons name="briefcase" size={10} color="#60a5fa" />
                                            <Text style={[styles.infoTagText, { color: '#dbeafe' }]}>{operator.job}</Text>
                                        </View>
                                    )}
                                    {operator.edu && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(16, 185, 129, 0.15)', borderColor: 'rgba(16, 185, 129, 0.3)' }]}>
                                            <Ionicons name="school" size={10} color="#34d399" />
                                            <Text style={[styles.infoTagText, { color: '#d1fae5' }]}>{operator.edu}</Text>
                                        </View>
                                    )}
                                    {operator.boy && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(139, 92, 246, 0.15)', borderColor: 'rgba(139, 92, 246, 0.3)' }]}>
                                            <Ionicons name="man" size={10} color="#a78bfa" />
                                            <Text style={[styles.infoTagText, { color: '#ddd6fe' }]}>{operator.boy} cm</Text>
                                        </View>
                                    )}
                                    {operator.kilo && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(239, 68, 68, 0.15)', borderColor: 'rgba(239, 68, 68, 0.3)' }]}>
                                            <Ionicons name="barbell" size={10} color="#f87171" />
                                            <Text style={[styles.infoTagText, { color: '#fee2e2' }]}>{operator.kilo} kg</Text>
                                        </View>
                                    )}
                                    {operator.zodiac && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(168, 85, 247, 0.15)', borderColor: 'rgba(168, 85, 247, 0.3)' }]}>
                                            <Ionicons name="star" size={10} color="#c084fc" />
                                            <Text style={[styles.infoTagText, { color: '#f3e8ff' }]}>{operator.zodiac}</Text>
                                        </View>
                                    )}
                                    {operator.relationship && (
                                        <View style={[styles.infoTag, { backgroundColor: 'rgba(236, 72, 153, 0.15)', borderColor: 'rgba(236, 72, 153, 0.3)' }]}>
                                            <Ionicons name="heart" size={10} color="#ec4899" />
                                            <Text style={[styles.infoTagText, { color: '#fbcfe8' }]}>{operator.relationship}</Text>
                                        </View>
                                    )}
                                </View>
                            </View>

                            {/* 4. İlgi Alanları */}
                            {(() => {
                                let displayInterests = [];
                                if (operator.interests) {
                                    try {
                                        let parsed = typeof operator.interests === 'string' ? JSON.parse(operator.interests) : operator.interests;
                                        if (Array.isArray(parsed)) {
                                            displayInterests = parsed.filter(i => i && typeof i === 'string' && i.trim() !== '[]' && i.trim() !== '');
                                        } else if (typeof operator.interests === 'string') {
                                            displayInterests = operator.interests.split(',').map(i => i.trim()).filter(i => i && i !== '[]' && i !== '');
                                        }
                                    } catch (e) {
                                        if (typeof operator.interests === 'string') {
                                            displayInterests = operator.interests.split(',').map(i => i.trim()).filter(i => i && i !== '[]' && i !== '');
                                        }
                                    }
                                }
                                
                                // Fallback deterministic random interests if empty
                                if (!displayInterests || displayInterests.length === 0) {
                                    const allInterests = ["Müzik", "Spor", "Seyahat", "Kitap", "Sinema", "Dans", "Oyun", "Sanat", "Doğa", "Fotoğraf", "Yazılım", "Yoga", "Kamp"];
                                    const idVal = operator.id || operator.user_id || 'default';
                                    let hash = 0;
                                    const str = String(idVal);
                                    for (let i = 0; i < str.length; i++) {
                                        hash = str.charCodeAt(i) + ((hash << 5) - hash);
                                    }
                                    const count = Math.max(2, Math.abs(hash) % 4);
                                    displayInterests = [];
                                    const tempPool = [...allInterests];
                                    for (let j = 0; j < count; j++) {
                                        const index = Math.abs(hash + j) % tempPool.length;
                                        displayInterests.push(tempPool[index]);
                                        tempPool.splice(index, 1);
                                    }
                                }
                                
                                return (
                                    <View style={styles.section}>
                                        <Text style={styles.sectionTitle}>İlgi Alanları</Text>
                                        <View style={styles.interestsContainer}>
                                            {displayInterests.map((interest, idx) => {
                                                const clean = String(interest || '').trim();
                                                if (!clean || clean === '[]') return null;
                                                const emojiMap = {
                                                    "müzik": "🎵 Müzik",
                                                    "spor": "⚽ Spor",
                                                    "seyahat": "✈️ Seyahat",
                                                    "kitap": "📚 Kitap",
                                                    "sinema": "🎬 Sinema",
                                                    "dans": "💃 Dans",
                                                    "oyun": "🎮 Oyun",
                                                    "sanat": "🎨 Sanat",
                                                    "doğa": "🌿 Doğa",
                                                    "fotoğraf": "📷 Fotoğraf",
                                                    "yazılım": "💻 Yazılım",
                                                    "yoga": "🧘 Yoga",
                                                    "kamp": "⛺ Kamp"
                                                };
                                                const withEmoji = emojiMap[clean.toLowerCase()] || clean;
                                                return (
                                                    <View key={idx} style={styles.interestTag}>
                                                        <Text style={styles.interestText}>{withEmoji}</Text>
                                                    </View>
                                                );
                                            })}
                                        </View>
                                    </View>
                                );
                            })()}
                        </View>
                        <View style={{ height: 100 }} />
                    </GlassCard>
                </View>
            </Animated.ScrollView>

            {/* Alttaki Mesaj ve Takip Butonları */}
            <View style={styles.bottomContainer}>
                <LinearGradient
                    colors={['transparent', themeMode === 'dark' ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.9)', theme.colors.background]}
                    locations={[0, 0.3, 1]}
                    style={[styles.bottomBlur, { paddingBottom: Math.max(Platform.OS === 'ios' ? 35 : 20, insets.bottom + 14) }]}
                >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        {/* Takip Et Butonu */}
                        <TouchableOpacity
                            style={[
                                styles.bottomFollowButton,
                                { borderWidth: 0, elevation: 10, shadowColor: '#FF4FA3', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.4, shadowRadius: 12 }
                            ]}
                            activeOpacity={0.7}
                            onPress={handleFavorite}
                        >
                            <LinearGradient
                                colors={isFavorited ? ['#FF4FA3', '#8B5CFF'] : ['#8B5CFF', '#FF4FA3']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={styles.gradientFollowButton}
                            >
                                <Feather 
                                    name={isFavorited ? "user-check" : "user-plus"} 
                                    size={24} 
                                    color="white" 
                                />
                            </LinearGradient>
                        </TouchableOpacity>

                        {/* Mesaj Gönder Butonu */}
                        <TouchableOpacity
                            style={styles.messageButton}
                            activeOpacity={0.8}
                            onPress={() => {
                                navigation.navigate('Chat', {
                                    operatorId: operator.id,
                                    name: operator.name,
                                    job: operator.job || 'Öğrenci',
                                    avatar_url: operator.avatar_url,
                                    is_online: operator.is_online,
                                    vip_level: operator.vip_level,
                                    gender: operator.gender,
                                    user
                                });
                            }}
                        >
                            <LinearGradient
                                colors={['#FF4FA3', '#8B5CFF']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={styles.gradientButton}
                            >
                                <Ionicons name="chatbubble-ellipses" size={20} color="white" />
                                <Text style={styles.buttonText}>Mesaj Gönder</Text>
                            </LinearGradient>
                        </TouchableOpacity>
                    </View>
                </LinearGradient>
            </View>

            {/* Tam Ekran Fotoğraf Görüntüleyici */}
            {operator.photos && operator.photos.length > 0 && (
                <ImageViewing
                    images={operator.photos.map(p => ({ uri: resolveImageUrl(p) }))}
                    imageIndex={currentImageIndex}
                    visible={isImageViewerVisible}
                    onRequestClose={() => setIsImageViewerVisible(false)}
                    swipeToCloseEnabled={true}
                    doubleTapToZoomEnabled={true}
                />
            )}
            <IntimacyDetailModal
                visible={showIntimacyModal}
                onClose={() => setShowIntimacyModal(false)}
                intimacy={intimacyInfo}
                partnerName={operator.name || operator.display_name}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0f172a',
    },
    scrollContent: {
        paddingBottom: 40,
    },
    imageContainer: {
        width: width,
        height: HEADER_HEIGHT,
        position: 'absolute',
        top: 0,
    },
    mainImage: {
        width: '100%',
        height: '100%',
        resizeMode: 'cover',
    },
    gradientOverlay: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        height: HEADER_HEIGHT,
    },
    floatingHeader: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        zIndex: 100,
    },
    headerIconButton: {
        width: 44,
        height: 44,
        borderRadius: 22,
        overflow: 'hidden',
    },
    iconBlur: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    heroActionsRow: {
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 20,
        marginBottom: 20,
        paddingHorizontal: 20,
        zIndex: 10,
    },
    heroActionButton: {
        width: 56,
        height: 56,
        borderRadius: 28,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 8,
    },
    followButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
        paddingVertical: 12,
        borderRadius: 25,
        gap: 8,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.2,
        shadowRadius: 6,
        elevation: 5,
    },
    followButtonText: {
        fontSize: 15,
        fontWeight: '800',
    },
    premiumBadgePill: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.4)',
        marginLeft: 4,
    },
    premiumBadgeText: {
        color: '#FFFFFF',
        fontSize: 9,
        fontWeight: '900',
        letterSpacing: 0.8,
        textShadowColor: 'rgba(0, 0, 0, 0.35)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
    },
    contentCard: {
        marginHorizontal: 0,
        padding: 20,
        borderRadius: 35,
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
        borderWidth: 0, // Ensure no glass card border on the edges
    },
    nameRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 25,
    },
    name: {
        fontSize: 16,
        fontWeight: 'bold',
        color: 'white',
        letterSpacing: -0.4,
    },
    category: {
        fontSize: 13,
        color: '#94a3b8',
        fontWeight: '600',
    },
    premiumVipBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 5, // Reduced from 10
        paddingVertical: 2, // Reduced from 3
        borderRadius: 10,
        marginLeft: 10, // Reduced from 12
        gap: 2,
    },
    premiumVipText: {
        color: 'white',
        fontSize: 10, // Reduced from 12
        fontWeight: '900',
        letterSpacing: 0.3,
    },
    ageBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 5,
        paddingVertical: 1.5,
        borderRadius: 10,
        marginLeft: 0
    },
    ageBadgeText: {
        color: 'white',
        fontSize: 9,
        fontWeight: 'bold',
        marginLeft: 2
    },
    onlineBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        paddingHorizontal: 5,
        paddingVertical: 2.5,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(16, 185, 129, 0.2)',
    },
    onlineDot: {
        width: 6, // Reduced from 8
        height: 6, // Reduced from 8
        borderRadius: 3,
        backgroundColor: '#10b981',
        marginRight: 4,
    },
    idBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        paddingHorizontal: 6,
        paddingVertical: 2.5,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
        gap: 3,
        marginTop: 0,
    },
    idBadgeText: {
        color: 'rgba(255, 255, 255, 0.6)',
        fontSize: 9.5,
        fontWeight: '600',
    },
    onlineText: {
        color: '#10b981',
        fontSize: 9.5,
        fontWeight: 'bold',
    },
    section: {
        marginBottom: 14,
    },
    sectionTitle: {
        fontSize: 12.5,
        fontWeight: '800',
        color: 'white',
        marginBottom: 6,
        letterSpacing: 0.3,
    },
    bioText: {
        fontSize: 12,
        lineHeight: 18,
        color: '#cbd5e1',
        opacity: 0.9,
    },
    intimacyCard: {
        marginBottom: 18,
        padding: 12,
        borderRadius: 16,
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        borderWidth: 1,
    },
    intimacyTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 8,
    },
    intimacyTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flex: 1,
    },
    intimacyIconBox: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    intimacyTitle: {
        color: '#fff',
        fontSize: 13.5,
        fontWeight: '800',
    },
    intimacySub: {
        color: 'rgba(255,255,255,0.65)',
        fontSize: 11,
        marginTop: 1,
    },
    intimacyTrack: {
        height: 6,
        borderRadius: 99,
        backgroundColor: 'rgba(255,255,255,0.08)',
        overflow: 'hidden',
    },
    intimacyFill: {
        height: '100%',
        borderRadius: 99,
    },
    albumScroll: {
        marginHorizontal: -20,
        paddingHorizontal: 20,
    },
    albumPhoto: {
        width: 90,
        height: 120,
        borderRadius: 14,
        marginRight: 10,
        backgroundColor: '#1e293b',
    },
    bottomContainer: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        overflow: 'hidden',
    },
    bottomBlur: {
        padding: 20,
        paddingTop: 30,
        paddingBottom: Platform.OS === 'ios' ? 40 : 25,
    },
    bottomFollowButton: {
        width: 60,
        height: 60,
        borderRadius: 20,
        overflow: 'hidden',
    },
    gradientFollowButton: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    messageButton: {
        flex: 1,
        height: 60,
        borderRadius: 20,
        overflow: 'hidden',
        elevation: 10,
        shadowColor: '#FF4FA3',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.4,
        shadowRadius: 12,
    },
    gradientButton: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
    },
    buttonText: {
        color: 'white',
        fontSize: 18,
        fontWeight: '900',
        textTransform: 'uppercase',
        letterSpacing: 1.5,
    },
    infoTagsContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 5,
        marginBottom: 6,
    },
    infoTag: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 7,
        paddingVertical: 3.5,
        borderRadius: 6,
        borderWidth: 0,
        gap: 4,
    },
    infoTagText: {
        fontSize: 10,
        fontWeight: '700',
    },
    interestsContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 5,
    },
    interestTag: {
        backgroundColor: 'rgba(255, 255, 255, 0.06)',
        paddingHorizontal: 7,
        paddingVertical: 3.5,
        borderRadius: 6,
        borderWidth: 0,
    },
    interestText: {
        color: '#e2e8f0',
        fontSize: 10,
        fontWeight: '600',
    },
    profileInfoChip: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.06)',
        paddingHorizontal: 6,
        paddingVertical: 2.5,
        borderRadius: 8,
        borderWidth: 0,
    },
    profileInfoChipText: {
        color: 'rgba(255, 255, 255, 0.8)',
        fontSize: 9.5,
        fontWeight: '600',
    },
});
