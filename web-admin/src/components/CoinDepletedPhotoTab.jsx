import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
    Camera,
    Power,
    Settings2,
    Send,
    Play,
    Check,
    X,
    Clock,
    Lock,
    Coins,
    AlertCircle,
    Loader2,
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

export default function CoinDepletedPhotoTab() {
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
    const [testing, setTesting] = useState(false);
    const [feedback, setFeedback] = useState(null);

    const authHeaders = { Authorization: `Bearer ${token}` };

    const fetchData = async () => {
        try {
            const res = await axios.get(`${API_URL}/api/admin/coin-depleted-photo`, { headers: authHeaders });
            setSummary(res.data.summary || {});
            setSettings(res.data.settings || null);
            setSettingsForm(res.data.settings || null);
            setRecentDeliveries(Array.isArray(res.data.recentDeliveries) ? res.data.recentDeliveries : []);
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
                `${API_URL}/api/admin/coin-depleted-photo/settings`,
                { is_enabled: !settings.is_enabled },
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setFeedback({
                type: 'success',
                text: res.data.is_enabled
                    ? 'Coin bitince kilitli foto otomasyonu açıldı.'
                    : 'Coin bitince kilitli foto otomasyonu kapatıldı.',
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
                `${API_URL}/api/admin/coin-depleted-photo/settings`,
                settingsForm,
                { headers: authHeaders }
            );
            setSettings(res.data);
            setSettingsForm(res.data);
            setShowSettings(false);
            setFeedback({ type: 'success', text: 'Otomasyon ayarları kaydedildi.' });
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Ayarlar kaydedilemedi.' });
        } finally {
            setSavingSettings(false);
        }
    };

    const handleRunSweep = async () => {
        setRunningSweep(true);
        setFeedback(null);
        try {
            const res = await axios.post(`${API_URL}/api/admin/coin-depleted-photo/sweep`, {}, { headers: authHeaders });
            setFeedback({
                type: 'success',
                text: `Tarama tamamlandı: ${res.data.sentCount || 0} gönderim yapıldı (incelenen: ${res.data.processed || 0}).`,
            });
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Tarama başlatılamadı.' });
        } finally {
            setRunningSweep(false);
        }
    };

    const handleManualTest = async (e) => {
        e.preventDefault();
        if (!testTarget.trim()) return;
        setTesting(true);
        setFeedback(null);
        try {
            const res = await axios.post(
                `${API_URL}/api/admin/coin-depleted-photo/test`,
                { target: testTarget.trim() },
                { headers: authHeaders }
            );
            setFeedback({
                type: 'success',
                text: `Test gönderildi (${res.data.operatorName || 'Farklı profil'} üzerinden kilitli foto + "${settings?.follow_up_text || 'beğendin mii'}").`,
            });
            setTestTarget('');
            fetchData();
        } catch (err) {
            setFeedback({ type: 'error', text: err.response?.data?.error || 'Test gönderilemedi.' });
        } finally {
            setTesting(false);
        }
    };

    if (loading) {
        return (
            <div className="py-20 flex items-center justify-center">
                <HeartLoader size={48} label="Otomasyon Yükleniyor..." />
            </div>
        );
    }

    const enabled = Boolean(settings?.is_enabled);

    return (
        <div className="space-y-6">
            {/* Header + Power Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-pink-500/25 to-amber-500/25 border border-pink-500/35 flex items-center justify-center text-pink-300">
                        <Camera size={22} />
                    </div>
                    <div>
                        <h2 className="text-2xl font-black text-white tracking-tight">Coin Bitince Kilitli Foto</h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                            Sadece yeni kullanıcıların (son {settings?.new_user_max_hours || 72} sa, coin alımı yapmamış) coini 0 olduğunda {settings?.delay_seconds || 120} sn sonra farklı profilden kilitli fotoğraf + &ldquo;{settings?.follow_up_text || 'beğendin mii'}&rdquo; gönderir.
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <button
                        type="button"
                        onClick={() => setShowSettings((v) => !v)}
                        className="px-3.5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-2 transition cursor-pointer"
                    >
                        <Settings2 size={15} />
                        Ayarlar
                    </button>

                    <button
                        type="button"
                        disabled={runningSweep}
                        onClick={handleRunSweep}
                        className="px-3.5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                        {runningSweep ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                        Kuyruğu Çalıştır
                    </button>

                    <button
                        type="button"
                        onClick={toggleEnabled}
                        className={`px-4 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 border transition cursor-pointer ${
                            enabled
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                                : 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
                        }`}
                    >
                        <Power size={15} />
                        {enabled ? 'Otomasyon Açık' : 'Otomasyon Kapalı'}
                    </button>
                </div>
            </div>

            {feedback && (
                <div
                    className={`p-3.5 rounded-2xl border flex items-center gap-2.5 text-xs font-bold ${
                        feedback.type === 'success'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                    }`}
                >
                    {feedback.type === 'success' ? <Check size={16} /> : <AlertCircle size={16} />}
                    <span>{feedback.text}</span>
                </div>
            )}

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase mb-1.5">
                        <span>Toplam Gönderim</span>
                        <Send size={14} className="text-pink-400" />
                    </div>
                    <p className="text-2xl font-black text-white">{summary.total_sent || 0}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Bugün: {summary.today_sent || 0}</p>
                </div>

                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase mb-1.5">
                        <span>Açılan Foto</span>
                        <Lock size={14} className="text-emerald-400" />
                    </div>
                    <p className="text-2xl font-black text-emerald-400">{summary.unlocked_count || 0}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                        Oran: %{summary.total_sent > 0 ? Math.round(((summary.unlocked_count || 0) / summary.total_sent) * 100) : 0}
                    </p>
                </div>

                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase mb-1.5">
                        <span>Sonradan Coin Alan</span>
                        <Coins size={14} className="text-amber-400" />
                    </div>
                    <p className="text-2xl font-black text-amber-300">{summary.converted_buyers || 0}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Dönüşen kullanıcı</p>
                </div>

                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase mb-1.5">
                        <span>Bekleyen Kuyruk</span>
                        <Clock size={14} className="text-sky-400" />
                    </div>
                    <p className="text-2xl font-black text-white">{summary.waiting_queue || 0}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Süresi dolunca gönderilir</p>
                </div>
            </div>

            {/* Settings Drawer */}
            {showSettings && settingsForm && (
                <form onSubmit={handleSaveSettings} className="p-5 rounded-3xl bg-white/[0.03] border border-pink-500/25 space-y-4">
                    <div className="flex items-center justify-between">
                        <h3 className="text-sm font-black text-white uppercase tracking-wider">Otomasyon Ayarları</h3>
                        <button type="button" onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-white cursor-pointer">
                            <X size={16} />
                        </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Gecikme (Saniye)</label>
                            <input
                                type="number"
                                min={10}
                                max={3600}
                                value={settingsForm.delay_seconds}
                                onChange={(e) => setSettingsForm((p) => ({ ...p, delay_seconds: e.target.value }))}
                                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-sm font-bold"
                            />
                            <p className="text-[10px] text-slate-500 mt-1">120 sn = 2 dakika</p>
                        </div>

                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Foto Ücreti (Coin)</label>
                            <input
                                type="number"
                                min={10}
                                max={5000}
                                value={settingsForm.unlock_cost}
                                onChange={(e) => setSettingsForm((p) => ({ ...p, unlock_cost: e.target.value }))}
                                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-sm font-bold"
                            />
                        </div>

                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Yeni Üye Sınırı (Saat)</label>
                            <input
                                type="number"
                                min={1}
                                max={720}
                                value={settingsForm.new_user_max_hours ?? 72}
                                onChange={(e) => setSettingsForm((p) => ({ ...p, new_user_max_hours: e.target.value }))}
                                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-sm font-bold"
                            />
                            <p className="text-[10px] text-slate-500 mt-1">Kayıttan sonraki ilk X saat</p>
                        </div>

                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Altına Yazılacak Mesaj</label>
                            <input
                                type="text"
                                maxLength={200}
                                value={settingsForm.follow_up_text}
                                onChange={(e) => setSettingsForm((p) => ({ ...p, follow_up_text: e.target.value }))}
                                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-sm font-bold"
                            />
                        </div>
                    </div>

                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={savingSettings}
                            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-rose-600 text-white text-xs font-black uppercase tracking-wider cursor-pointer disabled:opacity-50"
                        >
                            {savingSettings ? 'Kaydediliyor...' : 'Kaydet'}
                        </button>
                    </div>
                </form>
            )}

            {/* Quick Test Bar */}
            <form onSubmit={handleManualTest} className="p-4 rounded-2xl bg-white/[0.02] border border-white/10 flex flex-wrap items-center gap-3">
                <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Users size={15} className="text-pink-400" />
                    Manuel Test Gönder:
                </span>
                <input
                    type="text"
                    value={testTarget}
                    onChange={(e) => setTestTarget(e.target.value)}
                    placeholder="Kullanıcı adı, e-posta veya ID..."
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-white text-xs outline-none focus:border-pink-400/50"
                />
                <button
                    type="submit"
                    disabled={testing || !testTarget.trim()}
                    className="px-4 py-2 rounded-xl bg-pink-500/20 hover:bg-pink-500/30 border border-pink-400/40 text-pink-200 text-xs font-black transition cursor-pointer disabled:opacity-45"
                >
                    {testing ? 'Gönderiliyor...' : 'Test Gönder'}
                </button>
            </form>

            {/* Recent Deliveries */}
            <div className="rounded-3xl bg-white/[0.02] border border-white/10 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
                    <h3 className="text-sm font-black text-white">Son Gönderimler</h3>
                    <span className="text-[11px] text-slate-400">En son 40 kayıt</span>
                </div>

                {recentDeliveries.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-500">
                        Henüz bu otomasyonla gönderilmiş kilitli fotoğraf yok.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                            <thead>
                                <tr className="border-b border-white/10 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                    <th className="py-2.5 px-4">Kullanıcı</th>
                                    <th className="py-2.5 px-4">Gönderen Profil</th>
                                    <th className="py-2.5 px-4">Foto &amp; Mesaj</th>
                                    <th className="py-2.5 px-4">Durum</th>
                                    <th className="py-2.5 px-4">Tarih</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                                {recentDeliveries.map((d) => (
                                    <tr key={d.id} className="hover:bg-white/[0.02]">
                                        <td className="py-3 px-4">
                                            <p className="font-bold text-white">{d.user_name}</p>
                                            <p className="text-[10px] text-slate-500">{d.user_email || d.user_id}</p>
                                        </td>
                                        <td className="py-3 px-4">
                                            <span className="text-pink-300 font-bold">{d.operator_name}</span>
                                        </td>
                                        <td className="py-3 px-4">
                                            <div className="flex items-center gap-2.5">
                                                {d.photo_url && (
                                                    <img src={d.photo_url} alt="" className="w-9 h-9 rounded-lg object-cover border border-white/10 shrink-0" />
                                                )}
                                                <div>
                                                    <p className="text-amber-300 font-bold">🔒 {d.unlock_cost} Coin</p>
                                                    <p className="text-[11px] text-slate-300">&ldquo;{d.follow_up_text}&rdquo;</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="py-3 px-4">
                                            <div className="flex flex-wrap gap-1">
                                                {d.live_unlocked ? (
                                                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[10px] font-bold">
                                                        Foto Açıldı
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-white/10 text-slate-400 text-[10px] font-bold">
                                                        Kilitli
                                                    </span>
                                                )}
                                                {d.purchased_after && (
                                                    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[10px] font-bold">
                                                        Coin Aldı
                                                    </span>
                                                )}
                                                {d.trigger_type === 'manual_test' && (
                                                    <span className="px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-400/30 text-purple-300 text-[10px] font-bold">
                                                        Test
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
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

