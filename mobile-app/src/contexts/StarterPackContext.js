import React, { createContext, useState, useContext, useRef, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Text, Animated } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import InsufficientCoinsModal from '../components/InsufficientCoinsModal';
import axios from 'axios';
import { API_URL } from '../config';
import { useAlert } from './AlertContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation } from '@react-navigation/native';
import { useAppStore } from '../store/useAppStore';

const StarterPackContext = createContext();

export const useStarterPack = () => useContext(StarterPackContext);

export const StarterPackProvider = ({ children }) => {
    const [showModal, setShowModal] = useState(false);
    const [showBubble, setShowBubble] = useState(false);
    const [isEligible, setIsEligible] = useState(false);
    const isEligibleRef = useRef(false);
    const hasCheckedRef = useRef(false);
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const { showAlert } = useAlert();
    const navigation = useNavigation();
    const sessionStatus = useAppStore(state => state.sessionStatus);
    const storeUser = useAppStore(state => state.user);
    const storeBalance = useAppStore(state => state.balance);

    const checkBackendEligibility = async (isCancelled = () => false) => {
        const token = await AsyncStorage.getItem('token');
        if (!token || isCancelled()) return false;
        const res = await axios.get(`${API_URL}/starter-pack/check`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (isCancelled()) return true;
        const eligible = Boolean(res.data?.eligible);
        isEligibleRef.current = eligible;
        hasCheckedRef.current = true;
        setIsEligible(eligible);
        if (!eligible) {
            setShowModal(false);
            setShowBubble(false);
            await AsyncStorage.setItem('starter_pack_bubble_visible', 'false');
        }
        return true;
    };

    // Load persisted state and check eligibility ONLY after session is verified (never before /auth/me)
    useEffect(() => {
        let cancelled = false;
        if (sessionStatus !== 'verified' || !storeUser?.id) {
            hasCheckedRef.current = false;
            isEligibleRef.current = false;
            setIsEligible(false);
            setShowModal(false);
            setShowBubble(false);
            return;
        }

        const loadStateAndCheck = async () => {
            try {
                const token = await AsyncStorage.getItem('token');
                if (!token || cancelled) {
                    setShowBubble(false);
                    return;
                }

                // 1. Check bubble visibility for verified session
                const saved = await AsyncStorage.getItem('starter_pack_bubble_visible');
                if (saved === 'true' && !cancelled) {
                    setShowBubble(true);
                }

                // 2. Check eligibility from backend
                await checkBackendEligibility(() => cancelled);
            } catch (e) {
                if (![401, 403].includes(e.response?.status)) {
                    console.error('[StarterPack] Error loading state/eligibility:', e);
                }
                if (!cancelled) {
                    isEligibleRef.current = false;
                    setIsEligible(false);
                    setShowBubble(false);
                }
                await AsyncStorage.setItem('starter_pack_bubble_visible', 'false');
            }
        };
        loadStateAndCheck();
        return () => { cancelled = true; };
    }, [sessionStatus, storeUser?.id]);

    // Re-check eligibility if balance updates during an active session (e.g. webhook credited coins)
    useEffect(() => {
        let cancelled = false;
        if (sessionStatus !== 'verified' || !storeUser?.id || !isEligibleRef.current || storeBalance <= 0) {
            return;
        }

        checkBackendEligibility(() => cancelled).catch(() => {
            // Keep current state on transient network error
        });
        return () => { cancelled = true; };
    }, [storeBalance, sessionStatus, storeUser?.id]);

    // Save state and run a single lightweight entrance spring (no continuous idle loop)
    useEffect(() => {
        if (sessionStatus !== 'verified') {
            pulseAnim.stopAnimation();
            pulseAnim.setValue(1);
            return;
        }

        const saveState = async () => {
            try {
                await AsyncStorage.setItem('starter_pack_bubble_visible', showBubble ? 'true' : 'false');
            } catch (e) {
                console.error('[StarterPack] Error saving state:', e);
            }
        };
        saveState();

        if (showBubble) {
            pulseAnim.setValue(0.88);
            const entrance = Animated.spring(pulseAnim, {
                toValue: 1,
                friction: 6,
                tension: 90,
                useNativeDriver: true,
            });
            entrance.start();
            return () => entrance.stop();
        } else {
            pulseAnim.stopAnimation();
            pulseAnim.setValue(1);
        }
    }, [showBubble, sessionStatus]);

    const openStarterPack = () => {
        if (!isEligibleRef.current) {
            setShowModal(false);
            setShowBubble(false);
            return;
        }
        setShowModal(true);
        setShowBubble(false);
    };

    const closeStarterPack = () => {
        setShowModal(false);
        setShowBubble(isEligibleRef.current);
    };

    const completeStarterPack = () => {
        isEligibleRef.current = false;
        hasCheckedRef.current = true;
        setShowModal(false);
        setShowBubble(false);
        setIsEligible(false);
        AsyncStorage.setItem('starter_pack_bubble_visible', 'false').catch(() => {});
    };

    const lastExhaustedEventAtRef = useRef(0);

    const handleInsufficientCoins = async (meta = {}) => {
        if (!hasCheckedRef.current && sessionStatus === 'verified' && storeUser?.id) {
            try {
                await checkBackendEligibility();
            } catch (_) {}
        }

        const eligible = Boolean(isEligibleRef.current);
        const now = Date.now();
        if (now - lastExhaustedEventAtRef.current > 30000) {
            lastExhaustedEventAtRef.current = now;
            try {
                const { trackFreeMessagesExhausted } = require('../utils/analytics');
                trackFreeMessagesExhausted({
                    is_starter_eligible: eligible ? 'true' : 'false',
                    ...(meta && typeof meta === 'object' ? meta : {})
                });
            } catch (_) {}
        }

        if (eligible) {
            showAlert({
                title: meta?.title || "Yetersiz Bakiye",
                message: meta?.starterMessage || meta?.message || "Mesaj göndermek için bakiyeniz yetersizdir. Sohbetin yarım kalmaması için harika bir teklifimiz var!",
                type: 'warning',
                showCancel: meta?.showCancel ?? false,
                cancelText: meta?.cancelText || 'Vazgeç',
                confirmText: meta?.starterConfirmText || "TEKLİFİ GÖR",
                onConfirm: () => {
                    openStarterPack();
                }
            });
        } else {
            showAlert({
                title: meta?.title || "Yetersiz Bakiye",
                message: meta?.shopMessage || meta?.message || "Mesaj göndermek için bakiyeniz yetersizdir. Yeni coin almak için mağazaya göz atın!",
                type: 'warning',
                showCancel: meta?.showCancel ?? false,
                cancelText: meta?.cancelText || 'Vazgeç',
                confirmText: meta?.shopConfirmText || "MAĞAZAYA GİT",
                onConfirm: () => {
                    navigation.navigate('Shop');
                }
            });
        }
    };

    return (
        <StarterPackContext.Provider value={{ 
            openStarterPack, 
            closeStarterPack, 
            completeStarterPack, 
            setShowBubble, 
            isEligible, 
            handleInsufficientCoins 
        }}>
            {children}
            
            {/* GLOBAL BUBBLE */}
            {showBubble && (
                <View style={styles.fabContainer} pointerEvents="box-none">
                    <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
                        <TouchableOpacity
                            style={styles.bubble}
                            onPress={openStarterPack}
                            activeOpacity={0.8}
                        >
                            <LinearGradient
                                colors={['#f59e0b', '#ea580c']}
                                style={styles.gradient}
                            >
                                <MaterialCommunityIcons 
                                    name="rocket-launch" 
                                    size={24} 
                                    color="#fff" 
                                    style={{
                                        textShadowColor: 'rgba(255, 255, 255, 0.8)',
                                        textShadowOffset: { width: 0, height: 0 },
                                        textShadowRadius: 10,
                                    }}
                                />
                                <View style={styles.badge}>
                                    <Text style={styles.badgeText}>%80</Text>
                                </View>
                            </LinearGradient>
                        </TouchableOpacity>
                    </Animated.View>
                </View>
            )}

            {/* GLOBAL MODAL */}
            <InsufficientCoinsModal
                visible={showModal}
                onClose={closeStarterPack}
                onPurchaseSuccess={completeStarterPack}
                onBuyCoins={() => {
                    setShowModal(false);
                }}
            />
        </StarterPackContext.Provider>
    );
};

const styles = StyleSheet.create({
    fabContainer: {
        position: 'absolute',
        bottom: 150, 
        right: 20,
        zIndex: 9999,
    },
    bubble: {
        width: 52,
        height: 52,
        borderRadius: 26,
        elevation: 12,
        shadowColor: '#ea580c',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.6,
        shadowRadius: 12,
        borderWidth: 2,
        borderColor: 'rgba(251, 191, 36, 0.5)', // Subtle gold border
    },
    gradient: {
        flex: 1,
        borderRadius: 24,
        alignItems: 'center',
        justifyContent: 'center',
    },
    badge: {
        position: 'absolute',
        top: -6,
        right: -6,
        backgroundColor: '#ec4899',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 8,
        borderWidth: 1.5,
        borderColor: '#fff',
        elevation: 5,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 3,
    },
    badgeText: {
        color: '#fff',
        fontSize: 9,
        fontWeight: '900',
    }
});
