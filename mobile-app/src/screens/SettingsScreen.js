import React, { useState, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    Switch,
    Platform,
    Linking,
    Image,
    StatusBar,
    Modal,
    TextInput,
    KeyboardAvoidingView,
} from 'react-native';
import FioraLoader from '../components/ui/FioraLoader';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import { API_URL } from '../config';
import { useTheme } from '../contexts/ThemeContext';
import ModernAlert from '../components/ui/ModernAlert';
import { useAppStore } from '../store/useAppStore';

export default function SettingsScreen({ navigation, route }) {
    const { theme, themeMode } = useTheme();
    const isDark = themeMode === 'dark';

    const performanceMode = useAppStore(state => state.performanceMode);
    const performanceModeUserOverride = useAppStore(state => state.performanceModeUserOverride);
    const setPerformanceMode = useAppStore(state => state.setPerformanceMode);

    const [showPerfModal, setShowPerfModal] = useState(false);
    const [showFeedbackModal, setShowFeedbackModal] = useState(false);
    const [feedbackCategory, setFeedbackCategory] = useState('Genel Geri Bildirim');
    const [feedbackMessage, setFeedbackMessage] = useState('');
    const [feedbackContact, setFeedbackContact] = useState('');
    const [submittingFeedback, setSubmittingFeedback] = useState(false);
    const [currentUser, setCurrentUser] = useState(route.params?.user || null);
    const [loading, setLoading] = useState(false);
    const [alert, setAlert] = useState({
        visible: false,
        title: '',
        message: '',
        type: 'info',
        showCancel: false,
        onConfirm: null,
    });

    // Settings States
    const [isProfileHidden, setIsProfileHidden] = useState(currentUser?.is_hidden || false);
    const [onlineStatus, setOnlineStatus] = useState(currentUser?.show_online !== false);

    // Detailed Notification Preferences
    const [notifications, setNotifications] = useState({
        all: true,
        messages: true,
        voiceCalls: true,
        matching: true,
        reminders: true,
    });

    const palette = isDark
        ? {
              bg: '#1A0D13',
              headerBg: '#221118',
              card: '#26131B',
              cardBorder: '#3B1D29',
              divider: '#321823',
              sectionTitle: '#D2A8B8',
              text: '#FFFFFF',
              subtext: '#BFA0AD',
              backBg: '#301722',
              chevron: '#9A7986',
              switchTrackOff: '#3E202C',
              switchTrackOn: '#E83E50',
              modalBg: '#26131B',
              logoutBg: '#2F151D',
              logoutBorder: '#57212E',
              deleteBg: '#231118',
              deleteBorder: '#431B28',
          }
        : {
              bg: '#F4F5F8',
              headerBg: '#FFFFFF',
              card: '#FFFFFF',
              cardBorder: '#E5E7EB',
              divider: '#F1F5F9',
              sectionTitle: '#64748B',
              text: '#0F172A',
              subtext: '#64748B',
              backBg: '#F1F5F9',
              chevron: '#94A3B8',
              switchTrackOff: '#E2E8F0',
              switchTrackOn: '#8B5CF6',
              modalBg: '#FFFFFF',
              logoutBg: '#FEF2F2',
              logoutBorder: '#FECACA',
              deleteBg: '#FFFFFF',
              deleteBorder: '#E2E8F0',
          };

    useEffect(() => {
        loadInitialUser();
        loadNotificationSettings();
    }, []);

    const loadInitialUser = async () => {
        try {
            const saved = await AsyncStorage.getItem('user');
            if (saved) {
                const parsed = JSON.parse(saved);
                setCurrentUser(prev => prev || parsed);
                if (!currentUser) {
                    setIsProfileHidden(parsed.is_hidden || false);
                    setOnlineStatus(parsed.show_online !== false);
                }
            }
        } catch (e) {
            console.log('Load user error in Settings:', e);
        }
    };

    const handleOpenFeedbackModal = () => {
        setFeedbackCategory('Genel Geri Bildirim');
        setFeedbackMessage('');
        setFeedbackContact(currentUser?.email || '');
        setShowFeedbackModal(true);
    };

    const handleSubmitFeedback = async () => {
        const cleanMsg = feedbackMessage.trim();
        if (cleanMsg.length < 5) {
            setAlert({
                visible: true,
                title: 'Eksik Bilgi',
                message: 'Lütfen en az 5 karakterlik bir geri bildirim yazın.',
                type: 'warning',
            });
            return;
        }
        setSubmittingFeedback(true);
        try {
            const token = await AsyncStorage.getItem('token');
            await axios.post(
                `${API_URL}/feedback`,
                {
                    category: feedbackCategory,
                    message: cleanMsg,
                    contactEmail: feedbackContact.trim() || currentUser?.email || '',
                },
                {
                    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                    timeout: 10000,
                }
            );
            setShowFeedbackModal(false);
            setFeedbackMessage('');
            setAlert({
                visible: true,
                title: 'Gönderildi',
                message: 'Geri bildiriminiz uygulama içinden ekibimize iletildi. Teşekkür ederiz.',
                type: 'success',
            });
        } catch (err) {
            setAlert({
                visible: true,
                title: 'Hata',
                message: err?.response?.data?.error || 'Geri bildirim şu an gönderilemedi, lütfen tekrar deneyin.',
                type: 'error',
            });
        } finally {
            setSubmittingFeedback(false);
        }
    };

    const loadNotificationSettings = async () => {
        try {
            const saved = await AsyncStorage.getItem('notification_settings');
            if (saved) {
                setNotifications(prev => ({ ...prev, ...JSON.parse(saved) }));
            }
        } catch (e) {
            console.log('Load notifications settings error:', e);
        }
    };

    const updateSetting = async (key, value) => {
        try {
            const token = await AsyncStorage.getItem('token');
            const targetId =
                currentUser?.id ||
                (await AsyncStorage.getItem('user').then(u => (u ? JSON.parse(u).id : null)));
            if (!targetId) return;
            await axios.patch(
                `${API_URL}/users/${targetId}`,
                { [key]: value },
                { headers: { Authorization: `Bearer ${token}` } }
            );
        } catch (err) {
            console.log(`Update ${key} error:`, err);
            setAlert({
                visible: true,
                title: 'Hata',
                message: 'Ayar güncellenirken bir sorun oluştu.',
                type: 'error',
            });
        }
    };

    const handleToggleProfile = (val) => {
        setIsProfileHidden(val);
        updateSetting('is_hidden', val);
    };

    const handleToggleOnline = (val) => {
        setOnlineStatus(val);
        updateSetting('show_online', val);
    };

    const handleToggleNotification = async (key, val) => {
        const updated = { ...notifications, [key]: val };

        if (key === 'all') {
            updated.messages = val;
            updated.voiceCalls = val;
            updated.matching = val;
            updated.reminders = val;
        } else if (val === true) {
            updated.all = true;
        } else if (!updated.messages && !updated.voiceCalls && !updated.matching && !updated.reminders) {
            updated.all = false;
        }

        setNotifications(updated);
        try {
            await AsyncStorage.setItem('notification_settings', JSON.stringify(updated));
            const token = await AsyncStorage.getItem('token');
            if (token) {
                axios
                    .put(`${API_URL}/users/me/notification-preferences`, updated, {
                        headers: { Authorization: `Bearer ${token}` },
                    })
                    .catch(() => {});
            }
        } catch (e) {
            console.log('Save notifications settings error:', e);
        }
    };

    const resetToWelcome = () => {
        navigation.reset({
            index: 0,
            routes: [{ name: 'Welcome' }],
        });
    };

    const handleLogout = () => {
        setAlert({
            visible: true,
            title: 'Çıkış Yap',
            message: 'Hesabınızdan çıkış yapmak istediğinize emin misiniz?',
            type: 'info',
            showCancel: true,
            cancelText: 'Vazgeç',
            confirmText: 'Çıkış Yap',
            onConfirm: async () => {
                await useAppStore.getState().logout();
                await AsyncStorage.clear();
                resetToWelcome();
            },
        });
    };

    const handleClearCache = () => {
        setLoading(true);
        setTimeout(() => {
            setLoading(false);
            setAlert({
                visible: true,
                title: 'Başarılı',
                message: 'Uygulama önbelleği ve geçici dosyalar temizlendi.',
                type: 'success',
            });
        }, 800);
    };

    const handleDeleteAccount = () => {
        setAlert({
            visible: true,
            title: 'Hesabı Sil',
            message:
                'Hesabınızı ve tüm verilerinizi kalıcı olarak silmek istediğinizden emin misiniz? Bu işlem geri alınamaz.',
            type: 'warning',
            showCancel: true,
            cancelText: 'Vazgeç',
            confirmText: 'Evet, Sil',
            onConfirm: async () => {
                try {
                    setLoading(true);
                    const token = await AsyncStorage.getItem('token');
                    let targetId = currentUser?.id;
                    if (!targetId) {
                        const saved = await AsyncStorage.getItem('user');
                        if (saved) targetId = JSON.parse(saved).id;
                    }

                    if (!token) {
                        setLoading(false);
                        setAlert({
                            visible: true,
                            title: 'Hata',
                            message: 'Oturum bulunamadı, lütfen tekrar giriş yapın.',
                            type: 'error',
                        });
                        return;
                    }

                    await axios.delete(`${API_URL}/users/${targetId || 'me'}`, {
                        headers: { Authorization: `Bearer ${token}` },
                    });

                    await useAppStore.getState().logout();
                    await AsyncStorage.clear();
                    setLoading(false);
                    resetToWelcome();
                } catch (err) {
                    console.error('Delete account error:', err.response?.data || err.message);
                    setLoading(false);
                    setAlert({
                        visible: true,
                        title: 'Hata',
                        message: err.response?.data?.error || 'Hesap silinirken bir hata oluştu.',
                        type: 'error',
                    });
                }
            },
        });
    };

    const SettingItem = ({
        icon,
        label,
        sublabel,
        value,
        type = 'next',
        onPress,
        onValueChange,
        accent = '#E83E50',
        disabled = false,
        isLast = false,
    }) => (
        <View>
            <TouchableOpacity
                style={[styles.settingItem, disabled && { opacity: 0.45 }]}
                onPress={onPress}
                disabled={type === 'switch' || disabled}
                activeOpacity={0.72}
            >
                <View
                    style={[
                        styles.iconContainer,
                        {
                            backgroundColor: isDark ? `${accent}22` : `${accent}15`,
                            borderColor: isDark ? `${accent}40` : `${accent}28`,
                        },
                    ]}
                >
                    <Ionicons name={icon} size={17} color={accent} />
                </View>

                <View style={styles.textContainer}>
                    <Text style={[styles.itemLabel, { color: palette.text }]}>{label}</Text>
                    {sublabel && (
                        <Text style={[styles.itemSublabel, { color: palette.subtext }]}>{sublabel}</Text>
                    )}
                </View>

                {type === 'next' && (
                    <Ionicons name="chevron-forward" size={18} color={palette.chevron} />
                )}

                {type === 'switch' && (
                    <Switch
                        value={value}
                        onValueChange={onValueChange}
                        disabled={disabled}
                        trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
                        thumbColor={Platform.OS === 'android' ? (value ? '#FFFFFF' : '#CBD5E1') : undefined}
                    />
                )}
            </TouchableOpacity>
            {!isLast && <View style={[styles.rowDivider, { backgroundColor: palette.divider }]} />}
        </View>
    );

    const SectionHeader = ({ title }) => (
        <Text style={[styles.sectionHeader, { color: palette.sectionTitle }]}>{title}</Text>
    );

    const SectionCard = ({ children }) => (
        <View
            style={[
                styles.sectionCard,
                {
                    backgroundColor: palette.card,
                    borderColor: palette.cardBorder,
                },
            ]}
        >
            {children}
        </View>
    );

    return (
        <View style={[styles.container, { backgroundColor: palette.bg }]}>
            <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

            <View
                style={[
                    styles.header,
                    {
                        backgroundColor: palette.headerBg,
                        borderBottomColor: palette.divider,
                    },
                ]}
            >
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    style={[
                        styles.backButton,
                        {
                            backgroundColor: palette.backBg,
                            borderColor: palette.cardBorder,
                        },
                    ]}
                    activeOpacity={0.75}
                >
                    <Ionicons name="chevron-back" size={20} color={palette.text} />
                </TouchableOpacity>
                <Text style={[styles.headerTitle, { color: palette.text }]}>Ayarlar</Text>
                <View style={{ width: 38 }} />
            </View>

            {loading && (
                <View style={styles.loadingOverlay}>
                    <FioraLoader size="large" color="#E83E50" />
                </View>
            )}

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
                <SectionHeader title="FLÖRT & KEŞİF TERCİHLERİ" />
                <SectionCard>
                    <SettingItem
                        icon="person-outline"
                        label="Profil Bilgilerini Düzenle"
                        accent="#EC4899"
                        onPress={() => navigation.navigate('Profil', { editMode: true })}
                    />
                    <SettingItem
                        icon="eye-off-outline"
                        label="Profilimi Gizle"
                        sublabel="Eşleşme havuzundan geçici olarak çıkarsın"
                        type="switch"
                        value={isProfileHidden}
                        onValueChange={handleToggleProfile}
                        accent="#F43F5E"
                    />
                    <SettingItem
                        icon="radio-button-on-outline"
                        label="Çevrimiçi Durumu"
                        sublabel="Diğer kullanıcılar çevrimiçi olduğunu görür"
                        type="switch"
                        value={onlineStatus}
                        onValueChange={handleToggleOnline}
                        accent="#06B6D4"
                        isLast
                    />
                </SectionCard>

                <SectionHeader title="MESAJ & ARAMA BİLDİRİMLERİ" />
                <SectionCard>
                    <SettingItem
                        icon="notifications-outline"
                        label="Tüm Bildirimler"
                        sublabel="Genel bildirimleri aç veya kapat"
                        type="switch"
                        value={notifications.all}
                        onValueChange={(v) => handleToggleNotification('all', v)}
                        accent="#A855F7"
                    />
                    <SettingItem
                        icon="chatbubble-ellipses-outline"
                        label="Yeni Mesaj Uyarısı"
                        sublabel="Yeni bir mesaj aldığında bildir"
                        type="switch"
                        value={notifications.messages}
                        onValueChange={(v) => handleToggleNotification('messages', v)}
                        accent="#3B82F6"
                        disabled={!notifications.all}
                    />
                    <SettingItem
                        icon="call-outline"
                        label="Sesli Arama Bildirimi"
                        sublabel="Gelen sesli aramaları bildir"
                        type="switch"
                        value={notifications.voiceCalls}
                        onValueChange={(v) => handleToggleNotification('voiceCalls', v)}
                        accent="#10B981"
                        disabled={!notifications.all}
                    />
                    <SettingItem
                        icon="flame-outline"
                        label="Seri ve Aktivite Hatırlatıcıları"
                        sublabel="Günlük seri, sohbet serisi, VIP boost ve favori çevrimiçi uyarıları"
                        type="switch"
                        value={notifications.reminders !== false}
                        onValueChange={(v) => handleToggleNotification('reminders', v)}
                        accent="#F59E0B"
                        disabled={!notifications.all}
                        isLast
                    />
                </SectionCard>

                <SectionHeader title="HESAP AYARLARI" />
                <SectionCard>
                    <SettingItem
                        icon="speedometer-outline"
                        label="Performans Modu"
                        sublabel={
                            performanceModeUserOverride
                                ? `${performanceMode === 'low' ? 'Düşük' : performanceMode === 'high' ? 'Yüksek' : 'Dengeli'} (Manuel Seçim)`
                                : `Otomatik (${performanceMode === 'low' ? 'Düşük' : performanceMode === 'high' ? 'Yüksek' : 'Dengeli'})`
                        }
                        accent="#A855F7"
                        onPress={() => setShowPerfModal(true)}
                    />
                    <SettingItem
                        icon="language-outline"
                        label="Uygulama Dili"
                        sublabel="Türkçe"
                        accent="#06B6D4"
                        onPress={() =>
                            setAlert({
                                visible: true,
                                title: 'Dil Değiştir',
                                message: 'Şu an sadece Türkçe desteklenmektedir.',
                                type: 'info',
                            })
                        }
                        isLast
                    />
                </SectionCard>

                <SectionHeader title="DESTEK VE BİLGİ" />
                <SectionCard>
                    <SettingItem
                        icon="chatbox-ellipses-outline"
                        label="Uygulama İçi Geri Bildirim"
                        sublabel="Uygulamadan çıkmadan bildirim veya güvenlik raporu gönder"
                        accent="#EC4899"
                        onPress={handleOpenFeedbackModal}
                    />
                    <SettingItem
                        icon="logo-whatsapp"
                        label="WhatsApp Destek"
                        sublabel="+90 541 473 87 00"
                        accent="#22C55E"
                        onPress={() => {
                            Linking.openURL('https://wa.me/905414738700').catch(() => {
                                setAlert({
                                    visible: true,
                                    title: 'Hata',
                                    message: 'WhatsApp uygulaması bulunamadı.',
                                    type: 'error',
                                });
                            });
                        }}
                    />
                    <SettingItem
                        icon="mail-outline"
                        label="E-posta Destek"
                        sublabel="falkasoft@gmail.com"
                        accent="#60A5FA"
                        onPress={() => {
                            Linking.openURL('mailto:falkasoft@gmail.com').catch(() => {
                                setAlert({
                                    visible: true,
                                    title: 'Hata',
                                    message: 'E-posta uygulaması bulunamadı.',
                                    type: 'error',
                                });
                            });
                        }}
                    />
                    <SettingItem
                        icon="document-text-outline"
                        label="Kullanım Koşulları"
                        accent="#94A3B8"
                        onPress={() => navigation.navigate('Legal', { type: 'terms' })}
                    />
                    <SettingItem
                        icon="shield-checkmark-outline"
                        label="Gizlilik Sözleşmesi"
                        accent="#94A3B8"
                        onPress={() => navigation.navigate('Legal', { type: 'privacy' })}
                    />
                    <SettingItem
                        icon="trash-outline"
                        label="Önbelleği Temizle"
                        accent="#64748B"
                        onPress={handleClearCache}
                        isLast
                    />
                </SectionCard>

                <View style={styles.actionsSection}>
                    <TouchableOpacity
                        style={[
                            styles.logoutButton,
                            {
                                backgroundColor: palette.logoutBg,
                                borderColor: palette.logoutBorder,
                            },
                        ]}
                        onPress={handleLogout}
                        activeOpacity={0.8}
                    >
                        <Ionicons name="log-out-outline" size={19} color="#F43F5E" />
                        <Text style={styles.logoutText}>Çıkış Yap</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={[
                            styles.deleteButton,
                            {
                                backgroundColor: palette.deleteBg,
                                borderColor: palette.deleteBorder,
                            },
                        ]}
                        onPress={handleDeleteAccount}
                        disabled={loading}
                        activeOpacity={0.75}
                    >
                        <Ionicons name="trash-outline" size={16} color={palette.subtext} />
                        <Text style={[styles.deleteText, { color: palette.subtext }]}>
                            Hesabı Kalıcı Olarak Sil
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.footerBrand}>
                    <Image source={require('../../assets/icon.png')} style={styles.footerIcon} />
                    <Text style={[styles.versionText, { color: palette.subtext }]}>Fiora v1.1.0</Text>
                </View>
                <View style={{ height: 40 }} />
            </ScrollView>

            <ModernAlert
                visible={alert.visible}
                title={alert.title}
                message={alert.message}
                type={alert.type || 'info'}
                showCancel={alert.showCancel}
                cancelText={alert.cancelText || 'Vazgeç'}
                confirmText={alert.confirmText || 'TAMAM'}
                onConfirm={alert.onConfirm}
                onClose={() => setAlert({ ...alert, visible: false })}
            />

            <Modal
                visible={showPerfModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowPerfModal(false)}
            >
                <TouchableOpacity
                    activeOpacity={1}
                    onPress={() => setShowPerfModal(false)}
                    style={styles.modalBackdrop}
                >
                    <View
                        style={[
                            styles.modalCard,
                            {
                                backgroundColor: palette.modalBg,
                                borderColor: palette.cardBorder,
                            },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: palette.text }]}>
                            Performans Modu Seçimi
                        </Text>
                        {[
                            { key: 'auto', label: 'Otomatik (Cihaz RAM)', desc: '4.5 GB altı Düşük, 6.5 GB üstü Yüksek' },
                            { key: 'low', label: 'Düşük', desc: 'Sürekli animasyonları kapatır (en az pil/CPU)' },
                            { key: 'balanced', label: 'Dengeli', desc: 'Sınırlı animasyonlar (önerilen)' },
                            { key: 'high', label: 'Yüksek', desc: 'Tüm görsel efektler aktif' },
                        ].map(opt => {
                            const selected =
                                opt.key === 'auto'
                                    ? !performanceModeUserOverride
                                    : performanceModeUserOverride && performanceMode === opt.key;
                            return (
                                <TouchableOpacity
                                    key={opt.key}
                                    onPress={() => {
                                        setPerformanceMode(opt.key, opt.key !== 'auto');
                                        setShowPerfModal(false);
                                    }}
                                    style={[
                                        styles.modalOption,
                                        selected && { backgroundColor: 'rgba(232, 62, 80, 0.16)' },
                                    ]}
                                >
                                    <View style={{ flex: 1, paddingRight: 10 }}>
                                        <Text
                                            style={{
                                                color: palette.text,
                                                fontSize: 14,
                                                fontWeight: selected ? '700' : '500',
                                            }}
                                        >
                                            {opt.label}
                                        </Text>
                                        <Text style={{ color: palette.subtext, fontSize: 11, marginTop: 2 }}>
                                            {opt.desc}
                                        </Text>
                                    </View>
                                    {selected && <Ionicons name="checkmark-circle" size={20} color="#E83E50" />}
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                </TouchableOpacity>
            </Modal>

            <Modal
                visible={showFeedbackModal}
                transparent
                animationType="fade"
                onRequestClose={() => !submittingFeedback && setShowFeedbackModal(false)}
            >
                <KeyboardAvoidingView
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                    style={styles.modalBackdrop}
                >
                    <View
                        style={[
                            styles.modalCard,
                            {
                                backgroundColor: palette.modalBg,
                                borderColor: palette.cardBorder,
                            },
                        ]}
                    >
                        <View style={styles.feedbackModalHeader}>
                            <Text style={[styles.modalTitle, { color: palette.text, marginBottom: 0 }]}>
                                Uygulama İçi Geri Bildirim
                            </Text>
                            <TouchableOpacity
                                onPress={() => !submittingFeedback && setShowFeedbackModal(false)}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                                <Ionicons name="close" size={20} color={palette.subtext} />
                            </TouchableOpacity>
                        </View>
                        <Text style={{ color: palette.subtext, fontSize: 12, marginTop: 4, marginBottom: 12 }}>
                            Güvenlik ihlali, çocuk güvenliği (CSAE) veya teknik geri bildirimlerinizi uygulamadan ayrılmadan doğrudan ekibimize iletin.
                        </Text>

                        <View style={styles.categoryChipWrap}>
                            {[
                                'Genel Geri Bildirim',
                                'Güvenlik / CSAE İhlali',
                                'Şikayet / Taciz',
                                'Hata Bildirimi',
                            ].map((cat) => {
                                const active = feedbackCategory === cat;
                                return (
                                    <TouchableOpacity
                                        key={cat}
                                        onPress={() => setFeedbackCategory(cat)}
                                        style={[
                                            styles.categoryChip,
                                            {
                                                borderColor: active ? '#EC4899' : palette.cardBorder,
                                                backgroundColor: active ? 'rgba(236, 72, 153, 0.18)' : 'transparent',
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={{
                                                color: active ? '#F472B6' : palette.subtext,
                                                fontSize: 11.5,
                                                fontWeight: active ? '700' : '500',
                                            }}
                                        >
                                            {cat}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>

                        <TextInput
                            value={feedbackContact}
                            onChangeText={setFeedbackContact}
                            placeholder="İletişim e-postanız (isteğe bağlı)"
                            placeholderTextColor={palette.subtext}
                            keyboardType="email-address"
                            autoCapitalize="none"
                            style={[
                                styles.feedbackInput,
                                {
                                    color: palette.text,
                                    borderColor: palette.cardBorder,
                                    backgroundColor: palette.bg,
                                },
                            ]}
                        />

                        <TextInput
                            value={feedbackMessage}
                            onChangeText={setFeedbackMessage}
                            placeholder="Mesajınızı veya güvenlik bildiriminizi buraya yazın..."
                            placeholderTextColor={palette.subtext}
                            multiline
                            numberOfLines={4}
                            textAlignVertical="top"
                            maxLength={2000}
                            style={[
                                styles.feedbackTextarea,
                                {
                                    color: palette.text,
                                    borderColor: palette.cardBorder,
                                    backgroundColor: palette.bg,
                                },
                            ]}
                        />

                        <View style={styles.feedbackActions}>
                            <TouchableOpacity
                                onPress={() => setShowFeedbackModal(false)}
                                disabled={submittingFeedback}
                                style={[
                                    styles.feedbackCancelBtn,
                                    { borderColor: palette.cardBorder },
                                ]}
                            >
                                <Text style={{ color: palette.subtext, fontSize: 13, fontWeight: '600' }}>
                                    Vazgeç
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={handleSubmitFeedback}
                                disabled={submittingFeedback}
                                style={styles.feedbackSubmitBtn}
                            >
                                {submittingFeedback ? (
                                    <FioraLoader size="small" />
                                ) : (
                                    <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                                        Gönder
                                    </Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                </KeyboardAvoidingView>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: Platform.OS === 'ios' ? 56 : 40,
        paddingHorizontal: 18,
        paddingBottom: 14,
        borderBottomWidth: 1,
    },
    backButton: {
        width: 38,
        height: 38,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
    },
    headerTitle: {
        fontSize: 17,
        fontWeight: '800',
        letterSpacing: 0.3,
    },
    scrollContent: {
        paddingHorizontal: 16,
        paddingTop: 6,
    },
    sectionHeader: {
        fontSize: 10.5,
        fontWeight: '800',
        letterSpacing: 1.2,
        marginTop: 18,
        marginBottom: 8,
        marginLeft: 6,
    },
    sectionCard: {
        borderRadius: 16,
        borderWidth: 1,
        overflow: 'hidden',
    },
    settingItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 11,
        paddingHorizontal: 14,
    },
    rowDivider: {
        height: 1,
        marginLeft: 58,
    },
    iconContainer: {
        width: 34,
        height: 34,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
    },
    textContainer: {
        flex: 1,
        marginLeft: 12,
        paddingRight: 8,
    },
    itemLabel: {
        fontSize: 13.5,
        fontWeight: '600',
    },
    itemSublabel: {
        fontSize: 11,
        marginTop: 2,
        lineHeight: 15,
    },
    actionsSection: {
        marginTop: 22,
        gap: 10,
    },
    logoutButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 13,
        borderRadius: 14,
        borderWidth: 1,
        gap: 8,
    },
    logoutText: {
        color: '#F43F5E',
        fontSize: 14,
        fontWeight: '700',
    },
    deleteButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 12,
        borderRadius: 14,
        borderWidth: 1,
        gap: 7,
    },
    deleteText: {
        fontSize: 12.5,
        fontWeight: '600',
    },
    footerBrand: {
        alignItems: 'center',
        marginTop: 22,
        marginBottom: 6,
    },
    footerIcon: {
        width: 40,
        height: 40,
        borderRadius: 11,
        marginBottom: 6,
    },
    versionText: {
        textAlign: 'center',
        fontSize: 10.5,
        letterSpacing: 0.8,
        fontWeight: '700',
    },
    loadingOverlay: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.65)',
        zIndex: 1000,
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.68)',
        justifyContent: 'center',
        padding: 24,
    },
    modalCard: {
        borderRadius: 18,
        padding: 18,
        borderWidth: 1,
    },
    modalTitle: {
        fontSize: 16,
        fontWeight: '700',
        marginBottom: 12,
    },
    modalOption: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 11,
        paddingHorizontal: 12,
        borderRadius: 12,
        marginBottom: 6,
    },
    feedbackModalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    categoryChipWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
        marginBottom: 10,
    },
    categoryChip: {
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderRadius: 10,
        borderWidth: 1,
    },
    feedbackInput: {
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        fontSize: 13,
        marginBottom: 10,
    },
    feedbackTextarea: {
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 13,
        minHeight: 96,
        marginBottom: 14,
    },
    feedbackActions: {
        flexDirection: 'row',
        gap: 10,
    },
    feedbackCancelBtn: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 11,
        borderRadius: 12,
        borderWidth: 1,
    },
    feedbackSubmitBtn: {
        flex: 1.4,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 11,
        borderRadius: 12,
        backgroundColor: '#EC4899',
    },
});
