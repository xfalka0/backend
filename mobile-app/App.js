import { GestureHandlerRootView } from 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { View, StyleSheet, Dimensions, Platform, LogBox, BackHandler, AppState } from 'react-native';

import { NavigationContainer, CommonActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFonts, Outfit_800ExtraBold, Outfit_500Medium, Outfit_400Regular, Outfit_300Light } from '@expo-google-fonts/outfit';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreenNative from 'expo-splash-screen';
import axios from 'axios';
import { API_URL } from './src/config';

// Disable console logging in production release builds to optimize performance
if (!__DEV__) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
}

// Keep the splash screen visible while we fetch resources
SplashScreenNative.preventAutoHideAsync().catch(() => {
    /* reloading the app might cause some errors here, safe to ignore */
});

// Theme & Context
import { ThemeProvider, useTheme } from './src/contexts/ThemeContext';
import { AlertProvider } from './src/contexts/AlertContext';
import { InAppNotificationProvider } from './src/contexts/InAppNotificationContext';
import { StarterPackProvider } from './src/contexts/StarterPackContext';
import { PurchaseService } from './src/services/purchaseService';
import { NotificationService } from './src/services/notificationService';

// Screens
import HomeScreen from './src/screens/HomeScreen';
import ExploreScreen from './src/screens/ExploreScreen';
import MessagesScreen from './src/screens/MessagesScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import OperatorProfileScreen from './src/screens/OperatorProfileScreen';
import ChatScreen from './src/screens/ChatScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import VipScreen from './src/screens/VipScreen';
import ShopScreen from './src/screens/ShopScreen';
import FavoritesScreen from './src/screens/FavoritesScreen';
import ProfileVisitorsScreen from './src/screens/ProfileVisitorsScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import LegalScreen from './src/screens/LegalScreen';
import VipProgressionScreen from './src/screens/VipProgressionScreen';
import VipFrameDemoScreen from './src/screens/VipFrameDemoScreen';
import ThemeSelectionScreen from './src/screens/ThemeSelectionScreen';
import NobilityScreen from './src/screens/NobilityScreen';
import StoryScreen from './src/screens/StoryScreen';
import VoiceCallScreen from './src/screens/VoiceCallScreen';
import VideoCallScreen from './src/screens/VideoCallScreen';
import CreatePostScreen from './src/screens/CreatePostScreen';
import AuthScreen from './src/screens/AuthScreen';
import SplashScreen from './src/screens/SplashScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import OnboardingScreen from './src/screens/OnboardingScreen';
import PurchaseInfoScreen from './src/screens/PurchaseInfoScreen';
import LeaderboardScreen from './src/screens/LeaderboardScreen';
import InviteScreen from './src/screens/InviteScreen';
import WalletScreen from './src/screens/WalletScreen';
import MinesGameScreen from './src/screens/MinesGameScreen';
import MissionBoardScreen from './src/screens/MissionBoardScreen';
import AgencyDashboardScreen from './src/screens/AgencyDashboardScreen';
import AgencyApplicationScreen from './src/screens/AgencyApplicationScreen';
import AgencyJoinScreen from './src/screens/AgencyJoinScreen';
import AgencyOperatorsScreen from './src/screens/AgencyOperatorsScreen';
import AnimatedTabBar from './src/components/animated/AnimatedTabBar';
import GenderConfirmationModal, { needsGenderConfirmation } from './src/components/GenderConfirmationModal';
import DailyStreakModal from './src/components/DailyStreakModal';
import PendingChatBanner from './src/components/PendingChatBanner';
import * as RootNavigation from './src/services/navigationRef';
import { useAppStore } from './src/store/useAppStore';
import { isUserPremium } from './src/utils/vipCheck';
import PartyRoomsListScreen from './src/screens/PartyRoomsListScreen';
import PartyRoomScreen from './src/screens/PartyRoomScreen';
import CreateRoomScreen from './src/screens/CreateRoomScreen';
import FamilyScreen from './src/screens/FamilyScreen';
import StoreScreen from './src/screens/StoreScreen';
import BagScreen from './src/screens/BagScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

