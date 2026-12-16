import React, { useState, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    ScrollView,
    Image,
    Dimensions,
    Platform,
    StatusBar,
    Animated,
    Easing,
    Alert,
    Modal,
    TextInput,
    Linking,
    RefreshControl,
    Keyboard,
    InteractionManager
} from 'react-native';
import FioraLoader from '../components/ui/FioraLoader';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, FontAwesome5 } from '@expo/vector-icons';
import MaskedView from '@react-native-masked-view/masked-view';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useScreenActive, scheduleAfterTabTransition } from '../utils/useScreenActive';
import { filterTurkishCities } from '../utils/citySearch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { API_URL, PERFORMANCE } from '../config';
import { useTheme } from '../contexts/ThemeContext';
import * as ImagePicker from 'expo-image-picker';
import { resolveImageUrl, getAvatarImageSource } from '../utils/imageUtils';
import ImageViewing from 'react-native-image-viewing';
import DailyStreakModal from '../components/DailyStreakModal';
import ProfileCompletionCard, { buildLocalProfileCompletionStatus } from '../components/ProfileCompletionCard';
import * as Haptics from 'expo-haptics';
import { useAlert } from '../contexts/AlertContext';
import { useAppStore } from '../store/useAppStore';
import { isUserPremium } from '../utils/vipCheck';
import { preventScreenshots } from '../utils/security';
import GlassCard from '../components/ui/GlassCard';
import VipFrame from '../components/ui/VipFrame';
import VipBadge from '../components/ui/VipBadge';
import AgencyBadge from '../components/ui/AgencyBadge';

const { width } = Dimensions.get('window');

const parseUserInterests = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.map(v => String(v || '').trim()).filter(Boolean);
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                return Array.isArray(parsed) ? parsed.map(v => String(v || '').trim()).filter(Boolean) : [];
            } catch (_) { }
        }
        return trimmed.split(',').map(v => v.trim()).filter(Boolean);
    }
    return [];
};

