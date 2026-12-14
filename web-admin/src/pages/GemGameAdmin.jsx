import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import {
    Gem,
    Power,
    Percent,
    Save,
    RefreshCw,
    TrendingUp,
    Coins,
    ShieldAlert,
    CheckCircle2,
    AlertTriangle,
    History,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import HeartLoader from '../components/HeartLoader';

const API_URL = '';

export default function GemGameAdmin() {
    const { token } = useAuth();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [stats, setStats] = useState(null);
    const [recentRounds, setRecentRounds] = useState([]);
    const [feedback, setFeedback] = useState(null);
    const [form, setForm] = useState({
        enabled: true,
        rtp_percent: 88,
        min_bet: 10,
        max_bet: 500,
        bet_options_text: '10, 25, 50, 100, 250',
        max_payout_multiplier: 50,
        daily_profit_cap: 10000,
    });

    const loadAdminData = useCallback(async () => {
        try {
            const res = await axios.get(`${API_URL}/api/games/gems/admin`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const s = res.data?.settings || {};
            setForm({
                enabled: s.enabled !== false,
                rtp_percent: s.rtp_percent ?? 88,
                min_bet: s.min_bet ?? 10,
                max_bet: s.max_bet ?? 500,
                bet_options_text: Array.isArray(s.bet_options) ? s.bet_options.join(', ') : '10, 25, 50, 100, 250',
                max_payout_multiplier: s.max_payout_multiplier ?? 50,
                daily_profit_cap: s.daily_profit_cap ?? 10000,
            });
            setStats(res.data?.stats || null);
            setRecentRounds(Array.isArray(res.data?.recentRounds) ? res.data.recentRounds : []);
        } catch (err) {
            setFeedback({ ok: false, text: err.response?.data?.error || 'Oyun verileri yüklenemedi.' });
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        loadAdminData();
    }, [loadAdminData]);

    const handleSave = async (overrideEnabled = null) => {
        setSaving(true);
        setFeedback(null);
        try {
            const betOptions = form.bet_options_text
                .split(',')
                .map(v => parseInt(v.trim(), 10))
                .filter(n => Number.isFinite(n) && n > 0);

            const payload = {
                enabled: overrideEnabled !== null ? overrideEnabled : form.enabled,
                rtp_percent: Number(form.rtp_percent),
                min_bet: Number(form.min_bet),
                max_bet: Number(form.max_bet),
                bet_options: betOptions.length > 0 ? betOptions : [10, 25, 50, 100, 250],
                max_payout_multiplier: Number(form.max_payout_multiplier),
                daily_profit_cap: Number(form.daily_profit_cap),
            };

            const res = await axios.put(`${API_URL}/api/games/gems/admin`, payload, {
                headers: { Authorization: `Bearer ${token}` },
            });

            if (res.data?.settings) {
                setForm(prev => ({ ...prev, enabled: res.data.settings.enabled }));
            }
            setFeedback({ ok: true, text: 'Fiora Hazine oyun ayarları kaydedildi.' });
            loadAdminData();
        } catch (err) {
            setFeedback({ ok: false, text: err.response?.data?.error || 'Ayarlar kaydedilemedi.' });
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="p-8 min-h-screen flex items-center justify-center">
                <HeartLoader size={56} label="Fiora Hazine Yükleniyor..." />
            </div>
        );
    }

    const houseProfit = Number(stats?.house_profit || 0);

    return (
        <div className="p-8 max-w-6xl mx-auto space-y-6">
            {/* Header & Master Feature Switch */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-rose-500/20 to-amber-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                        <Gem size={24} />
                    </div>
                    <div>
                        <h1 className="text-3xl font-black text-white tracking-tight">Fiora Hazine Oyunu</h1>
                        <p className="text-xs text-slate-400 font-semibold mt-0.5">
                            5×5 Çarpanlı Taş Patlatma • RTP, Bahis Limitleri &amp; Aç/Kapa Kontrolü
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <button
                        type="button"
                        onClick={loadAdminData}
                        className="px-4 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-300 text-xs font-bold flex items-center gap-2 transition cursor-pointer"
                    >
                        <RefreshCw size={14} />
                        Yenile
                    </button>

                    <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSave(!form.enabled)}
                        className={`px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-2 border transition cursor-pointer ${
                            form.enabled
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/25'
                                : 'bg-rose-500/15 border-rose-500/40 text-rose-400 hover:bg-rose-500/25'
                        }`}
                    >
                        <Power size={15} />
                        {form.enabled ? 'Oyun Açık (Aktif)' : 'Oyun Kapalı (Gizli)'}
                    </button>
                </div>
            </div>

            {feedback && (
                <div
                    className={`p-4 rounded-2xl border flex items-center gap-3 text-sm font-bold ${
                        feedback.ok
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                            : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
                    }`}
                >
                    {feedback.ok ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                    <span>{feedback.text}</span>
                </div>
            )}

            {/* Telemetry Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Toplam Oynanan</span>
                        <Coins size={16} className="text-amber-400" />
                    </div>
                    <p className="text-2xl font-black text-white">
                        {Number(stats?.total_bet || 0).toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Bugün: {Number(stats?.today_bet || 0).toLocaleString('tr-TR')} Coin ({stats?.today_rounds || 0} el)
                    </p>
                </div>

                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Dağıtılan Kazanç</span>
                        <Gem size={16} className="text-pink-400" />
                    </div>
                    <p className="text-2xl font-black text-white">
                        {Number(stats?.total_win || 0).toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Bugün: {Number(stats?.today_win || 0).toLocaleString('tr-TR')} Coin
                    </p>
                </div>

                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Net Kasa Farkı</span>
                        <TrendingUp size={16} className={houseProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'} />
                    </div>
                    <p className={`text-2xl font-black ${houseProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {houseProfit >= 0 ? '+' : ''}{houseProfit.toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Bugün Net: {Number(stats?.today_profit || 0).toLocaleString('tr-TR')} Coin
                    </p>
                </div>

                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Gerçekleşen RTP</span>
                        <Percent size={16} className="text-fuchsia-400" />
                    </div>
                    <p className="text-2xl font-black text-white">%{stats?.actual_rtp ?? 0}</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Hedef: %{form.rtp_percent} • Toplam {stats?.total_rounds || 0} el
                    </p>
                </div>
            </div>

            {/* Settings Panel */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 p-6 rounded-3xl bg-white/[0.02] border border-white/10 space-y-5">
                    <h2 className="text-lg font-black text-white flex items-center gap-2">
                        <ShieldAlert size={18} className="text-rose-400" />
                        Oyun Oranları &amp; Limitler
                    </h2>

                    {/* RTP Slider */}
                    <div className="p-4 rounded-2xl bg-black/25 border border-white/5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div>
                                <span className="text-sm font-bold text-white block">Geri Ödeme Oranı (RTP %)</span>
                                <span className="text-[11px] text-slate-400">
                                    Örn: %88 RTP seçilirse uzun vadede yatırılan coin’in %88’i ödül olarak dağılır, %12 kasa payı kalır.
                                </span>
                            </div>
                            <span className="text-2xl font-black text-rose-400">%{form.rtp_percent}</span>
                        </div>

                        <input
                            type="range"
                            min={50}
                            max={96}
                            value={form.rtp_percent}
                            onChange={(e) => setForm(prev => ({ ...prev, rtp_percent: Number(e.target.value) }))}
                            className="w-full accent-rose-500 cursor-pointer"
                        />

                        <div className="flex flex-wrap gap-2">
                            {[75, 82, 88, 92, 95].map((preset) => (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() => setForm(prev => ({ ...prev, rtp_percent: preset }))}
                                    className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                                        Number(form.rtp_percent) === preset
                                            ? 'bg-rose-500/20 border-rose-500 text-rose-300'
                                            : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                    }`}
                                >
                                    %{preset}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Minimum Bahis (Coin)</label>
                            <input
                                type="number"
                                min={1}
                                value={form.min_bet}
                                onChange={(e) => setForm(prev => ({ ...prev, min_bet: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-rose-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Maksimum Bahis (Coin)</label>
                            <input
                                type="number"
                                min={10}
                                value={form.max_bet}
                                onChange={(e) => setForm(prev => ({ ...prev, max_bet: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-rose-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Maks. Çarpan Limiti (x)</label>
                            <input
                                type="number"
                                min={5}
                                max={200}
                                value={form.max_payout_multiplier}
                                onChange={(e) => setForm(prev => ({ ...prev, max_payout_multiplier: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-rose-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Günlük Kullanıcı Net Kazanç Limiti</label>
                            <input
                                type="number"
                                min={100}
                                value={form.daily_profit_cap}
                                onChange={(e) => setForm(prev => ({ ...prev, daily_profit_cap: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-rose-500/50"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">
                            Hazır Bahis Butonları (Virgülle Ayırın)
                        </label>
                        <input
                            type="text"
                            value={form.bet_options_text}
                            onChange={(e) => setForm(prev => ({ ...prev, bet_options_text: e.target.value }))}
                            placeholder="10, 25, 50, 100, 250"
                            className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-rose-500/50"
                        />
                    </div>

                    <div className="pt-2 flex justify-end">
                        <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSave(null)}
                            className="px-6 py-3 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 hover:brightness-110 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                        >
                            {saving ? <RefreshCw size={15} className="animate-spin" /> : <Save size={15} />}
                            Ayarları Kaydet
                        </button>
                    </div>
                </div>

                {/* Recent Rounds */}
                <div className="p-6 rounded-3xl bg-white/[0.02] border border-white/10 flex flex-col">
                    <h2 className="text-lg font-black text-white flex items-center gap-2 mb-4">
                        <History size={18} className="text-amber-400" />
                        Son Oynanan Eller
                    </h2>
                    <div className="space-y-2.5 overflow-y-auto max-h-[420px] pr-1">
                        {recentRounds.length === 0 ? (
                            <p className="text-xs text-slate-500 py-8 text-center">Henüz oyun oynanmadı.</p>
                        ) : (
                            recentRounds.map((r) => (
                                <div
                                    key={r.id}
                                    className="p-3 rounded-xl bg-black/25 border border-white/5 flex items-center justify-between gap-3"
                                >
                                    <div className="min-w-0">
                                        <p className="text-xs font-bold text-white truncate">{r.player_name}</p>
                                        <p className="text-[10px] text-slate-500">
                                            Bahis: {r.bet_amount} Coin • RTP %{r.rtp_snapshot}
                                        </p>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <p className={`text-xs font-black ${r.win_amount > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                                            {r.win_amount > 0 ? `+${r.win_amount} Coin` : '0 Coin'}
                                        </p>
                                        {Number(r.multiplier) > 0 && (
                                            <p className="text-[10px] text-amber-400 font-bold">{r.multiplier}x</p>
                                        )}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

