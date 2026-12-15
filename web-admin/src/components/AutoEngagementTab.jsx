import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
    Zap,
    Play,
    Power,
    Settings2,
    Send,
    AlertCircle,
    Check,
    X,
    Clock,
    MessageSquare,
    Users,
    Loader2,
    Activity,
    Info,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import HeartLoader from './HeartLoader';

const API_URL = '';

const formatDateTimeTR = (val) => {
    if (!val) return '-';
    try {
        return new Date(val).toLocaleString('tr-TR', {
            timeZone: 'Europe/Istanbul',
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return val;
    }
};

const triggerBadge = (wave, triggerType) => {
    if (triggerType === 'manual_test') {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/25">
                Test (D{wave || 1})
            </span>
        );
    }
    if (triggerType === 'welcome_wave') {
        const colors = {
            1: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
            2: 'bg-blue-500/15 text-blue-300 border-blue-500/25',
            3: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/25',
            4: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
            5: 'bg-rose-500/15 text-rose-300 border-rose-500/25',
        };
        const labels = {
            1: '1. Anında',
            2: '2. (2-3dk)',
            3: '3. (5-10dk)',
            4: '4. (+30dk)',
            5: '5. (+30dk)',
        };
        return (
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${colors[wave] || colors[1]}`}>
                {labels[wave] || `Dalga ${wave}`}
            </span>
        );
    }
    if (triggerType === 'zero_coin_nudge') {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/15 text-orange-300 border border-orange-500/25">
                0 Coin Dürtme
            </span>
        );
    }
    if (triggerType === 'offline_hook') {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                Offline Kanca
            </span>
        );
    }
    return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/15 text-slate-300 border border-slate-500/25">
            Devam Akışı
        </span>
    );
};

export default function AutoEngagementTab() {
    const { token } = useAuth();
    const [loading, setLoading] = useState(true);
    const [summary, setSummary] = useState({});
    const [settings, setSettings] = useState(null);
    const [settingsForm, setSettingsForm] = useState(null);
    const [recentDeliveries, setRecentDeliveries] = useState([]);

    const [showSettings, setShowSettings] = useState(false);
    const [savingSettings, setSavingSettings] = useState(false);
    const [runningOffline, setRunningOffline] = useState(false);
    const [testTarget, setTestTarget] = useState('');
    const [testWave, setTestWave] = useState(1);
    const [testing, setTesting] = useState(false);
    const [feedback, setFeedback] = useState(null);

    const authHeaders = { Authorization: `Bearer ${token}` };

    const fetchData = async () => {
        try {
            const res = await axios.get(`${API_URL}/api/admin/auto-engagement`, { headers: authHeaders });
            setSummary(res.data.summary || {});
            setSettings(res.data.settings || null);
            setSettingsForm(res.data.settings || null);
            setRecentDeliveries(res.data.recentDeliveries || []);
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Veriler yüklenemedi.' });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    const toggleEnabled = async () => {
        if (!settings) return;
        try {
            const res = await axios.put(
                `${API_URL}/api/admin/auto-engagement/settings`,
                { is_enabled: !settings.is_enabled },
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setFeedback({
                type: 'success',
                text: res.data.is_enabled
                    ? 'Yeni kullanıcı karşılama otomasyonu açıldı.'
                    : 'Yeni kullanıcı karşılama otomasyonu duraklatıldı.',
            });
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Ayar güncellenemedi.' });
        }
    };

    const handleSaveSettings = async (e) => {
        e.preventDefault();
        if (!settingsForm) return;
        setSavingSettings(true);
        setFeedback(null);
        try {
            const res = await axios.put(
                `${API_URL}/api/admin/auto-engagement/settings`,
                settingsForm,
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setShowSettings(false);
            setFeedback({ type: 'success', text: 'Zamanlama ve mesaj havuzları kaydedildi.' });
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Ayarlar kaydedilemedi.' });
        } finally {
            setSavingSettings(false);
        }
    };

    const handleRunOfflineHook = async () => {
        setRunningOffline(true);
        setFeedback(null);
        try {
            const res = await axios.post(
                `${API_URL}/api/admin/auto-engagement/run-offline-hook`,
                {},
                { headers: authHeaders }
            );
            const r = res.data?.result || {};
            setFeedback({
                type: 'success',
                text: `Offline kanca taraması tamamlandı: ${r.processed || 0} aday incelendi, ${r.sent || 0} push/mesaj gönderildi.`,
            });
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Tarama çalıştırılamadı.' });
        } finally {
            setRunningOffline(false);
        }
    };

    const handleTestSend = async (e) => {
        e.preventDefault();
        if (!testTarget.trim()) return;
        setTesting(true);
        setFeedback(null);
        try {
            const res = await axios.post(
                `${API_URL}/api/admin/auto-engagement/test-send`,
                { target: testTarget.trim(), wave: testWave },
                { headers: authHeaders }
            );
            const r = res.data?.result || {};
            setFeedback({
                type: 'success',
                text: `Test (Dalga ${r.wave || testWave}) [${r.operatorName}] üzerinden gönderildi: "${r.messageText}"`,
            });
            setTestTarget('');
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Test mesajı gönderilemedi.' });
        } finally {
            setTesting(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[50vh]">
                <HeartLoader size={52} label="Yeni kullanıcı karşılama yükleniyor..." />
            </div>
        );
    }

    const totalSent = Number(summary.total_sent || 0);
    const uniqueUsers = Number(summary.unique_users_reached || 0);

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3 mb-1.5">
                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-violet-500/20">
                            <Zap size={20} className="text-white" />
                        </div>
                        <h2 className="text-2xl font-black text-white tracking-tight">Yeni Kullanıcı Karşılama</h2>
                    </div>
                    <p className="text-slate-400 text-sm">
                        Yeni kayıt olan kullanıcı profil adımını (onboarding) bitirip ana sayfaya düştüğü anda farklı kadın operatörlerden 5 dalga doğal sohbet başlatır.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <button
                        type="button"
                        onClick={toggleEnabled}
                        className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 border transition-all ${
                            settings?.is_enabled
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25'
                                : 'bg-rose-500/15 border-rose-500/30 text-rose-300 hover:bg-rose-500/25'
                        }`}
                    >
                        <Power size={15} />
                        {settings?.is_enabled ? 'Otomasyon Açık' : 'Otomasyon Kapalı'}
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowSettings(!showSettings)}
                        className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold text-xs flex items-center gap-2 transition-all"
                    >
                        <Settings2 size={15} />
                        Zamanlama & Havuzlar
                    </button>

                    <button
                        type="button"
                        onClick={handleRunOfflineHook}
                        disabled={runningOffline}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 hover:from-violet-400 hover:to-fuchsia-500 text-white font-bold text-xs flex items-center gap-2 transition-all shadow-lg shadow-violet-950/35 disabled:opacity-50"
                    >
                        {runningOffline ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                        Offline Kancayı Tara
                    </button>
                </div>
            </div>

            {/* Explanation Card */}
            <div className="bg-violet-500/[0.06] border border-violet-500/20 rounded-3xl p-5 space-y-3 text-xs text-slate-300">
                <div className="flex items-center gap-2 text-violet-300 font-black uppercase tracking-wider text-[11px]">
                    <Info size={15} />
                    Bu Otomasyon Nedir & Nasıl Çalışır?
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div className="p-3 rounded-2xl bg-slate-950/60 border border-white/5">
                        <div className="text-emerald-300 font-bold mb-1">1. Mesaj · Anında</div>
                        <div className="text-slate-400">Kayıt sonrası ana sayfaya düşünce ~{settings?.wave1_delay_seconds ?? 2} sn içinde ilk selam düşer.</div>
                    </div>
                    <div className="p-3 rounded-2xl bg-slate-950/60 border border-white/5">
                        <div className="text-blue-300 font-bold mb-1">2. Mesaj · 2–3 Dakika</div>
                        <div className="text-slate-400">{Math.round((settings?.wave2_min_seconds ?? 120) / 60)}–{Math.round((settings?.wave2_max_seconds ?? 180) / 60)} dk sonra farklı bir profilden ikinci mesaj gelir.</div>
                    </div>
                    <div className="p-3 rounded-2xl bg-slate-950/60 border border-white/5">
                        <div className="text-cyan-300 font-bold mb-1">3. Mesaj · 5–10 Dakika</div>
                        <div className="text-slate-400">{Math.round((settings?.wave3_min_seconds ?? 300) / 60)}–{Math.round((settings?.wave3_max_seconds ?? 600) / 60)} dk sonra yeni bir profilden üçüncü mesaj atılır.</div>
                    </div>
                    <div className="p-3 rounded-2xl bg-slate-950/60 border border-white/5">
                        <div className="text-amber-300 font-bold mb-1">4. & 5. Mesaj · +30 Dakika</div>
                        <div className="text-slate-400">Uygulamada kaldıkça {settings?.wave4_delay_minutes ?? 30} dk ve ardından {settings?.wave5_delay_minutes ?? 30} dk sonra farklı profillerden gelir.</div>
                    </div>
                    <div className="p-3 rounded-2xl bg-slate-950/60 border border-white/5">
                        <div className="text-fuchsia-300 font-bold mb-1">Ek Korumalar & Kanca</div>
                        <div className="text-slate-400">Aynı operatör asla 2. kez yazmaz; 0 coin dürtmesi ve 2 saat pasif kalanlara offline kanca aktif.</div>
                    </div>
                </div>
            </div>

            {feedback && (
                <div
                    className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-sm font-medium ${
                        feedback.type === 'error'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    }`}
                >
                    <div className="flex items-center gap-2">
                        <AlertCircle size={17} />
                        <span>{feedback.text}</span>
                    </div>
                    <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
                        <X size={16} />
                    </button>
                </div>
            )}

            {/* Settings & Templates Drawer */}
            {showSettings && settingsForm && (
                <form
                    onSubmit={handleSaveSettings}
                    className="bg-[#090b16]/85 border border-white/[0.07] rounded-3xl p-6 space-y-6 backdrop-blur-xl"
                >
                    <div className="flex items-center justify-between">
                        <h3 className="text-lg font-bold text-white flex items-center gap-2">
                            <Settings2 size={18} className="text-violet-400" />
                            5 Dalga Zamanlama & Mesaj Havuzları
                        </h3>
                        <button type="button" onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-white">
                            <X size={18} />
                        </button>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 text-xs">
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">1. Dalga (sn)</label>
                            <input
                                type="number"
                                min="1"
                                max="300"
                                value={settingsForm.wave1_delay_seconds}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave1_delay_seconds: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">2. Dalga Min (sn)</label>
                            <input
                                type="number"
                                min="10"
                                max="3600"
                                value={settingsForm.wave2_min_seconds}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave2_min_seconds: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">2. Dalga Max (sn)</label>
                            <input
                                type="number"
                                min="10"
                                max="3600"
                                value={settingsForm.wave2_max_seconds}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave2_max_seconds: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">3. Dalga Min (sn)</label>
                            <input
                                type="number"
                                min="30"
                                max="7200"
                                value={settingsForm.wave3_min_seconds}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave3_min_seconds: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">3. Dalga Max (sn)</label>
                            <input
                                type="number"
                                min="30"
                                max="7200"
                                value={settingsForm.wave3_max_seconds}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave3_max_seconds: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">4. Dalga (dk)</label>
                            <input
                                type="number"
                                min="1"
                                max="240"
                                value={settingsForm.wave4_delay_minutes}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave4_delay_minutes: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">5. Dalga (dk)</label>
                            <input
                                type="number"
                                min="1"
                                max="240"
                                value={settingsForm.wave5_delay_minutes}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave5_delay_minutes: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-6 text-xs text-slate-300">
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={Boolean(settingsForm.continue_ongoing)}
                                onChange={(e) => setSettingsForm({ ...settingsForm, continue_ongoing: e.target.checked })}
                            />
                            5. dalgadan sonra uygulama açıksa sakin akışa (20–30 dk) devam et
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={Boolean(settingsForm.zero_coin_nudge_enabled)}
                                onChange={(e) => setSettingsForm({ ...settingsForm, zero_coin_nudge_enabled: e.target.checked })}
                            />
                            0 coin dürtmesi aktif
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={Boolean(settingsForm.offline_hook_enabled)}
                                onChange={(e) => setSettingsForm({ ...settingsForm, offline_hook_enabled: e.target.checked })}
                            />
                            2 saat pasiflere offline push kancası aktif
                        </label>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 space-y-2">
                            <div className="font-bold text-emerald-300">1–2. Dalga — İlk Tanışma Mesajları</div>
                            <textarea
                                rows={5}
                                value={(settingsForm.first_templates || []).join('\n')}
                                onChange={(e) => setSettingsForm({ ...settingsForm, first_templates: e.target.value.split('\n') })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white leading-relaxed"
                            />
                        </div>
                        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 space-y-2">
                            <div className="font-bold text-blue-300">3–5. Dalga & Devam Akışı Mesajları</div>
                            <textarea
                                rows={5}
                                value={(settingsForm.ongoing_templates || []).join('\n')}
                                onChange={(e) => setSettingsForm({ ...settingsForm, ongoing_templates: e.target.value.split('\n') })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white leading-relaxed"
                            />
                        </div>
                        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 space-y-2">
                            <div className="font-bold text-orange-300">0 Coin Dürtme Mesajları</div>
                            <textarea
                                rows={4}
                                value={(settingsForm.nudge_templates || []).join('\n')}
                                onChange={(e) => setSettingsForm({ ...settingsForm, nudge_templates: e.target.value.split('\n') })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white leading-relaxed"
                            />
                        </div>
                        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 space-y-2">
                            <div className="font-bold text-indigo-300">Offline Kanca Push Mesajları</div>
                            <textarea
                                rows={4}
                                value={(settingsForm.offline_templates || []).join('\n')}
                                onChange={(e) => setSettingsForm({ ...settingsForm, offline_templates: e.target.value.split('\n') })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white leading-relaxed"
                            />
                        </div>
                    </div>

                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setShowSettings(false)}
                            className="px-4 py-2 rounded-xl bg-white/5 text-slate-300 text-xs font-bold"
                        >
                            İptal
                        </button>
                        <button
                            type="submit"
                            disabled={savingSettings}
                            className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                        >
                            {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                            Ayarları Kaydet
                        </button>
                    </div>
                </form>
            )}

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Toplam Gönderim</span>
                        <Send size={15} className="text-violet-400" />
                    </div>
                    <div className="text-2xl font-black text-white">{totalSent}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                        Bugün: {summary.today_sent || 0} · {uniqueUsers} kullanıcı
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>5 Dalga Dağılımı</span>
                        <Clock size={15} className="text-emerald-400" />
                    </div>
                    <div className="text-sm font-black text-white mt-1">
                        D1:{summary.wave1_sent || 0} · D2:{summary.wave2_sent || 0} · D3:{summary.wave3_sent || 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                        D4:{summary.wave4_sent || 0} · D5:{summary.wave5_sent || 0}
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Cevap Veren</span>
                        <MessageSquare size={15} className="text-cyan-400" />
                    </div>
                    <div className="text-2xl font-black text-cyan-400">{summary.replied_users || 0}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                        Dönüş oranı %{summary.reply_rate_pct || 0}
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Ek Akışlar</span>
                        <Activity size={15} className="text-amber-400" />
                    </div>
                    <div className="text-sm font-black text-white mt-1">
                        Devam: {summary.ongoing_sent || 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                        0 Coin: {summary.nudge_sent || 0} · Offline: {summary.offline_sent || 0}
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Canlı Oturum</span>
                        <Users size={15} className="text-rose-400" />
                    </div>
                    <div className="text-2xl font-black text-white">{summary.active_sessions_count || 0}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                        Onboarding bekleyen: {summary.awaiting_onboarding || 0}
                    </div>
                </div>
            </div>

            {/* Test Send */}
            <form
                onSubmit={handleTestSend}
                className="bg-[#090b16]/85 border border-white/[0.07] rounded-3xl p-5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
            >
                <div className="flex-1">
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">
                        Manuel Test Gönderimi (Kullanıcı ID veya Kullanıcı Adı)
                    </label>
                    <input
                        type="text"
                        value={testTarget}
                        onChange={(e) => setTestTarget(e.target.value)}
                        placeholder="Örn: SMZKENAN3838_9846 veya user UUID"
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-600"
                    />
                </div>
                <div className="w-full sm:w-48">
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Dalga</label>
                    <select
                        value={testWave}
                        onChange={(e) => setTestWave(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
                    >
                        <option value={1}>1. Dalga (Anında)</option>
                        <option value={2}>2. Dalga (2-3 dk)</option>
                        <option value={3}>3. Dalga (5-10 dk)</option>
                        <option value={4}>4. Dalga (+30 dk)</option>
                        <option value={5}>5. Dalga (+30 dk)</option>
                    </select>
                </div>
                <button
                    type="submit"
                    disabled={testing || !testTarget.trim()}
                    className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                    {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    Test At
                </button>
            </form>

            {/* Recent Deliveries Table */}
            <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                    <h3 className="text-sm font-black uppercase tracking-wider text-slate-300">
                        Son Karşılama & Otomatik Mesajlar
                    </h3>
                    <span className="text-xs text-slate-500">Son {recentDeliveries.length} kayıt</span>
                </div>

                {recentDeliveries.length === 0 ? (
                    <div className="p-10 text-center text-slate-500 text-sm">
                        Henüz kayıtlı gönderim yok.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-white/[0.02] text-slate-400 uppercase text-[10px]">
                                <tr>
                                    <th className="px-4 py-3">Tarih</th>
                                    <th className="px-4 py-3">Kullanıcı</th>
                                    <th className="px-4 py-3">Profil</th>
                                    <th className="px-4 py-3">Dalga / Tür</th>
                                    <th className="px-4 py-3">Gönderilen Mesaj</th>
                                    <th className="px-4 py-3">Durum</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.04]">
                                {recentDeliveries.map((d) => (
                                    <tr key={d.id} className="hover:bg-white/[0.02]">
                                        <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                            {formatDateTimeTR(d.created_at)}
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="font-bold text-white">{d.user_name || d.user_username || d.user_id}</div>
                                            <div className="text-[10px] text-slate-500">@{d.user_username} · {Math.round(Number(d.user_balance || 0))} coin</div>
                                        </td>
                                        <td className="px-4 py-3 text-slate-300">{d.operator_name || '-'}</td>
                                        <td className="px-4 py-3 whitespace-nowrap">{triggerBadge(d.wave, d.trigger_type)}</td>
                                        <td className="px-4 py-3 text-slate-200 max-w-xs truncate" title={d.message_text}>
                                            {d.message_text}
                                        </td>
                                        <td className="px-4 py-3 whitespace-nowrap">
                                            {d.user_replied ? (
                                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-bold">
                                                    Cevap Verdi
                                                </span>
                                            ) : (
                                                <span className="text-slate-500">Okunmayı / Cevabı bekliyor</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