// Generic MaskedView Gradient Icon for Profile actions
const GradientIcon = ({ IconComponent, name, size = 26, colors = ['#FFFFFF', '#EC4899'] }) => (
    <MaskedView
        style={{ width: size, height: size }}
        maskElement={
            <View style={{ backgroundColor: 'transparent', flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                <IconComponent name={name} size={size} color="#FFFFFF" />
            </View>
        }
    >
        <LinearGradient
            colors={colors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ width: size, height: size }}
        />
    </MaskedView>
);
const TURKISH_CITIES = [
    'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Amasya', 'Ankara', 'Antalya', 'Artvin', 'Aydın', 'Balıkesir',
    'Bilecik', 'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa', 'Çanakkale', 'Çankırı', 'Çorum', 'Denizli',
    'Diyarbakır', 'Edirne', 'Elazığ', 'Erzincan', 'Erzurum', 'Eskişehir', 'Gaziantep', 'Giresun', 'Gümüşhane', 'Hakkari',
    'Hatay', 'Isparta', 'Mersin', 'İstanbul', 'İzmir', 'Kars', 'Kastamonu', 'Kayseri', 'Kırklareli', 'Kırşehir',
    'Kocaeli', 'Konya', 'Kütahya', 'Malatya', 'Manisa', 'Kahramanmaraş', 'Mardin', 'Muğla', 'Muş', 'Nevşehir',
    'Niğde', 'Ordu', 'Rize', 'Sakarya', 'Samsun', 'Siirt', 'Sinop', 'Sivas', 'Tekirdağ', 'Tokat',
    'Trabzon', 'Tunceli', 'Şanlıurfa', 'Uşak', 'Van', 'Yozgat', 'Zonguldak', 'Aksaray', 'Bayburt', 'Karaman',
    'Kırıkkale', 'Batman', 'Şırnak', 'Bartın', 'Ardahan', 'Iğdır', 'Yalova', 'Karabük', 'Kilis', 'Osmaniye', 'Düzce'
];

const getHeaderStyle = (vipLevel) => {
    return {};
};

const VipBoostClaimWidget = ({ userId, vipLevel, balance, setBalance, showAlert }) => {
    const [status, setStatus] = useState(null);
    const [claiming, setClaiming] = useState(false);

    const fetchStatus = async () => {
        try {
            const token = await AsyncStorage.getItem('token');
            const res = await axios.get(`${API_URL}/boosts/free-claims-status/${userId}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (res.data) {
                setStatus(res.data);
            }
        } catch (e) {
            console.error('Fetch free boost status error:', e);
        }
    };

    useEffect(() => {
        fetchStatus();
    }, [userId, vipLevel]);

    const handleClaim = async () => {
        if (claiming) return;
        setClaiming(true);
        try {
            const token = await AsyncStorage.getItem('token');
            const res = await axios.post(`${API_URL}/boosts/claim-free-boost`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (res.data && res.data.success) {
                showAlert({
                    title: 'Tebrikler!',
                    message: res.data.message,
                    type: 'success'
                });
                fetchStatus();
            }
        } catch (e) {
            const errorMsg = e.response?.data?.error || 'Öne çıkarma talep edilirken hata oluştu.';
            showAlert({
                title: 'Hata',
                message: errorMsg,
                type: 'error'
            });
        } finally {
            setClaiming(false);
        }
    };

    if (!status || status.dailyLimit === 0) return null;

    return (
        <View style={styles.premiumSolidCard}>
            <LinearGradient
                colors={['rgba(131, 56, 236, 0.15)', 'rgba(236, 72, 153, 0.15)']}
                style={StyleSheet.absoluteFill}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
            />
            <View style={styles.boostCard}>
                <View style={styles.boostLeft}>
                    <View style={styles.boostIconCircle}>
                        <GradientIcon IconComponent={Ionicons} name="flash" size={26} colors={['#A855F7', '#EC4899']} />
                    </View>
                    <View>
                        <Text style={styles.boostMainText}>Günlük Ücretsiz Öne Çıkarma</Text>
                        <Text style={styles.boostSubText}>
                            Kalan: {status.claimsRemaining} / {status.dailyLimit} (VIP {vipLevel} Ayrıcalığı)
                        </Text>
                    </View>
                </View>
                <TouchableOpacity
                    onPress={handleClaim}
                    disabled={status.claimsRemaining === 0 || claiming}
                    activeOpacity={0.8}
                >
                    <LinearGradient
                        colors={status.claimsRemaining > 0 ? ['#FDE68A', '#F59E0B'] : ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.05)']}
                        style={styles.depositBtn}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                    >
                        {claiming ? (
                            <FioraLoader size="small" color="#451A03" />
                        ) : (
                            <Text style={[
                                styles.depositBtnText,
                                { color: status.claimsRemaining > 0 ? '#451A03' : 'rgba(255,255,255,0.4)' }
                            ]}>
                                {status.claimsRemaining > 0 ? 'Talep Et' : 'Tükendi'}
                            </Text>
                        )}
                    </LinearGradient>
                </TouchableOpacity>
            </View>
        </View>
    );
};

const ProfileScreen = ({ route }) => {
    console.log("RENDER ProfileScreen");
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const { theme, themeMode } = useTheme();
    const { showAlert } = useAlert();
    const [user, setUser] = useState(route?.params?.user || {});
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [balance, setBalance] = useState(user?.balance || user?.coins || user?.hearts || 0);
    const [showDailyStreakModal, setShowDailyStreakModal] = useState(false);
    const [userPhotos, setUserPhotos] = useState(user?.photos || []);
    const [pendingPhotos, setPendingPhotos] = useState([]);
    const [isImageViewerVisible, setIsImageViewerVisible] = useState(false);
    const [currentImageIndex, setCurrentImageIndex] = useState(0);
    const [isEditModalVisible, setIsEditModalVisible] = useState(false);
    const [editingSection, setEditingSection] = useState(null); // 'basic', 'interests'
    const [tempBio, setTempBio] = useState('');
    const [isEditingBio, setIsEditingBio] = useState(false);
    const [tempName, setTempName] = useState('');
    const [isEditingName, setIsEditingName] = useState(false);
    const scrollY = new Animated.Value(0);
    const [operatorStats, setOperatorStats] = useState(null);
    const [pendingInvitations, setPendingInvitations] = useState([]);
    const [cityInput, setCityInput] = useState('');
    const [showCitySuggestions, setShowCitySuggestions] = useState(false);
    const [completionStatus, setCompletionStatus] = useState(null);
    const [claimingCompletion, setClaimingCompletion] = useState(false);
    const editModalScrollRef = React.useRef(null);

    useEffect(() => {
        if (isEditModalVisible) {
            setCityInput(user?.city || '');
        }
    }, [isEditModalVisible, user?.city]);

    // Nobility breathing glow animation hooks (paused when tab is unfocused or app backgrounded)
    const { shouldAnimate } = useScreenActive();
    const nobilityScale = React.useRef(new Animated.Value(1)).current;
    const nobilityOpacity = React.useRef(new Animated.Value(0.75)).current;
    const streakFlameAnim = React.useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (!shouldAnimate) {
            streakFlameAnim.stopAnimation();
            streakFlameAnim.setValue(0);
            return;
        }
        const swayLoop = Animated.loop(
            Animated.sequence([
                Animated.timing(streakFlameAnim, {
                    toValue: 1,
                    duration: 850,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
                Animated.timing(streakFlameAnim, {
                    toValue: -1,
                    duration: 850,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
                Animated.timing(streakFlameAnim, {
                    toValue: 0,
                    duration: 750,
                    easing: Easing.inOut(Easing.sin),
                    useNativeDriver: true,
                }),
            ])
        );
        swayLoop.start();
        return () => swayLoop.stop();
    }, [shouldAnimate, streakFlameAnim]);

    const streakFlameRotate = streakFlameAnim.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: ['-7deg', '0deg', '7deg'],
    });
    const streakFlameScale = streakFlameAnim.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: [1.03, 0.98, 1.07],
    });

    // Mines bomb explosion cycle animation (fuse pulse -> shake -> boom ring + sparks)
    const mineScale = React.useRef(new Animated.Value(1)).current;
    const mineShake = React.useRef(new Animated.Value(0)).current;
    const mineBlast = React.useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (!shouldAnimate) {
            mineScale.stopAnimation();
            mineShake.stopAnimation();
            mineBlast.stopAnimation();
            mineScale.setValue(1);
            mineShake.setValue(0);
            mineBlast.setValue(0);
            return;
        }

        const bombLoop = Animated.loop(
            Animated.sequence([
                Animated.delay(900),
                // Swell + rapid fuse shake before detonation
                Animated.parallel([
                    Animated.timing(mineScale, {
                        toValue: 1.13,
                        duration: 520,
                        easing: Easing.out(Easing.quad),
                        useNativeDriver: true,
                    }),
                    Animated.sequence([
                        Animated.timing(mineShake, { toValue: -1, duration: 75, useNativeDriver: true }),
                        Animated.timing(mineShake, { toValue: 1, duration: 75, useNativeDriver: true }),
                        Animated.timing(mineShake, { toValue: -1, duration: 70, useNativeDriver: true }),
                        Animated.timing(mineShake, { toValue: 1, duration: 70, useNativeDriver: true }),
                        Animated.timing(mineShake, { toValue: -0.7, duration: 65, useNativeDriver: true }),
                        Animated.timing(mineShake, { toValue: 0.7, duration: 65, useNativeDriver: true }),
                        Animated.timing(mineShake, { toValue: 0, duration: 60, useNativeDriver: true }),
                    ]),
                ]),
                // BOOM! Pop + expanding shockwave blast
                Animated.parallel([
                    Animated.sequence([
                        Animated.timing(mineScale, {
                            toValue: 1.24,
                            duration: 110,
                            easing: Easing.out(Easing.cubic),
                            useNativeDriver: true,
                        }),
                        Animated.spring(mineScale, {
                            toValue: 1,
                            friction: 5,
                            tension: 120,
                            useNativeDriver: true,
                        }),
                    ]),
                    Animated.sequence([
                        Animated.timing(mineBlast, {
                            toValue: 1,
                            duration: 620,
                            easing: Easing.out(Easing.cubic),
                            useNativeDriver: true,
                        }),
                        Animated.timing(mineBlast, {
                            toValue: 0,
                            duration: 0,
                            useNativeDriver: true,
                        }),
                    ]),
                ]),
                Animated.delay(750),
            ])
        );
        bombLoop.start();
        return () => bombLoop.stop();
    }, [shouldAnimate, mineScale, mineShake, mineBlast]);

    const mineRotate = mineShake.interpolate({
        inputRange: [-1, 0, 1],
        outputRange: ['-7deg', '0deg', '7deg'],
    });
    const blastRingScale = mineBlast.interpolate({
        inputRange: [0, 1],
        outputRange: [0.35, 1.45],
    });
    const blastRingOpacity = mineBlast.interpolate({
        inputRange: [0, 0.12, 0.6, 1],
        outputRange: [0, 0.95, 0.45, 0],
    });
    const blastFlashScale = mineBlast.interpolate({
        inputRange: [0, 0.3, 1],
        outputRange: [0.4, 1.15, 1.35],
    });
    const blastFlashOpacity = mineBlast.interpolate({
        inputRange: [0, 0.1, 0.45, 1],
        outputRange: [0, 0.85, 0.25, 0],
    });
    const sparkDistPos = mineBlast.interpolate({
        inputRange: [0, 1],
        outputRange: [2, 18],
    });
    const sparkDistNeg = mineBlast.interpolate({
        inputRange: [0, 1],
        outputRange: [-2, -18],
    });
    const sparkOpacity = mineBlast.interpolate({
        inputRange: [0, 0.08, 0.55, 1],
        outputRange: [0, 1, 0.65, 0],
    });

    useEffect(() => {
        if (!shouldAnimate || !PERFORMANCE.enableExtendedIdleAnimations) {
            nobilityOpacity.stopAnimation();
            nobilityScale.stopAnimation();
            nobilityOpacity.setValue(0.95);
            nobilityScale.setValue(1);
            return;
        }
        const loopAnim = Animated.loop(
            Animated.parallel([
                Animated.sequence([
                    Animated.timing(nobilityOpacity, {
                        toValue: 1,
                        duration: 1200,
                        useNativeDriver: true
                    }),
                    Animated.timing(nobilityOpacity, {
                        toValue: 0.75,
                        duration: 1200,
                        useNativeDriver: true
                    })
                ]),
                Animated.sequence([
                    Animated.timing(nobilityScale, {
                        toValue: 1.06,
                        duration: 1200,
                        useNativeDriver: true
                    }),
                    Animated.timing(nobilityScale, {
                        toValue: 1,
                        duration: 1200,
                        useNativeDriver: true
                    })
                ])
            ])
        );
        loopAnim.start();
        return () => {
            loopAnim.stop();
        };
    }, [shouldAnimate]);

    // Visitor eye blink animation hook
    const visitorEyeScaleY = React.useRef(new Animated.Value(1)).current;

    useEffect(() => {
        if (!shouldAnimate) {
            visitorEyeScaleY.stopAnimation();
            visitorEyeScaleY.setValue(1);
            return;
        }
        let cancelled = false;
        let currentAnim = null;
        const runBlinkAnim = () => {
            if (cancelled) return;
            currentAnim = Animated.sequence([
                Animated.delay(2500 + Math.random() * 2500), // Blink every 2.5 to 5.0 seconds
                // Close Eye slowly
                Animated.timing(visitorEyeScaleY, {
                    toValue: 0.05,
                    duration: 350, // 350ms to close
                    useNativeDriver: true
                }),
                // Open Eye slowly
                Animated.timing(visitorEyeScaleY, {
                    toValue: 1,
                    duration: 400, // 400ms to open
                    useNativeDriver: true
                })
            ]);
            currentAnim.start(({ finished }) => {
                if (finished && !cancelled) runBlinkAnim();
            });
        };
        runBlinkAnim();
        return () => {
            cancelled = true;
            currentAnim?.stop();
            visitorEyeScaleY.stopAnimation();
        };
    }, [shouldAnimate]);

    // Zustand Role & Cihaz Güvenliği
    const role = useAppStore(state => state.role);
    const isOperator = role === 'operator';

    useEffect(() => {
        if (isOperator) {
            preventScreenshots(true);
        }
        return () => {
            if (isOperator) {
                preventScreenshots(false);
            }
        };
    }, [isOperator]);

    const editOptions = {
        job: ["Yazılımcı", "Öğrenci", "Mühendis", "Doktor", "Tasarımcı", "Sanatçı", "Serbest Meslek", "Diğer"],
        edu: ["Lise", "Ön Lisans", "Üniversite", "Yüksek Lisans", "Doktora"],
        zodiac: ["Koç", "Boğa", "İkizler", "Yengeç", "Aslan", "Başak", "Terazi", "Akrep", "Yay", "Oğlak", "Kova", "Balık"],
        relationship: ["Sohbet", "Ciddi İlişki", "Arkadaşlık", "Evlilik", "Sadece Takılma"],
        interests: ["Müzik", "Spor", "Seyahat", "Sinema", "Yemek", "Dans", "Oyun", "Sanat", "Kitap", "Doğa", "Karaoke", "Anime", "Fitness", "Motor", "Gece Sohbeti", "Fotoğraf", "Yazılım", "Yoga", "Kamp"],
        boy: Array.from({ length: 71 }, (_, i) => `${140 + i}`),
        kilo: Array.from({ length: 101 }, (_, i) => `${40 + i}`)
    };

    // Sync user data on focus
    const fetchProfileCompletion = React.useCallback(async () => {
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;
            const res = await axios.get(`${API_URL}/profile-completion/status`, {
                headers: { Authorization: `Bearer ${token}` },
                timeout: 6000,
            });
            if (res.data) {
                setCompletionStatus(res.data);
            }
        } catch (err) {
            setCompletionStatus(null);
        }
    }, []);

    const effectiveCompletionStatus = React.useMemo(
        () => completionStatus || buildLocalProfileCompletionStatus(user, userPhotos, pendingPhotos),
        [completionStatus, user, userPhotos, pendingPhotos]
    );

    const handleClaimProfileCompletion = async () => {
        if (claimingCompletion) return;
        setClaimingCompletion(true);
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;
            const res = await axios.post(`${API_URL}/profile-completion/claim`, {}, {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (res.data?.success) {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => { });
                const nb = Number(res.data.newBalance);
                if (!Number.isNaN(nb)) {
                    setBalance(nb);
                    useAppStore.getState().setBalance(nb, true);
                    setUser(prev => {
                        const updated = { ...prev, balance: nb };
                        AsyncStorage.setItem('user', JSON.stringify(updated)).catch(() => { });
                        useAppStore.getState().setUser(updated);
                        return updated;
                    });
                }
                setCompletionStatus(prev => ({ ...(prev || {}), visible: false, claimed: true, canClaim: false }));
                showAlert({
                    title: 'Tebrikler! 🎉',
                    message: res.data.message || 'Profilini %100 tamamladığın için +30 Coin kazandın!',
                    type: 'success',
                });
            }
        } catch (err) {
            const msg = err.response?.status === 404
                ? 'Profil tamamlama servisi canlı sunucuda henüz aktif değil; sunucu güncellendikten sonra ödülünü alabilirsin.'
                : (err.response?.data?.error || 'Ödül alınırken bir sorun oluştu.');
            showAlert({ title: 'Bilgi', message: msg, type: 'warning' });
            fetchProfileCompletion();
        } finally {
            setClaimingCompletion(false);
        }
    };

    const handleCompletionAction = (action) => {
        if (action === 'pick_avatar') {
            pickAvatar();
            return;
        }
        if (action === 'pick_album') {
            pickAlbumPhoto();
            return;
        }
        setTempName(user?.name || user?.display_name || '');
        setTempBio(user?.bio || '');
        setCityInput(user?.city || '');
        setIsEditModalVisible(true);
        const scrollOffsets = {
            edit_bio: 70,
            edit_city: 210,
            edit_details: 420,
            edit_interests: 920,
        };
        const targetY = scrollOffsets[action];
        if (targetY) {
            setTimeout(() => {
                editModalScrollRef.current?.scrollTo({ y: targetY, animated: true });
            }, 260);
        }
    };

    const syncUserData = React.useCallback(async () => {
        try {
            const token = await AsyncStorage.getItem('token');
            if (!token) return;

            let currentUserId = user?.id;
            if (!currentUserId) {
                const storedUserStr = await AsyncStorage.getItem('user');
                if (storedUserStr) {
                    try {
                        const parsed = JSON.parse(storedUserStr);
                        currentUserId = parsed.id;
                        setUser(parsed);
                    } catch (_) { }
                }
            }
            if (!currentUserId) return;

            let profileData = null;
            let balanceData = null;

            const [profileRes, balRes, pendingRes] = await Promise.all([
                axios.get(`${API_URL}/users/${currentUserId}`, { headers: { Authorization: `Bearer ${token}` } }),
                axios.get(`${API_URL}/users/${currentUserId}/balance`, { headers: { Authorization: `Bearer ${token}` } }),
                axios.get(`${API_URL}/users/${currentUserId}/pending-photos`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => ({ data: [] }))
            ]);

            profileData = profileRes.data;
            balanceData = balRes.data;
            const pendingData = pendingRes.data || [];
            setPendingPhotos(pendingData);

            if (profileData) {
                const updatedUser = { ...user, ...profileData };
                setUser(updatedUser);
                useAppStore.getState().setUser(updatedUser);
                if (profileData.photos) {
                    setUserPhotos(profileData.photos);
                }
                await AsyncStorage.setItem('user', JSON.stringify(updatedUser));

                const profileBalance = updatedUser.balance ?? updatedUser.coins ?? updatedUser.hearts;
                if (profileBalance !== undefined) setBalance(profileBalance);

                // Fetch operator balance stats only for operator/staff roles
                if (['operator', 'moderator', 'admin', 'super_admin', 'staff'].includes(profileData.role)) {
                    try {
                        const opRes = await axios.get(`${API_URL}/operators/my/stats`, {
                            headers: { Authorization: `Bearer ${token}` }
                        });
                        if (opRes.data) {
                            setOperatorStats(opRes.data);
                        }
                    } catch (opErr) {
                        console.log('Error fetching operator stats:', opErr.message);
                    }
                }

                // Fetch pending agency invitations if user is female/publisher
                if (profileData.gender === 'kadin') {
                    try {
                        const inviteRes = await axios.get(`${API_URL}/agency/my-invitations`, {
                            headers: { Authorization: `Bearer ${token}` }
                        });
                        if (inviteRes.data) {
                            setPendingInvitations(inviteRes.data);
                        }
                    } catch (invErr) {
                        console.log('Error fetching pending invitations:', invErr.message);
                    }
                }
            }

            if (balanceData) {
                const newBalance = balanceData.balance ?? balanceData.coins ?? balanceData.hearts;
                if (newBalance !== undefined) setBalance(newBalance);
            }
            fetchProfileCompletion();
        } catch (error) {
            console.error('Sync error:', error);
        }
    }, [user?.id]);

    const lastProfileSyncRef = React.useRef(0);

    useFocusEffect(
        React.useCallback(() => {
            let active = true;
            const task = scheduleAfterTabTransition(() => {
                if (!active) return;
                const now = Date.now();
                if (now - lastProfileSyncRef.current > 10000) {
                    lastProfileSyncRef.current = now;
                    syncUserData();
                }
            });
            return () => {
                active = false;
                task?.cancel?.();
            };
        }, [syncUserData])
    );

    const onRefresh = async () => {
        setRefreshing(true);
        await syncUserData();
        setRefreshing(false);
    };

    const handleAcceptInvitation = async (inviteId) => {
        try {
            setLoading(true);
            const token = await AsyncStorage.getItem('token');
            if (!token) return;

            const res = await axios.post(`${API_URL}/agency/invitations/${inviteId}/accept`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (res.data && res.data.success) {
                showAlert({
                    title: 'Başarılı',
                    message: res.data.message || 'Ajans davetini başarıyla kabul ettiniz! Artık bu ajansın resmi yayıncısısınız.',
                    type: 'success'
                });
                // Reset role in Zustand
                const userRes = await axios.get(`${API_URL}/users/${user.id}`, { headers: { Authorization: `Bearer ${token}` } });
                if (userRes.data) {
                    const updatedUser = { ...user, ...userRes.data };
                    setUser(updatedUser);
                    await AsyncStorage.setItem('user', JSON.stringify(updatedUser));

                    // Update Zustand store
                    const setUserState = useAppStore.getState().setUser;
                    if (setUserState) setUserState(updatedUser);
                }
                setPendingInvitations([]);
            } else {
                showAlert({
                    title: 'Hata',
                    message: res.data?.error || 'Davet kabul edilemedi.',
                    type: 'error'
                });
            }
        } catch (error) {
            console.error('[ProfileScreen] Accept invite error:', error);
            const errMsg = error.response?.data?.error || 'Davet kabul edilirken bir hata oluştu.';
            showAlert({
                title: 'Hata',
                message: errMsg,
                type: 'error'
            });
        } finally {
            setLoading(false);
        }
    };

    const handleRejectInvitation = async (inviteId) => {
        try {
            setLoading(true);
            const token = await AsyncStorage.getItem('token');
            if (!token) return;

            const res = await axios.post(`${API_URL}/agency/invitations/${inviteId}/reject`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (res.data && res.data.success) {
                showAlert({
                    title: 'Başarılı',
                    message: 'Ajans davetini reddettiniz.',
                    type: 'success'
                });
                // Remove from pending state list
                setPendingInvitations(prev => prev.filter(inv => inv.id !== inviteId));
            } else {
                showAlert({
                    title: 'Hata',
                    message: res.data?.error || 'Davet reddedilemedi.',
                    type: 'error'
                });
            }
        } catch (error) {
            console.error('[ProfileScreen] Reject invite error:', error);
            const errMsg = error.response?.data?.error || 'Davet reddedilirken bir hata oluştu.';
            showAlert({
                title: 'Hata',
                message: errMsg,
                type: 'error'
            });
        } finally {
            setLoading(false);
        }
    };

    const pickAvatar = async () => {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
            showAlert({
                title: 'İzin Gerekli',
                message: 'Profil fotoğrafınızı değiştirmek için galeri iznine ihtiyacımız var.',
                type: 'warning'
            });
            return;
        }

        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.7,
        });

        if (!result.canceled) {
            setLoading(true);
            try {
                const uri = result.assets[0].uri;
                const formData = new FormData();
                formData.append('file', {
                    uri: Platform.OS === 'ios' ? uri.replace('file://', '') : uri,
                    type: 'image/jpeg',
                    name: `avatar_${user.id}_${Date.now()}.jpg`,
                });

                const uploadRes = await axios.post(`${API_URL}/upload`, formData, {
                    headers: { 'Content-Type': 'multipart/form-data' }
                });

                if (uploadRes.data && uploadRes.data.url) {
                    const newAvatarUrl = uploadRes.data.url;
                    await axios.post(`${API_URL}/moderation/submit`, {
                        userId: user.id,
                        type: 'avatar',
                        url: newAvatarUrl
                    });

                    // Instantly update on screen & local storage
                    setUser(prev => {
                        const updated = { ...prev, avatar_url: newAvatarUrl, profile_image: newAvatarUrl };
                        AsyncStorage.setItem('user', JSON.stringify(updated)).catch(() => { });

                        // Update Zustand store if available
                        const setUserState = useAppStore.getState().setUser;
                        if (setUserState) setUserState(updated);

                        return updated;
                    });

                    showAlert({
                        title: 'Başarılı',
                        message: 'Profil fotoğrafınız başarıyla güncellendi.',
                        type: 'success'
                    });
                    fetchProfileCompletion();
                }
            } catch (e) {
                console.error('Avatar upload error:', e);
                const errorMsg = e.response?.data?.error || e.response?.data?.message || 'Fotoğraf yüklenirken bir sorun oluştu.';
                showAlert({
                    title: 'Hata',
                    message: errorMsg,
                    type: 'error'
                });
            } finally {
                setLoading(false);
            }
        }
    };

    const pickAlbumPhoto = async () => {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
            showAlert({
                title: 'İzin Gerekli',
                message: 'Fotoğraf eklemek için galeri iznine ihtiyacımız var.',
                type: 'warning'
            });
            return;
        }

        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: true,
            aspect: [3, 4],
            quality: 0.7,
        });

        if (!result.canceled) {
            setLoading(true);
            try {
                const uri = result.assets[0].uri;
                const formData = new FormData();
                formData.append('file', {
                    uri: Platform.OS === 'ios' ? uri.replace('file://', '') : uri,
                    type: 'image/jpeg',
                    name: `album_${user.id}_${Date.now()}.jpg`,
                });

                const uploadRes = await axios.post(`${API_URL}/upload`, formData, {
                    headers: { 'Content-Type': 'multipart/form-data' }
                });

                if (uploadRes.data && uploadRes.data.url) {
                    const photoUrl = uploadRes.data.url;
                    await axios.post(`${API_URL}/moderation/submit`, {
                        userId: user.id,
                        type: 'album',
                        url: photoUrl
                    });

                    // Instantly update the photos array on screen
                    setUserPhotos(prev => [...prev, photoUrl]);
                    setUser(prev => {
                        const updated = { ...prev, photos: [...(prev.photos || []), photoUrl] };
                        AsyncStorage.setItem('user', JSON.stringify(updated)).catch(() => { });
                        return updated;
                    });

                    showAlert({
                        title: 'Başarılı',
                        message: 'Fotoğrafınız başarıyla albümünüze eklendi.',
                        type: 'success'
                    });
                    fetchProfileCompletion();
                }
            } catch (e) {
                console.error('Album upload error:', e);
                const errorMsg = e.response?.data?.error || e.response?.data?.message || 'Fotoğraf yüklenirken bir sorun oluştu.';
                showAlert({
                    title: 'Hata',
                    message: errorMsg,
                    type: 'error'
                });
            } finally {
                setLoading(false);
            }
        }
    };

    const handleUpdateProfile = async (field, value) => {
        setLoading(true);
        try {
            const token = await AsyncStorage.getItem('token');
            let currentUserId = user?.id;
            if (!currentUserId) {
                const stored = await AsyncStorage.getItem('user');
                if (stored) {
                    currentUserId = JSON.parse(stored)?.id;
                }
            }
            if (!currentUserId) {
                showAlert({ title: 'Hata', message: 'Kullanıcı bilgisi bulunamadı. Lütfen tekrar giriş yapın.', type: 'error' });
                return false;
            }

            const payload = (typeof field === 'object' && field !== null) ? field : { [field]: value };
            const res = await axios.put(`${API_URL}/users/${currentUserId}/profile`, payload, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (res.data) {
                const updatedUser = { ...user, ...res.data };
                setUser(updatedUser);
                useAppStore.getState().setUser(updatedUser);
                await AsyncStorage.setItem('user', JSON.stringify(updatedUser));
                fetchProfileCompletion();
                return true;
            }
        } catch (e) {
            console.error('Update profile error:', e);
            const errorMsg = e.response?.data?.error || e.response?.data?.message || 'Bilgiler güncellenirken bir sorun oluştu.';
            showAlert({ title: 'Hata', message: errorMsg, type: 'error' });
            return false;
        } finally {
            setLoading(false);
        }
    };

    const handleSaveAndClose = async () => {
        Keyboard.dismiss();
        const updates = {};
        const trimmedName = tempName?.trim();
        if (trimmedName && trimmedName !== (user?.name || user?.display_name)) {
            updates.name = trimmedName;
            updates.display_name = trimmedName;
        }
        if (tempBio !== (user?.bio || '')) {
            updates.bio = tempBio;
        }

        if (Object.keys(updates).length > 0) {
            const success = await handleUpdateProfile(updates);
            if (success) {
                setIsEditModalVisible(false);
            }
        } else {
            setIsEditModalVisible(false);
        }
    };

    const toggleInterest = (interest) => {
        let currentInterests = parseUserInterests(user?.interests);

        let newInterests;
        if (currentInterests.includes(interest)) {
            newInterests = currentInterests.filter(i => i !== interest);
        } else {
            if (currentInterests.length >= 3) {
                showAlert({
                    title: 'Uyarı',
                    message: 'En fazla 3 ilgi alanı seçebilirsiniz.',
                    type: 'warning'
                });
                return;
            }
            newInterests = [...currentInterests, interest];
        }

        // Optimistic update
        setUser({ ...user, interests: newInterests });

        handleUpdateProfile('interests', JSON.stringify(newInterests));
    };

    const handleRemovePhoto = async (photoUrl, isPending = false, photoId = null) => {
        try {
            const token = await AsyncStorage.getItem('token');
            const targetUrl = `${API_URL}/users/${user.id}/remove-photo`;
            console.log('Attempting to remove photo:', { targetUrl, photoUrl, isPending, photoId });

            const res = await axios.post(targetUrl, {
                url: photoUrl,
                isPending,
                photoId
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (res.data.success) {
                if (isPending) {
                    setPendingPhotos(prev => prev.filter(p => p.id !== photoId));
                } else {
                    const newPhotos = userPhotos.filter(p => p !== photoUrl);
                    setUserPhotos(newPhotos);
                    setUser({ ...user, photos: newPhotos });
                }
                fetchProfileCompletion();
            }
        } catch (e) {
            console.error('Remove photo error:', e);

            // Gracefully handle 404 (already deleted or not found)
            if (e.response?.status === 404) {
                if (isPending) {
                    setPendingPhotos(prev => prev.filter(p => p.id !== photoId));
                } else {
                    const newPhotos = userPhotos.filter(p => p !== photoUrl);
                    setUserPhotos(newPhotos);
                    setUser({ ...user, photos: newPhotos });
                }
                return;
            }

            const errorMsg = e.response?.data?.error || 'Fotoğraf silinirken bir sorun oluştu.';
            showAlert({ title: 'Hata', message: errorMsg, type: 'error' });
        }
    };

    const handleBoost = async () => {
        if (user?.is_boosted) {
            showAlert({ title: 'Zaten Öne Çıkmışsın!', message: 'Profilin şu an diğer kullanıcılara daha fazla gösteriliyor.', type: 'info' });
            return;
        }

        const cost = 500;
        if (balance < cost) {
            showAlert({
                title: 'Yetersiz Bakiye',
                message: `Profilini öne çıkarmak için ${cost} Coin gerekli. Mağazaya gitmek ister misin?`,
                type: 'warning',
                onConfirm: () => navigation.navigate('Shop')
            });
            return;
        }

        showAlert({
            title: 'Profilini Öne Çıkar',
            message: `${cost} Coin karşılığında profilini 1 HAFTA boyunca en başa taşıyalım mı?`,
            type: 'info',
            onConfirm: async () => {
                setLoading(true);
                try {
                    const token = await AsyncStorage.getItem('token');
                    const res = await axios.post(`${API_URL}/boosts/${user.id}`, { cost, durationMinutes: 10080 }, {
                        headers: { Authorization: `Bearer ${token}` }
                    });

                    if (res.data) {
                        showAlert({ title: 'Başarılı!', message: 'Profilin 1 hafta boyunca öne çıkarıldı! Artık daha fazla etkileşim alacaksın.', type: 'success' });
                        // Refresh data
                        const updatedUser = { ...user, is_boosted: true, balance: res.data.newBalance };
                        setUser(updatedUser);
                        setBalance(res.data.newBalance);
                    }
                } catch (e) {
                    console.error('Boost error:', e);
                    showAlert({ title: 'Hata', message: 'İşlem gerçekleştirilemedi.', type: 'error' });
                } finally {
                    setLoading(false);
                }
            }
        });
    };

    const stats = [
        {
            label: 'Takipçi',
            value: user?.followers_count !== undefined && user?.followers_count !== null ? user.followers_count : '0',
            onPress: () => navigation.navigate('Favorites', { user, initialTab: 'whoFavoritedMe' })
        },
        {
            label: 'Takip',
            value: user?.following_count !== undefined && user?.following_count !== null ? user.following_count : '0',
            onPress: () => navigation.navigate('Favorites', { user, initialTab: 'whoIFavorited' })
        },
        {
            label: 'Hediye',
            value: user?.gifts_count !== undefined && user?.gifts_count !== null ? user.gifts_count : '0'
        }
    ];

    const isShowWallet = ['operator', 'moderator', 'admin', 'super_admin', 'staff'].includes(user?.role);
    const isFemaleOrOperator = isOperator || ['operator', 'moderator', 'admin', 'super_admin', 'staff'].includes(user?.role);
    const todayCoins = operatorStats ? parseFloat(operatorStats.earned_today || operatorStats.coins_earned || 0) : 0;

    return (
        <LinearGradient
            colors={theme.mode === 'dark' ? theme.gradients.dark : [theme.colors.background, theme.colors.backgroundSecondary]}
            style={styles.mainContainer}
        >
            <StatusBar barStyle="light-content" />

            {/* Background Fiva Banner with Smooth Alpha Mask */}
            <View style={styles.bgWrapper} pointerEvents="none">
                <MaskedView
                    style={StyleSheet.absoluteFill}
                    maskElement={
                        <LinearGradient
                            colors={['rgba(0,0,0,1)', 'rgba(0,0,0,0.9)', 'rgba(0,0,0,0.45)', 'rgba(0,0,0,0.1)', 'transparent']}
                            locations={[0, 0.3, 0.58, 0.85, 1]}
                            style={StyleSheet.absoluteFill}
                        />
                    }
                >
                    <Image
                        source={require('../../assets/fiorabanner.png')}
                        style={[styles.backgroundImage, { opacity: 0.75 }]}
                    />
                </MaskedView>
            </View>

            <Animated.ScrollView
                showsVerticalScrollIndicator={false}
                scrollEventThrottle={16}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={onRefresh}
                        tintColor="#ec4899"
                        colors={['#ec4899', '#8b5cf6']}
                    />
                }
                onScroll={Animated.event(
                    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
                    { useNativeDriver: true }
                )}
                contentContainerStyle={[
                    styles.scrollContent,
                    { paddingTop: Math.max(insets.top + 8, Platform.OS === 'ios' ? 30 : 15) }
                ]}
            >
                {/* Top Navigation Bar */}
                <View style={styles.topNavBar}>
                    <View />
                    <TouchableOpacity style={styles.navIconBtn} activeOpacity={0.7} onPress={() => navigation.navigate('Settings', { user })}>
                        <Ionicons name="settings-outline" size={18} color="#fff" />
                    </TouchableOpacity>
                </View>

                {/* Agency Invitation Banner */}
                {false && pendingInvitations && pendingInvitations.length > 0 && (
                    <View style={styles.inviteBannerContainer}>
                        {pendingInvitations.map((invite) => (
                            <GlassCard key={invite.id} intensity={30} tint="dark" style={styles.inviteBannerCard}>
                                <LinearGradient
                                    colors={['rgba(139, 92, 246, 0.15)', 'rgba(236, 72, 153, 0.15)']}
                                    style={StyleSheet.absoluteFill}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 1 }}
                                />
                                <View style={styles.inviteBannerHeader}>
                                    <View style={styles.inviteIconCircle}>
                                        <Ionicons name="business" size={20} color="#ec4899" />
                                    </View>
                                    <View style={styles.inviteHeaderTextContainer}>
                                        <Text style={styles.inviteBannerTitle}>Ajans Daveti ⚡</Text>
                                        <Text style={styles.inviteBannerText}>
                                            <Text style={styles.agencyNameHighlight}>{invite.agency_name}</Text> sizi ajansına katılmaya davet ediyor!
                                        </Text>
                                    </View>
                                </View>
                                <View style={styles.inviteActionsRow}>
                                    <TouchableOpacity
                                        style={[styles.inviteActionBtn, styles.rejectBtn]}
                                        onPress={() => handleRejectInvitation(invite.id)}
                                        activeOpacity={0.8}
                                    >
                                        <Text style={styles.rejectBtnText}>Reddet</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.inviteActionBtn}
                                        onPress={() => handleAcceptInvitation(invite.id)}
                                        activeOpacity={0.8}
                                    >
                                        <LinearGradient
                                            colors={['#10b981', '#059669']}
                                            style={styles.acceptBtnGradient}
                                            start={{ x: 0, y: 0 }}
                                            end={{ x: 1, y: 1 }}
                                        >
                                            <Text style={styles.acceptBtnText}>Kabul Et</Text>
                                        </LinearGradient>
                                    </TouchableOpacity>
                                </View>
                            </GlassCard>
                        ))}
                    </View>
                )}

                {/* Modern Header Section */}
                <View style={[styles.modernHeader, getHeaderStyle(user?.vip_level)]}>
                    {parseInt(user?.vip_level) > 0 ? (
                        <TouchableOpacity style={[styles.avatarContainer, { padding: 5 }]} onPress={pickAvatar} activeOpacity={0.9}>
                            <VipFrame
                                level={parseInt(user?.vip_level)}
                                avatar={user?.avatar_url || user?.profile_image}
                                gender={user?.gender}
                                size={110}
                                isStatic={false}
                            />
                            <View style={[styles.cameraBadge, { borderColor: theme.colors.background, top: 4, right: 4 }]}>
                                <Ionicons name="camera" size={16} color="#fff" />
                            </View>
                            <View style={[styles.onlineStatus, { borderColor: theme.colors.background, bottom: 4, right: 4 }]} />
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity style={styles.avatarContainer} onPress={pickAvatar} activeOpacity={0.9}>
                            <LinearGradient
                                colors={['#ec4899', '#8b5cf6']}
                                style={styles.avatarGlow}
                            />
                            <Image
                                source={getAvatarImageSource(user?.avatar_url || user?.profile_image, user?.gender)}
                                style={[styles.avatarImage, { borderColor: theme.colors.background, backgroundColor: '#ffffff' }]}
                            />
                            <View style={[styles.cameraBadge, { borderColor: theme.colors.background, top: 4, right: 4 }]}>
                                <Ionicons name="camera" size={16} color="#fff" />
                            </View>
                            <View style={[styles.onlineStatus, { borderColor: theme.colors.background, bottom: 4, right: 4 }]} />
                        </TouchableOpacity>
                    )}

                    <View style={[styles.profileInfo, { marginTop: 12 }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6, gap: 6 }}>
                            <Text style={styles.userName}>
                                {user?.name || user?.display_name || 'Kullanıcı'}
                            </Text>
                            {parseInt(user?.vip_level) > 0 && (
                                <VipBadge level={parseInt(user?.vip_level)} size={38} />
                            )}
                            {Boolean((user?.premium_expire_date || user?.vip_expire_date) && new Date(user?.premium_expire_date || user?.vip_expire_date) > new Date()) && (
                                <View style={styles.premiumBadgeContainer}>
                                    <LinearGradient
                                        colors={['#FFDF00', '#F59E0B', '#D97706']}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 0 }}
                                        style={styles.premiumBadgePill}
                                    >
                                        <View style={styles.premiumBadgeIconWrap}>
                                            <Ionicons name="diamond" size={10} color="#FFFFFF" />
                                        </View>
                                        <Text style={styles.premiumBadgeText}>PREMIUM</Text>
                                    </LinearGradient>
                                </View>
                            )}
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                            <View style={styles.idBadge}>
                                <Text style={styles.idText}>ID: {String(user?.id || '').slice(-6).toUpperCase()}</Text>
                            </View>
                            {false && (user?.agency_name || user?.agencyName) && (
                                <AgencyBadge agencyName={user.agency_name || user.agencyName} size={16} />
                            )}
                            {user?.nobilityKey && (
                                <View style={[styles.nobilityBadge, { backgroundColor: `${user.nobilityNameColor || '#FFD166'}20`, borderColor: user.nobilityNameColor || '#FFD166', borderWidth: 1 }]}>
                                    <Ionicons name="shield-checkmark" size={10} color={user.nobilityNameColor || '#FFD166'} style={{ marginRight: 2 }} />
                                    <Text style={[styles.nobilityBadgeText, { color: user.nobilityNameColor || '#FFD166' }]}>
                                        {user.nobilityName}
                                    </Text>
                                </View>
                            )}
                        </View>
                        {user?.nobilityKey && (
                            <View style={[styles.nobilityExpiryRow, { marginTop: 8 }]}>
                                <Ionicons name="time-outline" size={11} color="#8e85a6" style={{ marginRight: 2 }} />
                                <Text style={styles.nobilityExpiryText}>
                                    {Math.max(0, Math.ceil((new Date(user.nobility_expires_at).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)))} Gün kaldı
                                </Text>
                            </View>
                        )}
                    </View>

                    {/* Modern Dating Style Stats */}
                    <View style={styles.statsContainerClean}>
                        {stats.map((stat, index) => (
                            <React.Fragment key={index}>
                                <TouchableOpacity
                                    style={styles.statPodClean}
                                    activeOpacity={stat.onPress ? 0.7 : 1}
                                    onPress={stat.onPress}
                                    disabled={!stat.onPress}
                                >
                                    <Text style={styles.statValueClean}>{stat.value}</Text>
                                    <Text style={styles.statLabelClean}>{stat.label}</Text>
                                </TouchableOpacity>
                                {index < stats.length - 1 && <View style={styles.statDividerVertical} />}
                            </React.Fragment>
                        ))}
                    </View>
                </View>

                {/* VIP Daily Boost Claim Card */}
                {parseInt(user?.vip_level) > 0 && (
                    <VipBoostClaimWidget
                        userId={user.id}
                        vipLevel={parseInt(user?.vip_level)}
                        balance={balance}
                        setBalance={setBalance}
                        showAlert={showAlert}
                    />
                )}

                {/* Floating Action Grid */}
                <View style={styles.glassCardWrapper}>
                    <View style={styles.glassCard}>
                        <View style={[styles.quickActionsGrid, isShowWallet && styles.quickActionsGridFive]}>
                            {false && (<TouchableOpacity style={styles.qaItem} onPress={() => {
                                if (user?.is_agency_owner) {
                                    navigation.navigate('AgencyDashboard');
                                } else {
                                    navigation.navigate('AgencyJoin');
                                }
                            }}>
                                <View style={styles.qaIconOnly}>
                                    <GradientIcon IconComponent={Ionicons} name="business-outline" size={26} colors={['#60A5FA', '#3B82F6']} />
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>
                                    {(user?.agency_id || user?.is_agency_owner) ? 'Ajansım' : 'Ajans'}
                                </Text>
                            </TouchableOpacity>)}

                            <TouchableOpacity style={[styles.qaItem, isShowWallet && styles.qaItemFive]} onPress={() => navigation.navigate('ProfileVisitors', { user })}>
                                <View style={styles.qaIconOnly}>
                                    <View style={styles.avatarIconWrapper}>
                                        <Animated.View style={{ transform: [{ scaleY: visitorEyeScaleY }] }}>
                                            <GradientIcon IconComponent={Ionicons} name="eye-outline" size={26} colors={['#FF4FA3', '#FF85B3']} />
                                        </Animated.View>
                                        <View style={styles.notifDot} />
                                    </View>
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>Ziyaretçi</Text>
                            </TouchableOpacity>

                            {isShowWallet && (
                                <TouchableOpacity style={[styles.qaItem, styles.qaItemFive]} onPress={() => navigation.navigate('Wallet')}>
                                    <View style={styles.qaIconOnly}>
                                        <GradientIcon IconComponent={Ionicons} name="wallet-outline" size={26} colors={['#FFE082', '#F59E0B']} />
                                    </View>
                                    <Text style={styles.qaLabel} numberOfLines={1}>Cüzdanım</Text>
                                </TouchableOpacity>
                            )}

                            <TouchableOpacity style={[styles.qaItem, isShowWallet && styles.qaItemFive]} onPress={() => navigation.navigate('Vip')}>
                                <View style={styles.qaIconOnly}>
                                    <GradientIcon IconComponent={Ionicons} name="ribbon-outline" size={26} colors={['#C084FC', '#EC4899']} />
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>VIP</Text>
                            </TouchableOpacity>


                            <TouchableOpacity style={[styles.qaItem, isShowWallet && styles.qaItemFive]} onPress={() => navigation.navigate('Favorites', { user })}>
                                <View style={styles.qaIconOnly}>
                                    <GradientIcon IconComponent={Ionicons} name="heart-outline" size={26} colors={['#FDA4AF', '#E11D48']} />
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>Favori</Text>
                            </TouchableOpacity>

                            {false && (<TouchableOpacity style={styles.qaItem} onPress={() => navigation.navigate('Family')}>
                                <View style={styles.qaIconOnly}>
                                    <GradientIcon IconComponent={Ionicons} name="people-outline" size={26} colors={['#A78BFA', '#6366F1']} />
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>Ailem</Text>
                            </TouchableOpacity>)}

                            <TouchableOpacity style={[styles.qaItem, isShowWallet && styles.qaItemFive]} onPress={() => navigation.navigate('Nobility')}>
                                <View style={styles.qaIconOnly}>
                                    <Animated.View style={{
                                        transform: [{ scale: nobilityScale }],
                                        opacity: nobilityOpacity
                                    }}>
                                        <GradientIcon IconComponent={Ionicons} name="shield-checkmark-outline" size={26} colors={['#FFE082', '#D97706']} />
                                    </Animated.View>
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>Asalet</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>

                {/* Games Glass Card */}
                <View style={styles.glassCardWrapper}>
                    <View style={styles.glassCard}>
                        <View style={styles.gamesHeaderRow}>
                            <Text style={styles.gamesSectionTitle}>Oyunlar</Text>
                        </View>
                        <View style={styles.quickActionsGrid}>
                            <TouchableOpacity style={styles.qaItem} onPress={() => navigation.navigate('MinesGame', { user })}>
                                <View style={styles.gameIconBox}>
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.mineBlastFlash,
                                            {
                                                opacity: blastFlashOpacity,
                                                transform: [{ scale: blastFlashScale }],
                                            },
                                        ]}
                                    />
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.mineBlastRing,
                                            {
                                                opacity: blastRingOpacity,
                                                transform: [{ scale: blastRingScale }],
                                            },
                                        ]}
                                    />
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.mineSpark,
                                            { backgroundColor: '#FBBF24', opacity: sparkOpacity, transform: [{ translateX: sparkDistNeg }, { translateY: sparkDistNeg }] },
                                        ]}
                                    />
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.mineSpark,
                                            { backgroundColor: '#FB7185', opacity: sparkOpacity, transform: [{ translateX: sparkDistPos }, { translateY: sparkDistNeg }] },
                                        ]}
                                    />
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.mineSpark,
                                            { backgroundColor: '#F97316', opacity: sparkOpacity, transform: [{ translateX: sparkDistNeg }, { translateY: sparkDistPos }] },
                                        ]}
                                    />
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            styles.mineSpark,
                                            { backgroundColor: '#FDE047', opacity: sparkOpacity, transform: [{ translateX: sparkDistPos }, { translateY: sparkDistPos }] },
                                        ]}
                                    />
                                    <Animated.Image
                                        source={require('../../assets/mine.png')}
                                        style={[
                                            styles.gameLogoImage,
                                            {
                                                transform: [
                                                    { rotate: mineRotate },
                                                    { scale: mineScale },
                                                ],
                                            },
                                        ]}
                                        resizeMode="contain"
                                    />
                                </View>
                                <Text style={styles.qaLabel} numberOfLines={1}>Mayın Tarlası</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>

                {/* Unified Actions Card (Wallet, Boost, Invite) */}
                <View style={styles.glassCardWrapper}>
                    {!isShowWallet && (
                        <View>
                            <TouchableOpacity style={styles.unifiedCardItem} onPress={() => navigation.navigate('Shop')} activeOpacity={0.7}>
                                <View style={styles.walletCard}>
                                    <View style={styles.walletLeft}>
                                        <View style={styles.coinIconBox}>
                                            <GradientIcon IconComponent={FontAwesome5} name="coins" size={18} colors={['#FFE082', '#F59E0B']} />
                                        </View>
                                        <View>
                                            <Text style={styles.walletTitle}>CÜZDAN BAKİYESİ</Text>
                                            <Text style={styles.walletValue}>
                                                <Text style={styles.walletValueHighlight}>{balance}</Text> Kredi
                                            </Text>
                                        </View>
                                    </View>
                                    <LinearGradient
                                        colors={['#FDE68A', '#F59E0B']}
                                        style={styles.depositBtn}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 1 }}
                                    >
                                        <Text style={styles.depositBtnText}>Yükle</Text>
                                    </LinearGradient>
                                </View>
                            </TouchableOpacity>
                            <View style={styles.unifiedDivider} />
                        </View>
                    )}

                    {isUserPremium(user) && (
                        <>
                            <TouchableOpacity style={styles.unifiedCardItem} activeOpacity={0.7} onPress={() => setShowDailyStreakModal(true)}>
                                <View style={styles.boostCard}>
                                    <View style={styles.boostLeft}>
                                        <Animated.View
                                            style={[
                                                styles.boostIconCircle,
                                                {
                                                    transform: [
                                                        { rotate: streakFlameRotate },
                                                        { scale: streakFlameScale },
                                                    ],
                                                },
                                            ]}
                                        >
                                            <GradientIcon IconComponent={Ionicons} name="flame" size={20} colors={['#f59e0b', '#ec4899']} />
                                        </Animated.View>
                                        <View style={{ flex: 1, minWidth: 0 }}>
                                            <Text style={styles.boostMainText}>Günlük Giriş Serisi</Text>
                                            <Text style={styles.boostSubText} numberOfLines={1}>Her gün 10, 7. günde 100 Coin!</Text>
                                        </View>
                                    </View>
                                    <Ionicons name="chevron-forward" size={16} color="#8e85a6" />
                                </View>
                            </TouchableOpacity>
                            <View style={styles.unifiedDivider} />
                        </>
                    )}

                    <View>
                        <TouchableOpacity style={styles.unifiedCardItem} activeOpacity={0.7} onPress={handleBoost}>
                            <View style={styles.boostCard}>
                                <View style={styles.boostLeft}>
                                    <View style={styles.boostIconCircle}>
                                        <GradientIcon
                                            IconComponent={Ionicons}
                                            name={user?.is_boosted ? "flash" : "rocket"}
                                            size={18}
                                            colors={user?.is_boosted ? ['#10B981', '#059669'] : ['#FF4FA3', '#8B5CFF']}
                                        />
                                    </View>
                                    <View>
                                        <Text style={styles.boostMainText}>
                                            {user?.is_boosted ? 'Profilin Öne Çıkarıldı' : 'Profilini Öne Çıkar'}
                                        </Text>
                                        <Text style={styles.boostSubText}>
                                            {user?.is_boosted ? 'Daha fazla eşleşme ve etkileşim alıyorsun' : 'Daha fazla eşleşme ve etkileşim al'}
                                        </Text>
                                    </View>
                                </View>
                                <Ionicons name="chevron-forward" size={16} color="#8e85a6" />
                            </View>
                        </TouchableOpacity>
                        <View style={styles.unifiedDivider} />
                    </View>

                    <TouchableOpacity style={styles.unifiedCardItem} activeOpacity={0.7} onPress={() => navigation.navigate('Invite')}>
                        <View style={styles.boostCard}>
                            <View style={styles.boostLeft}>
                                <View style={styles.boostIconCircle}>
                                    <GradientIcon IconComponent={Ionicons} name="gift-outline" size={20} colors={['#FF5F6D', '#FFC371']} />
                                </View>
                                <View>
                                    <Text style={styles.boostMainText}>Davet Et, Kazan!</Text>
                                    <Text style={styles.boostSubText}>Arkadaşlarını davet et, 500 Coin kazan.</Text>
                                </View>
                            </View>
                            <Ionicons name="chevron-forward" size={16} color="#8e85a6" />
                        </View>
                    </TouchableOpacity>
                </View>

                {/* Görevler (Missions) Card - Visible to female users and operators */}
                {false && isFemaleOrOperator && (
                    <TouchableOpacity
                        style={styles.glassCardWrapper}
                        activeOpacity={0.82}
                        onPress={() => navigation.navigate('MissionBoard')}
                    >
                        <View style={styles.missionCard}>
                            {/* Subtle gradient overlay to give it a glowing feel */}
                            <LinearGradient
                                colors={['rgba(255, 45, 85, 0.15)', 'rgba(124, 58, 237, 0.15)']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={StyleSheet.absoluteFill}
                            />
                            {/* Left: label + count */}
                            <View style={styles.missionLeftPanel}>
                                <Text style={styles.missionLeftLabel}>GÜNLÜK</Text>
                                <Text style={styles.missionLeftCount}>
                                    {Math.round(todayCoins).toLocaleString()}
                                </Text>
                                <Text style={styles.missionLeftUnit}>💎 kazandın</Text>
                            </View>

                            {/* Divider */}
                            <View style={styles.missionDivider} />

                            {/* Right content */}
                            <View style={styles.missionRightPanel}>
                                <Text style={styles.missionCardTitle}>Günlük Görevler</Text>
                                <Text style={styles.missionCardSubtitle}>
                                    Sohbet et, elmas kazan!
                                </Text>
                                <View style={{ marginTop: 10 }}>
                                    <View style={styles.missionProgressTrack}>
                                        <View style={[styles.missionProgressFill, {
                                            width: `${Math.min(100, (todayCoins / 5000) * 100)}%`,
                                            backgroundColor: 'rgba(255,255,255,0.95)'
                                        }]} />
                                    </View>
                                    <Text style={styles.missionProgressLabel}>
                                        {Math.round(todayCoins).toLocaleString()} / 5.000 💎
                                    </Text>
                                </View>
                            </View>

                            <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.6)" style={{ alignSelf: 'center', marginRight: 4 }} />
                        </View>
                    </TouchableOpacity>
                )}




                {/* Unified Info Card (Album, Temel Bilgiler, İlgi Alanları) */}
                <View style={styles.glassCardWrapper}>
                    <View style={[styles.albumSection, { paddingBottom: 6 }]}>
                        <View style={[styles.sectionHeader, { paddingRight: 20 }]}>
                            <Text style={[styles.sectionTitle, { fontSize: 15 }]}>Hakkımda</Text>
                            <TouchableOpacity onPress={() => {
                                setTempName(user?.name || user?.display_name || '');
                                setTempBio(user?.bio || '');
                                setIsEditModalVisible(true);
                            }} style={[styles.miniEditBtn, { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 }]}>
                                <Text style={[styles.editLink, { fontSize: 10 }]}>Düzenle</Text>
                            </TouchableOpacity>
                        </View>

                        <View style={{ marginBottom: 16, paddingRight: 20 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                                <Text style={{ width: 80, color: 'rgba(255,255,255,0.5)', fontSize: 13, fontWeight: '500' }}>İsim</Text>
                                <Text style={{ fontSize: 12, color: 'rgba(255,255,255,0.9)', fontWeight: '400' }}>
                                    {user?.name || user?.display_name || 'Kullanıcı'}
                                </Text>
                            </View>
                            {user?.bio ? (
                                <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                                    <Text style={{ width: 80, color: 'rgba(255,255,255,0.5)', fontSize: 13, fontWeight: '500', marginTop: 1 }}>Açıklama</Text>
                                    <Text style={{ flex: 1, color: 'rgba(255,255,255,0.9)', fontSize: 12, lineHeight: 18, marginTop: 1 }}>
                                        {user.bio}
                                    </Text>
                                </View>
                            ) : null}
                        </View>

                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.albumScroll}>
                            <TouchableOpacity style={styles.addPhotoButton} onPress={pickAlbumPhoto} activeOpacity={0.7}>
                                <Ionicons name="add" size={32} color="#8e85a6" />
                            </TouchableOpacity>
                            {userPhotos.map((photo, index) => (
                                <View key={`approved_${index}`} style={styles.albumPhotoWrapper}>
                                    <TouchableOpacity
                                        onPress={() => {
                                            setCurrentImageIndex(index);
                                            setIsImageViewerVisible(true);
                                        }}
                                        activeOpacity={0.8}
                                    >
                                        <Image source={{ uri: resolveImageUrl(photo) }} style={styles.albumPhoto} />
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.removePhotoBadge}
                                        onPress={() => handleRemovePhoto(photo)}
                                    >
                                        <Ionicons name="close-circle" size={20} color="#ef4444" />
                                    </TouchableOpacity>
                                </View>
                            ))}
                            {pendingPhotos.map((photo, index) => (
                                <View key={`pending_${index}`} style={styles.albumPhotoWrapper}>
                                    <View style={styles.pendingImageContainer}>
                                        <Image source={{ uri: resolveImageUrl(photo.url) }} style={[styles.albumPhoto, { opacity: 0.6 }]} />
                                        <View style={styles.moderationOverlay}>
                                            <Ionicons name="time" size={16} color="white" />
                                            <Text style={styles.moderationText}>İncelemede</Text>
                                        </View>
                                    </View>
                                    <TouchableOpacity
                                        style={styles.removePhotoBadge}
                                        onPress={() => handleRemovePhoto(photo.url, true, photo.id)}
                                    >
                                        <Ionicons name="close-circle" size={20} color="#ef4444" />
                                    </TouchableOpacity>
                                </View>
                            ))}
                        </ScrollView>
                    </View>

                    <View style={[styles.sectionDivider, { marginVertical: 0 }]} />

                    {/* Merged Info Sections */}
                    <View style={[styles.infoSection, { paddingTop: 10 }]}>
                        {/* Temel Bilgiler Section */}
                        <View style={styles.infoGrid}>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(6, 182, 212, 0.12)' }]}>
                                    <Ionicons name="location" size={13} color="#06b6d4" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.city || 'İstanbul'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(249, 115, 22, 0.12)' }]}>
                                    <Ionicons name="calendar" size={13} color="#f97316" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.age || '18'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(59, 130, 246, 0.12)' }]}>
                                    <Ionicons name="briefcase" size={13} color="#3b82f6" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.job || 'Yazılımcı'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(16, 185, 129, 0.12)' }]}>
                                    <Ionicons name="school" size={13} color="#10b981" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.edu || 'Üniversite'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(139, 92, 246, 0.12)' }]}>
                                    <Ionicons name="man" size={13} color="#8b5cf6" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.boy || '175'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(239, 68, 68, 0.12)' }]}>
                                    <Ionicons name="barbell" size={13} color="#ef4444" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.kilo || '70'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(168, 85, 247, 0.12)' }]}>
                                    <Ionicons name="star" size={13} color="#a855f7" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.zodiac || 'Aslan'}</Text>
                            </View>
                            <View style={styles.infoPill}>
                                <View style={[styles.infoPillIconContainer, { backgroundColor: 'rgba(236, 72, 153, 0.12)' }]}>
                                    <Ionicons name="heart" size={13} color="#ec4899" />
                                </View>
                                <Text style={styles.infoPillText}>{user?.relationship || 'Sohbet'}</Text>
                            </View>
                        </View>

                        <View style={[styles.sectionDivider, { marginVertical: 10, marginHorizontal: -20 }]} />

                        {/* İlgi Alanları Section */}
                        <View style={styles.infoGrid}>
                            {(() => {
                                const ints = parseUserInterests(user?.interests);
                                if (ints.length === 0) {
                                    return <Text style={styles.emptyInfoText}>Henüz ilgi alanı eklenmemiş.</Text>;
                                }
                                return ints.map((interest, idx) => (
                                    <View key={idx} style={styles.infoPill}>
                                        <Text style={styles.infoPillText}>{interest}</Text>
                                    </View>
                                ));
                            })()}
                        </View>
                    </View>
                </View>

                <View style={{ height: 120 }} />
            </Animated.ScrollView>

            {/* Photo Viewer */}
            <ImageViewing
                images={userPhotos.map(p => ({ uri: resolveImageUrl(p) }))}
                imageIndex={currentImageIndex}
                visible={isImageViewerVisible}
                onRequestClose={() => setIsImageViewerVisible(false)}
                swipeToCloseEnabled={true}
                doubleTapToZoomEnabled={true}
            />

            {/* Edit Modal */}
            <Modal
                visible={isEditModalVisible}
                transparent
                animationType="slide"
                onRequestClose={() => setIsEditModalVisible(false)}
            >
                <View style={styles.modalOverlay}>
                    <TouchableOpacity
                        style={StyleSheet.absoluteFill}
                        onPress={() => setIsEditModalVisible(false)}
                    />
                    <BlurView intensity={95} tint="dark" style={styles.modalContent}>
                        <LinearGradient
                            colors={theme.gradients.dark || ['#0F080A', '#1B0C11', '#281017']}
                            style={StyleSheet.absoluteFill}
                        />
                        <View style={styles.modalHeader}>
                            <View>
                                <Text style={styles.modalTitle}>
                                    Profili Düzenle
                                </Text>
                                <Text style={styles.modalSubtitle}>
                                    Kendinden bahset, ilgi alanlarını ekle
                                </Text>
                            </View>
                            <TouchableOpacity style={styles.closeModalBtn} onPress={() => setIsEditModalVisible(false)}>
                                <Ionicons name="close" size={24} color="#fff" />
                            </TouchableOpacity>
                        </View>

                        <ScrollView ref={editModalScrollRef} style={styles.modalScroll} showsVerticalScrollIndicator={false}>
                            <View style={styles.editContentWrapper}>
                                {/* İsim Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="person" size={14} color={theme.colors.primary || '#E83E50'} />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>İSİM</Text>
                                    </View>
                                    <View style={styles.cityInputWrapper}>
                                        <TextInput
                                            style={styles.cityTextInput}
                                            placeholder="İsminiz..."
                                            placeholderTextColor="rgba(255, 255, 255, 0.4)"
                                            value={tempName}
                                            onChangeText={setTempName}
                                            onBlur={() => {
                                                if (tempName.trim() && tempName.trim() !== (user?.name || user?.display_name)) {
                                                    handleUpdateProfile('name', tempName.trim());
                                                }
                                            }}
                                            color="white"
                                            maxLength={30}
                                        />
                                    </View>
                                </View>

                                {/* Bio Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="document-text" size={14} color="#FFB020" />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>BİYOGRAFİ</Text>
                                    </View>
                                    <View style={[styles.cityInputWrapper, { height: 80, alignItems: 'flex-start' }]}>
                                        <TextInput
                                            style={[styles.cityTextInput, { flex: 1, textAlignVertical: 'top', marginTop: 8 }]}
                                            placeholder="Kendinizden bahsedin..."
                                            placeholderTextColor="rgba(255, 255, 255, 0.4)"
                                            value={tempBio}
                                            onChangeText={setTempBio}
                                            onBlur={() => {
                                                if (tempBio !== (user?.bio || '')) {
                                                    handleUpdateProfile('bio', tempBio);
                                                }
                                            }}
                                            color="white"
                                            multiline
                                            maxLength={200}
                                        />
                                    </View>
                                </View>

                                {/* Şehir Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="location" size={14} color={theme.colors.primary || '#E83E50'} />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>ŞEHİR</Text>
                                    </View>
                                    <View style={styles.cityInputWrapper}>
                                        <TextInput
                                            style={styles.cityTextInput}
                                            placeholder="Şehir adı arayın..."
                                            placeholderTextColor="rgba(255, 255, 255, 0.4)"
                                            value={cityInput}
                                            onChangeText={(val) => {
                                                setCityInput(val);
                                                setShowCitySuggestions(true);
                                            }}
                                            onFocus={() => setShowCitySuggestions(true)}
                                            color="white"
                                        />
                                        {cityInput.trim().length > 0 && (
                                            <TouchableOpacity
                                                style={styles.clearCityBtn}
                                                onPress={() => {
                                                    setCityInput('');
                                                    setShowCitySuggestions(false);
                                                    handleUpdateProfile('city', null);
                                                }}
                                            >
                                                <Ionicons name="close-circle" size={16} color="rgba(255,255,255,0.4)" />
                                            </TouchableOpacity>
                                        )}
                                    </View>

                                    {/* Suggestions Dropdown */}
                                    {showCitySuggestions && cityInput.trim().length > 0 && (
                                        <View style={styles.citySuggestionsList}>
                                            <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 150 }} nestedScrollEnabled={true}>
                                                {filterTurkishCities(TURKISH_CITIES, cityInput, 5)
                                                    .map(c => (
                                                        <TouchableOpacity
                                                            key={c}
                                                            style={styles.citySuggestionItem}
                                                            onPress={() => {
                                                                setCityInput(c);
                                                                setShowCitySuggestions(false);
                                                                handleUpdateProfile('city', c);
                                                            }}
                                                        >
                                                            <Ionicons name="location-outline" size={12} color={theme.colors.primary || '#E83E50'} style={{ marginRight: 6 }} />
                                                            <Text style={styles.citySuggestionText}>{c}</Text>
                                                        </TouchableOpacity>
                                                    ))
                                                }
                                            </ScrollView>
                                        </View>
                                    )}
                                </View>

                                {/* Meslek Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="briefcase" size={14} color="#3B82F6" />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>MESLEK</Text>
                                    </View>
                                    <View style={styles.optionGrid}>
                                        {editOptions.job.map(job => (
                                            <TouchableOpacity
                                                key={job}
                                                style={[styles.optionChip, user?.job === job && styles.optionChipSelected]}
                                                onPress={() => handleUpdateProfile('job', job)}
                                            >
                                                {user?.job === job && (
                                                    <LinearGradient
                                                        colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                        start={{ x: 0, y: 0 }}
                                                        end={{ x: 1, y: 1 }}
                                                        style={StyleSheet.absoluteFill}
                                                    />
                                                )}
                                                <Text style={[styles.optionText, user?.job === job && styles.optionTextSelected]}>{job}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                </View>

                                {/* Eğitim Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="school" size={14} color="#10B981" />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>EĞİTİM</Text>
                                    </View>
                                    <View style={styles.optionGrid}>
                                        {editOptions.edu.map(edu => (
                                            <TouchableOpacity
                                                key={edu}
                                                style={[styles.optionChip, user?.edu === edu && styles.optionChipSelected]}
                                                onPress={() => handleUpdateProfile('edu', edu)}
                                            >
                                                {user?.edu === edu && (
                                                    <LinearGradient
                                                        colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                        start={{ x: 0, y: 0 }}
                                                        end={{ x: 1, y: 1 }}
                                                        style={StyleSheet.absoluteFill}
                                                    />
                                                )}
                                                <Text style={[styles.optionText, user?.edu === edu && styles.optionTextSelected]}>{edu}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                </View>

                                {/* Burç Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="moon" size={14} color="#FFB020" />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>BURÇ</Text>
                                    </View>
                                    <View style={styles.optionGrid}>
                                        {editOptions.zodiac.map(z => (
                                            <TouchableOpacity
                                                key={z}
                                                style={[styles.optionChip, user?.zodiac === z && styles.optionChipSelected]}
                                                onPress={() => handleUpdateProfile('zodiac', z)}
                                            >
                                                {user?.zodiac === z && (
                                                    <LinearGradient
                                                        colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                        start={{ x: 0, y: 0 }}
                                                        end={{ x: 1, y: 1 }}
                                                        style={StyleSheet.absoluteFill}
                                                    />
                                                )}
                                                <Text style={[styles.optionText, user?.zodiac === z && styles.optionTextSelected]}>{z}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                </View>

                                {/* İlişki Card */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="heart" size={14} color={theme.colors.primary || '#E83E50'} />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>İLİŞKİ DURUMU / AMAÇ</Text>
                                    </View>
                                    <View style={styles.optionGrid}>
                                        {editOptions.relationship.map(r => (
                                            <TouchableOpacity
                                                key={r}
                                                style={[styles.optionChip, user?.relationship === r && styles.optionChipSelected]}
                                                onPress={() => handleUpdateProfile('relationship', r)}
                                            >
                                                {user?.relationship === r && (
                                                    <LinearGradient
                                                        colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                        start={{ x: 0, y: 0 }}
                                                        end={{ x: 1, y: 1 }}
                                                        style={StyleSheet.absoluteFill}
                                                    />
                                                )}
                                                <Text style={[styles.optionText, user?.relationship === r && styles.optionTextSelected]}>{r}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                </View>

                                {/* Boy Scroll */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="resize" size={14} color="#8B5CF6" />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>BOY (CM)</Text>
                                    </View>
                                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScrollOptions}>
                                        {editOptions.boy.map(h => (
                                            <TouchableOpacity
                                                key={h}
                                                style={[styles.optionChip, user?.boy === String(h) && styles.optionChipSelected]}
                                                onPress={() => handleUpdateProfile('boy', String(h))}
                                            >
                                                {user?.boy === String(h) && (
                                                    <LinearGradient
                                                        colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                        start={{ x: 0, y: 0 }}
                                                        end={{ x: 1, y: 1 }}
                                                        style={StyleSheet.absoluteFill}
                                                    />
                                                )}
                                                <Text style={[styles.optionText, user?.boy === String(h) && styles.optionTextSelected]}>{h}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </ScrollView>
                                </View>

                                {/* Kilo Scroll */}
                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="speedometer" size={14} color="#10B981" />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>KİLO (KG)</Text>
                                    </View>
                                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScrollOptions}>
                                        {editOptions.kilo.map(k => (
                                            <TouchableOpacity
                                                key={k}
                                                style={[styles.optionChip, user?.kilo === String(k) && styles.optionChipSelected]}
                                                onPress={() => handleUpdateProfile('kilo', String(k))}
                                            >
                                                {user?.kilo === String(k) && (
                                                    <LinearGradient
                                                        colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                        start={{ x: 0, y: 0 }}
                                                        end={{ x: 1, y: 1 }}
                                                        style={StyleSheet.absoluteFill}
                                                    />
                                                )}
                                                <Text style={[styles.optionText, user?.kilo === String(k) && styles.optionTextSelected]}>{k}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </ScrollView>
                                </View>

                                <View style={styles.modernEditCard}>
                                    <View style={styles.cardHeaderSmall}>
                                        <View style={styles.cardIconBg}>
                                            <Ionicons name="sparkles" size={14} color={theme.colors.primary || '#E83E50'} />
                                        </View>
                                        <Text style={styles.cardTitleSmall}>İLGİ ALANLARI</Text>
                                    </View>
                                    <View style={styles.optionGrid}>
                                        {editOptions.interests.map(interest => {
                                            const currentInts = parseUserInterests(user?.interests);
                                            const isSelected = currentInts.includes(interest);
                                            return (
                                                <TouchableOpacity
                                                    key={interest}
                                                    style={[styles.optionChip, isSelected && styles.optionChipSelected]}
                                                    onPress={() => {
                                                        toggleInterest(interest);
                                                    }}
                                                >
                                                    {isSelected && (
                                                        <LinearGradient
                                                            colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                                            start={{ x: 0, y: 0 }}
                                                            end={{ x: 1, y: 1 }}
                                                            style={StyleSheet.absoluteFill}
                                                        />
                                                    )}
                                                    <Text style={[styles.optionText, isSelected && styles.optionTextSelected]}>{interest}</Text>
                                                </TouchableOpacity>
                                            );
                                        })}
                                    </View>
                                </View>
                            </View>
                            <View style={{ height: 120 }} />
                        </ScrollView>

                        <View style={styles.floatingSaveWrapper}>
                            <TouchableOpacity
                                style={styles.floatingSaveBtn}
                                onPress={handleSaveAndClose}
                                activeOpacity={0.9}
                            >
                                <LinearGradient
                                    colors={theme.gradients.primary || ['#E83E50', '#991B4D']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 1 }}
                                    style={styles.floatingSaveGradient}
                                >
                                    <Text style={styles.floatingSaveText}>KAYDET VE KAPAT</Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>

                    </BlurView>
                </View>
            </Modal>

            {/* Loading Overlay */}
            {loading && (
                <View style={styles.loadingOverlay}>
                    <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill}>
                        <View style={styles.loadingOverlay}>
                            <View style={styles.loadingContent}>
                                <FioraLoader size="large" color="#ec4899" />
                                <Text style={styles.loadingText}>İşleniyor...</Text>
                            </View>
                        </View>
                    </BlurView>
                </View>
            )}
            {/* Daily Login Streak Modal */}
            <DailyStreakModal
                visible={showDailyStreakModal && isUserPremium(user)}
                onClose={() => setShowDailyStreakModal(false)}
                onClaimSuccess={(res) => {
                    if (res?.newBalance !== undefined) setBalance(res.newBalance);
                }}
            />
        </LinearGradient>
    );
};

const styles = StyleSheet.create({
    topNavBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: 24,
        marginBottom: 5,
    },
    navIconBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.06)',
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.1)',
    },
    badgeDot: {
        position: 'absolute',
        top: 8,
        right: 8,
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: '#ef4444',
    },
    loadingOverlay: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 9999,
        justifyContent: 'center',
        alignItems: 'center',
    },
    loadingContent: {
        padding: 30,
        borderRadius: 24,
        alignItems: 'center',
        backgroundColor: 'rgba(0,0,0,0.4)',
    },
    loadingText: {
        color: '#fff',
        marginTop: 15,
        fontWeight: 'bold',
        fontSize: 16,
    },
    mainContainer: {
        flex: 1,
        backgroundColor: '#09021a',
    },
    bgWrapper: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        width: '100%',
        height: 450,
    },
    backgroundImage: {
        width: '100%',
        height: '100%',
        resizeMode: 'cover',
    },
    scrollContent: {
        paddingTop: Platform.OS === 'ios' ? 30 : 15,
    },
    modernHeader: {
        alignItems: 'center',
        paddingHorizontal: 20,
        marginBottom: 12,
    },
    avatarContainer: {
        position: 'relative',
        marginBottom: 8,
    },
    avatarGlow: {
        position: 'absolute',
        top: -4,
        left: -4,
        right: -4,
        bottom: -4,
        borderRadius: 60,
        opacity: 0.7,
    },
    avatarImage: {
        width: 110,
        height: 110,
        borderRadius: 55,
        borderWidth: 3,
        borderColor: '#09021a',
    },
    cameraBadge: {
        position: 'absolute',
        backgroundColor: '#FF4FA3',
        width: 26,
        height: 26,
        borderRadius: 13,
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 2,
        borderColor: '#09021a',
        zIndex: 10,
    },
    onlineStatus: {
        position: 'absolute',
        backgroundColor: '#10b981',
        width: 14,
        height: 14,
        borderRadius: 7,
        borderWidth: 3,
        borderColor: '#09021a',
        zIndex: 10,
    },
    profileInfo: {
        alignItems: 'center',
    },
    userNameContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    userName: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#fff',
    },
    idBadge: {
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        paddingHorizontal: 10,
        paddingVertical: 2,
        borderRadius: 8,
        marginTop: 2,
    },
    premiumBadgeContainer: {
        marginLeft: 6,
        borderRadius: 14,
        shadowColor: '#F59E0B',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.5,
        shadowRadius: 5,
        elevation: 4,
    },
    premiumBadgePill: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingVertical: 2.5,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.4)',
    },
    premiumBadgeIconWrap: {
        marginRight: 3,
    },
    premiumBadgeText: {
        color: '#FFFFFF',
        fontSize: 9.5,
        fontWeight: '900',
        letterSpacing: 0.8,
        textShadowColor: 'rgba(0, 0, 0, 0.35)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
    },
    idText: {
        color: '#8e85a6',
        fontSize: 10,
        fontWeight: '600',
    },
    userBio: {
        color: '#d1cde0',
        textAlign: 'center',
        paddingHorizontal: 20,
        lineHeight: 16,
        fontSize: 12,
        fontWeight: '500',
    },
    inlineBioEdit: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderRadius: 12,
        marginHorizontal: 30,
        paddingHorizontal: 12,
        marginTop: 8,
    },
    inlineBioInput: {
        flex: 1,
        color: '#fff',
        fontSize: 12,
        paddingVertical: 8,
        fontWeight: 'bold',
    },
    bioEditContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 30,
        marginTop: 2,
    },
    bioPencilCircle: {
        width: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: 'rgba(255,255,255,0.15)',
        justifyContent: 'center',
        alignItems: 'center',
        marginLeft: 6,
    },
    bioInput: {
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderRadius: 16,
        padding: 16,
        color: '#fff',
        fontSize: 16,
        textAlignVertical: 'top',
        minHeight: 100,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.1)',
    },
    saveBioBtn: {
        backgroundColor: '#8b5cf6',
        paddingVertical: 14,
        borderRadius: 16,
        marginTop: 20,
        alignItems: 'center',
    },
    saveBioText: {
        color: '#fff',
        fontWeight: 'bold',
        fontSize: 16,
    },
    statsContainerClean: {
        flexDirection: 'row',
        justifyContent: 'space-evenly',
        alignItems: 'center',
        marginTop: 24,
        paddingHorizontal: 20,
    },
    statPodClean: {
        alignItems: 'center',
        flex: 1,
    },
    statValueClean: {
        fontSize: 18,
        fontWeight: '900',
        color: '#fff',
        letterSpacing: 0.5,
    },
    statLabelClean: {
        fontSize: 10,
        color: 'rgba(255,255,255,0.6)',
        marginTop: 4,
        textTransform: 'uppercase',
        letterSpacing: 1,
    },
    statDividerVertical: {
        width: 1,
        height: 24,
        backgroundColor: 'rgba(255,255,255,0.1)',
    },
    glassCardWrapper: {
        marginHorizontal: 16,
        marginBottom: 12,
        borderRadius: 22,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        backgroundColor: 'rgba(255,255,255,0.03)', // Uniform premium Glassmorphic Style
    },
    promoBorderGlow: {
        borderColor: 'rgba(255, 79, 163, 0.22)', // Soft pink glow highlight
    },
    glassCard: {
        padding: 12,
        backgroundColor: 'transparent',
    },
    quickActionsGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-start',
        columnGap: 8,
        rowGap: 14,
    },
    quickActionsGridFive: {
        flexWrap: 'nowrap',
        justifyContent: 'space-between',
        columnGap: 4,
    },
    qaItem: {
        alignItems: 'center',
        width: (width - 32 - 24 - 32) / 4, // Clean 4-column spacing
        overflow: 'visible',
    },
    qaItemFive: {
        flex: 1,
        width: undefined,
    },
    gamesHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 10,
        paddingHorizontal: 4,
    },
    gamesSectionTitle: {
        fontSize: 12.5,
        fontWeight: '700',
        color: 'rgba(255,255,255,0.9)',
        letterSpacing: 0.3,
    },
    gameIconBox: {
        width: 48,
        height: 48,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 6,
        overflow: 'visible',
        position: 'relative',
    },
    mineBlastFlash: {
        position: 'absolute',
        width: 42,
        height: 42,
        borderRadius: 21,
        backgroundColor: 'rgba(251, 146, 60, 0.55)',
    },
    mineBlastRing: {
        position: 'absolute',
        width: 46,
        height: 46,
        borderRadius: 23,
        borderWidth: 2,
        borderColor: '#FBBF24',
    },
    mineSpark: {
        position: 'absolute',
        width: 5,
        height: 5,
        borderRadius: 2.5,
    },
    gameLogoImage: {
        width: 42,
        height: 42,
    },
    qaIconOnly: {
        width: 44,
        height: 44,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 6,
    },
    qaIconWrapper: {
        width: 36,
        height: 36,
        justifyContent: 'center',
        alignItems: 'center',
        position: 'relative',
    },
    qaLabel: {
        fontSize: 10,
        color: '#fff',
        fontWeight: '500',
        width: '100%',
        textAlign: 'center',
        opacity: 0.9,
    },
    avatarIconWrapper: {
        width: 36,
        height: 36,
        borderRadius: 18,
        justifyContent: 'center',
        alignItems: 'center',
        position: 'relative',
    },
    notifDot: {
        position: 'absolute',
        top: 2,
        right: 2,
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#FF4FA3',
        borderWidth: 1,
        borderColor: '#080B1E',
    },
    walletCard: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingVertical: 18,
    },
    walletLeft: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    coinIconBox: {
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    walletTitle: {
        fontSize: 9,
        color: '#8e85a6',
        letterSpacing: 1.5,
        fontWeight: 'bold',
    },
    walletValue: {
        fontSize: 15,
        fontWeight: '500',
        color: '#fff',
        marginTop: 2,
    },
    walletValueHighlight: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FBBF24', // Gold Color Credit amount
        textShadowColor: 'rgba(245, 158, 11, 0.3)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 6,
    },
    depositBtn: {
        paddingHorizontal: 18,
        paddingVertical: 9,
        borderRadius: 16,
        shadowColor: '#F59E0B',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.35,
        shadowRadius: 8,
        elevation: 6,
    },
    unifiedCardItem: {
        backgroundColor: 'transparent',
    },
    unifiedDivider: {
        height: 1,
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        marginHorizontal: 16,
    },
    premiumSolidCard: {
        marginHorizontal: 16,
        marginBottom: 12,
        borderRadius: 22,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.04)',
        backgroundColor: '#150d24',
        elevation: 12,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.4,
        shadowRadius: 10,
    },
    depositBtnText: {
        color: '#451A03', // Deep amber text color
        fontWeight: '900',
        fontSize: 13,
    },
    boostCard: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingVertical: 18,
        position: 'relative',
        overflow: 'hidden',
    },
    boostLeft: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    boostIconCircle: {
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    boostMainText: {
        color: '#fff',
        fontSize: 13,
        fontWeight: 'bold',
    },
    boostSubText: {
        color: '#8e85a6',
        fontSize: 10,
        marginTop: 2,
    },
    infoSection: {
        padding: 20,
    },
    sectionDivider: {
        height: 1,
        backgroundColor: 'rgba(255,255,255,0.05)',
        marginVertical: 16,
    },
    sectionHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 14,
    },
    sectionTitle: {
        fontSize: 13,
        fontWeight: 'bold',
        color: '#fff',
        letterSpacing: 0.5,
    },
    editLink: {
        color: '#8b5cf6',
        fontWeight: 'bold',
        fontSize: 10,
    },
    miniEditBtn: {
        backgroundColor: 'rgba(139, 92, 246, 0.12)',
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 8,
    },
    emptyInfoText: {
        color: '#8e85a6',
        fontSize: 11,
        marginTop: 5,
    },
    infoGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.7)',
        justifyContent: 'flex-end',
    },
    modalContent: {
        borderTopLeftRadius: 32,
        borderTopRightRadius: 32,
        height: '86%',
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        borderBottomWidth: 0,
    },
    modalHeader: {
        padding: 24,
        paddingBottom: 20,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    modalTitle: {
        fontSize: 24,
        fontWeight: '900',
        color: '#fff',
        letterSpacing: -0.5,
    },
    modalSubtitle: {
        fontSize: 13,
        color: '#C7A6A6',
        marginTop: 4,
        fontWeight: '500',
    },
    closeModalBtn: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: 'rgba(255,255,255,0.08)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    modalScroll: {
        flex: 1,
    },
    editContentWrapper: {
        paddingHorizontal: 20,
        paddingBottom: 40,
    },
    modernEditCard: {
        backgroundColor: 'rgba(255,255,255,0.03)',
        borderRadius: 22,
        padding: 18,
        marginBottom: 14,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    cardHeaderSmall: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 16,
        gap: 10,
    },
    cardIconBg: {
        width: 20,
        height: 28,
        alignItems: 'center',
        justifyContent: 'center',
    },
    cardTitleSmall: {
        fontSize: 11,
        fontWeight: '900',
        color: '#C7A6A6',
        letterSpacing: 1.5,
    },
    optionGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    optionChip: {
        backgroundColor: 'rgba(255,255,255,0.04)',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        overflow: 'hidden',
    },
    optionChipSelected: {
        borderColor: 'transparent',
        shadowColor: '#E83E50',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.35,
        shadowRadius: 8,
        elevation: 4,
    },
    optionText: {
        color: '#C7A6A6',
        fontSize: 13,
        fontWeight: '700',
    },
    optionTextSelected: {
        color: '#fff',
    },
    horizontalScrollOptions: {
        marginHorizontal: -4,
    },
    infoPill: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.03)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.05)',
        gap: 4,
    },
    infoPillIconContainer: {
        width: 22,
        height: 22,
        borderRadius: 11,
        justifyContent: 'center',
        alignItems: 'center',
    },
    infoPillText: {
        color: '#fff',
        fontSize: 10,
        fontWeight: '500',
    },
    albumSection: {
        padding: 20,
    },
    albumScroll: {
        marginTop: 10,
    },
    addPhotoButton: {
        width: 64,
        height: 64,
        borderRadius: 12,
        borderWidth: 2,
        borderColor: 'rgba(142, 133, 166, 0.3)',
        borderStyle: 'dashed',
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        marginRight: 12,
    },
    albumPhotoWrapper: {
        width: 64,
        height: 64,
        borderRadius: 12,
        marginRight: 12,
        position: 'relative',
    },
    albumPhoto: {
        width: '100%',
        height: '100%',
        borderRadius: 12,
        resizeMode: 'cover',
    },
    removePhotoBadge: {
        position: 'absolute',
        top: -4,
        right: -4,
        backgroundColor: '#fff',
        borderRadius: 10,
        zIndex: 10,
        elevation: 3,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.2,
        shadowRadius: 2,
    },
    pendingImageContainer: {
        width: '100%',
        height: '100%',
        borderRadius: 16,
        overflow: 'hidden',
        backgroundColor: '#1a1a1a',
    },
    moderationOverlay: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: 'rgba(0,0,0,0.7)',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 2,
        gap: 2,
    },
    moderationText: {
        color: '#fff',
        fontSize: 8,
        fontWeight: 'bold',
    },
    footerContainer: {
        marginHorizontal: 16,
        backgroundColor: 'rgba(255,255,255,0.02)',
        borderRadius: 24,
        padding: 6,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    footerItem: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 8,
    },
    footerIconBg: {
        width: 28,
        height: 28,
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    footerText: {
        color: '#fff',
        fontSize: 11,
        flex: 1,
        fontWeight: '500',
    },
    inviteBannerContainer: {
        marginHorizontal: 16,
        marginTop: 15,
        marginBottom: 5,
        zIndex: 50,
    },
    inviteBannerCard: {
        borderRadius: 24,
        padding: 16,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
        position: 'relative',
    },
    inviteBannerHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 14,
    },
    inviteIconCircle: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: 'rgba(236, 72, 153, 0.15)',
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    inviteHeaderTextContainer: {
        flex: 1,
    },
    inviteBannerTitle: {
        color: '#fff',
        fontSize: 14,
        fontWeight: '900',
        letterSpacing: -0.2,
    },
    inviteBannerText: {
        color: 'rgba(255, 255, 255, 0.75)',
        fontSize: 12,
        fontWeight: '500',
        marginTop: 2,
        lineHeight: 16,
    },
    agencyNameHighlight: {
        color: '#ec4899',
        fontWeight: '800',
    },
    inviteActionsRow: {
        flexDirection: 'row',
        gap: 10,
    },
    inviteActionBtn: {
        flex: 1,
        height: 38,
        borderRadius: 14,
        overflow: 'hidden',
        justifyContent: 'center',
        alignItems: 'center',
    },
    rejectBtn: {
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.05)',
    },
    rejectBtnText: {
        color: 'rgba(255, 255, 255, 0.7)',
        fontSize: 12,
        fontWeight: '800',
    },
    acceptBtnGradient: {
        width: '100%',
        height: '100%',
        justifyContent: 'center',
        alignItems: 'center',
    },
    acceptBtnText: {
        color: '#fff',
        fontSize: 12,
        fontWeight: '900',
    },
    miniProgressTrack: {
        height: 6,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        borderRadius: 3,
        overflow: 'hidden'
    },
    miniProgressBar: {
        height: '100%',
        borderRadius: 3
    },
    missionCard: {
        flexDirection: 'row',
        borderRadius: 20,
        overflow: 'hidden',
    },
    missionLeftPanel: {
        width: 90,
        paddingVertical: 18,
        paddingHorizontal: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    missionLeftLabel: {
        color: 'rgba(255,255,255,0.85)',
        fontSize: 8,
        fontWeight: '900',
        letterSpacing: 1.5,
        marginBottom: 6,
    },
    missionLeftCount: {
        color: '#fff',
        fontSize: 24,
        fontWeight: '900',
        letterSpacing: -1,
    },
    missionLeftUnit: {
        color: 'rgba(255,255,255,0.8)',
        fontSize: 9,
        fontWeight: '600',
        marginTop: 3,
    },
    missionDivider: {
        width: 1,
        backgroundColor: 'rgba(255,255,255,0.25)',
        marginVertical: 12,
    },
    missionRightPanel: {
        flex: 1,
        paddingVertical: 16,
        paddingHorizontal: 14,
        justifyContent: 'center',
    },
    missionCardTitle: {
        color: '#fff',
        fontSize: 15,
        fontWeight: '900',
        letterSpacing: -0.3,
    },
    missionCardSubtitle: {
        color: 'rgba(255, 255, 255, 0.75)',
        fontSize: 11,
        fontWeight: '500',
        marginTop: 3,
    },
    missionProgressTrack: {
        height: 4,
        backgroundColor: 'rgba(255, 255, 255, 0.3)',
        borderRadius: 2,
        overflow: 'hidden',
    },
    missionProgressFill: {
        height: '100%',
        borderRadius: 2,
    },
    missionProgressLabel: {
        color: 'rgba(255, 255, 255, 0.75)',
        fontSize: 10,
        fontWeight: '700',
        marginTop: 5,
    },
    nobilityBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 8,
    },
    nobilityBadgeText: {
        fontSize: 10,
        fontWeight: 'bold',
    },
    nobilityExpiryRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.03)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.05)',
    },
    nobilityExpiryText: {
        color: '#8e85a6',
        fontSize: 9,
        fontWeight: '700',
    },
    cityInputWrapper: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.04)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        borderRadius: 16,
        paddingHorizontal: 16,
        paddingVertical: 12,
        marginTop: 8,
        position: 'relative',
    },
    cityTextInput: {
        flex: 1,
        color: '#ffffff',
        fontSize: 14,
        fontWeight: '700',
        padding: 0,
    },
    clearCityBtn: {
        padding: 4,
    },
    citySuggestionsList: {
        backgroundColor: '#1B0C11',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
        borderRadius: 16,
        marginTop: 6,
        overflow: 'hidden',
    },
    citySuggestionItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: 0.5,
        borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    },
    citySuggestionText: {
        color: '#ffffff',
        fontSize: 13,
        fontWeight: '600',
    },
    floatingSaveWrapper: {
        position: 'absolute',
        bottom: Platform.OS === 'ios' ? 40 : 24,
        left: 20,
        right: 20,
        zIndex: 50,
    },
    floatingSaveBtn: {
        width: '100%',
        height: 56,
        borderRadius: 28,
        shadowColor: '#E83E50',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.45,
        shadowRadius: 12,
        elevation: 8,
    },
    floatingSaveGradient: {
        flex: 1,
        borderRadius: 28,
        justifyContent: 'center',
        alignItems: 'center',
    },
    floatingSaveText: {
        color: '#ffffff',
        fontSize: 16,
        fontWeight: 'bold',
        letterSpacing: 1,
    },
});

export default ProfileScreen;
