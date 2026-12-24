import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, Plus, Edit, Trash2, Eye, EyeOff, MapPin, Search } from 'lucide-react';
import { AdminSidebar } from '../../components/AdminSidebar';
import { collection, getDocs, deleteDoc, doc, updateDoc, addDoc, query, where, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';

// ✅ NEW — same Nigerian states list used across the app (mobile city
// pickers, marketplace city filter, etc.), with "All Cities" prepended
// since this one drives a filter rather than a required field.
const NIGERIAN_CITIES = [
  'All Cities',
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
  'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'FCT (Abuja)', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina',
  'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo',
  'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

export default function AdminPlaces() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [places, setPlaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('regular');
  const [filterStatus, setFilterStatus] = useState('All');
  // ✅ NEW
  const [filterCity, setFilterCity] = useState('All Cities');
  // ✅ NEW — 'All' | 'mine' (owner's own) | 'others' (listed for someone else)
  const [filterOwner, setFilterOwner] = useState('All');

  // Ownership claims waiting for review
  const [claims, setClaims] = useState([]);

  useEffect(() => {
    loadPlaces();
    loadClaims();
  }, []);

  const loadClaims = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'place_claims'), where('status', '==', 'pending')));
      setClaims(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) { console.error('Error loading claims:', err); }
  };

  const decideClaim = async (c, approve) => {
    if (!window.confirm(approve ? `Give "${c.placeTitle}" to ${c.name}?` : 'Reject this claim?')) return;
    try {
      if (approve) {
        await updateDoc(doc(db, 'events', c.placeId), {
          isSelfListed: true,
          createdBy: c.userId,
          organizerEmail: c.email || '',
          claimedBy: c.userId,
          ownerVerified: true,
          claimedAt: serverTimestamp(),
        });
      }
      await updateDoc(doc(db, 'place_claims', c.id), {
        status: approve ? 'approved' : 'rejected',
        decidedAt: serverTimestamp(),
      });
      setClaims(prev => prev.filter(x => x.id !== c.id));
      if (approve) loadPlaces();

      // Tell the person who claimed it: in-app notification + email.
      // Failures here never undo the decision.
      try {
        await addDoc(collection(db, 'notifications'), {
          userId: c.userId,
          title: approve ? 'Your claim was approved 🎉' : 'Your claim was not approved',
          message: approve
            ? `${c.placeTitle} is now yours. You can edit it any time.`
            : `We could not confirm your claim for ${c.placeTitle}. Contact us if you think this is a mistake.`,
          type: 'claim_decided',
          eventId: c.placeId,
          read: false,
          createdAt: serverTimestamp(),
        });
      } catch (e) { console.error('claim notification failed:', e); }
      if (c.email) {
        fetch('/api/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'claim_decided',
            claimantEmail: c.email,
            claimantName: c.name || '',
            placeTitle: c.placeTitle || 'your place',
            approved: approve,
          }),
        }).catch(err => console.error('notify (claim_decided) failed:', err));
      }
    } catch (err) {
      console.error(err);
      alert('Could not save. Try again.');
    }
  };

  const loadPlaces = async () => {
    try {
      setLoading(true);
      const snapshot = await getDocs(collection(db, 'events'));
      const allPlaces = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(e => e.subCategory === 'places');
      setPlaces(allPlaces);
    } catch (err) {
      console.error('Error loading places:', err);
    }
    setLoading(false);
  };

  const handleDelete = async (placeId) => {
    if (!window.confirm('Are you sure you want to delete this place?')) return;
    try {
      await deleteDoc(doc(db, 'events', placeId));
      setPlaces(prev => prev.filter(p => p.id !== placeId));
    } catch (err) {
      console.error('Error deleting place:', err);
    }
  };

  const handleToggleStatus = async (place) => {
    const newStatus = place.status === 'published' ? 'draft' : 'published';
    try {
      await updateDoc(doc(db, 'events', place.id), { status: newStatus });
      setPlaces(prev => prev.map(p =>
        p.id === place.id ? { ...p, status: newStatus } : p
      ));
    } catch (err) {
      console.error('Error updating status:', err);
    }
  };

  // One-click fix for places listed before the "for someone else" option existed.
  const handleToggleOwner = async (place) => {
    const next = place.isSelfListed === false; // true => owner's own
    try {
      await updateDoc(doc(db, 'events', place.id), { isSelfListed: next });
      setPlaces(prev => prev.map(p => p.id === place.id ? { ...p, isSelfListed: next } : p));
    } catch (err) {
      console.error('Error updating owner flag:', err);
      alert('Could not save. Try again.');
    }
  };

  const handleToggleFlag = async (place, field) => {
    const next = place[field] !== true;
    try {
      await updateDoc(doc(db, 'events', place.id), { [field]: next });
      setPlaces(prev => prev.map(p => p.id === place.id ? { ...p, [field]: next } : p));
    } catch (err) {
      console.error('Error updating flag:', err);
      alert('Could not save. Try again.');
    }
  };

  const filteredPlaces = places.filter(place => {
    const matchesSearch =
      place.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      place.location?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      place.university?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      place.category?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesType =
      filterType === 'All' || place.eventType === filterType;
    const matchesStatus =
      filterStatus === 'All' || place.status === filterStatus;
    // ✅ NEW — matches the same "loose contains" approach the mobile
    // city filters use, so "FCT (Abuja)" still matches a place whose
    // location just says "Abuja".
    const matchesCity =
      filterCity === 'All Cities' ||
      (place.location || '').toLowerCase().includes(
        filterCity.toLowerCase().replace(' (abuja)', '')
      );
    // isSelfListed === false means someone listed it for another owner.
    // Older places have no value and count as the owner's own.
    const matchesOwner =
      filterOwner === 'All' ||
      (filterOwner === 'others' ? place.isSelfListed === false : place.isSelfListed !== false);
    return matchesSearch && matchesType && matchesStatus && matchesCity && matchesOwner;
  });

  const publishedCount = places.filter(p => p.status === 'published').length;
  const draftCount = places.filter(p => p.status === 'draft').length;
  const campusCount = places.filter(p => p.eventType === 'campus').length;
  const regularCount = places.filter(p => p.eventType === 'regular').length;
  const othersCount = places.filter(p => p.isSelfListed === false).length;

  return (
    <div className="flex h-screen bg-gray-50">
      <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-2 hover:bg-gray-100 rounded-lg"
              >
                <Menu size={24} />
              </button>
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Manage Places</h2>
                <p className="text-sm text-gray-500">
                  {filteredPlaces.length} of {places.length} places shown
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={loadPlaces}
                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition text-sm"
              >
                Refresh
              </button>
              <button
                onClick={() => navigate('/admin/places/create')}
                className="flex items-center gap-2 px-4 py-2 bg-cyan-500 text-white rounded-lg hover:bg-cyan-600 transition text-sm font-medium"
              >
                <Plus size={18} />
                Add Place
              </button>
            </div>
          </div>

          {claims.length > 0 && (
            <div className="mt-4 bg-amber-50 border border-amber-200 rounded-xl p-4">
              <p className="font-bold text-amber-900 text-sm mb-3">Ownership claims waiting ({claims.length})</p>
              <div className="space-y-3">
                {claims.map(c => (
                  <div key={c.id} className="bg-white rounded-lg p-3 text-sm">
                    <p className="font-bold text-gray-900">{c.placeTitle}</p>
                    <p className="text-gray-600">{c.name} · {c.phone}{c.email ? ` · ${c.email}` : ''}</p>
                    <p className="text-gray-500 mt-1 break-words">Proof: {c.proof}</p>
                    <div className="flex gap-2 mt-2">
                      <button onClick={() => decideClaim(c, true)} className="px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-bold">Approve</button>
                      <button onClick={() => decideClaim(c, false)} className="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 text-xs font-bold">Reject</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filters */}
          <div className="mt-4 flex flex-col sm:flex-row gap-3">
            <div className="flex-1 relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Search places..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 outline-none text-sm"
              />
            </div>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 outline-none text-sm"
            >
              <option value="regular">Regular places</option>
              <option value="campus">Campus places</option>
              <option value="All">All types</option>
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 outline-none text-sm"
            >
              <option value="All">All Status</option>
              <option value="published">Published</option>
              <option value="draft">Draft</option>
            </select>
            {/* ✅ NEW — owner filter */}
            <select
              value={filterOwner}
              onChange={(e) => setFilterOwner(e.target.value)}
              className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 outline-none text-sm"
            >
              <option value="All">All owners</option>
              <option value="others">Listed for someone else ({othersCount})</option>
              <option value="mine">Owner's own</option>
            </select>
            {/* ✅ NEW — city filter */}
            <select
              value={filterCity}
              onChange={(e) => setFilterCity(e.target.value)}
              className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 outline-none text-sm"
            >
              {NIGERIAN_CITIES.map(city => (
                <option key={city} value={city}>{city}</option>
              ))}
            </select>
          </div>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">

          {/* Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
            <div className="bg-white rounded-xl p-4 border border-gray-200">
              <p className="text-2xl font-bold text-gray-900">{places.length}</p>
              <p className="text-sm text-gray-500 mt-1">Total Places</p>
            </div>
            <div className="bg-white rounded-xl p-4 border border-gray-200">
              <p className="text-2xl font-bold text-emerald-600">{publishedCount}</p>
              <p className="text-sm text-gray-500 mt-1">Published</p>
            </div>
            <div className="bg-white rounded-xl p-4 border border-gray-200">
              <p className="text-2xl font-bold text-purple-600">{campusCount}</p>
              <p className="text-sm text-gray-500 mt-1">Campus Places</p>
            </div>
            <div className="bg-white rounded-xl p-4 border border-gray-200">
              <p className="text-2xl font-bold text-blue-600">{regularCount}</p>
              <p className="text-sm text-gray-500 mt-1">Regular Places</p>
            </div>
          </div>

          {/* Table */}
          {loading ? (
            <div className="flex justify-center py-20">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-cyan-500"></div>
            </div>
          ) : filteredPlaces.length === 0 ? (
            <div className="text-center py-20 bg-white rounded-xl border border-gray-200">
              <MapPin size={48} className="text-gray-300 mx-auto mb-4" />
              <p className="text-gray-500 text-lg font-medium">No places found</p>
              <p className="text-gray-400 text-sm mt-1">Add your first place to get started</p>
              <button
                onClick={() => navigate('/admin/places/create')}
                className="inline-flex items-center gap-2 mt-4 bg-cyan-500 text-white px-4 py-2 rounded-lg hover:bg-cyan-600 transition text-sm font-medium"
              >
                <Plus size={16} />
                Add Place
              </button>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr>
                      {['Place', 'Type', 'Category', 'Sub-Category', 'Location', 'Hours', 'Status', 'Actions'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredPlaces.map(place => (
                      <tr key={place.id} className="hover:bg-gray-50 transition">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <img
                              src={place.imageUrl || 'https://images.unsplash.com/photo-1562774053-701939374585?w=100'}
                              alt={place.title}
                              className="w-10 h-10 rounded-lg object-cover flex-shrink-0"
                              onError={(e) => e.target.src = 'https://images.unsplash.com/photo-1562774053-701939374585?w=100'}
                            />
                            <div>
                              <p className="font-medium text-gray-900 text-sm line-clamp-1">{place.title}</p>
                              {place.eventType !== 'campus' && (<>
                              {place.isSelfListed === false ? (
                                <p className="text-xs text-amber-600 font-semibold">
                                  Listed for someone else ·{' '}
                                  <button onClick={() => handleToggleOwner(place)} className="underline font-normal">mark as owner's own</button>
                                </p>
                              ) : (
                                <button onClick={() => handleToggleOwner(place)} className="text-xs text-gray-400 underline">mark as listed for someone else</button>
                              )}
                              <p className="text-xs text-gray-400 flex gap-3">
                                <button onClick={() => handleToggleFlag(place, 'ownerVerified')} className={place.ownerVerified === true || place.claimedBy ? 'text-cyan-600 font-semibold' : 'underline'}>
                                  {place.ownerVerified === true || place.claimedBy ? 'Verified owner: on' : 'Mark verified owner'}
                                </button>
                                <button onClick={() => handleToggleFlag(place, 'isGovernment')} className={place.isGovernment === true ? 'text-emerald-600 font-semibold' : 'underline'}>
                                  {place.isGovernment === true ? 'Government: on' : 'Mark government'}
                                </button>
                              </p>
                              </>)}
                              {place.university && (
                                <p className="text-xs text-gray-400">🏛️ {place.university}</p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`text-xs px-2.5 py-1 rounded-full font-medium whitespace-nowrap ${
                            place.eventType === 'campus'
                              ? 'bg-purple-100 text-purple-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}>
                            {place.eventType === 'campus' ? '🎓 Campus' : '📍 Regular'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                          {place.category || '—'}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                          {place.campusSubCategory || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs text-gray-600 flex items-center gap-1 whitespace-nowrap">
                            <MapPin size={11} className="text-cyan-500" />
                            {place.location || '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap">
                          {place.openingTime && place.closingTime
                            ? `${place.openingTime} - ${place.closingTime}`
                            : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`text-xs px-2.5 py-1 rounded-full font-medium whitespace-nowrap ${
                            place.status === 'published'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-yellow-100 text-yellow-700'
                          }`}>
                            {place.status === 'published' ? 'Published' : 'Draft'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleToggleStatus(place)}
                              className="p-1.5 hover:bg-gray-100 rounded-lg transition text-gray-500"
                              title={place.status === 'published' ? 'Unpublish' : 'Publish'}
                            >
                              {place.status === 'published' ? <EyeOff size={15} /> : <Eye size={15} />}
                            </button>
                            <button
                              onClick={() => navigate(`/admin/places/edit/${place.id}`)}
                              className="p-1.5 hover:bg-blue-50 rounded-lg transition text-blue-600"
                              title="Edit"
                            >
                              <Edit size={15} />
                            </button>
                            <button
                              onClick={() => handleDelete(place.id)}
                              className="p-1.5 hover:bg-red-50 rounded-lg transition text-red-500"
                              title="Delete"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-3 border-t border-gray-100 text-sm text-gray-500">
                Showing {filteredPlaces.length} of {places.length} places
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}