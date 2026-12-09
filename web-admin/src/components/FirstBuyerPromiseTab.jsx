import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
    Sparkles,
    Play,
    Power,
    Settings2,
    Send,
    AlertCircle,
    Check,
    X,
    MapPin,
    Coins,
    Clock,
    TrendingUp,
    Loader2,
    MessageCircleHeart,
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

const waveBadge = (wave, triggerType) => {
    if (triggerType === 'manual_test') {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/25">
                Test (D{wave})
            </span>
        );
    }
    if (wave === 1) {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/25">
                1. Dalga
            </span>
        );
    }
    if (wave === 2) {
        return (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/25">
                2. Dalga
            </span>
        );
    }
    return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/25">
            3. Dalga
        </span>
    );
};

export default function FirstBuyerPromiseTab() {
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
            const res = await axios.get(`${API_URL}/api/admin/first-buyer-promise`, { headers: authHeaders });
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
                `${API_URL}/api/admin/first-buyer-promise/settings`,
                { is_enabled: !settings.is_enabled },
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setFeedback({
                type: 'success',
                text: res.data.is_enabled ? 'İlk alım vaat otomasyonu açıldı.' : 'İlk alım vaat otomasyonu duraklatıldı.',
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
                `${API_URL}/api/admin/first-buyer-promise/settings`,
                settingsForm,
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setShowSettings(false);
            setFeedback({ type: 'success', text: 'Vaat otomasyonu ayarları ve şablonlar kaydedildi.' });
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Kaydedilemedi.' });
        } finally {
            setSavingSettings(false);
        }
    };

    const handleRunSweep = async () => {
        setRunningSweep(true);
        setFeedback(null);
        try {
            const res = await axios.post(`${API_URL}/api/admin/first-buyer-promise/run-sweep`, {}, { headers: authHeaders });
            const r = res.data?.result || {};
            if (r.skipped) {
                setFeedback({ type: 'info', text: `Tarama atlandı (${r.skipped}).` });
            } else {
                const wc = r.waveCounts || {};
                setFeedback({
                    type: 'success',
                    text: `Tarama tamamlandı: ${r.sentCount || 0} gönderim (D1: ${wc[1] || 0}, D2: ${wc[2] || 0}, D3: ${wc[3] || 0}).`,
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
                `${API_URL}/api/admin/first-buyer-promise/test-send`,
                { target: testTarget.trim(), wave: Number(testWave) },
                { headers: authHeaders }
            );
            const r = res.data?.result || {};
            setFeedback({
                type: 'success',
                text: `Test gönderildi (${r.operatorName} -> ${res.data?.targetUser?.username}): "${r.messageText}"`,
            });
            setTestTarget('');
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Test gönderimi başarısız.' });
        } finally {
            setTesting(false);
        }
    };

    const updateTemplateLines = (waveKey, mode, textVal) => {
        const lines = textVal.split('\n');
        setSettingsForm((prev) => ({
            ...prev,
            templates: {
                ...(prev?.templates || {}),
                [waveKey]: {
                    ...(prev?.templates?.[waveKey] || {}),
                    [mode]: lines,
                },
            },
        }));
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[50vh]">
                <HeartLoader size={52} label="İlk alım vaatleri yükleniyor..." />
            </div>
        );
    }

    const totalSent = Number(summary.total_sent || 0);
    const totalConv = Number(summary.total_conversions || 0);
    const convPct = totalSent > 0 ? ((totalConv / totalSent) * 100).toFixed(1) : '0.0';

    return (
        <div className="space-y-6">
            {/* Header Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3 mb-1.5">
                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-rose-600 flex items-center justify-center shadow-lg shadow-amber-500/20">
                            <MessageCircleHeart size={20} className="text-white" />
                        </div>
                        <h2 className="text-2xl font-black text-white tracking-tight">İlk Alım Vaat Otomasyonu</h2>
                    </div>
                    <p className="text-slate-400 text-sm">
                        İlk kez coin yükleyip coini bitenlere farklı operatörlerden 3 dalga şehirli vaat mesajı gönderir; 2. coin alındığında otomatik kalkar.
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
                        Ayarlar & Şablonlar
                    </button>

                    <button
                        type="button"
                        onClick={handleRunSweep}
                        disabled={runningSweep}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white font-bold text-xs flex items-center gap-2 transition-all shadow-lg shadow-rose-950/35 disabled:opacity-50"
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

            {/* Settings & 3-Wave Template Editor */}
            {showSettings && settingsForm && (
                <form
                    onSubmit={handleSaveSettings}
                    className="bg-[#090b16]/85 border border-white/[0.07] rounded-3xl p-6 space-y-6 backdrop-blur-xl"
                >
                    <div className="flex items-center justify-between">
                        <h3 className="text-lg font-bold text-white flex items-center gap-2">
                            <Settings2 size={18} className="text-amber-400" />
                            Zamanlama & Dalga Şablonları
                        </h3>
                        <button type="button" onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-white">
                            <X size={18} />
                        </button>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-xs">
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">Bitme Eşiği (&lt; Coin)</label>
                            <input
                                type="number"
                                min="1"
                                max="500"
                                value={settingsForm.low_balance_threshold}
                                onChange={(e) => setSettingsForm({ ...settingsForm, low_balance_threshold: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">1. Dalga (sn min–max)</label>
                            <div className="flex gap-1.5">
                                <input
                                    type="number"
                                    min="5"
                                    value={settingsForm.wave1_min_seconds}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, wave1_min_seconds: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2.5 py-2 text-white"
                                />
                                <input
                                    type="number"
                                    min="5"
                                    value={settingsForm.wave1_max_seconds}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, wave1_max_seconds: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2.5 py-2 text-white"
                                />
                            </div>
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">2. Dalga (dk min–max)</label>
                            <div className="flex gap-1.5">
                                <input
                                    type="number"
                                    min="10"
                                    value={settingsForm.wave2_min_minutes}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, wave2_min_minutes: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2.5 py-2 text-white"
                                />
                                <input
                                    type="number"
                                    min="10"
                                    value={settingsForm.wave2_max_minutes}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, wave2_max_minutes: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2.5 py-2 text-white"
                                />
                            </div>
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">3. Dalga (dk, 1440=1g)</label>
                            <input
                                type="number"
                                min="60"
                                value={settingsForm.wave3_delay_minutes}
                                onChange={(e) => setSettingsForm({ ...settingsForm, wave3_delay_minutes: e.target.value })}
                                className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-white"
                            />
                        </div>
                        <div>
                            <label className="block text-slate-400 mb-1.5 font-semibold">Sessiz Saat (TR Baş–Bit) / Geçmiş Gün</label>
                            <div className="flex gap-1.5">
                                <input
                                    type="number"
                                    min="0"
                                    max="23"
                                    value={settingsForm.quiet_start_hour}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, quiet_start_hour: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2 py-2 text-white"
                                />
                                <input
                                    type="number"
                                    min="0"
                                    max="23"
                                    value={settingsForm.quiet_end_hour}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, quiet_end_hour: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2 py-2 text-white"
                                />
                                <input
                                    type="number"
                                    min="1"
                                    max="90"
                                    value={settingsForm.lookback_days}
                                    onChange={(e) => setSettingsForm({ ...settingsForm, lookback_days: e.target.value })}
                                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-2 py-2 text-white"
                                    title="Son kaç gün içinde ilk alım yapanlar dahil"
                                />
                            </div>
                        </div>
                    </div>

                    <p className="text-xs text-slate-400">
                        Şehir değişkenleri: <code className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">{'{sehir}'}</code> (ör. Ankara),{' '}
                        <code className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">{'{sehirde}'}</code> (ör. Ankara&apos;da). Her satır ayrı bir şablondur.
                    </p>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                        {[
                            { key: 'wave1', title: '1. Dalga (30–60 sn · Şehir + Buluşma)' },
                            { key: 'wave2', title: '2. Dalga (3–4 saat · Farklı Hesap / Wp-Görüntülü)' },
                            { key: 'wave3', title: '3. Dalga (24 saat · Son Fırsat)' },
                        ].map((w) => (
                            <div key={w.key} className="bg-slate-950/70 border border-white/10 rounded-2xl p-4 space-y-3">
                                <p className="font-bold text-white">{w.title}</p>
                                <div>
                                    <label className="block text-slate-400 mb-1">Şehir Doluysa Şablonlar</label>
                                    <textarea
                                        rows={4}
                                        value={(settingsForm.templates?.[w.key]?.city || []).join('\n')}
                                        onChange={(e) => updateTemplateLines(w.key, 'city', e.target.value)}
                                        className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200 leading-relaxed"
                                    />
                                </div>
                                <div>
                                    <label className="block text-slate-400 mb-1">Şehir Boşsa Genel Şablonlar</label>
                                    <textarea
                                        rows={3}
                                        value={(settingsForm.templates?.[w.key]?.generic || []).join('\n')}
                                        onChange={(e) => updateTemplateLines(w.key, 'generic', e.target.value)}
                                        className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200 leading-relaxed"
                                    />
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={savingSettings}
                            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-2"
                        >
                            {savingSettings ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                            Ayarları Kaydet
                        </button>
                    </div>
                </form>
            )}

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Uygun Aday</p>
                    <p className="text-2xl font-black text-white mt-2">{summary.eligible_waiting || 0}</p>
                    <p className="text-xs text-slate-500 mt-1">Bugün giden: {summary.today_sent || 0}</p>
                </div>
                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Toplam Vaat</p>
                    <p className="text-2xl font-black text-blue-400 mt-2">{totalSent}</p>
                    <p className="text-xs text-slate-500 mt-1">Otomatik gönderim</p>
                </div>
                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">1. Dalga (Hızlı)</p>
                    <p className="text-2xl font-black text-sky-400 mt-2">{summary.wave1_sent || 0}</p>
                    <p className="text-xs text-slate-500 mt-1">Coin bitiminde 30–60 sn</p>
                </div>
                <div className="bg-slate-900/60 border border-white/5 rounded-2xl p-5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">2. &amp; 3. Dalga</p>
                    <p className="text-2xl font-black text-amber-400 mt-2">
                        {Number(summary.wave2_sent || 0) + Number(summary.wave3_sent || 0)}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                        D2: {summary.wave2_sent || 0} • D3: {summary.wave3_sent || 0}
                    </p>
                </div>
                <div className="bg-slate-900/60 border border-emerald-500/20 rounded-2xl p-5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">2. Coin Dönüşüm</p>
                    <p className="text-2xl font-black text-white mt-2">
                        {totalConv} <span className="text-xs text-emerald-400 font-bold">(%{convPct})</span>
                    </p>
                    <p className="text-xs text-emerald-400/80 font-semibold mt-1">
                        {Number(summary.total_revenue || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
                    </p>
                </div>
            </div>

            {/* Test Send Box */}
            <form
                onSubmit={handleTestSend}
                className="bg-slate-900/60 border border-white/5 rounded-2xl p-5 flex flex-col md:flex-row md:items-end gap-4"
            >
                <div className="flex-1">
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Manuel Test Gönderimi (Kullanıcı ID veya Kullanıcı Adı)</label>
                    <input
                        type="text"
                        placeholder="Örn: 14402 veya murat123"
                        value={testTarget}
                        onChange={(e) => setTestTarget(e.target.value)}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white"
                    />
                </div>
                <div className="w-full md:w-44">
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Test Dalgası</label>
                    <select
                        value={testWave}
                        onChange={(e) => setTestWave(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white"
                    >
                        <option value={1}>1. Dalga (Buluşma)</option>
                        <option value={2}>2. Dalga (Wp/Görüntülü)</option>
                        <option value={3}>3. Dalga (Son Fırsat)</option>
                    </select>
                </div>
                <button
                    type="submit"
                    disabled={testing || !testTarget.trim()}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                >
                    {testing ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                    Test Gönder
                </button>
            </form>

            {/* Recent Deliveries Table */}
            <div className="bg-slate-900/60 border border-white/5 rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        <Clock size={16} className="text-blue-400" />
                        Son Vaat Gönderimleri
                    </h3>
                    <span className="text-xs text-slate-500">{recentDeliveries.length} kayıt</span>
                </div>

                {recentDeliveries.length === 0 ? (
                    <div className="p-10 text-center text-slate-500 text-sm">
                        Henüz vaat gönderimi kaydedilmedi.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-slate-950/60 text-slate-400 uppercase tracking-wider">
                                <tr>
                                    <th className="px-4 py-3">Dalga</th>
                                    <th className="px-4 py-3">Kullanıcı</th>
                                    <th className="px-4 py-3">Şehir</th>
                                    <th className="px-4 py-3">Gönderen Hesap</th>
                                    <th className="px-4 py-3">Gönderilen Mesaj</th>
                                    <th className="px-4 py-3">2. Coin Dönüşüm</th>
                                    <th className="px-4 py-3">Tarih</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5 text-slate-200">
                                {recentDeliveries.map((d) => (
                                    <tr key={d.id} className="hover:bg-white/[0.02]">
                                        <td className="px-4 py-3 whitespace-nowrap">{waveBadge(d.wave, d.trigger_type)}</td>
                                        <td className="px-4 py-3">
                                            <div className="font-bold text-white">{d.user_name || '-'}</div>
                                            <div className="text-[11px] text-slate-500">@{d.user_username || d.user_id}</div>
                                        </td>
                                        <td className="px-4 py-3 whitespace-nowrap">
                                            {d.city_used || d.user_city ? (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 text-slate-200">
                                                    <MapPin size={11} className="text-rose-400" />
                                                    {d.city_used || d.user_city}
                                                </span>
                                            ) : (
                                                <span className="text-slate-500">Genel</span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 font-semibold text-amber-300">{d.operator_name || '-'}</td>
                                        <td className="px-4 py-3 max-w-md text-slate-300">{d.message_text}</td>
                                        <td className="px-4 py-3 whitespace-nowrap">
                                            {d.converted_to_purchase ? (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold">
                                                    <TrendingUp size={11} />
                                                    +{Number(d.converted_amount || 0).toLocaleString('tr-TR')} ₺
                                                </span>
                                            ) : (
                                                <span className="text-slate-500 flex items-center gap-1">
                                                    <Coins size={11} /> Bekleniyor
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 whitespace-nowrap text-slate-400">
                                            {formatDateTimeTR(d.created_at)}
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

