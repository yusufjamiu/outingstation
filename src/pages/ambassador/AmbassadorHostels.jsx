// src/pages/ambassador/AmbassadorHostels.jsx
//
// Campus ambassadors list PRIVATE HOSTELS near their campus for students
// to rent (max 50 available at a time). Each hostel can be edited, marked
// as rented / available again, or removed. Goes live straight away.

import { useState, useEffect } from 'react';
import MapPinPicker from '../../components/MapPinPicker';
import { Menu, Plus, Home, X, Trash2, Edit, Upload } from 'lucide-react';
import { AmbassadorSidebar } from '../../components/AmbassadorSidebar';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, query, where, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { uploadWithProgress, compressImage } from '../../services/cloudinaryService';

const MAX_HOSTELS = 50;
const ROOM_TYPES = ['Self-contain', 'Room & parlour', 'Single room', 'Shared room'];
const GENDERS = ['Boys', 'Girls', 'Mixed'];
const AMENITIES = ['Water', 'Light', 'Security', 'WiFi', 'Kitchen', 'Fenced', 'Tiled', 'Own toilet', 'Wardrobe'];
const naira = (v) => `₦${Number(v || 0).toLocaleString()}`;

const EMPTY = {
  name: '', price: '', roomType: ROOM_TYPES[0], gender: GENDERS[0], area: '', distance: '',
  description: '', whatsapp: '', mapsLink: '', amenities: [], images: [],
};

