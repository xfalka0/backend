import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
    Coins,
    Play,
    Power,
    Settings2,
    Send,
    AlertCircle,
    Check,
    X,
    Clock,
    TrendingUp,
    Loader2,
    RotateCcw,
    Smartphone,
    Users,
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

const minutesToTimeStr = (totalMin) => {
    const m = Math.max(0, Math.min(1439, Number(totalMin || 0)));
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    return `${hh}:${mm}`;
};

const timeStrToMinutes = (str, fallback) => {
    const parts = String(str || '').split(':');
    if (parts.length !== 2) return fallback;
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (isNaN(h) || isNaN(m)) return fallback;
    return Math.max(0, Math.min(1439, h * 60 + m));
};

const waveBadge = (wave, triggerType) => {
    if (triggerType === 'manual_test') {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/25">
                Test (D{wave})
            </span>
        );
    }
    const map = {
        1: { label: '1. Mesaj (Çağrı)', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/25' },
        2: { label: '2. Mesaj (Dürtme)', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/25' },
        3: { label: '3. Gün (+3g)', cls: 'bg-orange-500/15 text-orange-300 border-orange-500/25' },
        4: { label: '4. Son (+7g)', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/25' },
    };
    const item = map[wave] || map[1];
    return (
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${item.cls}`}>
            {item.label}
        </span>
    );
};

export default function CoinIdleTab() {
    const { token } = useAuth();
    const [loading, setLoading] = useState(true);
    const [summary, setSummary] = useState({});
    const [settings, setSettings] = useState(null);
    const [settingsForm, setSettingsForm] = useState(null);
    const [recentDeliveries, setRecentDeliveries] = useState([]);

    const [showSettings, setShowSettings] = useState(false);
    const [savingSettings, setSavingSettings] = useState(false);
    const [runningSweep, setRunningSweep] = useState(false);
    const [testTarget, setTestTarget] = useState('');
    const [testWave, setTestWave] = useState(1);
    const [testing, setTesting] = useState(false);
    const [feedback, setFeedback] = useState(null);

    const authHeaders = { Authorization: `Bearer ${token}` };

    const fetchData = async () => {
        try {
            const res = await axios.get(`${API_URL}/api/admin/coin-idle`, { headers: authHeaders });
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
                `${API_URL}/api/admin/coin-idle/settings`,
                { is_enabled: !settings.is_enabled },
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setFeedback({
                type: 'success',
                text: res.data.is_enabled
                    ? 'Coinli pasif kullanıcı otomasyonu açıldı.'
                    : 'Coinli pasif kullanıcı otomasyonu duraklatıldı.',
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
                `${API_URL}/api/admin/coin-idle/settings`,
                settingsForm,
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setShowSettings(false);
            setFeedback({ type: 'success', text: 'Ayarlar ve mesaj havuzları kaydedildi.' });
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Ayarlar kaydedilemedi.' });
        } finally {
            setSavingSettings(false);
        }
    };

    const handleRunSweep = async (ignoreWindow = false) => {
        setRunningSweep(true);
        setFeedback(null);
        try {
            const res = await axios.post(
                `${API_URL}/api/admin/coin-idle/run-sweep`,
                { ignoreWindow },
                { headers: authHeaders }
            );
            const r = res.data?.result || {};
            if (r.skipped) {
                setFeedback({
                    type: 'info',
                    text: r.skipped === 'outside_time_window'
                        ? 'Şu an gönderim saat penceresi (TR) dışında olduğu için atlandı.'
                        : `Tarama atlandı: ${r.skipped}`,
                });
            } else {
                const wc = r.waveCounts || {};
                setFeedback({
                    type: 'success',
                    text: `Tarama tamamlandı: ${r.sentCount || 0} mesaj gönderildi (D1:${wc[1] || 0}, D2:${wc[2] || 0}, D3:${wc[3] || 0}, D4:${wc[4] || 0})${r.uninstalledSkipped ? ` · ${r.uninstalledSkipped} silinmiş uygulama atlandı` : ''}.`,
                });
            }
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Tarama çalıştırılamadı.' });
        } finally {
            setRunningSweep(false);
        }
    };

    const handleTestSend = async (e) => {
        e.preventDefault();
        if (!testTarget.trim()) return;
        setTesting(true);
        setFeedback(null);
        try {
            const res = await axios.post(
                `${API_URL}/api/admin/coin-idle/test-send`,
                { target: testTarget.trim(), wave: testWave },
                { headers: authHeaders }
            );
            const r = res.data?.result || {};
            setFeedback({
                type: 'success',
                text: `Test (Dalga ${r.wave}) [${r.operatorName}] üzerinden gönderildi: "${r.messageText}"`,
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
                <HeartLoader size={52} label="Coinli pasif otomasyonu yükleniyor..." />
            </div>
        );
    }

    const totalSent = Number(summary.total_sent || 0);
    const uniqueUsers = Number(summary.unique_users_reached || 0);
    const returnedUsers = Number(summary.returned_users || 0);

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3 mb-1.5">
                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
                            <Coins size={20} className="text-white" />
                        </div>
                        <h2 className="text-2xl font-black text-white tracking-tight">Coinli Pasif Kullanıcı</h2>
                    </div>
                    <p className="text-slate-400 text-sm">
                        Coin satın almış, bakiyesi {'>'} {settings?.min_coin_balance ?? 10} olup en az {settings?.min_inactive_hours ?? 24} saattir girmeyenlere son konuştuğu profilden mesaj + push atar; silinmiş uygulamaları otomatik eler.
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
                        Ayarlar & Mesaj Havuzu
                    </button>

                    <button
                        type="button"
                        onClick={() => handleRunSweep(false)}
                        disabled={runningSweep}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold text-xs flex items-center gap-2 transition-all shadow-lg shadow-emerald-950/35 disabled:opacity-50"
                    >
                        {runningSweep ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                        Şimdi Tara
                    </button>
                </div>
            </div>

            {feedback && (
                <div
                    className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-sm font-medium ${
                        feedback.type === 'error'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : feedback.type === 'info'
                            ? 'bg-blue-500/10 border-blue-500/30 text-blue-300'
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
                            <Settings2 size={18} className="text-emerald-400" />
                            Hedefleme, Saat Penceresi & Mesaj Havuzları
                        </h3>
                        <button type="button" onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-white">
                            <X size={18} />
                        </button>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 text-xs">
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">Min Coin (&gt; X)</label>
                            <input
                                type="number"
                                min="0"
                                max="10000"
                                value={settingsForm.min_coin_balance}
                                onChange={(e) => setSettingsForm({ ...settingsForm, min_coin_balance: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">Min Pasif (Saat)</label>
                            <input
                                type="number"
                                min="1"
                                max="720"
                                value={settingsForm.min_inactive_hours}
                                onChange={(e) => setSettingsForm({ ...settingsForm, min_inactive_hours: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">Başlangıç (TR)</label>
                            <input
                                type="time"
                                value={minutesToTimeStr(settingsForm.active_start_minute)}
                                onChange={(e) =>
                                    setSettingsForm({
                                        ...settingsForm,
                                        active_start_minute: timeStrToMinutes(e.target.value, settingsForm.active_start_minute),
                                    })
                                }
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">Bitiş (TR)</label>
                            <input
                                type="time"
                                value={minutesToTimeStr(settingsForm.active_end_minute)}
                                onChange={(e) =>
                                    setSettingsForm({
                                        ...settingsForm,
                                        active_end_minute: timeStrToMinutes(e.target.value, settingsForm.active_end_minute),
                                    })
                                }
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">2. Mesaj (dk)</label>
                            <input
                                type="number"
                                min="60"
                                max="1440"
                                value={settingsForm.wave2_delay_minutes}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave2_delay_minutes: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">3. Mesaj (Gün)</label>
                            <input
                                type="number"
                                min="1"
                                max="30"
                                value={settingsForm.wave3_delay_days}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave3_delay_days: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">4. Son (Gün)</label>
                            <input
                                type="number"
                                min="1"
                                max="60"
                                value={settingsForm.wave4_delay_days}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave4_delay_days: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="font-bold text-blue-300">1. Aşama — İlk Çağrı Havuzu</span>
                                <span className="text-[10px] text-slate-500">Küçük harf & noktalamasız</span>
                            </div>
                            <textarea
                                rows={6}
                                value={(settingsForm.normal_templates || []).join('\n')}
                                onChange={(e) =>
                                    setSettingsForm({
                                        ...settingsForm,
                                        normal_templates: e.target.value.split('\n'),
                                    })
                                }
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white leading-relaxed"
                            />
                        </div>

                        <div className="p-4 rounded-2xl bg-slate-950/60 border border-white/5 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="font-bold text-amber-300">2-4. Aşama — Dürtme Havuzu</span>
                                <span className="text-[10px] text-slate-500">Küçük harf & noktalamasız</span>
                            </div>
                            <textarea
                                rows={6}
                                value={(settingsForm.nudge_templates || []).join('\n')}
                                onChange={(e) =>
                                    setSettingsForm({
                                        ...settingsForm,
                                        nudge_templates: e.target.value.split('\n'),
                                    })
                                }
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
                            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                        >
                            {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                            Ayarları Kaydet
                        </button>
                    </div>
                </form>
            )}

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Toplam Gönderim</span>
                        <Send size={15} className="text-emerald-400" />
                    </div>
                    <div className="text-2xl font-black text-white">{totalSent}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                        Bugün: {summary.today_sent || 0} · {uniqueUsers} kişi
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Dalga Dağılımı</span>
                        <Clock size={15} className="text-blue-400" />
                    </div>
                    <div className="text-sm font-black text-white mt-1">
                        D1:{summary.wave1_sent || 0} · D2:{summary.wave2_sent || 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                        +3g:{summary.wave3_sent || 0} · +7g:{summary.wave4_sent || 0}
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Geri Dönenler</span>
                        <RotateCcw size={15} className="text-cyan-400" />
                    </div>
                    <div className="text-2xl font-black text-cyan-400">{returnedUsers}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                        Kişi dönüş oranı %{summary.return_rate_pct || 0}
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Harcanan Coin</span>
                        <Coins size={15} className="text-amber-400" />
                    </div>
                    <div className="text-2xl font-black text-amber-400">
                        {Math.round(Number(summary.total_spent_coins_after || 0)).toLocaleString('tr-TR')}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">Mesaj sonrası harcama</div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Yeni Alım & Ciro</span>
                        <TrendingUp size={15} className="text-rose-400" />
                    </div>
                    <div className="text-2xl font-black text-rose-400">
                        ₺{Number(summary.total_new_revenue || 0).toLocaleString('tr-TR')}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                        {summary.total_new_purchases || 0} yeni coin alımı
                    </div>
                </div>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-2xl p-4">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-semibold mb-2">
                        <span>Kuyruk & Durum</span>
                        <Users size={15} className="text-purple-400" />
                    </div>
                    <div className="text-2xl font-black text-white">{summary.eligible_waiting || 0}</div>
                    <div className="text-[11px] text-slate-400 mt-1 space-y-0.5">
                        <div className="flex items-center gap-1 text-rose-300/90">
                            <Smartphone size={11} />
                            Silmiş (UNREGISTERED): {summary.uninstalled_count || 0}
                        </div>
                        <div>İzin Yok (Token Yok): {summary.no_permission_count || 0}</div>
                        <div className="text-amber-300/90">Ayarlardan Kapalı: {summary.notifications_disabled_count || 0}</div>
                    </div>
                </div>
            </div>

            {/* Test Send & Rules Strip */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <form
                    onSubmit={handleTestSend}
                    className="lg:col-span-2 bg-[#090b16]/85 border border-white/[0.07] rounded-3xl p-5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
                >
                    <div className="flex-1">
                        <label className="block text-xs font-bold text-slate-300 mb-1.5">
                            Manuel Test Gönderimi (Kullanıcı ID veya Kullanıcı Adı)
                        </label>
                        <input
                            type="text"
                            value={testTarget}
                            onChange={(e) => setTestTarget(e.target.value)}
                            placeholder="Örn: ahmet123 veya user UUID"
                            className="w-full bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-600"
                        />
                    </div>
                    <div className="w-full sm:w-44">
                        <label className="block text-xs font-bold text-slate-300 mb-1.5">Aşama</label>
                        <select
                            value={testWave}
                            onChange={(e) => setTestWave(Number(e.target.value))}
                            className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
                        >
                            <option value={1}>1. Çağrı Mesajı</option>
                            <option value={2}>2. Dürtme (+3s)</option>
                            <option value={3}>3. Dürtme (+3g)</option>
                            <option value={4}>4. Son Dürtme (+7g)</option>
                        </select>
                    </div>
                    <button
                        type="submit"
                        disabled={testing || !testTarget.trim()}
                        className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                        Test At
                    </button>
                </form>

                <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-3xl p-5 text-xs text-slate-400 space-y-1.5">
                    <div className="text-white font-bold flex items-center gap-1.5">
                        <Clock size={14} className="text-emerald-400" />
                        Aktif Kural Özeti
                    </div>
                    <p>
                        Saat: <span className="text-white font-semibold">{minutesToTimeStr(settings?.active_start_minute)} – {minutesToTimeStr(settings?.active_end_minute)}</span> TR
                    </p>
                    <p>
                        Takvim: İlk gün 1. çağrı → +{Math.round((settings?.wave2_delay_minutes || 180) / 60)} saat dürtme → +{settings?.wave3_delay_days || 3} gün → +{settings?.wave4_delay_days || 7} gün ve dur.
                    </p>
                    <p className="text-emerald-400/90">
                        Push başarısız (`UNREGISTERED`) ise sohbet mesajı yazılmaz.
                    </p>
                </div>
            </div>

            {/* Recent Deliveries Table */}
            <div className="bg-[#090b16]/85 border border-white/[0.07] rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                    <h3 className="text-sm font-black uppercase tracking-wider text-slate-300">
                        Son Gönderimler & Dönüşüm Takibi
                    </h3>
                    <span className="text-xs text-slate-500">Son {recentDeliveries.length} kayıt</span>
                </div>

                {recentDeliveries.length === 0 ? (
                    <div className="p-10 text-center text-slate-500 text-sm">
                        Henüz gönderim yapılmadı.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-white/[0.02] text-slate-400 uppercase text-[10px]">
                                <tr>
                                    <th className="px-4 py-3">Tarih</th>
                                    <th className="px-4 py-3">Kullanıcı</th>
                                    <th className="px-4 py-3">Bakiye</th>
                                    <th className="px-4 py-3">Profil</th>
                                    <th className="px-4 py-3">Dalga</th>
                                    <th className="px-4 py-3">Gönderilen Mesaj</th>
                                    <th className="px-4 py-3">Dönüş & Harcama</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.04]">
                                {recentDeliveries.map((d) => {
                                    const spent = Math.round(Number(d.spent_coins_after || 0));
                                    const rev = Number(d.purchase_revenue_after || 0);
                                    return (
                                        <tr key={d.id} className="hover:bg-white/[0.02]">
                                            <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                                {formatDateTimeTR(d.created_at)}
                                            </td>
                                            <td className="px-4 py-3">
                                                <div className="font-bold text-white">{d.user_name || d.user_username || d.user_id}</div>
                                                <div className="text-[10px] text-slate-500">@{d.user_username}</div>
                                            </td>
                                            <td className="px-4 py-3 text-amber-300 font-bold whitespace-nowrap">
                                                {Math.round(Number(d.user_balance_at_send || 0))} → {Math.round(Number(d.current_balance || 0))}
                                            </td>
                                            <td className="px-4 py-3 text-slate-300">{d.operator_name || '-'}</td>
                                            <td className="px-4 py-3 whitespace-nowrap">{waveBadge(d.wave, d.trigger_type)}</td>
                                            <td className="px-4 py-3 text-slate-200 max-w-xs truncate" title={d.message_text}>
                                                {d.message_text}
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {d.returned_at ? (
                                                        <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 font-bold">
                                                            Döndü ({formatDateTimeTR(d.returned_at)})
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-500">Henüz dönmedi</span>
                                                    )}
                                                    {spent > 0 && (
                                                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/25 font-bold">
                                                            -{spent} coin
                                                        </span>
                                                    )}
                                                    {rev > 0 && (
                                                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-bold">
                                                            +₺{rev.toLocaleString('tr-TR')}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
