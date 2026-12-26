import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import Sidebar from './components/Sidebar';
import Navbar from './components/Navbar';
import { AuthProvider, useAuth } from './context/AuthContext';
import Login from './pages/Login';

// Pages
import Dashboard from './pages/Dashboard';
import UsersPage from './pages/Users';
import UserDetailPage from './pages/UserDetail';
import CRMPage from './pages/CRM';
import ProfilesPage from './pages/Profiles';
import PaymentsPage from './pages/Payments';
import SubscriptionsPage from './pages/Subscriptions';
import GiftsPage from './pages/Gifts';
import SettingsPage from './pages/Settings';
import VipPage from './pages/Vip';
import ChatsPage from './pages/Chats';
import ReportsPage from './pages/Reports';
import QuickRepliesPage from './pages/QuickReplies';
import VoiceMessagesPage from './pages/VoiceMessages';
import SocialPage from './pages/Social';
import AnalyticsPage from './pages/Analytics';
import NotificationsPage from './pages/Notifications';
import CampaignsPage from './pages/Campaigns';
import RetentionPage from './pages/Retention';
import FakeSchedulerPage from './pages/FakeScheduler';
import AutomationsPage from './pages/Automations';
import AdminManagement from './pages/AdminManagement';
import MaintenancePage from './pages/Maintenance';
import MinesGameAdmin from './pages/MinesGameAdmin';
import AgencyPayoutsPage from './pages/AgencyPayouts';
import ModeratorDashboard from './pages/ModeratorDashboard';
import StaffDashboard from './pages/StaffDashboard';
import StaffActivity from './pages/StaffActivity';
import ReferralsPage from './pages/Referrals';
import AffiliateDashboard from './pages/AffiliateDashboard';
import SplashIntro from './components/SplashIntro';
import HeartLoader from './components/HeartLoader';
import PaymentSoundListener from './components/PaymentSoundListener';
import MessageSoundListener from './components/MessageSoundListener';
import StaffSaleCelebration from './components/StaffSaleCelebration';
import PanelPresenceListener from './components/PanelPresenceListener';
import WithdrawalsPage from './pages/Withdrawals';
import { canAccessChatsRole, normalizeRole, useIsPhone } from './utils/mobile';

// Placeholder Pages
const Placeholder = ({ title }) => (
    <div className="p-8">
        <h2 className="text-3xl font-black text-white">{title}</h2>
        <p className="text-slate-500 mt-4">Bu sayfa yakında eklenecek.</p>
    </div>
);

const Home = () => {
    const { user } = useAuth();
    const isPhone = useIsPhone();
    const role = normalizeRole(user?.role);

    if (isPhone && canAccessChatsRole(role)) {
        return <Navigate to="/chats" replace />;
    }
    if (role === 'moderator') {
        return <ModeratorDashboard />;
    }
    if (role === 'admin' || role === 'super_admin') {
        return <Dashboard />;
    }
    if (role === 'affiliater') {
        return <AffiliateDashboard />;
    }
    return <StaffDashboard />;
};

const ProtectedRoute = ({ allowedRoles }) => {
    const { user, token, loading } = useAuth();

    if (loading) return <div className="min-h-screen bg-[#05060f] flex items-center justify-center"><HeartLoader size={58} label="Yükleniyor..." /></div>;

    if (!token || !user) {
        return <Navigate to="/login" replace />;
    }

    if (allowedRoles && !allowedRoles.includes(normalizeRole(user.role))) {
        return (
            <div className="p-8 text-white">
                <h2 className="text-2xl font-bold text-red-500">Yetkisiz Erişim</h2>
                <p>Bu sayfayı görüntüleme yetkiniz yok.</p>
            </div>
        );
    }

    return <Outlet />;
};