function MainTabs({ route }) {
    const routeUser = route.params?.user || null;
    const storeUser = useAppStore(state => state.user);
    const activeUser = storeUser || routeUser;
    const showGenderConfirm = needsGenderConfirmation(activeUser);
    const [showDailyStreak, setShowDailyStreak] = React.useState(false);
    const [dailyStreakStatus, setDailyStreakStatus] = React.useState(null);
    const streakCheckedForRef = React.useRef(null);

    const isActivePremium = isUserPremium(activeUser);

    React.useEffect(() => {
        if (!activeUser?.id || showGenderConfirm || !isActivePremium) {
            setShowDailyStreak(false);
            return;
        }
        const role = String(activeUser.role || 'user').toLowerCase();
        if (role !== 'user' && role !== 'customer') return;
        if (streakCheckedForRef.current === activeUser.id) return;
        streakCheckedForRef.current = activeUser.id;

        let cancelled = false;
        const timer = setTimeout(async () => {
            try {
                const token = await AsyncStorage.getItem('token');
                if (!token) return;
                const res = await axios.get(`${API_URL}/daily-streak/status`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (!cancelled && isUserPremium(useAppStore.getState().user || activeUser) && res.data?.canClaim && !res.data?.premiumRequired) {
                    setDailyStreakStatus(res.data);
                    setShowDailyStreak(true);
                }
            } catch (_) {
                // Silent fail so startup is never blocked
            }
        }, 1200);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [activeUser?.id, activeUser?.role, isActivePremium, showGenderConfirm]);

    const renderTabBar = React.useCallback((props) => <AnimatedTabBar {...props} />, []);

    return (
        <View style={{ flex: 1 }}>
            <Tab.Navigator
                tabBar={renderTabBar}
                detachInactiveScreens={false}
                screenOptions={{ headerShown: false, lazy: true, freezeOnBlur: false }}
                backBehavior="firstRoute"
            >
                <Tab.Screen
                    name="Ana Sayfa"
                    component={HomeScreen}
                    initialParams={{ user: routeUser }}
                    options={{ tabBarIconName: 'home' }}
                />
                <Tab.Screen
                    name="Keşfet"
                    component={ExploreScreen}
                    initialParams={{ user: routeUser }}
                    options={{ tabBarIconName: 'compass' }}
                />
                <Tab.Screen
                    name="Sohbet"
                    component={MessagesScreen}
                    initialParams={{ user: routeUser }}
                    options={{ tabBarIconName: 'chatbubbles' }}
                />
                <Tab.Screen
                    name="Mağaza"
                    component={StoreScreen}
                    initialParams={{ user: routeUser }}
                    options={{ tabBarIconName: 'cart' }}
                />
                <Tab.Screen
                    name="Profil"
                    component={ProfileScreen}
                    initialParams={{ user: routeUser }}
                    options={{ tabBarIconName: 'person' }}
                />
            </Tab.Navigator>
            <GenderConfirmationModal visible={showGenderConfirm} user={activeUser} />
            <DailyStreakModal
                visible={showDailyStreak && isActivePremium}
                initialStatus={dailyStreakStatus}
                onClose={() => setShowDailyStreak(false)}
            />
        </View>
    );
}

import { navigationRef, flushPendingNavigation } from './src/services/navigationRef';

function PartyRoomsListRedirect({ navigation }) {
    useEffect(() => {
        navigation.replace('Main', { screen: 'Odalar' });
    }, [navigation]);
    return null;
}

function StoreRedirect({ navigation }) {
    useEffect(() => {
        navigation.replace('Main', { screen: 'Mağaza' });
    }, [navigation]);
    return null;
}

import * as Notifications from 'expo-notifications';

function AppContent() {
    const { theme } = useTheme();
    const sessionStatus = useAppStore(state => state.sessionStatus);
    const activeUser = useAppStore(state => state.user);
    const [currentRouteName, setCurrentRouteName] = React.useState(null);
    const handledInitialNotificationRef = React.useRef(false);
    const pendingNotificationDataRef = React.useRef(null);

    const resolveNotificationTarget = React.useCallback((data) => {
        if (!data) return null;
        const currentUser = useAppStore.getState().user;
        if (data.chatId) {
            return {
                name: 'Chat',
                params: {
                    chatId: data.chatId.toString(),
                    operatorId: data.senderId || data.callerId,
                    name: data.senderName || 'Sohbet',
                    avatar_url: data.senderAvatar,
                    user: currentUser,
                },
            };
        }
        if (data.type === 'profile_view') {
            return { name: 'ProfileVisitors' };
        }
        if (data.type === 'new_follower') {
            return { name: 'Favorites' };
        }
        if (data.type === 'favorite_online' && data.operatorId) {
            return {
                name: 'OperatorProfile',
                params: {
                    operator: {
                        id: data.operatorId,
                        name: data.operatorName || 'Profil',
                        avatar_url: data.operatorAvatar,
                        is_online: true,
                    },
                    user: currentUser,
                },
            };
        }
        if (data.type === 'daily_streak_rescue' || data.type === 'vip_boost_reminder') {
            return {
                name: 'Main',
                params: {
                    screen: 'Profil',
                    params: currentUser ? { user: currentUser } : undefined,
                },
            };
        }
        return null;
    }, []);

    const flushNotificationTarget = React.useCallback(() => {
        const data = pendingNotificationDataRef.current;
        if (!data) return;
        if (useAppStore.getState().sessionStatus !== 'verified' || !navigationRef.isReady()) return;

        const rootRoutes = navigationRef.getRootState()?.routes || [];
        const hasMain = rootRoutes.some((r) => r.name === 'Main');
        const activeRouteName = rootRoutes[rootRoutes.length - 1]?.name;
        if (!hasMain || activeRouteName === 'Splash') return;

        const target = resolveNotificationTarget(data);
        pendingNotificationDataRef.current = null;
        if (!target) return;

        const currentUser = useAppStore.getState().user;
        if (target.name === 'Main') {
            navigationRef.dispatch(
                CommonActions.reset({
                    index: 0,
                    routes: [{ name: 'Main', params: target.params }],
                })
            );
            return;
        }
        navigationRef.dispatch(
            CommonActions.reset({
                index: 1,
                routes: [
                    { name: 'Main', params: currentUser ? { user: currentUser } : undefined },
                    { name: target.name, params: target.params },
                ],
            })
        );
    }, [resolveNotificationTarget]);

    const handleNotificationResponse = React.useCallback((response) => {
        try {
            const data = response?.notification?.request?.content?.data;
            if (!data) return;
            console.log('[PUSH TAP 📲] System notification tapped with payload:', JSON.stringify(data));
            pendingNotificationDataRef.current = data;
            flushNotificationTarget();
        } catch (err) {
            console.error('[PUSH TAP ❌] Notification tap error:', err.message);
        }
    }, [flushNotificationTarget]);

    useEffect(() => {
        const subscription = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
        return () => subscription.remove();
    }, [handleNotificationResponse]);

    const activeUserId = activeUser?.id;
    useEffect(() => {
        if (sessionStatus !== 'verified' || !activeUserId) return;
        let lastState = AppState.currentState;
        const sub = AppState.addEventListener('change', (nextState) => {
            if (lastState !== 'active' && nextState === 'active') {
                NotificationService.syncPermissionOnly(String(activeUserId)).catch(() => {});
            }
            lastState = nextState;
        });
        return () => sub.remove();
    }, [sessionStatus, activeUserId]);

    // Handle cold-start notification tap only once Splash has transitioned to Main
    useEffect(() => {
        if (sessionStatus !== 'verified' || handledInitialNotificationRef.current) return;
        handledInitialNotificationRef.current = true;

        const timer = setTimeout(async () => {
            try {
                const lastResponse = await Notifications.getLastNotificationResponseAsync();
                if (lastResponse) {
                    handleNotificationResponse(lastResponse);
                }
            } catch (err) {
                console.warn('[PUSH TAP] Initial notification check error:', err.message);
            }
        }, 100);

        return () => clearTimeout(timer);
    }, [sessionStatus, handleNotificationResponse]);

    useEffect(() => {
        const onHardwareBack = () => {
            if (needsGenderConfirmation(useAppStore.getState().user)) {
                return true;
            }
            if (!navigationRef.isReady()) return false;
            const rootRoutes = navigationRef.getRootState()?.routes || [];
            const currentRoute = rootRoutes[rootRoutes.length - 1]?.name;
            const prevRoute = rootRoutes.length > 1 ? rootRoutes[rootRoutes.length - 2]?.name : null;

            if (currentRoute === 'Splash') {
                return true;
            }

            if (
                currentRoute &&
                !['Main', 'Auth', 'Welcome', 'Onboarding', 'Splash'].includes(currentRoute) &&
                (['Splash', 'Auth', 'Welcome'].includes(prevRoute) || !navigationRef.canGoBack())
            ) {
                const currentUser = useAppStore.getState().user;
                RootNavigation.resetTo('Main', currentUser ? { user: currentUser } : undefined);
                return true;
            }

            if (navigationRef.canGoBack()) {
                navigationRef.goBack();
                return true;
            }
            return false;
        };
        const backSub = BackHandler.addEventListener('hardwareBackPress', onHardwareBack);
        return () => backSub.remove();
    }, []);

    return (
        <NavigationContainer
            ref={navigationRef}
            onReady={() => {
                flushPendingNavigation();
                flushNotificationTarget();
                setCurrentRouteName(navigationRef.getCurrentRoute()?.name || null);
            }}
            onStateChange={() => {
                flushNotificationTarget();
                setCurrentRouteName(navigationRef.getCurrentRoute()?.name || null);
            }}
        >
            <StarterPackProvider>
                <StatusBar style="light" translucent backgroundColor="transparent" />
                <Stack.Navigator
                    initialRouteName="Splash"
                    screenOptions={{
                        headerShown: false,
                        animation: 'none',
                        contentStyle: { backgroundColor: theme.colors.background }
                    }}
                >
                    <Stack.Screen name="Main" component={MainTabs} />
                    <Stack.Screen name="OperatorProfile" component={OperatorProfileScreen} />
                    <Stack.Screen name="Chat" component={ChatScreen} />
                    <Stack.Screen name="Settings" component={SettingsScreen} />
                    <Stack.Screen name="Vip" component={VipScreen} />
                    <Stack.Screen name="VipDetails" component={VipScreen} />
                    <Stack.Screen name="Shop" component={ShopScreen} />
                    <Stack.Screen name="Store" component={StoreRedirect} />
                    <Stack.Screen name="Bag" component={BagScreen} />
                    <Stack.Screen name="Favorites" component={FavoritesScreen} />
                    <Stack.Screen name="ProfileVisitors" component={ProfileVisitorsScreen} />
                    <Stack.Screen name="Notifications" component={NotificationsScreen} />
                    <Stack.Screen name="Legal" component={LegalScreen} />
                    <Stack.Screen name="VipProgression" component={VipProgressionScreen} />
                    <Stack.Screen name="VipFrameDemo" component={VipFrameDemoScreen} />
                    <Stack.Screen name="ThemeSelection" component={ThemeSelectionScreen} />
                    <Stack.Screen name="Story" component={StoryScreen} />
                    <Stack.Screen name="VoiceCall" component={VoiceCallScreen} />
                    <Stack.Screen name="VideoCall" component={VideoCallScreen} />
                    <Stack.Screen name="CreatePost" component={CreatePostScreen} />
                    <Stack.Screen name="Auth" component={AuthScreen} />
                    <Stack.Screen name="Splash" component={SplashScreen} />
                    <Stack.Screen name="Welcome" component={WelcomeScreen} />
                    <Stack.Screen name="Onboarding" component={OnboardingScreen} />
                    <Stack.Screen name="PurchaseInfo" component={PurchaseInfoScreen} />
                    <Stack.Screen name="Leaderboard" component={LeaderboardScreen} />
                    <Stack.Screen name="Invite" component={InviteScreen} />
                    <Stack.Screen name="Wallet" component={WalletScreen} />
                    <Stack.Screen name="MinesGame" component={MinesGameScreen} />
                    <Stack.Screen name="AgencyDashboard" component={AgencyDashboardScreen} />
                    <Stack.Screen name="AgencyOperators" component={AgencyOperatorsScreen} />
                    <Stack.Screen name="AgencyApplication" component={AgencyApplicationScreen} />
                    <Stack.Screen name="AgencyJoin" component={AgencyJoinScreen} />
                    <Stack.Screen name="MissionBoard" component={MissionBoardScreen} />
                    <Stack.Screen name="PartyRoomsList" component={PartyRoomsListRedirect} />
                    <Stack.Screen name="PartyRoom" component={PartyRoomScreen} />
                    <Stack.Screen name="CreateRoom" component={CreateRoomScreen} />
                    <Stack.Screen name="Family" component={FamilyScreen} />
                    <Stack.Screen name="Nobility" component={NobilityScreen} />
                </Stack.Navigator>
                <PendingChatBanner activeUser={activeUser} currentRouteName={currentRouteName} />
            </StarterPackProvider>
        </NavigationContainer>
    );
}

import { ChatProvider } from './src/contexts/ChatContext';

export default function App() {
    const [fontsLoaded] = useFonts({
        Outfit_800ExtraBold,
        Outfit_500Medium,
        Outfit_400Regular,
        Outfit_300Light,
    });
    const sessionStatus = useAppStore(state => state.sessionStatus);
    const storeUserId = useAppStore(state => state.user?.id);
    const pushSyncedUserRef = React.useRef(null);

    useEffect(() => {
        const setupServices = async () => {
            // 1. Initialize Facebook SDK (Isolated)
            try {
                const { Settings } = require('react-native-fbsdk-next');
                Settings.setAppID('1399067395595701');
                Settings.setClientToken('a6b6d6519806ed05c61e7b0aedf05787');
                Settings.initializeSDK();
                
                if (Platform.OS === 'ios') {
                    await Settings.setAdvertiserTrackingEnabled(true);
                }
                console.log('[App] Facebook SDK Initialized');
            } catch (fbErr) {
                console.warn('[App] Facebook SDK initialization failed (Normal in Expo Go):', fbErr.message);
            }

            // 2. Initialize Other Services (defer push-token upload until session is verified)
            try {
                const userData = await AsyncStorage.getItem('user');
                const user = userData ? JSON.parse(userData) : null;
                const appUserID = user?.id ? String(user.id) : null;
                
                // Initialize RevenueCat (subscription sync runs after session is verified below)
                await PurchaseService.init(appUserID);

                // 3. Initialize Performance Mode
                try {
                    await useAppStore.getState().initializePerformanceMode();
                } catch (perfErr) {
                    console.warn('[App] Performance initialization failed:', perfErr.message);
                }
            } catch (err) {
                console.warn('[App] Services setup failed:', err);
            }
        };
        setupServices();
    }, []);

    // Upload push token ONLY once session is verified (prevents unauthenticated requests on 401 boot)
    useEffect(() => {
        if (sessionStatus !== 'verified' || !storeUserId) {
            if (sessionStatus === 'unauthenticated') {
                pushSyncedUserRef.current = null;
            }
            return;
        }
        const appUserID = String(storeUserId);
        if (pushSyncedUserRef.current === appUserID) return;
        pushSyncedUserRef.current = appUserID;

        (async () => {
            try {
                await NotificationService.syncPushStateOnLaunch(appUserID);
            } catch (err) {
                console.warn('[App] Push registration failed:', err);
            }

            // Re-verify RevenueCat subscription once authenticated session is loaded & sync to backend if needed
            try {
                await PurchaseService.identifyUser(appUserID);
                const info = await PurchaseService.getCustomerInfo();
                const activeSubs = info?.activeSubscriptions || [];
                const activeEntitlements = info?.entitlements?.active || {};
                if (activeSubs.length > 0 || Object.keys(activeEntitlements).length > 0) {
                    const subId = activeSubs[0] || Object.keys(activeEntitlements)[0];
                    let months = 1;
                    if (subId?.includes('3_month') || subId?.includes('3_ay')) months = 3;
                    else if (subId?.includes('6_month') || subId?.includes('6_ay')) months = 6;
                    else if (subId?.includes('12_month') || subId?.includes('1_year')) months = 12;

                    const rcExpireRaw = info?.allExpirationDates?.[subId] || activeEntitlements[subId]?.expirationDate;
                    const now = new Date();
                    if (rcExpireRaw && new Date(rcExpireRaw) <= now) {
                        return;
                    }

                    const curUser = useAppStore.getState().user;
                    const curExpire = curUser?.premium_expire_date || curUser?.vip_expire_date;
                    const needsServerSync = curUser && !(curUser.is_premium && curExpire && new Date(curExpire) > now);

                    let syncedExpire = null;
                    if (needsServerSync) {
                        const authToken = await AsyncStorage.getItem('token');
                        if (authToken) {
                            const syncRes = await axios.post(`${API_URL}/vip/upgrade-direct`, {
                                months,
                                isSync: true,
                                expireDate: rcExpireRaw || null,
                                transactionId: info?.originalAppUserId || `rc_boot_${Date.now()}`
                            }, {
                                headers: { Authorization: `Bearer ${authToken}` }
                            }).catch(() => null);
                            syncedExpire = syncRes?.data?.premium_expire_date || syncRes?.data?.vip_expire_date || null;
                        }
                    }

                    const bestExpire = [curExpire, syncedExpire, rcExpireRaw]
                        .filter(d => d && !isNaN(new Date(d).getTime()) && new Date(d) > now)
                        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

                    let finalExpireDate = bestExpire;
                    if (!finalExpireDate) {
                        const d = new Date();
                        d.setMonth(d.getMonth() + months);
                        finalExpireDate = d.toISOString();
                    }

                    if (curUser) {
                        const updated = {
                            ...curUser,
                            is_premium: true,
                            premium_expire_date: finalExpireDate,
                            vip_expire_date: finalExpireDate
                        };
                        useAppStore.getState().setUser(updated);
                        await AsyncStorage.setItem('user', JSON.stringify(updated));
                    }
                }
            } catch (subSyncErr) {
                console.log('[App] Verified subscription sync skipped:', subSyncErr.message);
            }
        })();
    }, [sessionStatus, storeUserId]);

    useEffect(() => {
        if (fontsLoaded) {
            SplashScreenNative.hideAsync().catch(() => { });
        }
    }, [fontsLoaded]);

    if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: '#1A0D13' }} />;

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <SafeAreaProvider>
                <ThemeProvider>
                    <AlertProvider>
                        <InAppNotificationProvider>
                            <ChatProvider>
                                <AppContent />
                            </ChatProvider>
                        </InAppNotificationProvider>
                    </AlertProvider>
                </ThemeProvider>
            </SafeAreaProvider>
        </GestureHandlerRootView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    }
});
