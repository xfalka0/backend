import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { Plus, Search, Filter, Camera, Trash2, Edit3, CheckCircle, XCircle, Briefcase, GraduationCap, Heart, Hash, Loader2, Crown, Users2, UserPlus, ArrowUpRight } from 'lucide-react';
import HeartLoader from '../components/HeartLoader';

const API_URL = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? ''
    : '';

export default function ProfilesPage() {
    const [profiles, setProfiles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [showAddForm, setShowAddForm] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [personnel, setPersonnel] = useState([]);
    const [showAssignModal, setShowAssignModal] = useState(false);
    const [selectedProfile, setSelectedProfile] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterMode, setFilterMode] = useState('all'); // 'all' | 'online' | 'vip' | 'kadin' | 'erkek'
    const fileInputRef = useRef(null);
    const albumInputRef = useRef(null);

    // Form State
    const [formData, setFormData] = useState({
        gender: 'kadin',
        photos: [],
        age: 18,
        vip_level: 0,
        job: '',
        relationship: '',
        zodiac: '',
        interests: '[]',
        city: ''
    });

    const [hobbies, setHobbies] = useState([]);
    const [newHobby, setNewHobby] = useState('');

    useEffect(() => {
        fetchProfiles();
        fetchPersonnel();
    }, []);

    const fetchPersonnel = async () => {
        try {
            const token = localStorage.getItem('token');
            const res = await axios.get(`${API_URL}/api/admin/operators/earnings`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            // Filter out 'operator' role as they are virtual profiles, not workers
            const workers = res.data.filter(p => p.role !== 'operator');
            setPersonnel(workers);
        } catch (err) {
            console.error("Fetch Personnel Error:", err);
        }
    };

    const fetchProfiles = async () => {
        try {
            setLoading(true);
            const token = localStorage.getItem('token');
            // Request a large limit to see all profiles in the admin panel
            const res = await axios.get(`${API_URL}/api/operators?limit=1000`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setProfiles(res.data);
        } catch (err) {
            console.error("Fetch Profiles Error:", err);
        } finally {
            setLoading(false);
        }
    };

    const handleFileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const formData = new FormData();
        formData.append('file', file);

        try {
            setUploading(true);
            const token = localStorage.getItem('token');
            const res = await axios.post(`${API_URL}/api/media-upload`, formData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                    Authorization: `Bearer ${token}`
                }
            });
            setFormData(prev => ({ ...prev, avatar_url: res.data.url }));
        } catch (err) {
            console.error("Upload Error Full:", err);
            console.error("Server Response:", err.response?.data);
            const msg = err.response?.data?.error || err.message;
            alert('Resim yüklenirken bir hata oluştu: ' + msg);
        } finally {
            setUploading(false);
        }
    };

    const addHobby = () => {
        if (newHobby.trim()) {
            setHobbies([...hobbies, newHobby.trim()]);
            setNewHobby('');
        }
    };

    const handleAlbumUpload = async (e) => {
        const files = Array.from(e.target.files);
        if (files.length === 0) return;

        try {
            setUploading(true);
            const token = localStorage.getItem('token');
            const uploadPromises = files.map(file => {
                const fData = new FormData();
                fData.append('file', file);
                return axios.post(`${API_URL}/api/media-upload`, fData, {
                    headers: {
                        'Content-Type': 'multipart/form-data',
                        Authorization: `Bearer ${token}`
                    }
                });
            });

            const responses = await Promise.all(uploadPromises);
            const newUrls = responses.map(res => res.data.url);

            setFormData(prev => ({
                ...prev,
                photos: [...(prev.photos || []), ...newUrls]
            }));
        } catch (err) {
            console.error("Album Upload Error Full:", err);
            console.error("Server Response:", err.response?.data);
            alert(`Albüm resimleri yüklenirken hata oluştu: ${err.response?.data?.error || err.message}`);
        } finally {
            setUploading(false);
        }
    };

    const handleEdit = (profile) => {
        setEditingId(profile.id);
        const ints = profile.interests ? (Array.isArray(profile.interests) ? JSON.stringify(profile.interests) : profile.interests) : '[]';
        setFormData({
            name: profile.name,
            job: profile.job || '',
            category: profile.category || 'Flirty',
            bio: profile.bio || '',
            avatar_url: profile.avatar_url,
            gender: profile.gender || 'kadin',
            photos: profile.photos || [],
            age: profile.age || 18,
            vip_level: profile.vip_level || 0,
            relationship: profile.relationship || '',
            zodiac: profile.zodiac || '',
            interests: ints, // Store as stringified JSON in form
            city: profile.city || ''
        });
        setHobbies(profile.category ? [profile.category] : []);
        setShowAddForm(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!formData.avatar_url) {
            alert('Lütfen bir profil fotoğrafı yükleyin.');
            return;
        }

        try {
            const dataToSend = {
                ...formData,
                category: hobbies.length > 0 ? hobbies[0] : formData.category,
                bio: formData.bio || 'Merhaba! Sohbet etmeyi bekliyorum.',
            };

            const token = localStorage.getItem('token');
            const headers = { Authorization: `Bearer ${token}` };

            if (editingId) {
                await axios.put(`${API_URL}/api/operators/${editingId}`, dataToSend, { headers });
                alert('Profil başarıyla güncellendi!');
            } else {
                await axios.post(`${API_URL}/api/operators`, dataToSend, { headers });
                alert('Profil başarıyla oluşturuldu!');
            }

            setShowAddForm(false);
            setEditingId(null);
            setFormData({
                name: '',
                job: '',
                category: 'Flirty',
                bio: '',
                avatar_url: '',
                gender: 'kadin',
                photos: [],
                age: 18,
                vip_level: 0,
                relationship: '',
                zodiac: '',
                interests: '[]',
                city: ''
            });
            setHobbies([]);
            fetchProfiles();
        } catch (err) {
            console.error("Submit Error:", err);
            const msg = err.response?.data?.error || err.message;
            alert(`Profil ${editingId ? 'güncellenirken' : 'oluşturulurken'} bir hata oluştu: ` + msg);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('Bu profili silmek istediğinize emin misiniz? Not: Veri güvenliği gereği profil tamamen silinmez, sadece yayından kaldırılır ve arşivlenir.')) {
            return;
        }

        try {
            const token = localStorage.getItem('token');
            await axios.delete(`${API_URL}/api/operators/${id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            alert('Profil silindi.');
            fetchProfiles(); // Refresh list
        } catch (err) {
            console.error("Delete Error:", err);
            alert('Silme işlemi başarısız: ' + (err.response?.data?.error || err.message));
        }
    };

    const handleAssign = async (personnelId) => {
        if (!selectedProfile) return;
        try {
            const token = localStorage.getItem('token');
            // Using the endpoint I added to server.js: /api/admin/operators/:id/assign
            await axios.post(`${API_URL}/api/admin/operators/${selectedProfile.id}/assign`, {
                personnelId: personnelId
            }, { headers: { Authorization: `Bearer ${token}` } });
            
            setShowAssignModal(false);
            fetchProfiles(); // Refresh to see managed_by if needed
            alert('Profil başarıyla zimmetlendi.');
        } catch (err) {
            alert('Hata: ' + (err.response?.data?.error || err.message));
        }
    };

    const filteredProfiles = Array.isArray(profiles)
        ? profiles.filter((p) => {
              const q = searchQuery.trim().toLowerCase();
              if (q) {
                  const hay = `${p.name || ''} ${p.city || ''} ${p.job || ''} ${p.category || ''}`.toLowerCase();
                  if (!hay.includes(q)) return false;
              }
              if (filterMode === 'online') return Boolean(p.is_online || p.id > 100);
              if (filterMode === 'vip') return Number(p.vip_level || 0) > 0;
              if (filterMode === 'kadin') return p.gender === 'kadin';
              if (filterMode === 'erkek') return p.gender === 'erkek';
              return true;
          })
        : [];

    return (
        <div className="p-4 sm:p-7 space-y-5 animate-in fade-in duration-500 max-w-[1600px] mx-auto w-full">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div>
                        <div className="flex items-center gap-2.5">
                            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">Profiller</h2>
                            <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/25 text-rose-200 text-[11px] font-black">
                                {filteredProfiles.length}
                            </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-400 mt-0.5">Uygulamada gösterilen ana vitrin ve operatör profilleri.</p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="İsim, şehir, kategori ara..."
                            className="bg-[#090b16] border border-white/[0.08] focus:border-rose-400/40 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none w-52 sm:w-60"
                        />
                    </div>

                    <div className="bg-[#090b16] border border-white/[0.07] rounded-xl p-1 flex items-center gap-1">
                        {[
                            { id: 'all', label: 'Tümü' },
                            { id: 'online', label: 'Açık' },
                            { id: 'vip', label: 'VIP' },
                            { id: 'kadin', label: 'Kadın' },
                            { id: 'erkek', label: 'Erkek' },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setFilterMode(tab.id)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                    filterMode === tab.id
                                        ? 'bg-rose-500/20 text-rose-200 border border-rose-400/30'
                                        : 'text-slate-400 hover:text-white'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <button
                        onClick={() => {
                            if (showAddForm) {
                            setFormData({ name: '', job: '', category: 'Flirty', bio: '', avatar_url: '', gender: 'kadin', photos: [], age: 18, vip_level: 0, relationship: '', zodiac: '', interests: '[]', city: '' });
                            setHobbies([]);
                        }
                        setEditingId(null);
                        setShowAddForm(!showAddForm);
                    }}
                    className={`px-4 py-2.5 rounded-xl flex items-center gap-2 font-black text-xs uppercase tracking-wider transition-all shadow-lg cursor-pointer ${showAddForm ? 'bg-[#0d1020] border border-white/10 text-white' : 'bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white shadow-rose-950/35 active:scale-95'
                        }`}
                >
                    {showAddForm ? <XCircle size={15} /> : <Plus size={15} />}
                    <span>{showAddForm ? 'İptal Et' : 'Yeni Profil'}</span>
                </button>
                </div>
            </div>

            {showAddForm && (
                <div className="bg-[#090b16]/90 backdrop-blur-2xl rounded-3xl border border-white/[0.08] p-6 sm:p-8 shadow-2xl animate-in slide-in-from-top-6 duration-500">
                    <h3 className="text-lg font-black text-white mb-6 flex items-center gap-2.5">
                        <Plus size={18} className="text-rose-400" /> Profil Verilerini Girin
                    </h3>

                        <form onSubmit={handleSubmit}>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                <div className="space-y-6">
                                    <div
                                        onClick={() => fileInputRef.current.click()}
                                        className="group/avatar relative w-40 h-40 rounded-3xl overflow-hidden border-2 border-dashed border-white/20 hover:border-purple-500/50 transition-all cursor-pointer bg-slate-800/50 flex flex-col items-center justify-center"
                                    >
                                        {uploading ? (
                                            <HeartLoader size={42} />
                                        ) : formData.avatar_url ? (
                                            <img src={formData.avatar_url} className="w-full h-full object-cover" alt="Avatar Preview" />
                                        ) : (
                                            <>
                                                <Camera className="text-slate-600 mb-2 group-hover/avatar:text-purple-400 transition-colors" size={32} />
                                                <span className="text-[10px] font-black uppercase text-slate-500 group-hover/avatar:text-purple-300">Fotoğraf Yükle</span>
                                            </>
                                        )}
                                        <input
                                            type="file"
                                            ref={fileInputRef}
                                            className="hidden"
                                            accept="image/*"
                                            onChange={handleFileUpload}
                                        />
                                    </div>

                                    <div className="space-y-4">
                                        <div className="relative">
                                            <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Tam İsim</p>
                                            <input
                                                type="text"
                                                required
                                                className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all font-bold"
                                                placeholder="Örn: Selin Yıldız"
                                                value={formData.name}
                                                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="relative">
                                                <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Cinsiyet</p>
                                                <select
                                                    className="w-full bg-slate-900 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 appearance-none transition-all text-white font-bold"
                                                    value={formData.gender}
                                                    onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                                                >
                                                    <option value="kadin">Kadın</option>
                                                    <option value="erkek">Erkek</option>
                                                    <option value="coin_bayisi">Coin Bayisi</option>
                                                </select>
                                            </div>
                                            <div className="relative">
                                                <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Yaş</p>
                                                <input
                                                    type="number"
                                                    required
                                                    min="18"
                                                    max="99"
                                                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all text-white font-bold"
                                                    value={formData.age}
                                                    onChange={(e) => setFormData({ ...formData, age: parseInt(e.target.value) })}
                                                />
                                            </div>
                                        </div>
                                        <div className="relative">
                                            <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">VIP Seviyesi</p>
                                            <select
                                                className="w-full bg-slate-900 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 appearance-none transition-all text-amber-400 font-black"
                                                value={formData.vip_level}
                                                onChange={(e) => setFormData({ ...formData, vip_level: parseInt(e.target.value) })}
                                            >
                                                <option value="0">Normal Kullanıcı</option>
                                                <option value="1">VIP 1</option>
                                                <option value="2">VIP 2</option>
                                                <option value="3">VIP 3</option>
                                                <option value="4">VIP 4</option>
                                                <option value="5">VIP 5</option>
                                                <option value="6">VIP 6</option>
                                            </select>
                                        </div>
                                        <div className="relative">
                                            <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Meslek</p>
                                            <div className="relative">
                                                <Briefcase className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-600" size={16} />
                                                <input
                                                    type="text"
                                                    className="w-full bg-white/5 border border-white/10 rounded-xl pl-12 pr-4 py-3 text-sm focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500/50 transition-all font-bold"
                                                    placeholder="Örn: Avukat"
                                                    value={formData.job}
                                                    onChange={(e) => setFormData({ ...formData, job: e.target.value })}
                                                />
                                            </div>
                                        </div>
                                        <div className="relative">
                                            <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Şehir</p>
                                            <input
                                                type="text"
                                                className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all font-bold text-white"
                                                placeholder="Örn: İstanbul"
                                                value={formData.city || ''}
                                                onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                                            />
                                        </div>
                                        <div className="relative">
                                            <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Burç</p>
                                            <select
                                                className="w-full bg-slate-900 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 appearance-none transition-all text-white font-bold"
                                                value={formData.zodiac || ''}
                                                onChange={(e) => setFormData({ ...formData, zodiac: e.target.value })}
                                            >
                                                <option value="">Seçiniz</option>
                                                <option value="Koç">Koç (Aries)</option>
                                                <option value="Boğa">Boğa (Taurus)</option>
                                                <option value="İkizler">İkizler (Gemini)</option>
                                                <option value="Yengeç">Yengeç (Cancer)</option>
                                                <option value="Aslan">Aslan (Leo)</option>
                                                <option value="Başak">Başak (Virgo)</option>
                                                <option value="Terazi">Terazi (Libra)</option>
                                                <option value="Akrep">Akrep (Scorpio)</option>
                                                <option value="Yay">Yay (Sagittarius)</option>
                                                <option value="Oğlak">Oğlak (Capricorn)</option>
                                                <option value="Kova">Kova (Aquarius)</option>
                                                <option value="Balık">Balık (Pisces)</option>
                                            </select>
                                        </div>
                                        <div className="relative">
                                            <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">İlişki Durumu</p>
                                            <select
                                                className="w-full bg-slate-900 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 appearance-none transition-all text-white font-bold"
                                                value={formData.relationship || ''}
                                                onChange={(e) => setFormData({ ...formData, relationship: e.target.value })}
                                            >
                                                <option value="">Seçiniz</option>
                                                <option value="Bekar">Bekar</option>
                                                <option value="İlişkisi Var">İlişkisi Var</option>
                                                <option value="Nişanlı">Nişanlı</option>
                                                <option value="Evli">Evli</option>
                                                <option value="Karmaşık">Karmaşık</option>
                                                <option value="Arkadaşlık">Arkadaşlık Arıyor</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-6">
                                    <div className="space-y-2">
                                        <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest flex items-center gap-2">
                                            <Hash size={12} className="text-purple-400" /> Kategori / Unvan
                                        </p>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="text"
                                                value={newHobby}
                                                onChange={(e) => setNewHobby(e.target.value)}
                                                onKeyPress={(e) => e.key === 'Enter' && (e.preventDefault(), addHobby())}
                                                className="flex-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-purple-500 transition-all"
                                                placeholder="Örn: Flirty, Gamer..."
                                            />
                                            <button type="button" onClick={addHobby} className="p-2 bg-purple-600 rounded-xl hover:bg-purple-500 transition-all"><Plus size={20} /></button>
                                        </div>
                                        <div className="flex flex-wrap gap-2 pt-2">
                                            {hobbies.map(h => (
                                                <span key={h} className="group flex items-center gap-1.5 px-3 py-1 bg-purple-500/10 text-purple-400 border border-purple-500/20 text-[10px] font-black uppercase rounded-lg">
                                                    {h}
                                                    <XCircle size={10} className="hover:text-rose-500 cursor-pointer" onClick={() => setHobbies(hobbies.filter(i => i !== h))} />
                                                </span>
                                            ))}
                                        </div>
                                        <p className="text-[10px] text-slate-600">Bu alan profilin ana kategorisini belirler (tek seçim önerilir).</p>
                                    </div>

                                    <div className="space-y-2">
                                        <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest flex items-center gap-2">
                                            <Heart size={12} className="text-pink-400" /> İlgi Alanları (Yeni)
                                        </p>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="text"
                                                id="interestInput"
                                                className="flex-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-pink-500 transition-all"
                                                placeholder="Örn: Yüzme, Kitap, Müzik..."
                                                onKeyPress={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        const val = e.target.value.trim();
                                                        if (val) {
                                                            const current = formData.interests ? (Array.isArray(formData.interests) ? formData.interests : JSON.parse(formData.interests || '[]')) : [];
                                                            if (current.length >= 3) {
                                                                alert('En fazla 3 ilgi alanı ekleyebilirsiniz.');
                                                                return;
                                                            }
                                                            setFormData({ ...formData, interests: JSON.stringify([...current, val]) });
                                                            e.target.value = '';
                                                        }
                                                    }
                                                }}
                                            />
                                            <button type="button" onClick={() => {
                                                const input = document.getElementById('interestInput');
                                                const val = input.value.trim();
                                                if (val) {
                                                    const current = formData.interests ? (Array.isArray(formData.interests) ? formData.interests : JSON.parse(formData.interests || '[]')) : [];
                                                    if (current.length >= 3) {
                                                        alert('En fazla 3 ilgi alanı ekleyebilirsiniz.');
                                                        return;
                                                    }
                                                    setFormData({ ...formData, interests: JSON.stringify([...current, val]) });
                                                    input.value = '';
                                                }
                                            }} className="p-2 bg-pink-600 rounded-xl hover:bg-pink-500 transition-all"><Plus size={20} /></button>
                                        </div>
                                        <div className="flex flex-wrap gap-2 pt-2">
                                            {(formData.interests ? (Array.isArray(formData.interests) ? formData.interests : JSON.parse(formData.interests || '[]')) : []).map((int, i) => (
                                                <span key={i} className="group flex items-center gap-1.5 px-3 py-1 bg-pink-500/10 text-pink-400 border border-pink-500/20 text-[10px] font-black uppercase rounded-lg">
                                                    {int}
                                                    <XCircle size={10} className="hover:text-rose-500 cursor-pointer" onClick={() => {
                                                        const current = formData.interests ? (Array.isArray(formData.interests) ? formData.interests : JSON.parse(formData.interests || '[]')) : [];
                                                        const filtered = current.filter((_, idx) => idx !== i);
                                                        setFormData({ ...formData, interests: JSON.stringify(filtered) });
                                                    }} />
                                                </span>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="relative">
                                        <p className="text-[10px] font-black uppercase text-slate-500 mb-1 ml-1 tracking-widest">Biyografi (Bio)</p>
                                        <textarea
                                            rows="4"
                                            className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all resize-none"
                                            placeholder="Kısa bir açıklama..."
                                            value={formData.bio}
                                            onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                                        />
                                    </div>

                                    <div className="relative pt-4">
                                        <p className="text-[10px] font-black uppercase text-slate-500 mb-3 ml-1 tracking-widest">Fotoğraf Albümü</p>
                                        <div className="grid grid-cols-4 gap-4">
                                            {(formData.photos || []).map((url, idx) => (
                                                <div key={idx} className="relative aspect-square rounded-xl overflow-hidden group/photo">
                                                    <img src={url} className="w-full h-full object-cover" alt="" />
                                                    <button
                                                        type="button"
                                                        onClick={() => setFormData(prev => ({ ...prev, photos: prev.photos.filter((_, i) => i !== idx) }))}
                                                        className="absolute top-1 right-1 p-1 bg-rose-500 text-white rounded-md opacity-0 group-hover/photo:opacity-100 transition-opacity"
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </div>
                                            ))}
                                            <button
                                                type="button"
                                                onClick={() => albumInputRef.current.click()}
                                                className="aspect-square rounded-xl border-2 border-dashed border-white/10 flex flex-col items-center justify-center hover:border-purple-500/50 hover:bg-white/5 transition-all"
                                            >
                                                <Plus size={20} className="text-slate-500" />
                                                <span className="text-[8px] font-black uppercase text-slate-500 mt-1">Ekle</span>
                                            </button>
                                        </div>
                                        <input
                                            type="file"
                                            ref={albumInputRef}
                                            className="hidden"
                                            multiple
                                            accept="image/*"
                                            onChange={handleAlbumUpload}
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="mt-8 flex justify-end">
                                <button
                                    type="submit"
                                    disabled={uploading}
                                    className="px-8 py-3 bg-gradient-to-r from-rose-500 to-fuchsia-600 hover:from-rose-400 hover:to-fuchsia-500 text-white font-black text-xs uppercase tracking-[0.16em] rounded-2xl shadow-xl shadow-rose-950/40 active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
                                >
                                    {uploading ? 'Yükleniyor...' : editingId ? 'Değişiklikleri Kaydet' : 'Profili Yayınla'}
                                </button>
                            </div>
                        </form>
                </div>
            )}

            {/* Compact Modern Profiles Grid */}
            {loading ? (
                <div className="flex items-center justify-center p-20">
                    <HeartLoader size={56} label="Profiller Yükleniyor..." />
                </div>
            ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                    {filteredProfiles.map((profile) => {
                        const isOnline = Boolean(profile.is_online || profile.id > 100);
                        return (
                        <div key={profile.id} className="group relative">
                            <div className="rounded-2xl bg-[#090b16]/90 border border-white/[0.07] hover:border-rose-400/35 overflow-hidden transition-all duration-300 shadow-lg hover:shadow-rose-950/30 flex flex-col">
                                <div className="relative aspect-[4/4.4] overflow-hidden bg-[#060813]">
                                    <img
                                        src={profile.avatar_url || profile.photos?.[0] || `https://ui-avatars.com/api/?name=${encodeURIComponent(profile.name)}&background=1e1b2e&color=fff`}
                                        onError={(e) => {
                                            const img = e.currentTarget;
                                            const photoFallback = profile.photos?.[0];
                                            if (!img.dataset.triedPhoto && photoFallback && img.src !== photoFallback) {
                                                img.dataset.triedPhoto = '1';
                                                img.src = photoFallback;
                                                return;
                                            }
                                            if (!img.dataset.triedFallback) {
                                                img.dataset.triedFallback = '1';
                                                img.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(profile.name || 'O')}&background=1e1b2e&color=fff`;
                                            }
                                        }}
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                        alt=""
                                    />
                                    <div className="absolute inset-0 bg-gradient-to-t from-[#060813] via-[#060813]/35 to-transparent" />

                                    <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1.5">
                                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full backdrop-blur-md border border-white/10 text-[9px] font-black uppercase tracking-wide ${
                                            isOnline ? 'bg-emerald-500/20 text-emerald-300' : 'bg-black/45 text-slate-400'
                                        }`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                                            {isOnline ? 'Açık' : 'Kapalı'}
                                        </span>
                                        {profile.vip_level > 0 && (
                                            <span className="text-[9px] font-black uppercase text-amber-300 bg-[#060813]/75 px-1.5 py-0.5 rounded-md border border-amber-400/25 flex items-center gap-0.5 backdrop-blur-md">
                                                <Crown size={9} /> VIP{profile.vip_level}
                                            </span>
                                        )}
                                    </div>

                                    <div className="absolute bottom-2.5 left-3 right-3">
                                        <h4 className="text-sm font-black text-white leading-tight truncate">
                                            {profile.name}{profile.age ? `, ${profile.age}` : ''}
                                        </h4>
                                        <p className="text-[11px] font-semibold text-slate-300/85 truncate mt-0.5">
                                            {profile.category || 'Vitrinde'} • {profile.gender === 'kadin' ? 'Kadın' : 'Erkek'}
                                            {profile.city ? ` • ${profile.city}` : ''}
                                        </p>
                                    </div>
                                </div>

                                <div className="px-2.5 py-2 bg-[#060813]/90 border-t border-white/[0.05] flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1">
                                        <button
                                            type="button"
                                            title="Personele Zimmetle"
                                            onClick={() => {
                                                setSelectedProfile(profile);
                                                setShowAssignModal(true);
                                            }}
                                            className="p-1.5 bg-white/[0.04] hover:bg-rose-500/15 text-slate-400 hover:text-rose-200 rounded-lg border border-white/[0.06] transition cursor-pointer"
                                        >
                                            <Users2 size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            title="Profili Düzenle"
                                            onClick={() => handleEdit(profile)}
                                            className="p-1.5 bg-white/[0.04] hover:bg-amber-500/15 text-slate-400 hover:text-amber-300 rounded-lg border border-white/[0.06] transition cursor-pointer"
                                        >
                                            <Edit3 size={14} />
                                        </button>
                                    </div>
                                    <button
                                        type="button"
                                        title="Profili Sil"
                                        onClick={() => handleDelete(profile.id)}
                                        className="p-1.5 bg-white/[0.04] hover:bg-rose-500/25 text-slate-400 hover:text-rose-300 rounded-lg border border-white/[0.06] transition cursor-pointer"
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </div>
                        </div>
                        );
                    })}

                    <button
                        type="button"
                        onClick={() => {
                            setEditingId(null);
                            setShowAddForm(true);
                        }}
                        className="group relative min-h-[240px] cursor-pointer"
                    >
                        <div className="absolute inset-0 border-2 border-dashed border-white/[0.08] group-hover:border-rose-400/35 rounded-2xl transition-all flex flex-col items-center justify-center p-4 text-center bg-white/[0.015] group-hover:bg-rose-500/[0.04]">
                            <div className="w-11 h-11 rounded-2xl bg-[#0d1020] border border-white/[0.07] flex items-center justify-center text-slate-400 group-hover:bg-gradient-to-r group-hover:from-rose-500 group-hover:to-fuchsia-600 group-hover:text-white transition-all mb-2.5 group-hover:scale-105">
                                <Plus size={20} />
                            </div>
                            <p className="text-xs font-black text-slate-300 group-hover:text-white transition-colors uppercase tracking-wider">Profil Ekle</p>
                            <p className="text-[11px] text-slate-500 mt-1 font-medium leading-snug">Yeni operatör veya vitrin profili</p>
                        </div>
                    </button>
                </div>
            )}

            {/* Assignment Modal */}
            {showAssignModal && selectedProfile && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-[#05060f]/80 backdrop-blur-md" onClick={() => setShowAssignModal(false)} />
                    <div className="bg-[#090b16] border border-white/[0.08] w-full max-w-sm rounded-3xl shadow-2xl relative z-10 overflow-hidden animate-in zoom-in-95 duration-300">
                        <div className="p-6 border-b border-white/[0.06]">
                            <h3 className="text-lg font-black text-white tracking-tight">Profil Zimmetleme</h3>
                            <p className="text-rose-300/80 text-[11px] font-black uppercase tracking-widest mt-1">Profil: {selectedProfile.name}</p>
                        </div>
                        <div className="p-6 space-y-4">
                            <p className="text-xs text-slate-400 font-medium">Bu profili yönetmesi için bir personel seçin. Sadece bu personel bu profil üzerinden mesajlara cevap verebilecektir.</p>
                            
                            <div className="space-y-2 max-h-60 overflow-y-auto custom-scrollbar pr-2">
                                {personnel.length === 0 ? (
                                    <p className="text-[10px] text-slate-600 text-center py-4">Sistemde atanabilir personel bulunamadı.</p>
                                ) : personnel.map(p => (
                                    <button 
                                        key={p.id}
                                        onClick={() => handleAssign(p.id)}
                                        className="w-full flex items-center gap-3 p-3 bg-white/5 hover:bg-white/10 rounded-[18px] border border-white/5 hover:border-rose-400/25 transition-all text-left group"
                                    >
                                        <div className="w-8 h-8 rounded-lg bg-rose-500/15 text-rose-400 flex items-center justify-center">
                                            <Users2 size={16} />
                                        </div>
                                        <div>
                                            <p className="text-xs font-black text-white group-hover:text-rose-300 transition-colors uppercase tracking-tight">{p.display_name || p.username}</p>
                                            <p className="text-[9px] font-bold text-slate-600 truncate">{p.username}</p>
                                        </div>
                                        <ArrowUpRight size={14} className="ml-auto text-slate-600 group-hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-all" />
                                    </button>
                                ))}
                                
                                <button 
                                    onClick={() => handleAssign(null)}
                                    className="w-full mt-4 p-3 bg-rose-500/10 hover:bg-rose-500/20 rounded-[18px] border border-rose-500/10 text-rose-400 text-[10px] font-black uppercase transition-all"
                                >
                                    Zimmeti Kaldır (Genel Havuz)
                                </button>
                            </div>
                            
                            <div className="pt-4">
                                <button
                                    onClick={() => setShowAssignModal(false)}
                                    className="w-full py-3.5 rounded-2xl bg-white/5 text-slate-500 text-[11px] font-black uppercase tracking-widest hover:bg-white/10"
                                >
                                    İptal
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div >
    );
}
