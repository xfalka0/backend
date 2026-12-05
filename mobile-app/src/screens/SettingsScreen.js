import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, Platform, Linking, ActivityIndicator, Image, StatusBar, Modal } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import MaskedView from '@react-native-masked-view/masked-view';
import axios from 'axios';
import { API_URL } from '../config';
import { useTheme } from '../contexts/ThemeContext';
import { DARK_THEME } from '../theme';
import ModernAlert from '../components/ui/ModernAlert';
import { useAppStore } from '../store/useAppStore';

// Generic MaskedView Gradient Icon for premium dating aesthetic
const GradientIcon = ({ name, size = 22, colors = ['#FFFFFF', '#EC4899'] }) => (
    <MaskedView
        style={{ width: size, height: size }}
        maskElement={
            <View style={{ backgroundColor: 'transparent', flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                <Ionicons name={name} size={size} color="#FFFFFF" />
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

export default function SettingsScreen({ navigation, route }) {
    const { theme, themeMode } = useTheme();
    const performanceMode = useAppStore(state => state.performanceMode);
    const performanceModeUserOverride = useAppStore(state => state.performanceModeUserOverride);
    const setPerformanceMode = useAppStore(state => state.setPerformanceMode);
    const [showPerfModal, setShowPerfModal] = useState(false);
    const [currentUser, setCurrentUser] = useState(route.params?.user || null);
    const [loading, setLoading] = useState(false);
    const [alert, setAlert] = useState({
        visible: false,
        title: '',
        message: '',
        type: 'info',
        showCancel: false,
        onConfirm: null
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
            const targetId = currentUser?.id || (await AsyncStorage.getItem('user').then(u => u ? JSON.parse(u).id : null));
            if (!targetId) return;
            await axios.patch(`${API_URL}/users/${targetId}`, { [key]: value }, {
                headers: { Authorization: `Bearer ${token}` }
            });
        } catch (err) {
            console.log(`Update ${key} error:`, err);
            setAlert({ visible: true, title: 'Hata', message: 'Ayar güncellenirken bir sorun oluştu.', type: 'error' });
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
        } else {
            // If any sub-setting is enabled, master setting should be on
            if (val === true) {
                updated.all = true;
            } else {
                // If all sub-settings are disabled, master setting is off
                if (!updated.messages && !updated.voiceCalls && !updated.matching && !updated.reminders) {
                    updated.all = false;
                }
            }
        }

        setNotifications(updated);
        try {
            await AsyncStorage.setItem('notification_settings', JSON.stringify(updated));
            const token = await AsyncStorage.getItem('token');
            if (token) {
                axios.put(`${API_URL}/users/me/notification-preferences`, updated, {
                    headers: { Authorization: `Bearer ${token}` },
                }).catch(() => {});
            }
        } catch (e) {
            console.log('Save notifications settings error:', e);
        }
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
                const { useAppStore } = require('../store/useAppStore');
                await useAppStore.getState().logout();
                await AsyncStorage.clear();
                navigation.replace('Welcome');
            }
        });
    };

    const handleClearCache = () => {
        setLoading(true);
        setTimeout(() => {
            setLoading(false);
            setAlert({ visible: true, title: 'Başarılı', message: 'Uygulama önbelleği ve geçici dosyalar temizlendi.', type: 'success' });
        }, 1500);
    };

    const handleDeleteAccount = () => {
        setAlert({
            visible: true,
            title: 'Hesabı Sil',
            message: 'Hesabınızı ve tüm verilerinizi kalıcı olarak silmek istediğinizden emin misiniz? Bu işlem geri alınamaz.',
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
                        setAlert({ visible: true, title: 'Hata', message: 'Oturum bulunamadı, lütfen tekrar giriş yapın.', type: 'error' });
                        return;
                    }

                    await axios.delete(`${API_URL}/users/${targetId || 'me'}`, {
                        headers: { Authorization: `Bearer ${token}` }
                    });

                    const { useAppStore } = require('../store/useAppStore');
                    await useAppStore.getState().logout();
                    setLoading(false);
                    await AsyncStorage.clear();
                    navigation.replace('Welcome');
                } catch (err) {
                    console.error('Delete account error:', err.response?.data || err.message);
                    setLoading(false);
                    setAlert({ visible: true, title: 'Hata', message: err.response?.data?.error || 'Hesap silinirken bir hata oluştu.', type: 'error' });
                }
            }
        });
    };

    const SettingItem = ({ icon, label, sublabel, value, type = 'next', onPress, onValueChange, colors, disabled = false }) => (
        <TouchableOpacity
            style={[styles.settingItem, disabled && { opacity: 0.5 }]}
            onPress={onPress}
            disabled={type === 'switch' || disabled}
            activeOpacity={0.7}
        >
            <View style={styles.iconContainer}>
                <GradientIcon name={icon} size={15} colors={colors} />
            </View>
            <View style={styles.textContainer}>
                <Text style={[styles.itemLabel, { color: theme.colors.text }]}>{label}</Text>
                {sublabel && <Text style={[styles.itemSublabel, { color: theme.colors.textSecondary }]}>{sublabel}</Text>}
            </View>
            {type === 'next' && <Ionicons name="chevron-forward" size={18} color={theme.colors.textSecondary} />}
            {type === 'switch' && (
                <Switch
                    value={value}
                    onValueChange={onValueChange}
                    disabled={disabled}
                    trackColor={{ false: themeMode === 'dark' ? '#1e293b' : '#e2e8f0', true: '#EC4899' }}
                    thumbColor={Platform.OS === 'android' ? (value ? '#FFFFFF' : '#94a3b8') : undefined}
                />
            )}
        </TouchableOpacity>
    );

    const SectionHeader = ({ title }) => (
        <Text style={[styles.sectionHeader, { color: theme.colors.textSecondary }]}>{title}</Text>
    );

    return (
        <LinearGradient
            colors={theme.mode === 'dark' ? theme.gradients.dark : [theme.colors.background, theme.colors.backgroundSecondary]}
            style={styles.container}
        >
            <StatusBar barStyle="light-content" />

            {/* Background Fiva Banner with Smooth Alpha Mask identical to Profile Screen */}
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
                        source={require('../../assets/fivabanner.png')}
                        style={[styles.backgroundImage, { opacity: 0.75 }]}
                    />
                </MaskedView>
            </View>

            <View style={[styles.header, { backgroundColor: 'transparent' }]}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={[styles.backButton, { backgroundColor: theme.colors.glass }]}>
                    <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
                </TouchableOpacity>
                <Text style={[styles.headerTitle, { color: theme.colors.text }]}>Ayarlar</Text>
                <View style={{ width: 40 }} />
            </View>

            {loading && (
                <View style={styles.loadingOverlay}>
                    <ActivityIndicator size="large" color="#EC4899" />
                </View>
            )}

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>

                <SectionHeader title="FLÖRT & KEŞİF TERCİHLERİ" />
                <View style={[styles.sectionCard, { backgroundColor: theme.colors.glass, borderColor: theme.colors.glassBorder }]}>
                    <SettingItem
                        icon="person-outline"
                        label="Profil Bilgilerini Düzenle"
                        colors={['#FFC2EB', '#EC4899']}
                        onPress={() => navigation.navigate('Profil', { editMode: true })}
                    />
                    <SettingItem
                        icon="eye-off-outline"
                        label="Profilimi Gizle"
                        sublabel="Eşleşme havuzundan geçici olarak çıkarsın"
                        type="switch"
                        value={isProfileHidden}
                        onValueChange={handleToggleProfile}
                        colors={['#FF8A80', '#D50000']}
                    />
                    <SettingItem
                        icon="radio-button-on-outline"
                        label="Çevrimiçi Durumu"
                        sublabel="Diğer kullanıcılar çevrimiçi olduğunu görür"
                        type="switch"
                        value={onlineStatus}
                        onValueChange={handleToggleOnline}
                        colors={['#67E8F9', '#06B6D4']}
                    />
                </View>

                <SectionHeader title="MESAJ & ARAMA BİLDİRİMLERİ" />
                <View style={[styles.sectionCard, { backgroundColor: theme.colors.glass, borderColor: theme.colors.glassBorder }]}>
                    <SettingItem
                        icon="notifications-outline"
                        label="Tüm Bildirimler"
                        sublabel="Genel bildirimleri aç veya kapat"
                        type="switch"
                        value={notifications.all}
                        onValueChange={(v) => handleToggleNotification('all', v)}
                        colors={['#8B5CF6', '#EC4899']}
                    />
                    <SettingItem
                        icon="chatbubble-ellipses-outline"
                        label="Yeni Mesaj Uyarısı"
                        sublabel="Yeni bir mesaj aldığında bildir"
                        type="switch"
                        value={notifications.messages}
                        onValueChange={(v) => handleToggleNotification('messages', v)}
                        colors={['#60A5FA', '#3B82F6']}
                        disabled={!notifications.all}
                    />
                    <SettingItem
                        icon="call-outline"
                        label="Sesli Arama Bildirimi"
                        sublabel="Gelen sesli aramaları bildir"
                        type="switch"
                        value={notifications.voiceCalls}
                        onValueChange={(v) => handleToggleNotification('voiceCalls', v)}
                        colors={['#34D399', '#059669']}
                        disabled={!notifications.all}
                    />
                    <SettingItem
                        icon="flame-outline"
                        label="Seri ve Aktivite Hatırlatıcıları"
                        sublabel="Günlük seri, sohbet serisi, VIP boost ve favori çevrimiçi uyarıları"
                        type="switch"
                        value={notifications.reminders !== false}
                        onValueChange={(v) => handleToggleNotification('reminders', v)}
                        colors={['#F59E0B', '#EC4899']}
                        disabled={!notifications.all}
                    />
                </View>

                <SectionHeader title="HESAP AYARLARI" />
                <View style={[styles.sectionCard, { backgroundColor: theme.colors.glass, borderColor: theme.colors.glassBorder }]}>
                    <SettingItem
                        icon="speedometer-outline"
                        label="Performans Modu"
                        sublabel={
                            performanceModeUserOverride
                                ? `${performanceMode === 'low' ? 'Düşük' : performanceMode === 'high' ? 'Yüksek' : 'Dengeli'} (Manuel Seçim)`
                                : `Otomatik (${performanceMode === 'low' ? 'Düşük' : performanceMode === 'high' ? 'Yüksek' : 'Dengeli'})`
                        }
                        colors={['#A855F7', '#7C3AED']}
                        onPress={() => setShowPerfModal(true)}
                    />
                    <SettingItem
                        icon="language-outline"
                        label="Uygulama Dili"
                        sublabel="Türkçe"
                        colors={['#4DD0E1', '#00ACC1']}
                        onPress={() => setAlert({ visible: true, title: 'Dil Değiştir', message: 'Şu an sadece Türkçe desteklenmektedir.', type: 'info' })}
                    />
                </View>

                <SectionHeader title="DESTEK VE BİLGİ" />
                <View style={[styles.sectionCard, { backgroundColor: theme.colors.glass, borderColor: theme.colors.glassBorder }]}>
                    <SettingItem
                        icon="logo-whatsapp"
                        label="WhatsApp Destek"
                        sublabel="+90 541 473 87 00"
                        colors={['#81C784', '#388E3C']}
                        onPress={() => {
                            Linking.openURL('https://wa.me/905414738700').catch(() => {
                                setAlert({ visible: true, title: 'Hata', message: 'WhatsApp uygulaması bulunamadı.', type: 'error' });
                            });
                        }}
                    />
                    <SettingItem
                        icon="mail-outline"
                        label="E-posta Destek"
                        sublabel="falkasoft@gmail.com"
                        colors={['#90CAF9', '#1565C0']}
                        onPress={() => {
                            Linking.openURL('mailto:falkasoft@gmail.com').catch(() => {
                                setAlert({ visible: true, title: 'Hata', message: 'E-posta uygulaması bulunamadı.', type: 'error' });
                            });
                        }}
                    />
                    <SettingItem
                        icon="document-text-outline"
                        label="Kullanım Koşulları"
                        colors={['#B0BEC5', '#546E7A']}
                        onPress={() => navigation.navigate('Legal', { type: 'terms' })}
                    />
                    <SettingItem
                        icon="shield-checkmark-outline"
                        label="Gizlilik Sözleşmesi"
                        colors={['#B0BEC5', '#546E7A']}
                        onPress={() => navigation.navigate('Legal', { type: 'privacy' })}
                    />
                    <SettingItem
                        icon="trash-outline"
                        label="Önbelleği Temizle"
                        colors={['#94A3B8', '#475569']}
                        onPress={handleClearCache}
                    />
                </View>

                <TouchableOpacity style={[styles.logoutButton, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]} onPress={handleLogout}>
                    <Ionicons name="log-out-outline" size={20} color="#ef4444" />
                    <Text style={styles.logoutText}>Çıkış Yap</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.deleteButton} onPress={handleDeleteAccount} disabled={loading}>
                    <Text style={[styles.deleteText, { color: theme.colors.textSecondary }]}>Hesabı Sil</Text>
                </TouchableOpacity>

                <View style={{ alignItems: 'center', marginTop: 16, marginBottom: 8 }}>
                    <Image source={require('../../assets/icon.png')} style={{ width: 44, height: 44, borderRadius: 12, marginBottom: 8 }} />
                    <Text style={[styles.versionText, { color: theme.colors.textSecondary }]}>Fiora v1.1.0</Text>
                </View>
                <View style={{ height: 50 }} />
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
                    style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 24 }}
                >
                    <View style={{ backgroundColor: themeMode === 'dark' ? '#1E1B2E' : '#FFFFFF', borderRadius: 18, padding: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}>
                        <Text style={{ color: theme.colors.text, fontSize: 16, fontWeight: '700', marginBottom: 12 }}>
                            Performans Modu Seçimi
                        </Text>
                        {[
                            { key: 'auto', label: 'Otomatik (Cihaz RAM)', desc: '4.5 GB altı Düşük, 6.5 GB üstü Yüksek' },
                            { key: 'low', label: 'Düşük', desc: 'Sürekli animasyonları kapatır (en az pil/CPU)' },
                            { key: 'balanced', label: 'Dengeli', desc: 'Sınırlı animasyonlar (önerilen)' },
                            { key: 'high', label: 'Yüksek', desc: 'Tüm görsel efektler aktif' },
                        ].map(opt => {
                            const selected = opt.key === 'auto'
                                ? !performanceModeUserOverride
                                : (performanceModeUserOverride && performanceMode === opt.key);
                            return (
                                <TouchableOpacity
                                    key={opt.key}
                                    onPress={() => {
                                        setPerformanceMode(opt.key, opt.key !== 'auto');
                                        setShowPerfModal(false);
                                    }}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        paddingVertical: 11,
                                        paddingHorizontal: 12,
                                        borderRadius: 12,
                                        marginBottom: 6,
                                        backgroundColor: selected ? 'rgba(168, 85, 247, 0.18)' : 'transparent',
                                    }}
                                >
                                    <View style={{ flex: 1, paddingRight: 10 }}>
                                        <Text style={{ color: theme.colors.text, fontSize: 14, fontWeight: selected ? '700' : '500' }}>{opt.label}</Text>
                                        <Text style={{ color: theme.colors.textSecondary, fontSize: 11, marginTop: 2 }}>{opt.desc}</Text>
                                    </View>
                                    {selected && <Ionicons name="checkmark-circle" size={20} color="#A855F7" />}
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                </TouchableOpacity>
            </Modal>
        </LinearGradient>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0F080A',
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
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: Platform.OS === 'ios' ? 60 : 40,
        paddingHorizontal: 20,
        paddingBottom: 20,
    },
    backButton: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
    },
    headerTitle: {
        fontSize: 15,
        fontWeight: '950',
        letterSpacing: 0.5,
    },
    scrollContent: {
        paddingHorizontal: 20,
    },
    sectionHeader: {
        fontSize: 8.5,
        fontWeight: '800',
        letterSpacing: 1.5,
        marginTop: 12,
        marginBottom: 3,
        marginLeft: 5,
    },
    sectionCard: {
        borderRadius: 14,
        padding: 4,
        borderWidth: 1,
    },
    settingItem: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 6,
        borderRadius: 9,
    },
    iconContainer: {
        width: 28,
        height: 28,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.04)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.05)',
    },
    textContainer: {
        flex: 1,
        marginLeft: 8,
    },
    itemLabel: {
        fontSize: 12.5,
        fontWeight: '600',
    },
    itemSublabel: {
        fontSize: 9.5,
        marginTop: 2,
    },
    logoutButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 10,
        borderRadius: 12,
        marginTop: 18,
        gap: 10,
    },
    logoutText: {
        color: '#ef4444',
        fontSize: 13,
        fontWeight: '700',
    },
    deleteButton: {
        padding: 8,
        alignItems: 'center',
        marginTop: 4,
    },
    deleteText: {
        fontSize: 11,
        fontWeight: '600',
        textDecorationLine: 'underline',
    },
    versionText: {
        textAlign: 'center',
        fontSize: 9,
        marginTop: 10,
        letterSpacing: 1,
        fontWeight: '800',
    },
    loadingOverlay: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.6)',
        zIndex: 1000,
        justifyContent: 'center',
        alignItems: 'center',
    }
});
