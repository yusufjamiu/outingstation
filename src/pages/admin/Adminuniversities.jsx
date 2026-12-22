import { useState, useEffect } from 'react';
import { Menu, Plus, Edit, Trash2, GraduationCap, X, Save, Upload, Video, BadgeCheck, Home } from 'lucide-react';
import { AdminSidebar } from '../../components/AdminSidebar';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, query, where } from 'firebase/firestore';
import { db } from '../../firebase';

export default function AdminUniversities() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingUniversity, setEditingUniversity] = useState(null);
  const [universities, setUniversities] = useState([]);
  const [uploadingUniImage, setUploadingUniImage] = useState(null);

  // Moments posted on behalf of a university. They belong to the
  // university, so they stay here even if the ambassador is removed or
  // their account is deleted.
  const [momentsUni, setMomentsUni] = useState(null);
  const [moments, setMoments] = useState([]);
  const [momentsLoading, setMomentsLoading] = useState(false);

  const openMoments = async (uni) => {
    setMomentsUni(uni);
    setMoments([]);
    setMomentsLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'outings'), where('universityId', '==', uni.id)));
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      setMoments(list);
    } catch (err) {
      console.error('Error loading moments:', err);
    }
    setMomentsLoading(false);
  };

  // Private hostels listed by this university's ambassador(s). Admin can
  // hide a listing from students, show it again, or delete it.
  const [hostelsUni, setHostelsUni] = useState(null);
  const [hostels, setHostels] = useState([]);
  const [hostelsLoading, setHostelsLoading] = useState(false);

  const openHostels = async (uni) => {
    setHostelsUni(uni);
    setHostels([]);
    setHostelsLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'hostels'), where('universityId', '==', uni.id)));
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      setHostels(list);
    } catch (err) {
      console.error('Error loading hostels:', err);
    }
    setHostelsLoading(false);
  };

  const toggleHostelHidden = async (h) => {
    const next = !h.hiddenByAdmin;
    try {
      await updateDoc(doc(db, 'hostels', h.id), { hiddenByAdmin: next });
      setHostels(prev => prev.map(x => x.id === h.id ? { ...x, hiddenByAdmin: next } : x));
    } catch (err) {
      console.error(err);
      alert('Could not update. Try again.');
    }
  };

  const deleteHostel = async (id) => {
    if (!window.confirm('Delete this hostel? This cannot be undone.')) return;
    try {
      await deleteDoc(doc(db, 'hostels', id));
      setHostels(prev => prev.filter(x => x.id !== id));
    } catch (err) {
      console.error(err);
      alert('Could not delete. Try again.');
    }
  };

  const deleteMoment = async (id) => {
    if (!window.confirm('Delete this Moment? This cannot be undone.')) return;
    try {
      await deleteDoc(doc(db, 'outings', id));
      setMoments(prev => prev.filter(m => m.id !== id));
    } catch (err) {
      console.error(err);
      alert('Could not delete. Try again.');
    }
  };

  // ✅ NEW — acronym added (e.g. "UNILAG", "UI", "OAU"). Required so it's
  // always available for Home's student nav chip and the signup/settings
  // university pickers, which display the acronym rather than the full name.
  const [formData, setFormData] = useState({
    name: '',
    acronym: '',
    location: '',
    slug: '',
    imageUrl: ''
  });

  useEffect(() => {
    loadUniversities();
  }, []);

  const loadUniversities = async () => {
    try {
      const snapshot = await getDocs(collection(db, 'universities'));
      const data = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setUniversities(data);
    } catch (err) {
      console.error('Error loading universities:', err);
    }
  };

  const generateSlug = (name) => {
    return name
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .trim();
  };

  const handleOpenModal = (university = null) => {
    if (university) {
      setEditingUniversity(university);
      setFormData({
        name: university.name,
        acronym: university.acronym || '',
        location: university.location,
        slug: university.slug,
        imageUrl: university.imageUrl || ''
      });
    } else {
      setEditingUniversity(null);
      setFormData({ name: '', acronym: '', location: '', slug: '', imageUrl: '' });
    }
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingUniversity(null);
    setFormData({ name: '', acronym: '', location: '', slug: '', imageUrl: '' });
  };

  const handleNameChange = (e) => {
    const name = e.target.value;
    setFormData({ ...formData, name, slug: generateSlug(name) });
  };

  // ✅ CLOUDINARY UPLOAD FUNCTION
  const uploadToCloudinary = async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET);
    formData.append('folder', 'outingstation/universities');

    try {
      console.log('📤 Uploading to Cloudinary...');
      
      const response = await fetch(
        `https://api.cloudinary.com/v1_1/${import.meta.env.VITE_CLOUDINARY_CLOUD_NAME}/image/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );

      if (!response.ok) {
        throw new Error(`Upload failed: ${response.statusText}`);
      }

      const data = await response.json();
      console.log('✅ Cloudinary upload successful!');
      return data.secure_url;
    } catch (error) {
      console.error('❌ Cloudinary upload error:', error);
      throw error;
    }
  };

  // ✅ CLOUDINARY IMAGE UPLOAD HANDLER
  const handleUniversityImageUpload = async (e, universityId) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        alert('Please select an image file');
        return;
      }

      // Validate file size (max 10MB)
      if (file.size > 10 * 1024 * 1024) {
        alert('Image must be less than 10MB');
        return;
      }

      setUploadingUniImage(universityId);

      // Upload to Cloudinary
      console.log('📤 Uploading university image to Cloudinary...');
      const imageUrl = await uploadToCloudinary(file);
      console.log('✅ Upload complete:', imageUrl);

      // Update university in Firestore
      const uniRef = doc(db, 'universities', universityId);
      await updateDoc(uniRef, {
        imageUrl: imageUrl
      });

      // Reload universities list
      await loadUniversities();

      setUploadingUniImage(null);
      alert('University image updated successfully!');

    } catch (error) {
      console.error('❌ Upload error:', error);
      alert(error.message || 'Failed to upload university image');
      setUploadingUniImage(null);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // ✅ NEW — acronym is required, same as name/location/slug.
    if (!formData.acronym.trim()) {
      alert('Please enter an acronym (e.g. UNILAG, OAU, UI).');
      return;
    }

    try {
      const payload = { ...formData, acronym: formData.acronym.trim().toUpperCase() };

      if (editingUniversity) {
        await updateDoc(doc(db, 'universities', editingUniversity.id), payload);
      } else {
        await addDoc(collection(db, 'universities'), {
          ...payload,
          eventCount: 0,
          createdAt: new Date()
        });
      }

      await loadUniversities();
      handleCloseModal();
    } catch (error) {
      console.error('Error saving university:', error);
      alert('Something went wrong.');
    }
  };

  // Grey tick = official campus account. Shown next to the university's
  // name on its Moments posts in the app. Turned on/off here only.
  const toggleVerified = async (uni) => {
    const next = !uni.verified;
    try {
      await updateDoc(doc(db, 'universities', uni.id), { verified: next });
      setUniversities(prev => prev.map(u => u.id === uni.id ? { ...u, verified: next } : u));
    } catch (err) {
      console.error(err);
      alert('Could not update. Try again.');
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm('Delete this university?')) {
      await deleteDoc(doc(db, 'universities', id));
      loadUniversities();
    }
  };

  return (
    <div className="flex h-screen bg-gray-50">
      <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-6 py-4 flex justify-between items-center">
          <h2 className="text-2xl font-bold">Manage Universities</h2>
          <button
            onClick={() => handleOpenModal()}
            className="flex items-center gap-2 px-4 py-2 bg-cyan-500 text-white rounded-lg hover:bg-cyan-600"
          >
            <Plus size={20} />
            Add University
          </button>
        </header>

        <div className="p-6">
          {/* University Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {universities.map((uni) => (
              <div key={uni.id} className="bg-white rounded-xl shadow border overflow-hidden">
                {/* University Image */}
                <div className="relative h-48 bg-gray-200">
                  {uni.imageUrl ? (
                    <img
                      src={uni.imageUrl}
                      alt={uni.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <GraduationCap size={48} className="text-gray-400" />
                    </div>
                  )}

                  {/* ✅ NEW — acronym badge, top-left, so it's visible at a
                      glance in the grid without opening the edit modal */}
                  {uni.acronym && (
                    <div className="absolute top-2 left-2 px-3 py-1 bg-cyan-500 text-white text-xs font-bold rounded-full shadow">
                      {uni.acronym}
                    </div>
                  )}

                  {/* Upload Button Overlay */}
                  <label className="absolute bottom-2 right-2 cursor-pointer">
                    <div className="px-4 py-2 bg-cyan-500 text-white rounded-lg hover:bg-cyan-600 transition font-medium text-sm flex items-center gap-2 shadow-lg">
                      {uploadingUniImage === uni.id ? (
                        <>
                          <div className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" />
                          <span>Uploading...</span>
                        </>
                      ) : (
                        <>
                          <Upload size={16} />
                          <span>Upload Image</span>
                        </>
                      )}
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleUniversityImageUpload(e, uni.id)}
                      disabled={uploadingUniImage === uni.id}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* University Info */}
                <div className="p-4">
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex-1">
                      <h3 className="text-lg font-bold text-gray-900 mb-1 flex items-center gap-1.5">
                        {uni.name}
                        {uni.verified && <BadgeCheck size={18} className="text-slate-500 flex-shrink-0" />}
                      </h3>
                      <p className="text-sm text-gray-600 mb-1">{uni.location}</p>
                      <p className="text-xs text-gray-400 font-mono">{uni.slug}</p>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <button
                    onClick={() => toggleVerified(uni)}
                    className={`w-full mt-3 flex items-center justify-center gap-2 px-3 py-2 rounded-lg transition text-sm font-medium ${uni.verified ? 'bg-slate-600 text-white hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                  >
                    <BadgeCheck size={16} />
                    {uni.verified ? 'Verified (tap to remove)' : 'Mark as verified'}
                  </button>

                  <div className="flex gap-2 mt-4 pt-4 border-t">
                    <button
                      onClick={() => openHostels(uni)}
                      className="flex-1 flex items-center justify-center gap-2 px-3 py-2 text-sky-600 bg-sky-50 rounded-lg hover:bg-sky-100 transition"
                    >
                      <Home size={16} />
                      <span className="text-sm font-medium">Hostels</span>
                    </button>
                    <button
                      onClick={() => openMoments(uni)}
                      className="flex-1 flex items-center justify-center gap-2 px-3 py-2 text-purple-600 bg-purple-50 rounded-lg hover:bg-purple-100 transition"
                    >
                      <Video size={16} />
                      <span className="text-sm font-medium">Moments</span>
                    </button>
                    <button 
                      onClick={() => handleOpenModal(uni)} 
                      className="flex-1 flex items-center justify-center gap-2 px-3 py-2 text-blue-600 bg-blue-50 rounded-lg hover:bg-blue-100 transition"
                    >
                      <Edit size={16} />
                      <span className="text-sm font-medium">Edit</span>
                    </button>
                    <button 
                      onClick={() => handleDelete(uni.id)} 
                      className="flex-1 flex items-center justify-center gap-2 px-3 py-2 text-red-600 bg-red-50 rounded-lg hover:bg-red-100 transition"
                    >
                      <Trash2 size={16} />
                      <span className="text-sm font-medium">Delete</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {universities.length === 0 && (
            <div className="text-center py-12 text-gray-500">
              <GraduationCap size={48} className="mx-auto mb-4 text-gray-300" />
              <p className="text-lg">No universities yet.</p>
              <p className="text-sm mt-2">Click "Add University" to get started.</p>
            </div>
          )}
        </div>
      </main>

      {hostelsUni && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b sticky top-0 bg-white">
              <div>
                <h3 className="font-bold text-lg">{hostelsUni.acronym || hostelsUni.name} Private Hostels</h3>
                <p className="text-xs text-gray-500">{hostelsUni.name}</p>
              </div>
              <button onClick={() => setHostelsUni(null)} className="p-2 hover:bg-gray-100 rounded-lg"><X size={18} /></button>
            </div>
            <div className="p-5">
              {hostelsLoading ? (
                <p className="text-sm text-gray-500">Loading...</p>
              ) : hostels.length === 0 ? (
                <p className="text-sm text-gray-500">No hostels listed for this university yet.</p>
              ) : (
                <div className="space-y-3">
                  {hostels.map(h => {
                    const thumb = (h.images && h.images[0]) || '';
                    return (
                      <div key={h.id} className="flex gap-3 border rounded-xl p-3">
                        {thumb ? <img src={thumb} alt="" className="w-20 h-20 rounded-lg object-cover flex-shrink-0" /> : <div className="w-20 h-20 rounded-lg bg-gray-100 flex-shrink-0" />}
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-gray-900 truncate">{h.name}</p>
                          <p className="text-xs text-gray-600">₦{Number(h.price || 0).toLocaleString()} / year · {h.roomType} · {h.gender}</p>
                          <p className="text-xs text-gray-500 truncate">{h.area}</p>
                          <p className="text-xs mt-1">
                            <span className={h.status === 'rented' ? 'text-red-600 font-semibold' : 'text-green-600 font-semibold'}>{h.status === 'rented' ? 'Rented' : 'Available'}</span>
                            {h.hiddenByAdmin && <span className="ml-2 text-gray-500 font-semibold">Hidden by admin</span>}
                            {h.ambassadorName && <span className="ml-2 text-gray-400">by {h.ambassadorName}</span>}
                          </p>
                        </div>
                        <div className="flex flex-col gap-1 self-start">
                          <button onClick={() => toggleHostelHidden(h)} className="px-2 py-1 text-xs rounded-lg bg-gray-100 hover:bg-gray-200">{h.hiddenByAdmin ? 'Show' : 'Hide'}</button>
                          <button onClick={() => deleteHostel(h.id)} className="px-2 py-1 text-xs rounded-lg text-red-600 bg-red-50 hover:bg-red-100">Delete</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {momentsUni && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b sticky top-0 bg-white">
              <div>
                <h3 className="font-bold text-lg">{momentsUni.acronym || momentsUni.name} Moments</h3>
                <p className="text-xs text-gray-500">{momentsUni.name}</p>
              </div>
              <button onClick={() => setMomentsUni(null)} className="p-2 hover:bg-gray-100 rounded-lg"><X size={18} /></button>
            </div>
            <div className="p-5">
              {momentsLoading ? (
                <p className="text-sm text-gray-500">Loading...</p>
              ) : moments.length === 0 ? (
                <p className="text-sm text-gray-500">No Moments posted for this university yet.</p>
              ) : (
                <div className="space-y-3">
                  {moments.map(m => {
                    const thumb = m.thumbnailUrl || (m.imageUrls && m.imageUrls[0]) || '';
                    return (
                      <div key={m.id} className="flex gap-3 border rounded-xl p-3">
                        {thumb ? <img src={thumb} alt="" className="w-20 h-20 rounded-lg object-cover flex-shrink-0" /> : <div className="w-20 h-20 rounded-lg bg-gray-100 flex-shrink-0" />}
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-purple-600">{m.postType === 'video' ? 'Video' : 'Photos'}</p>
                          <p className="text-sm text-gray-800 line-clamp-2">{m.caption || 'No caption'}</p>
                          <p className="text-xs text-gray-400 mt-1">{m.createdAt?.seconds ? new Date(m.createdAt.seconds * 1000).toLocaleDateString() : ''} · {m.likeCount || 0} likes · {m.viewCount || 0} views</p>
                        </div>
                        <button onClick={() => deleteMoment(m.id)} className="self-start p-2 text-red-500 hover:bg-red-50 rounded-lg"><Trash2 size={16} /></button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-xl font-bold">
                {editingUniversity ? 'Edit University' : 'Add University'}
              </h3>
              <button onClick={handleCloseModal} className="p-1 hover:bg-gray-100 rounded">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  University Name *
                </label>
                <input
                  type="text"
                  placeholder="e.g., University of Lagos"
                  value={formData.name}
                  onChange={handleNameChange}
                  required
                  className="w-full border border-gray-300 px-4 py-2 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none"
                />
              </div>

              {/* ✅ NEW — Acronym field, required. Uppercased on save so
                  it's consistent everywhere it's displayed (Home chip,
                  signup/settings dropdowns). */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Acronym * <span className="text-xs text-gray-500">(shown on the app's nav chip)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g., UNILAG"
                  value={formData.acronym}
                  onChange={(e) => setFormData({ ...formData, acronym: e.target.value })}
                  required
                  maxLength={12}
                  className="w-full border border-gray-300 px-4 py-2 rounded-lg font-mono uppercase focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Location *
                </label>
                <input
                  type="text"
                  placeholder="e.g., Lagos, Nigeria"
                  value={formData.location}
                  onChange={(e) =>
                    setFormData({ ...formData, location: e.target.value })
                  }
                  required
                  className="w-full border border-gray-300 px-4 py-2 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Slug * <span className="text-xs text-gray-500">(Auto-generated)</span>
                </label>
                <input
                  type="text"
                  placeholder="university-of-lagos"
                  value={formData.slug}
                  onChange={(e) =>
                    setFormData({ ...formData, slug: e.target.value })
                  }
                  required
                  className="w-full border border-gray-300 px-4 py-2 rounded-lg font-mono text-sm focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Image URL <span className="text-xs text-gray-500">(Optional - can upload after creating)</span>
                </label>
                <input
                  type="text"
                  placeholder="https://example.com/image.jpg"
                  value={formData.imageUrl}
                  onChange={(e) =>
                    setFormData({ ...formData, imageUrl: e.target.value })
                  }
                  className="w-full border border-gray-300 px-4 py-2 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none"
                />
                <p className="text-xs text-gray-500 mt-1">
                  You can upload an image using the "Upload Image" button after creating the university.
                </p>
              </div>

              {formData.imageUrl && (
                <div className="border rounded-lg p-2">
                  <img 
                    src={formData.imageUrl} 
                    alt="Preview" 
                    className="w-full h-32 object-cover rounded"
                    onError={(e) => {
                      e.target.style.display = 'none';
                    }}
                  />
                </div>
              )}

              <div className="flex gap-3 pt-4 border-t">
                <button
                  type="submit"
                  className="flex-1 flex items-center justify-center gap-2 bg-cyan-500 text-white py-2.5 rounded-lg hover:bg-cyan-600 transition font-medium"
                >
                  <Save size={18} />
                  {editingUniversity ? 'Update' : 'Create'}
                </button>

                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="flex-1 bg-gray-100 text-gray-700 py-2.5 rounded-lg hover:bg-gray-200 transition font-medium"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}