// src/pages/CampusHostelsPage.jsx
//
// Private hostels near campuses, listed by campus ambassadors, that
// students can rent. Public page: /campus-hostels
// Students contact the landlord/agent on WhatsApp. No payment here.

import { useState, useEffect } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { Link } from 'react-router-dom';
import { Home, MapPin, X, ChevronLeft, ChevronRight, MessageCircle, Footprints, Bed, Users, Info, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import LocationMapCard from '../components/LocationMapCard';

const naira = (v) => `₦${Number(v || 0).toLocaleString()}`;

const waNumber = (raw) => {
  let d = String(raw || '').replace(/[^0-9]/g, '');
  if (d.startsWith('0')) d = '234' + d.slice(1);
  return d;
};

function HostelCard({ h, onOpen }) {
  const cover = (h.images || [])[0];
  return (
    <button onClick={() => onOpen(h)} className="text-left bg-white rounded-2xl border border-gray-100 overflow-hidden hover:shadow-lg transition">
      <div className="relative h-44 bg-gray-100">
        {cover ? <img src={cover} alt={h.name} className="w-full h-full object-cover" loading="lazy" /> : <div className="w-full h-full flex items-center justify-center"><Home className="text-gray-300" size={36} /></div>}
        <span className="absolute top-2 left-2 bg-black/60 text-white text-[11px] font-semibold px-2.5 py-1 rounded-full">{h.gender}</span>
      </div>
      <div className="p-3">
        <p className="font-bold text-gray-900 truncate">{h.name}</p>
        <p className="text-cyan-600 font-bold text-sm">{naira(h.price)} <span className="text-gray-400 font-medium">/ year</span></p>
        <p className="text-xs text-gray-500 mt-1 truncate">{[h.distance, h.roomType].filter(Boolean).join(' · ')}</p>
        <p className="text-xs text-gray-400 truncate">{h.university}</p>
      </div>
    </button>
  );
}

function HostelModal({ h, onClose }) {
  const [idx, setIdx] = useState(0);
  const images = h.images || [];
  const wa = waNumber(h.whatsapp);
  const waText = encodeURIComponent(`Hello, I saw "${h.name}" on OutingStation. Is it still available?`);
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="relative h-64 bg-gray-100">
          {images.length > 0 ? <img src={images[idx]} alt={h.name} className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center"><Home className="text-gray-300" size={44} /></div>}
          <button onClick={onClose} className="absolute top-3 right-3 bg-white/90 rounded-full p-2"><X size={18} /></button>
          {images.length > 1 && (
            <>
              <button onClick={() => setIdx((idx - 1 + images.length) % images.length)} className="absolute left-3 top-1/2 -translate-y-1/2 bg-white/90 rounded-full p-2"><ChevronLeft size={18} /></button>
              <button onClick={() => setIdx((idx + 1) % images.length)} className="absolute right-3 top-1/2 -translate-y-1/2 bg-white/90 rounded-full p-2"><ChevronRight size={18} /></button>
              <span className="absolute bottom-3 right-3 bg-black/60 text-white text-xs px-2.5 py-1 rounded-full">{idx + 1}/{images.length}</span>
            </>
          )}
        </div>
        <div className="p-5">
          <h2 className="text-xl font-bold text-gray-900">{h.name}</h2>
          <p className="text-2xl font-extrabold text-cyan-600 mt-1">{naira(h.price)} <span className="text-sm font-medium text-gray-400">/ year</span></p>
          <div className="flex flex-wrap gap-2 mt-3">
            {h.roomType && <span className="flex items-center gap-1.5 bg-gray-100 rounded-full px-3 py-1.5 text-xs font-semibold text-gray-700"><Bed size={14} />{h.roomType}</span>}
            {h.gender && <span className="flex items-center gap-1.5 bg-gray-100 rounded-full px-3 py-1.5 text-xs font-semibold text-gray-700"><Users size={14} />{h.gender}</span>}
            {h.distance && <span className="flex items-center gap-1.5 bg-gray-100 rounded-full px-3 py-1.5 text-xs font-semibold text-gray-700"><Footprints size={14} />{h.distance}</span>}
          </div>
          <p className="flex items-start gap-2 text-sm text-gray-700 mt-4"><MapPin size={16} className="text-gray-400 mt-0.5 flex-shrink-0" />{h.area}</p>
          {(h.amenities || []).length > 0 && (
            <div className="mt-5">
              <p className="font-bold text-gray-900 text-sm mb-2">What's included</p>
              <div className="flex flex-wrap gap-2">
                {h.amenities.map((a) => <span key={a} className="flex items-center gap-1.5 bg-cyan-50 rounded-full px-3 py-1.5 text-xs font-semibold text-gray-700"><CheckCircle2 size={14} className="text-cyan-500" />{a}</span>)}
              </div>
            </div>
          )}
          {h.description && (
            <div className="mt-5">
              <p className="font-bold text-gray-900 text-sm mb-1">About this hostel</p>
              <p className="text-sm text-gray-600 whitespace-pre-line leading-relaxed">{h.description}</p>
            </div>
          )}
          <LocationMapCard mapsLink={h.mapsLink} address={h.area} city={h.university} />
          <div className="mt-5 flex gap-2 items-start bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800">
            <Info size={16} className="flex-shrink-0 mt-0.5" />
            Visit the hostel and inspect it before you pay. OutingStation does not collect rent, so never pay before you have seen the room.
          </div>
          {wa.length >= 10 && (
            <a href={`https://wa.me/${wa}?text=${waText}`} target="_blank" rel="noopener noreferrer"
              className="mt-5 w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-green-500 text-white font-bold hover:bg-green-600 transition">
              <MessageCircle size={18} /> Message on WhatsApp
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CampusHostelsPage() {
  const { userProfile } = useAuth();
  const [hostels, setHostels] = useState([]);
  const [universities, setUniversities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [university, setUniversity] = useState('');
  const [gender, setGender] = useState('All');
  const [sort, setSort] = useState('Newest');
  const [open, setOpen] = useState(null);
  const [pickedDefault, setPickedDefault] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [hs, us] = await Promise.all([getDocs(collection(db, 'hostels')), getDocs(collection(db, 'universities'))]);
        const list = hs.docs.map((d) => ({ id: d.id, ...d.data() }))
          .filter((h) => h.status === 'available' && h.hiddenByAdmin !== true)
          .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setHostels(list);
        setUniversities(us.docs.map((d) => d.data().name).filter(Boolean).sort());
      } catch (err) {
        console.error('Error loading hostels:', err);
      }
      setLoading(false);
    })();
  }, []);

  // Start on the student's own university when we know it.
  useEffect(() => {
    if (!pickedDefault && userProfile?.university) { setUniversity(userProfile.university); setPickedDefault(true); }
  }, [userProfile, pickedDefault]);

  let shown = hostels.filter((h) => (!university || h.university === university) && (gender === 'All' || h.gender === gender || h.gender === 'Mixed'));
  if (sort === 'Price: low to high') shown = [...shown].sort((a, b) => (a.price || 0) - (b.price || 0));
  if (sort === 'Price: high to low') shown = [...shown].sort((a, b) => (b.price || 0) - (a.price || 0));

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <div className="bg-white border-b border-gray-100 py-8 px-4">
        <div className="max-w-7xl mx-auto">
          <Link to="/campus" className="text-sm text-cyan-600 font-medium hover:underline">← Campus Life</Link>
          <h1 className="text-3xl md:text-4xl font-bold text-gray-900 mt-2">Private Hostels</h1>
          <p className="text-gray-500 mt-1">Hostels near campus that students can rent, listed by campus ambassadors.</p>
          <div className="mt-5 flex flex-wrap gap-3 items-center">
            <select value={university} onChange={(e) => setUniversity(e.target.value)} className="border-2 border-gray-200 rounded-xl px-3 py-2 text-sm bg-white">
              <option value="">All universities</option>
              {universities.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
            {['All', 'Boys', 'Girls'].map((g) => (
              <button key={g} onClick={() => setGender(g)} className={`px-4 py-2 rounded-xl text-sm font-semibold border-2 transition ${gender === g ? 'bg-cyan-500 border-cyan-500 text-white' : 'border-gray-200 text-gray-700 hover:border-cyan-400'}`}>{g}</button>
            ))}
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="border-2 border-gray-200 rounded-xl px-3 py-2 text-sm bg-white ml-auto">
              <option>Newest</option><option>Price: low to high</option><option>Price: high to low</option>
            </select>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-8">
        {loading ? (
          <p className="text-gray-500 text-center py-16">Loading hostels...</p>
        ) : shown.length === 0 ? (
          <div className="text-center py-16 text-gray-500">
            <Home size={40} className="mx-auto text-gray-300 mb-3" />
            <p className="font-medium">No hostels match right now.</p>
            <p className="text-sm mt-1">Try another university, or check back soon.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {shown.map((h) => <HostelCard key={h.id} h={h} onOpen={setOpen} />)}
          </div>
        )}
      </div>

      {open && <HostelModal h={open} onClose={() => setOpen(null)} />}
      <Footer />
    </div>
  );
}
