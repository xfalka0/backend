import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import {
    Bomb,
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
    Diamond,
    Trash2,
    BarChart3,
    Calendar,
    Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import HeartLoader from '../components/HeartLoader';

const API_URL = '';

export default function MinesGameAdmin() {
    const { token } = useAuth();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [resettingLogs, setResettingLogs] = useState(false);
    const [stats, setStats] = useState(null);
    const [recentRounds, setRecentRounds] = useState([]);
    const [feedback, setFeedback] = useState(null);
    const [form, setForm] = useState({
        enabled: true,
        rtp_percent: 92,
        min_bet: 10,
        max_bet: 500,
        bet_options_text: '10, 25, 50, 100, 250',
        mine_options_text: '1, 3, 5, 10, 15',
        max_payout_multiplier: 100,
        daily_profit_cap: 15000,
    });

    const loadAdminData = useCallback(async () => {
        try {
            const res = await axios.get(`${API_URL}/api/games/mines/admin`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const s = res.data?.settings || {};
            setForm({
                enabled: s.enabled !== false,
                rtp_percent: s.rtp_percent ?? 92,
                min_bet: s.min_bet ?? 10,
                max_bet: s.max_bet ?? 500,
                bet_options_text: Array.isArray(s.bet_options) ? s.bet_options.join(', ') : '10, 25, 50, 100, 250',
                mine_options_text: Array.isArray(s.mine_options) ? s.mine_options.join(', ') : '1, 3, 5, 10, 15',
                max_payout_multiplier: s.max_payout_multiplier ?? 100,
                daily_profit_cap: s.daily_profit_cap ?? 15000,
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
            const mineOptions = form.mine_options_text
                .split(',')
                .map(v => parseInt(v.trim(), 10))
                .filter(n => Number.isFinite(n) && n >= 1 && n <= 24);

            const payload = {
                enabled: overrideEnabled !== null ? overrideEnabled : form.enabled,
                rtp_percent: Number(form.rtp_percent),
                min_bet: Number(form.min_bet),
                max_bet: Number(form.max_bet),
                bet_options: betOptions.length > 0 ? betOptions : [10, 25, 50, 100, 250],
                mine_options: mineOptions.length > 0 ? mineOptions : [1, 3, 5, 10, 15],
                max_payout_multiplier: Number(form.max_payout_multiplier),
                daily_profit_cap: Number(form.daily_profit_cap),
            };

            const res = await axios.put(`${API_URL}/api/games/mines/admin`, payload, {
                headers: { Authorization: `Bearer ${token}` },
            });

            if (res.data?.settings) {
                setForm(prev => ({ ...prev, enabled: res.data.settings.enabled }));
            }
            setFeedback({ ok: true, text: 'Mayın Tarlası oyun ayarları kaydedildi.' });
            loadAdminData();
        } catch (err) {
            setFeedback({ ok: false, text: err.response?.data?.error || 'Ayarlar kaydedilemedi.' });
        } finally {
            setSaving(false);
        }
    };

    const handleResetLogs = async () => {
        if (resettingLogs) return;
        if (!window.confirm('Tüm Mayın Tarlası logları ve kasa/RTP istatistikleri sıfırlansın mı?')) return;
        setResettingLogs(true);
        setFeedback(null);
        try {
            await axios.post(
                `${API_URL}/api/games/mines/admin/reset-logs`,
                {},
                { headers: { Authorization: `Bearer ${token}` } }
            );
            setRecentRounds([]);
            setFeedback({ ok: true, text: 'Mayın Tarlası logları ve tüm kasa/RTP istatistikleri sıfırlandı.' });
            await loadAdminData();
        } catch (err) {
            setFeedback({ ok: false, text: err.response?.data?.error || 'Loglar sıfırlanamadı.' });
        } finally {
            setResettingLogs(false);
        }
    };

    if (loading) {
        return (
            <div className="p-8 min-h-screen flex items-center justify-center">
                <HeartLoader size={56} label="Mayın Tarlası Yükleniyor..." />
            </div>
        );
    }

    const houseProfit = Number(stats?.house_profit || 0);
    const periods = stats?.periods || {};
    const periodRows = [
        { key: 'today', label: 'Bugün', data: periods.today },
        { key: 'yesterday', label: 'Dün', data: periods.yesterday },
        { key: 'weekly', label: 'Son 7 Gün (Haftalık)', data: periods.weekly },
        { key: 'monthly', label: 'Son 30 Gün (Aylık)', data: periods.monthly },
        { key: 'total', label: 'Toplam (Tüm Zamanlar)', data: periods.total },
    ];
    const dailyBreakdown = Array.isArray(stats?.dailyBreakdown) ? stats.dailyBreakdown : [];
    const topPlayers = Array.isArray(stats?.topPlayers) ? stats.topPlayers : [];

    return (
        <div className="p-8 max-w-6xl mx-auto space-y-6">
            {/* Header & Feature Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-rose-500/20 to-emerald-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                        <Bomb size={24} />
                    </div>
                    <div>
                        <h1 className="text-3xl font-black text-white tracking-tight">Mayın Tarlası (Fiora Mines)</h1>
                        <p className="text-xs text-slate-400 font-semibold mt-0.5">
                            5×5 Elmas &amp; Mayın Oyunu • RTP, Kasa Oranı, Bahis Limitleri &amp; Aç/Kapa Kontrolü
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
                    <p className="text-[11px] text-slate-400 mt-0.5">
                        7 Gün: {Number(stats?.weekly_bet || 0).toLocaleString('tr-TR')} Coin ({stats?.weekly_rounds || 0} el)
                    </p>
                </div>

                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Bozdurulan Kazanç</span>
                        <Diamond size={16} className="text-emerald-400" />
                    </div>
                    <p className="text-2xl font-black text-white">
                        {Number(stats?.total_win || 0).toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Bugün: {Number(stats?.today_win || 0).toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                        7 Gün: {Number(stats?.weekly_win || 0).toLocaleString('tr-TR')} Coin
                    </p>
                </div>

                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Net Kasa Kârı</span>
                        <TrendingUp size={16} className={houseProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'} />
                    </div>
                    <p className={`text-2xl font-black ${houseProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {houseProfit >= 0 ? '+' : ''}{houseProfit.toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Bugün Net: {Number(stats?.today_profit || 0).toLocaleString('tr-TR')} Coin
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                        7 Gün Net: {Number(stats?.weekly_profit || 0).toLocaleString('tr-TR')} Coin
                    </p>
                </div>

                <div className="p-5 rounded-3xl bg-white/[0.02] border border-white/10">
                    <div className="flex items-center justify-between text-slate-400 text-xs font-bold uppercase mb-2">
                        <span>Gerçekleşen RTP</span>
                        <Percent size={16} className="text-rose-400" />
                    </div>
                    <p className="text-2xl font-black text-white">%{stats?.actual_rtp ?? 0}</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                        Hedef: %{form.rtp_percent} • Toplam {stats?.total_rounds || 0} el
                    </p>
                </div>
            </div>

            {/* Settings + Recent Rounds */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 p-6 rounded-3xl bg-white/[0.02] border border-white/10 space-y-5">
                    <h2 className="text-lg font-black text-white flex items-center gap-2">
                        <ShieldAlert size={18} className="text-rose-400" />
                        Çarpan, Kasa Payı &amp; Bahis Ayarları
                    </h2>

                    <div className="p-4 rounded-2xl bg-black/25 border border-white/5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div>
                                <span className="text-sm font-bold text-white block">Oyuncu Geri Ödeme Oranı (RTP %)</span>
                                <span className="text-[11px] text-slate-400">
                                    Örn: %92 RTP seçilirse her kare açılışındaki çarpanlar %8 kasa avantajıyla hesaplanır.
                                </span>
                            </div>
                            <span className="text-2xl font-black text-emerald-400">%{form.rtp_percent}</span>
                        </div>

                        <input
                            type="range"
                            min={60}
                            max={98}
                            value={form.rtp_percent}
                            onChange={(e) => setForm(prev => ({ ...prev, rtp_percent: Number(e.target.value) }))}
                            className="w-full accent-emerald-500 cursor-pointer"
                        />

                        <div className="flex flex-wrap gap-2">
                            {[80, 88, 92, 95, 97].map((preset) => (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() => setForm(prev => ({ ...prev, rtp_percent: preset }))}
                                    className={`px-3 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                                        Number(form.rtp_percent) === preset
                                            ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                                            : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                    }`}
                                >
                                    %{preset} RTP
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Min Bahis (Coin)</label>
                            <input
                                type="number"
                                min={1}
                                value={form.min_bet}
                                onChange={(e) => setForm(prev => ({ ...prev, min_bet: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-emerald-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Maks Bahis (Coin)</label>
                            <input
                                type="number"
                                min={10}
                                value={form.max_bet}
                                onChange={(e) => setForm(prev => ({ ...prev, max_bet: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-emerald-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Maks Çarpan Limiti (x)</label>
                            <input
                                type="number"
                                min={5}
                                max={500}
                                value={form.max_payout_multiplier}
                                onChange={(e) => setForm(prev => ({ ...prev, max_payout_multiplier: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-emerald-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Günlük Kullanıcı Net Kazanç Limiti</label>
                            <input
                                type="number"
                                min={100}
                                value={form.daily_profit_cap}
                                onChange={(e) => setForm(prev => ({ ...prev, daily_profit_cap: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-emerald-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Hazır Bahisler (Virgülle)</label>
                            <input
                                type="text"
                                value={form.bet_options_text}
                                onChange={(e) => setForm(prev => ({ ...prev, bet_options_text: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-emerald-500/50"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-400 uppercase mb-1.5">Mayın Seçenekleri (1–24)</label>
                            <input
                                type="text"
                                value={form.mine_options_text}
                                onChange={(e) => setForm(prev => ({ ...prev, mine_options_text: e.target.value }))}
                                className="w-full px-4 py-2.5 rounded-xl bg-black/30 border border-white/10 text-white text-sm font-bold outline-none focus:border-emerald-500/50"
                            />
                        </div>
                    </div>

                    <div className="pt-2 flex justify-end">
                        <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSave(null)}
                            className="px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:brightness-110 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                        >
                            {saving ? <RefreshCw size={15} className="animate-spin" /> : <Save size={15} />}
                            Ayarları Kaydet
                        </button>
                    </div>
                </div>

                {/* Recent Rounds */}
                <div className="p-6 rounded-3xl bg-white/[0.02] border border-white/10 flex flex-col">
                    <div className="flex items-center justify-between gap-2 mb-4">
                        <h2 className="text-lg font-black text-white flex items-center gap-2">
                            <History size={18} className="text-amber-400" />
                            Son Oynanan Eller
                        </h2>
                        <button
                            type="button"
                            disabled={resettingLogs}
                            onClick={handleResetLogs}
                            title="Tüm logları ve kasa/RTP istatistiklerini sıfırla"
                            className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-[11px] font-black flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            {resettingLogs ? <RefreshCw size={12} className="animate-spin" /> : <Trash2 size={12} />}
                            Tümünü Sıfırla
                        </button>
                    </div>
                    <div className="space-y-2.5 overflow-y-auto max-h-[430px] pr-1">
                        {recentRounds.length === 0 ? (
                            <p className="text-xs text-slate-500 py-8 text-center">Henüz el oynanmadı.</p>
                        ) : (
                            recentRounds.map((r) => {
                                const won = r.status === 'cashed_out' && Number(r.win_amount) > 0;
                                return (
                                    <div
                                        key={r.id}
                                        className="p-3 rounded-xl bg-black/25 border border-white/5 flex items-center justify-between gap-3"
                                    >
                                        <div className="min-w-0">
                                            <p className="text-xs font-bold text-white truncate">{r.player_name}</p>
                                            <p className="text-[10px] text-slate-500">
                                                {r.bet_amount} Coin • {r.mine_count} Mayın
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className={`text-xs font-black ${won ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                {won ? `+${r.win_amount} Coin` : 'Patladı 💥'}
                                            </p>
                                            {won && Number(r.current_multiplier) > 0 && (
                                                <p className="text-[10px] text-amber-400 font-bold">{r.current_multiplier}x</p>
                                            )}
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>

            {/* Detailed Period Report Table */}
            <div className="p-6 rounded-3xl bg-white/[0.02] border border-white/10 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-black text-white flex items-center gap-2">
                        <BarChart3 size={18} className="text-emerald-400" />
                        Detaylı Dönem Raporu
                    </h2>
                    <span className="text-[11px] font-semibold text-slate-400">
                        Türkiye saati (UTC+3) bazlı özet
                    </span>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="border-b border-white/10 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                <th className="py-2.5 px-3">Dönem</th>
                                <th className="py-2.5 px-3">Oynanan El</th>
                                <th className="py-2.5 px-3">Kazanç / Patlama</th>
                                <th className="py-2.5 px-3">Oyuncu</th>
                                <th className="py-2.5 px-3">Oynanan Coin</th>
                                <th className="py-2.5 px-3">Ödenen Ödül</th>
                                <th className="py-2.5 px-3">Ort. Bahis</th>
                                <th className="py-2.5 px-3">Net Kasa Kârı</th>
                                <th className="py-2.5 px-3">Gerçek RTP</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5 text-xs">
                            {periodRows.map(({ key, label, data }) => {
                                const p = data || {};
                                const prof = Number(p.profit || 0);
                                return (
                                    <tr key={key} className="hover:bg-white/[0.02] transition">
                                        <td className="py-3 px-3 font-bold text-white whitespace-nowrap">{label}</td>
                                        <td className="py-3 px-3 font-black text-slate-200 tabular-nums">{Number(p.rounds || 0).toLocaleString('tr-TR')}</td>
                                        <td className="py-3 px-3 whitespace-nowrap tabular-nums">
                                            <span className="text-emerald-400 font-bold">{p.won_rounds || 0}</span>
                                            <span className="text-slate-500"> / </span>
                                            <span className="text-rose-400 font-bold">{p.busted_rounds || 0}</span>
                                            <span className="text-slate-400 text-[10px] ml-1.5">(%{p.win_rate ?? 0})</span>
                                        </td>
                                        <td className="py-3 px-3 font-semibold text-slate-300 tabular-nums">{p.unique_players || 0}</td>
                                        <td className="py-3 px-3 font-bold text-amber-300 tabular-nums">{Number(p.bet || 0).toLocaleString('tr-TR')}</td>
                                        <td className="py-3 px-3 font-bold text-slate-200 tabular-nums">{Number(p.win || 0).toLocaleString('tr-TR')}</td>
                                        <td className="py-3 px-3 text-slate-300 tabular-nums">{Number(p.avg_bet || 0).toLocaleString('tr-TR')}</td>
                                        <td className={`py-3 px-3 font-black tabular-nums ${prof >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                            {prof >= 0 ? '+' : ''}{prof.toLocaleString('tr-TR')} Coin
                                        </td>
                                        <td className="py-3 px-3 font-black text-white tabular-nums">%{p.rtp ?? 0}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* 7-Day Breakdown & Top Players */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="p-6 rounded-3xl bg-white/[0.02] border border-white/10 space-y-4">
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                        <Calendar size={17} className="text-sky-400" />
                        Son 7 Günlük Dağılım
                    </h2>
                    {dailyBreakdown.length === 0 ? (
                        <p className="text-xs text-slate-500 py-6 text-center">Son 7 günde tamamlanan el yok.</p>
                    ) : (
                        <div className="space-y-2">
                            {dailyBreakdown.map((d) => {
                                const prof = Number(d.profit || 0);
                                return (
                                    <div key={d.day_key} className="p-3 rounded-xl bg-black/25 border border-white/5 flex items-center justify-between gap-3">
                                        <div>
                                            <p className="text-xs font-black text-white">{d.day_key}</p>
                                            <p className="text-[11px] text-slate-400">
                                                {d.rounds} el ({d.won_rounds} kazanç / {d.busted_rounds} patlama) • {d.unique_players} oyuncu
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className="text-xs font-bold text-amber-300">{Number(d.bet).toLocaleString('tr-TR')} Coin</p>
                                            <p className={`text-[11px] font-black ${prof >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                {prof >= 0 ? '+' : ''}{prof.toLocaleString('tr-TR')} • RTP %{d.rtp}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                <div className="p-6 rounded-3xl bg-white/[0.02] border border-white/10 space-y-4">
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                        <Users size={17} className="text-fuchsia-400" />
                        En Çok Oynayanlar
                    </h2>
                    {topPlayers.length === 0 ? (
                        <p className="text-xs text-slate-500 py-6 text-center">Henüz oyuncu verisi yok.</p>
                    ) : (
                        <div className="space-y-2">
                            {topPlayers.map((pl) => {
                                const netHouse = Number(pl.net_profit || 0);
                                return (
                                    <div key={pl.user_id} className="p-3 rounded-xl bg-black/25 border border-white/5 flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="text-xs font-black text-white truncate">{pl.player_name}</p>
                                            <p className="text-[11px] text-slate-400">
                                                {pl.rounds} el ({pl.won_rounds} kazanç) • Ödenen: {Number(pl.total_win).toLocaleString('tr-TR')} Coin
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className="text-xs font-bold text-amber-300">{Number(pl.total_bet).toLocaleString('tr-TR')} Coin</p>
                                            <p className={`text-[11px] font-black ${netHouse >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                Kasa: {netHouse >= 0 ? '+' : ''}{netHouse.toLocaleString('tr-TR')}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