const Layout = () => {
    const location = useLocation();
    const { user } = useAuth();
    const isPhone = useIsPhone();
    const [sidebarCollapsed, setSidebarCollapsed] = React.useState(() => {
        try {
            return localStorage.getItem('falka_sidebar_collapsed') === '1';
        } catch {
            return false;
        }
    });
    const toggleSidebarCollapsed = React.useCallback(() => {
        setSidebarCollapsed((prev) => {
            const next = !prev;
            try {
                localStorage.setItem('falka_sidebar_collapsed', next ? '1' : '0');
            } catch {}
            return next;
        });
    }, []);
    const isChatsPage = location.pathname === '/chats' || location.pathname === '/formatted-chats';
    const isAdminOverview = location.pathname === '/';
    const canViewChats = canAccessChatsRole(user?.role);

    if (isPhone && !isChatsPage && canViewChats) {
        return <Navigate to="/chats" replace />;
    }

    return (
        <div className={`${isAdminOverview ? 'bg-[#080b1c]' : 'bg-[#05060f]'} transition-colors duration-500 min-h-screen text-white flex relative overflow-hidden`}>
            {/* Global Background Aurora Effect: full vibrant mesh ONLY on Genel Bakış, darker eye-friendly glow on all other pages */}
            <div className="fixed inset-0 pointer-events-none overflow-hidden">
                {isAdminOverview ? (
                    <>
                        {/* Base radial depth */}
                        <div
                            className="absolute inset-0"
                            style={{
                                background:
                                    'radial-gradient(62% 52% at 22% 8%, rgba(79, 70, 229, 0.44) 0%, rgba(67, 56, 202, 0.18) 42%, transparent 72%), ' +
                                    'radial-gradient(50% 48% at 88% 12%, rgba(20, 184, 166, 0.38) 0%, rgba(13, 148, 136, 0.16) 44%, transparent 74%), ' +
                                    'radial-gradient(54% 48% at 54% 96%, rgba(162, 28, 175, 0.34) 0%, rgba(136, 19, 55, 0.16) 45%, transparent 76%), ' +
                                    'radial-gradient(42% 40% at 8% 72%, rgba(99, 102, 241, 0.28) 0%, transparent 72%), ' +
                                    'linear-gradient(145deg, #0b0e24 0%, #090d1f 48%, #0c0a1d 100%)',
                            }}
                        />
                        {/* Soft breathing aurora orbs for subtle live depth */}
                        <div className="absolute -top-[16%] left-[10%] w-[44%] h-[50%] bg-violet-600/[0.26] blur-[130px] rounded-full animate-aurora" />
                        <div className="absolute -top-[12%] right-[-6%] w-[42%] h-[48%] bg-teal-400/[0.22] blur-[135px] rounded-full animate-aurora" style={{ animationDelay: '-4s' }} />
                        <div className="absolute bottom-[-18%] left-[30%] w-[46%] h-[44%] bg-fuchsia-600/[0.22] blur-[140px] rounded-full animate-aurora" style={{ animationDelay: '-8s' }} />
                    </>
                ) : isChatsPage ? (
                    <>
                        {/* Dimmed dark aurora for Sohbetler so long sessions stay easy on the eyes */}
                        <div
                            className="absolute inset-0"
                            style={{
                                background:
                                    'radial-gradient(54% 46% at 14% 10%, rgba(79, 70, 229, 0.16) 0%, rgba(67, 56, 202, 0.06) 44%, transparent 74%), ' +
                                    'radial-gradient(44% 42% at 90% 14%, rgba(20, 184, 166, 0.11) 0%, rgba(13, 148, 136, 0.04) 44%, transparent 74%), ' +
                                    'radial-gradient(48% 42% at 54% 96%, rgba(162, 28, 175, 0.11) 0%, transparent 72%), ' +
                                    'linear-gradient(145deg, #060813 0%, #05060f 52%, #070612 100%)',
                            }}
                        />
                        <div className="absolute -top-[16%] left-[8%] w-[40%] h-[46%] bg-violet-600/[0.08] blur-[140px] rounded-full animate-aurora" />
                        <div className="absolute -top-[12%] right-[-6%] w-[38%] h-[44%] bg-teal-400/[0.06] blur-[145px] rounded-full animate-aurora" style={{ animationDelay: '-4s' }} />
                        <div className="absolute bottom-[-18%] left-[30%] w-[42%] h-[40%] bg-fuchsia-600/[0.06] blur-[150px] rounded-full animate-aurora" style={{ animationDelay: '-8s' }} />
                    </>
                ) : (
                    <>
                        {/* Subtle dimmed left-edge indigo/violet glow for other pages */}
                        <div
                            className="absolute inset-0"
                            style={{
                                background:
                                    'radial-gradient(36% 52% at 6% 12%, rgba(79, 70, 229, 0.15) 0%, rgba(67, 56, 202, 0.05) 46%, transparent 72%), ' +
                                    'radial-gradient(30% 44% at 6% 76%, rgba(99, 102, 241, 0.10) 0%, transparent 70%), ' +
                                    'linear-gradient(145deg, #05060f 0%, #04050c 100%)',
                            }}
                        />
                        <div className="absolute top-[-10%] left-[-10%] w-[46%] h-[46%] bg-rose-600/[0.03] blur-[150px] rounded-full animate-aurora" />
                        <div className="absolute bottom-[-10%] right-[-10%] w-[46%] h-[46%] bg-fuchsia-700/[0.03] blur-[150px] rounded-full animate-aurora" style={{ animationDelay: '-5s' }} />
                    </>
                )}
            </div>

            <Sidebar collapsed={sidebarCollapsed} onToggleCollapse={toggleSidebarCollapsed} starloomGlass />
            <PanelPresenceListener />
            <PaymentSoundListener />
            <MessageSoundListener />
            <StaffSaleCelebration />
            <main className={`flex-1 ${isPhone ? 'ml-0' : sidebarCollapsed ? 'ml-0 md:ml-[90px]' : 'ml-0 md:ml-[272px]'} transition-[margin] duration-200 min-h-screen flex flex-col relative z-10 w-full min-w-0`}>
                {!isChatsPage && !isPhone && !isAdminOverview && <Navbar />}
                {isChatsPage ? (
                    <div key={location.pathname} className="flex-1 overflow-x-hidden flex flex-col">
                        <Outlet />
                    </div>
                ) : (
                    <motion.div
                        key={location.pathname}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="flex-1 overflow-x-hidden flex flex-col"
                    >
                        <Outlet />
                    </motion.div>
                )}
                {!isChatsPage && !isPhone && (
                    <footer className="hidden md:block p-10 text-center text-[11px] font-black uppercase tracking-[0.3em] text-slate-800 border-t border-white/5">
                        &copy; 2024 Falka Software Admin Dashboard • Premium Management Console
                    </footer>
                )}
            </main>
        </div>
    );
};