export default function AmbassadorHostels() {
  const { currentUser, userProfile } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hostels, setHostels] = useState([]);
  const [campus, setCampus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // null | 'new' | hostel
  const [form, setForm] = useState(EMPTY);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const available = hostels.filter((h) => h.status !== 'rented').length;

  const load = async () => {
    if (!currentUser) return;
    setLoading(true);
    try {
      const [hs, us] = await Promise.all([
        getDocs(query(collection(db, 'hostels'), where('ambassadorId', '==', currentUser.uid))),
        getDocs(collection(db, 'universities')),
      ]);
      setHostels(hs.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
      const assigned = userProfile?.assignedCampuses || [];
      const mine = us.docs.map((d) => ({ id: d.id, ...d.data() })).find((u) => assigned.includes(u.id));
      setCampus(mine || null);
    } catch (err) {
      console.error('Error loading hostels:', err);
    }
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [currentUser, userProfile]);

  const openNew = () => {
    if (available >= MAX_HOSTELS) { alert('You have 50 hostels listed. Mark some as rented or remove them to add more.'); return; }
    setForm(EMPTY); setEditing('new');
  };
  const openEdit = (h) => {
    setForm({ ...EMPTY, ...h, price: String(h.price ?? ''), amenities: h.amenities || [], images: h.images || [], mapsLink: h.mapsLink || '' });
    setEditing(h);
  };

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggleAmenity = (a) => setForm((f) => ({ ...f, amenities: f.amenities.includes(a) ? f.amenities.filter((x) => x !== a) : [...f.amenities, a] }));

  const addPhoto = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (form.images.length >= 6) { alert('You can add up to 6 photos.'); return; }
    if (!file.type.startsWith('image/')) { alert('Please select an image file'); return; }
    if (file.size > 10 * 1024 * 1024) { alert('Image must be less than 10MB'); return; }
    try {
      setUploading(true);
      const compressed = await compressImage(file, 1200, 0.8);
      const url = await uploadWithProgress(compressed, 'hostels', () => {});
      setForm((f) => ({ ...f, images: [...f.images, url] }));
    } catch (err) {
      alert(err.message || 'Photo upload failed. Try again.');
    } finally {
      setUploading(false);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    if (!campus && editing === 'new') { alert('No campus is assigned to you yet.'); return; }
    const price = parseInt(String(form.price).replace(/[^0-9]/g, ''), 10);
    const whatsapp = form.whatsapp.replace(/[^0-9+]/g, '');
    if (!form.name.trim()) return alert('Enter the hostel name.');
    if (!price || price <= 0) return alert('Enter the price per year.');
    if (!form.area.trim()) return alert('Enter the area or street.');
    if (whatsapp.length < 10) return alert('Enter a WhatsApp number for the landlord or agent.');
    if (form.images.length === 0) return alert('Add at least one photo.');
    setSaving(true);
    try {
      const data = {
        name: form.name.trim(), price, priceUnit: 'year', roomType: form.roomType, gender: form.gender,
        area: form.area.trim(), distance: form.distance.trim(), description: form.description.trim(),
        whatsapp, mapsLink: form.mapsLink.trim(), amenities: form.amenities, images: form.images,
        updatedAt: serverTimestamp(),
      };
      if (editing === 'new') {
        await addDoc(collection(db, 'hostels'), {
          ...data,
          universityId: campus.id, university: campus.name || '',
          ambassadorId: currentUser.uid, ambassadorName: userProfile?.name || userProfile?.displayName || '',
          status: 'available', hiddenByAdmin: false, createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'hostels', editing.id), data);
      }
      setEditing(null);
      await load();
    } catch (err) {
      console.error(err);
      alert('Could not save. Try again.');
    }
    setSaving(false);
  };

  const toggleRented = async (h) => {
    const becomingRented = h.status !== 'rented';
    if (!becomingRented && available >= MAX_HOSTELS) { alert('You already have 50 available hostels.'); return; }
    const next = becomingRented ? 'rented' : 'available';
    try {
      await updateDoc(doc(db, 'hostels', h.id), { status: next, updatedAt: serverTimestamp() });
      setHostels((prev) => prev.map((x) => (x.id === h.id ? { ...x, status: next } : x)));
    } catch (err) {
      console.error(err);
      alert('Could not update. Try again.');
    }
  };

  const remove = async (h) => {
    if (!window.confirm(`Remove "${h.name}" for good? If it is only rented out, use "Mark as rented" instead.`)) return;
    try {
      await deleteDoc(doc(db, 'hostels', h.id));
      setHostels((prev) => prev.filter((x) => x.id !== h.id));
    } catch (err) {
      console.error(err);
      alert('Could not remove. Try again.');
    }
  };

  const inputCls = 'w-full border border-gray-300 px-3 py-2 rounded-lg focus:ring-2 focus:ring-cyan-400 outline-none text-sm';
  const chip = (on) => `px-3 py-1.5 rounded-full text-sm font-semibold border transition ${on ? 'bg-cyan-500 text-white border-cyan-500' : 'bg-white text-gray-700 border-gray-300 hover:border-cyan-400'}`;

  return (
    <div className="flex h-screen bg-gray-50">
      <AmbassadorSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 hover:bg-gray-100 rounded-lg"><Menu size={24} /></button>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Private Hostels</h2>
              <p className="text-sm text-gray-500">{campus?.name || 'No campus assigned'} · {available} of {MAX_HOSTELS} available hostels listed</p>
            </div>
          </div>
          <button onClick={openNew} disabled={!campus} className="flex items-center gap-2 px-4 py-2 bg-cyan-500 text-white rounded-lg hover:bg-cyan-600 transition text-sm font-medium disabled:opacity-50">
            <Plus size={18} /> Add hostel
          </button>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">
          <p className="text-sm text-gray-500 mb-4">When a hostel is full, tap "Mark as rented". Students will stop seeing it.</p>
          {loading ? (
            <p className="text-gray-500">Loading...</p>
          ) : hostels.length === 0 ? (
            <div className="text-center py-16 text-gray-500">
              <Home size={40} className="mx-auto text-gray-300 mb-3" />
              <p>No hostels yet. Click "Add hostel" to list one.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {hostels.map((h) => {
                const rented = h.status === 'rented';
                return (
                  <div key={h.id} className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
                    <div className="flex gap-3 p-3">
                      {h.images?.[0] ? <img src={h.images[0]} alt="" className={`w-24 h-24 rounded-xl object-cover flex-shrink-0 ${rented ? 'opacity-50' : ''}`} /> : <div className="w-24 h-24 rounded-xl bg-gray-100 flex-shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-gray-900 truncate">{h.name}</p>
                        <p className="text-sm text-gray-600">{naira(h.price)} / year · {h.roomType}</p>
                        <p className="text-xs text-gray-500 truncate">{h.gender} · {h.area}</p>
                        <div className="flex gap-2 mt-2">
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${rented ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-600'}`}>{rented ? 'Rented' : 'Available'}</span>
                          {h.hiddenByAdmin && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Hidden by admin</span>}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 border-t border-gray-100 text-sm font-medium">
                      <button onClick={() => openEdit(h)} className="py-2.5 hover:bg-gray-50 text-cyan-600 flex items-center justify-center gap-1.5"><Edit size={15} />Edit</button>
                      <button onClick={() => toggleRented(h)} className="py-2.5 hover:bg-gray-50 text-gray-700">{rented ? 'Mark available' : 'Mark as rented'}</button>
                      <button onClick={() => remove(h)} className="py-2.5 hover:bg-red-50 text-red-600 flex items-center justify-center gap-1.5"><Trash2 size={15} />Remove</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {editing && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b sticky top-0 bg-white z-10">
              <h3 className="font-bold text-lg">{editing === 'new' ? 'Add hostel' : 'Edit hostel'}</h3>
              <button type="button" onClick={() => setEditing(null)} className="p-2 hover:bg-gray-100 rounded-lg"><X size={18} /></button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">Photos (up to 6, first is the cover) *</label>
                <div className="flex flex-wrap gap-2">
                  {form.images.map((url, i) => (
                    <div key={url} className="relative">
                      <img src={url} alt="" className="w-20 h-20 rounded-lg object-cover" />
                      <button type="button" onClick={() => set('images', form.images.filter((_, j) => j !== i))} className="absolute -top-1.5 -right-1.5 bg-black/70 text-white rounded-full p-0.5"><X size={12} /></button>
                    </div>
                  ))}
                  <label className="w-20 h-20 rounded-lg border-2 border-dashed border-gray-300 flex items-center justify-center cursor-pointer hover:border-cyan-400 text-gray-400">
                    {uploading ? <span className="animate-spin h-5 w-5 border-2 border-cyan-500 border-t-transparent rounded-full" /> : <Upload size={22} />}
                    <input type="file" accept="image/*" className="hidden" onChange={addPhoto} disabled={uploading} />
                  </label>
                </div>
              </div>
              <div><label className="block text-sm font-medium mb-1">Hostel name *</label><input className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Grace Lodge" /></div>
              <div><label className="block text-sm font-medium mb-1">Price per year (₦) *</label><input className={inputCls} inputMode="numeric" value={form.price} onChange={(e) => set('price', e.target.value)} placeholder="e.g. 250000" /></div>
              <div><label className="block text-sm font-medium mb-1">Room type</label><div className="flex flex-wrap gap-2">{ROOM_TYPES.map((r) => <button type="button" key={r} onClick={() => set('roomType', r)} className={chip(form.roomType === r)}>{r}</button>)}</div></div>
              <div><label className="block text-sm font-medium mb-1">Who is it for?</label><div className="flex flex-wrap gap-2">{GENDERS.map((g) => <button type="button" key={g} onClick={() => set('gender', g)} className={chip(form.gender === g)}>{g}</button>)}</div></div>
              <div><label className="block text-sm font-medium mb-1">Area or street *</label><input className={inputCls} value={form.area} onChange={(e) => set('area', e.target.value)} placeholder="e.g. Behind main gate, Ayetoro Road" /></div>
              <div><label className="block text-sm font-medium mb-1">Google Maps link <span className="text-gray-400 font-normal">(best way to show the exact spot)</span></label><input className={inputCls} value={form.mapsLink} onChange={(e) => set('mapsLink', e.target.value)} placeholder="Open the hostel in Google Maps, tap Share, paste the link" /><MapPinPicker value={form.mapsLink} onPick={(link) => set('mapsLink', link)} /></div>
              <div><label className="block text-sm font-medium mb-1">Distance from campus</label><input className={inputCls} value={form.distance} onChange={(e) => set('distance', e.target.value)} placeholder="e.g. 5 min walk" /></div>
              <div><label className="block text-sm font-medium mb-1">What's included</label><div className="flex flex-wrap gap-2">{AMENITIES.map((a) => <button type="button" key={a} onClick={() => toggleAmenity(a)} className={chip(form.amenities.includes(a))}>{a}</button>)}</div></div>
              <div><label className="block text-sm font-medium mb-1">Description</label><textarea rows={4} className={inputCls} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Rooms available, rules, anything students should know" /></div>
              <div><label className="block text-sm font-medium mb-1">WhatsApp number of landlord or agent *</label><input className={inputCls} inputMode="tel" value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} placeholder="e.g. 08012345678" /></div>
            </div>
            <div className="px-5 py-4 border-t flex gap-3 sticky bottom-0 bg-white">
              <button type="submit" disabled={saving || uploading} className="flex-1 bg-cyan-500 text-white py-2.5 rounded-lg hover:bg-cyan-600 font-medium disabled:opacity-50">{saving ? 'Saving...' : editing === 'new' ? 'Publish hostel' : 'Save changes'}</button>
              <button type="button" onClick={() => setEditing(null)} className="flex-1 bg-gray-100 text-gray-700 py-2.5 rounded-lg hover:bg-gray-200 font-medium">Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
