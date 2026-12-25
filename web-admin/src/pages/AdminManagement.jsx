import React, { useState, useEffect } from 'react';
import {
    Settings,
    Percent,
    Wallet,
    Save,
    Plus,
    Trash2,
    ChevronDown,
    ChevronRight,
    CheckCircle2,
    SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import HeartLoader from '../components/HeartLoader';

export default function AdminManagement() {
    const { token } = useAuth();
    const [users, setUsers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [editingUser, setEditingUser] = useState(null);

    // Account Create/Edit Form State
    const [newData, setNewData] = useState({ username: '', email: '', password: '', role: 'staff' });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    // Global Staff Panel Settings State
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [settingsLoading, setSettingsLoading] = useState(false);
    const [settingsSuccess, setSettingsSuccess] = useState('');
    const [applyDefaultToAll, setApplyDefaultToAll] = useState(false);
    const [staffSettings, setStaffSettings] = useState({
        defaultSharePct: 35,
        dailyTargetShare: 500,
        dailyTargetMessages: 80,
        announcementTitle: 'Yönetim Duyurusu & Çalışma Kuralları',
        announcementText: '',
        coinGuide: [],
    });

    // Individual Ledger / Commission Modal State
    const [ledgerModalUser, setLedgerModalUser] = useState(null);
    const [ledgerForm, setLedgerForm] = useState({
        sharePct: 35,
        baseReceivable: 0,
        addPaidAmount: '',
        resetAccrual: false,
    });
    const [ledgerSaving, setLedgerSaving] = useState(false);

    useEffect(() => {
        fetchUsers();
        fetchStaffSettings();
    }, []);

    const fetchUsers = async () => {
        try {
            const res = await fetch('/api/admin/staff/earnings', {
                headers: { Authorization: `Bearer ${token}` },
            });
            const data = await res.json();
            if (Array.isArray(data)) {
                setUsers(data);
            }
        } catch (err) {
            console.error('Fetch admins error:', err);
            setError('Liste yüklenirken hata oluştu: ' + err.message);
        } finally {
            setLoading(false);
        }
    };

    const fetchStaffSettings = async () => {
        try {
            const res = await fetch('/api/admin/staff/settings', {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (res.ok) {
                const data = await res.json();
                setStaffSettings({
                    defaultSharePct: Number(data.defaultSharePct ?? 35),
                    dailyTargetShare: Number(data.dailyTargetShare ?? 500),
                    dailyTargetMessages: Number(data.dailyTargetMessages ?? 80),
                    announcementTitle: data.announcementTitle || 'Yönetim Duyurusu & Çalışma Kuralları',
                    announcementText: data.announcementText || '',
                    coinGuide: Array.isArray(data.coinGuide) ? data.coinGuide : [],
                });
            }
        } catch (err) {
            console.error('Fetch staff settings error:', err);
        }
    };

    const handleSaveSettings = async (e) => {
        e.preventDefault();
        setSettingsLoading(true);
        setSettingsSuccess('');
        setError('');
        try {
            const res = await fetch('/api/admin/staff/settings', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    ...staffSettings,
                    applyDefaultToAllStaff: applyDefaultToAll,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Ayarlar kaydedilemedi');
            setStaffSettings({
                defaultSharePct: Number(data.defaultSharePct ?? 35),
                dailyTargetShare: Number(data.dailyTargetShare ?? 500),
                dailyTargetMessages: Number(data.dailyTargetMessages ?? 80),
                announcementTitle: data.announcementTitle || '',
                announcementText: data.announcementText || '',
                coinGuide: Array.isArray(data.coinGuide) ? data.coinGuide : [],
            });
            setApplyDefaultToAll(false);
            setSettingsSuccess('Personel ayarları ve komisyon kuralları kaydedildi.');
            fetchUsers();
            setTimeout(() => setSettingsSuccess(''), 3500);
        } catch (err) {
            setError(err.message);
        } finally {
            setSettingsLoading(false);
        }
    };

    const openLedgerModal = (u) => {
        const curShare = u.earnings?.sharePct ?? (u.role === 'moderator' ? 50 : staffSettings.defaultSharePct);
        const curBase = u.earnings?.baseReceivable ?? 0;
        setLedgerModalUser(u);
        setLedgerForm({
            sharePct: curShare,
            baseReceivable: curBase,
            addPaidAmount: '',
            resetAccrual: false,
        });
    };

    const handleSaveLedger = async (e) => {
        e.preventDefault();
        if (!ledgerModalUser) return;
        setLedgerSaving(true);
        setError('');
        try {
            const payload = {
                share_pct: Number(ledgerForm.sharePct),
                base_receivable: Number(ledgerForm.baseReceivable) || 0,
                reset_accrual: Boolean(ledgerForm.resetAccrual),
            };
            if (ledgerForm.addPaidAmount !== '' && Number(ledgerForm.addPaidAmount) > 0) {
                payload.add_paid_amount = Number(ledgerForm.addPaidAmount);
            }
            const res = await fetch(`/api/admin/staff/ledger/${ledgerModalUser.id}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Hakediş güncellenemedi');
            setLedgerModalUser(null);
            fetchUsers();
        } catch (err) {
            setError(err.message);
        } finally {
            setLedgerSaving(false);
        }
    };

    const openCreateModal = () => {
        setEditingUser(null);
        setError('');
        setNewData({ username: '', email: '', password: '', role: 'staff' });
        setShowModal(true);
    };

    const openEditModal = (u) => {
        setEditingUser(u);
        setError('');
        setNewData({
            username: u.username || '',
            email: u.email || '',
            password: '',
            role: u.role || 'staff',
        });
        setShowModal(true);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSaving(true);

        try {
            const isEdit = Boolean(editingUser);
            const url = isEdit ? `/api/admin/staff/${editingUser.id}` : '/api/admin/staff';
            const payload = isEdit
                ? {
                    username: newData.username.trim(),
                    email: newData.email.trim(),
                    role: newData.role,
                    ...(newData.password.trim() ? { password: newData.password.trim() } : {}),
                }
                : newData;

            const res = await fetch(url, {
                method: isEdit ? 'PUT' : 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(payload),
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.error || (isEdit ? 'Güncelleme başarısız' : 'Oluşturma başarısız'));

            setShowModal(false);
            setEditingUser(null);
            setNewData({ username: '', email: '', password: '', role: 'staff' });
            fetchUsers();
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id) => {
        if (!confirm('Bu kullanıcıyı silmek istediğinize emin misiniz?')) return;
        try {
            await fetch(`/api/admin/staff/${id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` },
            });
            fetchUsers();
        } catch (err) {
            alert('Silme başarısız: ' + err.message);
        }
    };

    const handleUpdateCode = async (id, currentCode) => {
        const newCode = prompt('Yeni referans kodunu girin:', currentCode);
        if (!newCode || newCode === currentCode) return;

        try {
            const res = await fetch(`/api/admin/staff/${id}/code`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ code: newCode.toUpperCase() }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Güncelleme başarısız');
            fetchUsers();
        } catch (err) {
            alert(err.message);
        }
    };

    const updateGuideRow = (idx, field, val) => {
        setStaffSettings((prev) => ({
            ...prev,
            coinGuide: prev.coinGuide.map((row, i) => (i === idx ? { ...row, [field]: val } : row)),
        }));
    };

    const addGuideRow = () => {
        setStaffSettings((prev) => ({
            ...prev,
            coinGuide: [...prev.coinGuide, { label: '', coins: 10, desc: '' }],
        }));
    };

    const removeGuideRow = (idx) => {
        setStaffSettings((prev) => ({
            ...prev,
            coinGuide: prev.coinGuide.filter((_, i) => i !== idx),
        }));
    };

    if (loading) {
        return (
            <div className="min-h-[70vh] flex items-center justify-center">
                <HeartLoader size={56} label="Yetkililer ve Hakedişler Yükleniyor..." />
            </div>
        );
    }

    return (
        <div className="p-4 sm:p-8 space-y-6 max-w-[1460px] mx-auto w-full">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">Yetkili &amp; Personel Yönetimi</h1>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                        Personel hesaplarını, kişi başı komisyon oranlarını (%), ödeme düşümlerini ve genel panel rehberini yönetin.
                    </p>
                </div>
                <div className="flex items-center gap-2.5 flex-wrap">
                    <button
                        type="button"
                        onClick={() => setSettingsOpen((v) => !v)}
                        className="px-4 py-2.5 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-black text-slate-200 flex items-center gap-2 cursor-pointer"
                    >
                        <SlidersHorizontal size={15} className="text-amber-300" />
                        <span>Personel Genel Ayarları (%{staffSettings.defaultSharePct})</span>
                        {settingsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                    <button
                        type="button"
                        onClick={openCreateModal}
                        className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-xs font-black text-white shadow-lg shadow-rose-950/35 cursor-pointer"
                    >
                        + Yeni Personel Ekle
                    </button>
                </div>
            </div>

            {error && !showModal && !ledgerModalUser && (
                <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 px-4 py-3 text-xs font-bold">
                    {error}
                </div>
            )}
            {settingsSuccess && (
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 px-4 py-3 text-xs font-bold flex items-center gap-2">
                    <CheckCircle2 size={15} />
                    <span>{settingsSuccess}</span>
                </div>
            )}

            {/* Collapsible General Staff Settings Card */}
            {settingsOpen && (
                <form onSubmit={handleSaveSettings} className="premium-card p-6 space-y-5 border-amber-400/20">
                    <div className="flex items-center justify-between gap-3 flex-wrap border-b border-white/[0.06] pb-4">
                        <div className="flex items-center gap-2.5">
                            <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-300 border border-amber-400/25">
                                <Settings size={18} />
                            </div>
                            <div>
                                <h2 className="text-base font-black text-white">Genel Personel Komisyon &amp; Panel Ayarları</h2>
                                <p className="text-xs text-slate-400">Varsayılan oran yeni personellere atanır; isterseniz tek tıkla mevcut tüm personellere uygulayabilirsiniz.</p>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                            <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Varsayılan Komisyon Oranı (%)</label>
                            <div className="flex items-center gap-2">
                                <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    step="0.5"
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm font-bold text-white focus:outline-none focus:border-rose-400"
                                    value={staffSettings.defaultSharePct}
                                    onChange={(e) => setStaffSettings({ ...staffSettings, defaultSharePct: e.target.value })}
                                />
                                {[25, 35, 40, 50].map((preset) => (
                                    <button
                                        key={preset}
                                        type="button"
                                        onClick={() => setStaffSettings({ ...staffSettings, defaultSharePct: preset })}
                                        className={`px-2.5 py-2 rounded-xl text-xs font-black border cursor-pointer ${Number(staffSettings.defaultSharePct) === preset ? 'bg-rose-500/20 border-rose-400/40 text-rose-200' : 'bg-white/[0.03] border-white/10 text-slate-400'}`}
                                    >
                                        %{preset}
                                    </button>
                                ))}
                            </div>
                            <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={applyDefaultToAll}
                                    onChange={(e) => setApplyDefaultToAll(e.target.checked)}
                                    className="rounded border-white/20 bg-slate-900 text-rose-500"
                                />
                                <span>Kaydederken bu oranı tüm aktif personele uygula</span>
                            </label>
                        </div>

                        <div>
                            <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Günlük Kazanç Hedefi (₺ Pay)</label>
                            <input
                                type="number"
                                min="0"
                                step="10"
                                className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm font-bold text-white focus:outline-none focus:border-rose-400"
                                value={staffSettings.dailyTargetShare}
                                onChange={(e) => setStaffSettings({ ...staffSettings, dailyTargetShare: e.target.value })}
                            />
                        </div>

                        <div>
                            <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Günlük Mesaj Hedefi (Adet)</label>
                            <input
                                type="number"
                                min="0"
                                className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm font-bold text-white focus:outline-none focus:border-rose-400"
                                value={staffSettings.dailyTargetMessages}
                                onChange={(e) => setStaffSettings({ ...staffSettings, dailyTargetMessages: e.target.value })}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
                        <div className="space-y-3">
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Duyuru Başlığı</label>
                                <input
                                    type="text"
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={staffSettings.announcementTitle}
                                    onChange={(e) => setStaffSettings({ ...staffSettings, announcementTitle: e.target.value })}
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Yönetim Duyurusu &amp; Kurallar Metni</label>
                                <textarea
                                    rows={4}
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={staffSettings.announcementText}
                                    onChange={(e) => setStaffSettings({ ...staffSettings, announcementText: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="space-y-2.5">
                            <div className="flex items-center justify-between">
                                <label className="block text-[11px] font-black text-slate-400 uppercase">Coin &amp; Ücret Rehberi Maddeleri</label>
                                <button
                                    type="button"
                                    onClick={addGuideRow}
                                    className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-black text-emerald-300 flex items-center gap-1 cursor-pointer"
                                >
                                    <Plus size={12} /> Satır Ekle
                                </button>
                            </div>
                            <div className="space-y-2 max-h-[210px] overflow-y-auto custom-scrollbar pr-1">
                                {staffSettings.coinGuide.map((row, idx) => (
                                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                                        <input
                                            placeholder="Başlık (ör. 1 Mesaj)"
                                            className="col-span-4 bg-[#060813] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white"
                                            value={row.label}
                                            onChange={(e) => updateGuideRow(idx, 'label', e.target.value)}
                                        />
                                        <input
                                            type="number"
                                            placeholder="Coin"
                                            className="col-span-2 bg-[#060813] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs font-bold text-amber-300"
                                            value={row.coins}
                                            onChange={(e) => updateGuideRow(idx, 'coins', e.target.value)}
                                        />
                                        <input
                                            placeholder="Açıklama"
                                            className="col-span-5 bg-[#060813] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-slate-300"
                                            value={row.desc || ''}
                                            onChange={(e) => updateGuideRow(idx, 'desc', e.target.value)}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => removeGuideRow(idx)}
                                            className="col-span-1 p-1.5 text-rose-400 hover:text-rose-300 cursor-pointer"
                                            title="Sil"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className="flex justify-end pt-2 border-t border-white/[0.06]">
                        <button
                            type="submit"
                            disabled={settingsLoading}
                            className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 disabled:opacity-50 text-xs font-black text-white flex items-center gap-2 cursor-pointer"
                        >
                            <Save size={15} />
                            <span>{settingsLoading ? 'Kaydediliyor...' : 'Genel Ayarları Kaydet'}</span>
                        </button>
                    </div>
                </form>
            )}

            {/* Staff Total Summary Cards (Today + Yesterday + Pending + Paid + Lifetime Total) */}
            {(() => {
                const workers = users.filter((u) => (u.role === 'staff' || u.role === 'operator' || u.role === 'moderator') && u.earnings);
                const sumTodayShare = workers.reduce((acc, u) => acc + Number(u.earnings?.todayShare || 0), 0);
                const sumTodayBonus = workers.reduce((acc, u) => acc + Number(u.earnings?.todayBonus || 0), 0);
                const sumTodayTotal = workers.reduce((acc, u) => acc + Number(u.earnings?.todayTotal ?? (Number(u.earnings?.todayShare || 0) + Number(u.earnings?.todayBonus || 0))), 0);
                const sumTodayOrders = workers.reduce((acc, u) => acc + Number(u.earnings?.todayOrders || 0), 0);
                const sumYesterdayShare = workers.reduce((acc, u) => acc + Number(u.earnings?.yesterdayShare || 0), 0);
                const sumYesterdayBonus = workers.reduce((acc, u) => acc + Number(u.earnings?.yesterdayBonus || 0), 0);
                const sumYesterdayTotal = workers.reduce((acc, u) => acc + Number(u.earnings?.yesterdayTotal ?? (Number(u.earnings?.yesterdayShare || 0) + Number(u.earnings?.yesterdayBonus || 0))), 0);
                const sumYesterdayOrders = workers.reduce((acc, u) => acc + Number(u.earnings?.yesterdayOrders || 0), 0);
                const sumTotalBalance = workers.reduce((acc, u) => acc + Number(u.earnings?.totalBalance || 0), 0);
                const sumPaidAmount = workers.reduce((acc, u) => acc + Number(u.earnings?.paidAmount || 0), 0);
                const sumLifetimeTotal = sumTotalBalance + sumPaidAmount;
                const fmtMoney = (v) => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

                return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                        <div className="premium-card p-5 bg-gradient-to-br from-emerald-500/[0.12] via-[#090b16] to-transparent border-emerald-400/25">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300/90">
                                Bugünkü Toplam Kazanç
                            </p>
                            <p className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 tabular-nums">
                                ₺{fmtMoney(sumTodayTotal)}
                            </p>
                            <p className="text-[11px] text-slate-300/80 mt-1.5 tabular-nums">
                                Pay: <strong className="text-emerald-300">₺{fmtMoney(sumTodayShare)}</strong>
                                {sumTodayBonus > 0 && (
                                    <> • Prim: <strong className="text-amber-300">+₺{fmtMoney(sumTodayBonus)}</strong></>
                                )}
                                {' '}• {sumTodayOrders} alım
                            </p>
                        </div>

                        <div className="premium-card p-5 bg-gradient-to-br from-teal-500/[0.12] via-[#090b16] to-transparent border-teal-400/25">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-teal-300/90">
                                Dünkü Toplam Kazanç
                            </p>
                            <p className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 tabular-nums">
                                ₺{fmtMoney(sumYesterdayTotal)}
                            </p>
                            <p className="text-[11px] text-slate-300/80 mt-1.5 tabular-nums">
                                Pay: <strong className="text-teal-300">₺{fmtMoney(sumYesterdayShare)}</strong>
                                {sumYesterdayBonus > 0 && (
                                    <> • Prim: <strong className="text-amber-300">+₺{fmtMoney(sumYesterdayBonus)}</strong></>
                                )}
                                {' '}• {sumYesterdayOrders} alım
                            </p>
                        </div>

                        <div className="premium-card p-5 bg-gradient-to-br from-violet-500/[0.12] via-[#090b16] to-transparent border-violet-400/25">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-violet-300/90">
                                Toplam Bekleyen Alacak
                            </p>
                            <p className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 tabular-nums">
                                ₺{fmtMoney(sumTotalBalance)}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-1.5">
                                {workers.length} yetkili/personel güncel bakiyesi
                            </p>
                        </div>

                        <div className="premium-card p-5 bg-gradient-to-br from-sky-500/[0.10] via-[#090b16] to-transparent border-sky-400/20">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-300/90">
                                Toplam Ödenen
                            </p>
                            <p className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 tabular-nums">
                                ₺{fmtMoney(sumPaidAmount)}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-1.5">
                                Bugüne kadar yapılan ödemeler
                            </p>
                        </div>

                        <div className="premium-card p-5 bg-gradient-to-br from-amber-500/[0.10] via-[#090b16] to-transparent border-amber-400/20">
                            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-300/90">
                                Genel Total Hakediş
                            </p>
                            <p className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 tabular-nums">
                                ₺{fmtMoney(sumLifetimeTotal)}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-1.5">
                                Bekleyen + Ödenen genel toplam
                            </p>
                        </div>
                    </div>
                );
            })()}

            {/* Staff / Authorities Table */}
            <div className="premium-card p-0 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left">
                        <thead className="bg-white/[0.03] text-slate-400 text-[11px] uppercase font-black tracking-wider border-b border-white/[0.06]">
                            <tr>
                                <th className="p-4">Kullanıcı</th>
                                <th className="p-4">Rol</th>
                                <th className="p-4 text-center">Komisyon</th>
                                <th className="p-4">Bugünkü Toplam Kazanç</th>
                                <th className="p-4">Dünkü Kazanç</th>
                                <th className="p-4">Bekleyen / Total</th>
                                <th className="p-4 text-center">Davet Kodu</th>
                                <th className="p-4 text-right">İşlemler</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05] text-sm">
                            {users.map((u) => {
                                const isWorker = u.role === 'staff' || u.role === 'operator' || u.role === 'moderator';
                                const earn = u.earnings;
                                const rowTodayBonus = Number(earn?.todayBonus || 0);
                                const rowTodayTotal = Number(earn?.todayTotal ?? (Number(earn?.todayShare || 0) + rowTodayBonus));
                                const rowYesterdayBonus = Number(earn?.yesterdayBonus || 0);
                                const rowYesterdayTotal = Number(earn?.yesterdayTotal ?? (Number(earn?.yesterdayShare || 0) + rowYesterdayBonus));
                                const rowTotalEarned = Number(earn?.totalEarned ?? (Number(earn?.totalBalance || 0) + Number(earn?.paidAmount || 0)));
                                return (
                                    <tr key={u.id} className="hover:bg-white/[0.03] transition">
                                        <td className="p-4">
                                            <p className="font-bold text-white">{u.display_name || u.username}</p>
                                            <p className="text-xs text-slate-400">{u.email}</p>
                                        </td>
                                        <td className="p-4">
                                            <span
                                                className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase border ${
                                                    u.role === 'admin' || u.role === 'super_admin'
                                                        ? 'bg-purple-500/15 text-purple-300 border-purple-400/25'
                                                        : u.role === 'moderator'
                                                            ? 'bg-sky-500/15 text-sky-300 border-sky-400/25'
                                                            : u.role === 'affiliater'
                                                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                                                                : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                                                }`}
                                            >
                                                {(u.role === 'operator' || u.role === 'staff') ? 'Personel' : u.role}
                                            </span>
                                        </td>
                                        <td className="p-4 text-center">
                                            {isWorker && earn ? (
                                                <button
                                                    type="button"
                                                    onClick={() => openLedgerModal(u)}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-black text-rose-200 cursor-pointer"
                                                    title="Komisyon oranını değiştir"
                                                >
                                                    <Percent size={12} />
                                                    <span>{earn.sharePct}</span>
                                                </button>
                                            ) : (
                                                <span className="text-slate-600 text-xs">—</span>
                                            )}
                                        </td>
                                        <td className="p-4">
                                            {isWorker && earn ? (
                                                <div>
                                                    <p className="text-xs font-black text-emerald-300 tabular-nums">
                                                        ₺{rowTodayTotal.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                                        <span className="text-slate-400 font-semibold ml-1">({earn.todayOrders} alım)</span>
                                                    </p>
                                                    {rowTodayBonus > 0 && (
                                                        <p className="text-[10px] text-amber-300 font-semibold tabular-nums">
                                                            Pay: ₺{earn.todayShare.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} + Prim: +₺{rowTodayBonus.toLocaleString('tr-TR')}
                                                        </p>
                                                    )}
                                                    <p className="text-[11px] text-slate-400">{u.messagesToday || 0} mesaj bugün</p>
                                                </div>
                                            ) : (
                                                <span className="text-xs text-slate-500">{u.messagesToday || 0} mesaj</span>
                                            )}
                                        </td>
                                        <td className="p-4">
                                            {isWorker && earn ? (
                                                <div>
                                                    <p className="text-xs font-black text-teal-300 tabular-nums">
                                                        ₺{rowYesterdayTotal.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                                        <span className="text-slate-400 font-semibold ml-1">({earn.yesterdayOrders || 0} alım)</span>
                                                    </p>
                                                    {rowYesterdayBonus > 0 && (
                                                        <p className="text-[10px] text-amber-300 font-semibold tabular-nums">
                                                            Pay: ₺{(earn.yesterdayShare || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} + Prim: +₺{rowYesterdayBonus.toLocaleString('tr-TR')}
                                                        </p>
                                                    )}
                                                </div>
                                            ) : (
                                                <span className="text-slate-600 text-xs">—</span>
                                            )}
                                        </td>
                                        <td className="p-4">
                                            {isWorker && earn ? (
                                                <div className="tabular-nums">
                                                    <p className="text-xs font-black text-white">
                                                        ₺{earn.totalBalance.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                                        <span className="text-[10px] font-semibold text-slate-400 ml-1">bekleyen</span>
                                                    </p>
                                                    <p className="text-[10.5px] font-bold text-violet-300">
                                                        Total: ₺{rowTotalEarned.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                                    </p>
                                                    {earn.paidAmount > 0 && (
                                                        <p className="text-[10px] text-slate-400">Ödenen: ₺{earn.paidAmount.toLocaleString('tr-TR')}</p>
                                                    )}
                                                </div>
                                            ) : (
                                                <span className="text-slate-600 text-xs">—</span>
                                            )}
                                        </td>
                                        <td
                                            className="p-4 text-center font-mono text-xs text-indigo-300 cursor-pointer hover:text-indigo-200 hover:underline"
                                            onClick={() => handleUpdateCode(u.id, u.referral_code)}
                                            title="Düzenlemek için tıkla"
                                        >
                                            {u.referral_code || '-'}
                                        </td>
                                        <td className="p-4 text-right whitespace-nowrap space-x-2">
                                            {isWorker && (
                                                <button
                                                    type="button"
                                                    onClick={() => openLedgerModal(u)}
                                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 font-black text-[11px] cursor-pointer"
                                                >
                                                    Hakediş / Oran
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => openEditModal(u)}
                                                className="px-2.5 py-1.5 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 border border-sky-400/25 text-sky-300 font-black text-[11px] cursor-pointer"
                                            >
                                                Düzenle
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(u.id)}
                                                className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-rose-300 font-black text-[11px] cursor-pointer"
                                            >
                                                Sil
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                            {users.length === 0 && (
                                <tr>
                                    <td colSpan="7" className="p-8 text-center text-slate-500">
                                        Henüz yetkili personel bulunmuyor.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Individual Ledger / Commission Modal */}
            {ledgerModalUser && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                    <div className="bg-[#090b16] p-6 sm:p-8 rounded-3xl max-w-md w-full border border-white/10 shadow-2xl">
                        <div className="flex items-center gap-2.5 mb-4">
                            <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                                <Wallet size={18} />
                            </div>
                            <div>
                                <h2 className="text-lg font-black text-white">{ledgerModalUser.display_name || ledgerModalUser.username}</h2>
                                <p className="text-xs text-slate-400">Komisyon oranı (%) ve alacak yönetimi</p>
                            </div>
                        </div>

                        {error && <div className="bg-rose-500/15 border border-rose-500/30 text-rose-300 p-3 rounded-xl mb-4 text-xs">{error}</div>}

                        <form onSubmit={handleSaveLedger} className="space-y-4">
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Komisyon Oranı (-%35 Net Sonrası %)</label>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.5"
                                        required
                                        className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm font-bold text-white focus:outline-none focus:border-rose-400"
                                        value={ledgerForm.sharePct}
                                        onChange={(e) => setLedgerForm({ ...ledgerForm, sharePct: e.target.value })}
                                    />
                                    {[25, 35, 40, 50].map((preset) => (
                                        <button
                                            key={preset}
                                            type="button"
                                            onClick={() => setLedgerForm({ ...ledgerForm, sharePct: preset })}
                                            className={`px-2.5 py-2 rounded-xl text-xs font-black border cursor-pointer ${Number(ledgerForm.sharePct) === preset ? 'bg-rose-500/20 border-rose-400/40 text-rose-200' : 'bg-white/[0.03] border-white/10 text-slate-400'}`}
                                        >
                                            %{preset}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Sabit Başlangıç Alacağı (₺)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={ledgerForm.baseReceivable}
                                    onChange={(e) => setLedgerForm({ ...ledgerForm, baseReceivable: e.target.value })}
                                />
                            </div>

                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">Ödeme Yap / Bakiyeden Düş (+₺)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder="Örn: 500 (boş bırakırsanız ödeme eklenmez)"
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-emerald-300 focus:outline-none focus:border-emerald-400"
                                    value={ledgerForm.addPaidAmount}
                                    onChange={(e) => setLedgerForm({ ...ledgerForm, addPaidAmount: e.target.value })}
                                />
                            </div>

                            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                                <input
                                    type="checkbox"
                                    checked={ledgerForm.resetAccrual}
                                    onChange={(e) => setLedgerForm({ ...ledgerForm, resetAccrual: e.target.checked })}
                                    className="rounded border-white/20 bg-slate-900 text-rose-500"
                                />
                                <span>Yeni hesap dönemi başlat (kesim tarihini şimdiye al)</span>
                            </label>

                            <div className="flex justify-end gap-3 pt-4 border-t border-white/[0.06]">
                                <button
                                    type="button"
                                    onClick={() => setLedgerModalUser(null)}
                                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-400 hover:text-white cursor-pointer"
                                >
                                    İptal
                                </button>
                                <button
                                    type="submit"
                                    disabled={ledgerSaving}
                                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-xs font-black text-white disabled:opacity-50 cursor-pointer"
                                >
                                    {ledgerSaving ? 'Kaydediliyor...' : 'Güncelle'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Create/Edit Staff Modal */}
            {showModal && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                    <div className="bg-[#090b16] p-6 sm:p-8 rounded-3xl max-w-md w-full border border-white/10 shadow-2xl">
                        <h2 className="text-xl font-black text-white mb-5">
                            {editingUser ? 'Personeli Düzenle' : 'Yeni Personel Ekle'}
                        </h2>

                        {error && <div className="bg-rose-500/20 text-rose-300 p-3 rounded-xl mb-4 text-xs">{error}</div>}

                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1">Kullanıcı Adı</label>
                                <input
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={newData.username}
                                    onChange={(e) => setNewData({ ...newData, username: e.target.value })}
                                    required
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1">E-posta</label>
                                <input
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={newData.email}
                                    onChange={(e) => setNewData({ ...newData, email: e.target.value })}
                                    required
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1">
                                    {editingUser ? 'Yeni Şifre (Opsiyonel)' : 'Şifre'}
                                </label>
                                <input
                                    type="password"
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={newData.password}
                                    onChange={(e) => setNewData({ ...newData, password: e.target.value })}
                                    placeholder={editingUser ? 'Değiştirmek istemiyorsanız boş bırakın' : ''}
                                    required={!editingUser}
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1">Rol</label>
                                <select
                                    className="w-full bg-[#060813] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-rose-400"
                                    value={newData.role}
                                    onChange={(e) => setNewData({ ...newData, role: e.target.value })}
                                >
                                    <option value="staff">Personel (Operatör)</option>
                                    <option value="moderator">Moderatör</option>
                                    <option value="admin">Yönetici</option>
                                    <option value="affiliater">Affiliater (İş Ortağı)</option>
                                </select>
                            </div>

                            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-white/[0.06]">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowModal(false);
                                        setEditingUser(null);
                                    }}
                                    className="text-slate-400 hover:text-white font-bold text-xs px-4 py-2 cursor-pointer"
                                >
                                    İptal
                                </button>
                                <button
                                    type="submit"
                                    disabled={saving}
                                    className="bg-gradient-to-r from-rose-500 to-fuchsia-600 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl font-black text-xs cursor-pointer"
                                >
                                    {saving ? 'Kaydediliyor...' : (editingUser ? 'Kaydet' : 'Oluştur')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