function App() {
    const [showSplash, setShowSplash] = React.useState(true);

    if (showSplash) {
        return <SplashIntro onComplete={() => setShowSplash(false)} />;
    }

    return (
        <AuthProvider>
            <BrowserRouter basename="/">
                <Routes>
                    <Route path="/login" element={<Login />} />

                    {/* Protected Area */}
                    <Route element={<ProtectedRoute />}>
                        <Route element={<Layout />}>
                            <Route path="/" element={<Home />} />

                            {/* General Reports - Restricted to Admin/Moderator/Operator/Staff/Affiliater */}
                            <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin', 'moderator', 'operator', 'staff', 'affiliater']} />}>
                                <Route path="/reports" element={<ReportsPage />} />
                            </Route>

                            {/* Admin/Manager Only Routes */}
                            <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin']} />}>
                                <Route path="/admin-users" element={<AdminManagement />} />
                                <Route path="/admins" element={<AdminManagement />} />
                                <Route path="/operators" element={<AdminManagement />} />
                                <Route path="/agency-payouts" element={<AgencyPayoutsPage />} />
                                <Route path="/staff-activity" element={<StaffActivity />} />
                                <Route path="/referrals" element={<ReferralsPage />} />
                                <Route path="/maintenance" element={<MaintenancePage />} />
                                <Route path="/mines-game" element={<MinesGameAdmin />} />
                                <Route path="/users" element={<UsersPage />} />
                                <Route path="/users/:userId" element={<UserDetailPage />} />
                                <Route path="/crm" element={<CRMPage />} />
                                <Route path="/withdrawals" element={<WithdrawalsPage />} />
                                <Route path="/analytics" element={<AnalyticsPage />} />
                                <Route path="/notifications" element={<NotificationsPage />} />
                                <Route path="/campaigns" element={<CampaignsPage />} />
                                <Route path="/fake-scheduler" element={<FakeSchedulerPage />} />
                                <Route path="/settings" element={<SettingsPage />} />
                            </Route>

                            {/* Chats & Messaging Tools */}
                            <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin', 'moderator', 'operator', 'staff']} />}>
                                <Route path="/formatted-chats" element={<ChatsPage />} />
                                <Route path="/chats" element={<ChatsPage />} />
                                <Route path="/quick-replies" element={<QuickRepliesPage />} />
                                <Route path="/voice-messages" element={<VoiceMessagesPage />} />
                            </Route>

                            {/* Moderator + Admin Allowed Management Pages */}
                            <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin', 'moderator']} />}>
                                <Route path="/profiles" element={<ProfilesPage />} />
                                <Route path="/payments" element={<PaymentsPage />} />
                                <Route path="/subscriptions" element={<SubscriptionsPage />} />
                                <Route path="/social" element={<SocialPage />} />
                                <Route path="/gifts" element={<GiftsPage />} />
                                <Route path="/vip" element={<VipPage />} />
                                <Route path="/retention" element={<RetentionPage />} />
                                <Route path="/automations" element={<AutomationsPage />} />
                                <Route path="/locked-photos" element={<AutomationsPage initialTab="locked-photos" />} />
                            </Route>

                            {/* Fallback */}
                            <Route path="*" element={<Navigate to="/" replace />} />
                        </Route>
                    </Route>
                </Routes>
            </BrowserRouter>
        </AuthProvider>
    );
}

export default App;
