// pages/admin/AdminOutings.jsx
//
// NEW — direct visibility into every posted Outing/Moment, matching
// AdminBusinesses.jsx's own layout and patterns exactly (same sidebar,
// same tab/filter shape, same toast usage) so it feels native to the
// rest of the admin panel rather than a one-off page.
//
// Built specifically in response to a real, still-unexplained pattern:
// a business's Outings disappearing roughly 24 hours after posting,
// with no code anywhere in the app found to cause it after an
// extensive review (TTL, Vercel logs, every upload/cleanup function).
// This screen makes that kind of disappearance immediately visible —
// each row shows exactly when a post was created, so a video vanishing
// from this list is now something you can literally watch happen,
// rather than something you only notice by chance days later on a
// specific business's page.
//
// Also doubles as ordinary content moderation — the delete button here
// is the same manual action available to any admin already, just with
// a real list to work from instead of digging through Firestore
// Console by hand.

import { useState, useEffect } from 'react';
import { Menu, Film, Image as ImageIcon, Trash2, Heart, MessageCircle, Eye, User, Store } from 'lucide-react';
import { AdminSidebar } from '../../components/AdminSidebar';
import { collection, getDocs, doc, deleteDoc, query, orderBy } from 'firebase/firestore';
import { db } from '../../firebase';
import toast from 'react-hot-toast';

const TABS = ['all', 'user', 'business'];

// Matches _score()'s own "how long ago" framing on the mobile side,
// but here it's purely informational — this page never re-sorts by
// engagement, only by recency, since the point is monitoring/moderation
// rather than the algorithmic feed itself.
function timeAgo(date) {
  if (!date) return 'Unknown';
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export default function AdminOutings() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [outings, setOutings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('all');
  const [deletingId, setDeletingId] = useState('');

  useEffect(() => {
    loadOutings();
  }, []);

  const loadOutings = async () => {
    setLoading(true);
    try {
      // orderBy('createdAt', 'desc') — newest first, so a post that
      // disappears is easy to spot missing from where it should be,
      // near the top, rather than buried in an unordered list.
      const snap = await getDocs(query(collection(db, 'outings'), orderBy('createdAt', 'desc')));
      const list = snap.docs.map(d => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
          createdAtDate: data.createdAt?.toDate ? data.createdAt.toDate() : null,
        };
      });
      setOutings(list);
    } catch (err) {
      console.error('Error loading outings:', err);
      toast.error('Failed to load Outings');
    }
    setLoading(false);
  };

  const handleDelete = async (id, caption) => {
    const preview = (caption || '').slice(0, 40);
    if (!window.confirm(`Delete this Outing${preview ? ` ("${preview}...")` : ''}? This can't be undone.`)) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'outings', id));
      setOutings(prev => prev.filter(o => o.id !== id));
      toast.success('Outing deleted');
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete — check Firestore permissions');
    }
    setDeletingId('');
  };

  const filtered = activeTab === 'all' ? outings : outings.filter(o => o.posterType === activeTab);

  return (
    <div className="flex h-screen bg-gray-50">
      <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 lg:px-8 py-4 sticky top-0 z-30">
          <div className="flex items-center gap-4">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 hover:bg-gray-100 rounded-lg">
              <Menu size={24} />
            </button>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Outings / Moments</h2>
            <span className="text-xs bg-gray-100 text-gray-600 px-2.5 py-1 rounded-full font-semibold">
              {outings.length} total
            </span>
          </div>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">
          <div className="max-w-5xl mx-auto">

            <div className="flex flex-wrap items-center gap-2 mb-6">
              {TABS.map(tab => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-full text-sm font-semibold capitalize transition ${
                    activeTab === tab ? 'bg-cyan-500 text-white' : 'bg-white text-gray-600 border border-gray-200 hover:border-cyan-400'
                  }`}
                >
                  {tab === 'all' ? 'All' : tab === 'user' ? 'From Users' : 'From Businesses'}
                </button>
              ))}
              <button
                onClick={loadOutings}
                className="px-4 py-2 rounded-full text-sm font-semibold bg-white text-gray-600 border border-gray-200 hover:border-cyan-400 transition"
              >
                Refresh
              </button>
            </div>

            {loading ? (
              <div className="flex justify-center py-20">
                <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-cyan-500" />
              </div>
            ) : filtered.length === 0 ? (
              <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
                <Film size={40} className="mx-auto text-gray-300 mb-3" />
                <p className="text-gray-500">No Outings to show.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filtered.map(o => (
                  <div key={o.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex items-start gap-4">
                    {/* Thumbnail — video's thumbnailUrl, or the first
                        image for a photo-carousel post */}
                    <div className="w-16 h-24 rounded-lg bg-gray-100 overflow-hidden flex-shrink-0 relative">
                      {(o.thumbnailUrl || (o.imageUrls && o.imageUrls[0])) ? (
                        <img
                          src={o.thumbnailUrl || o.imageUrls[0]}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          {o.postType === 'video' ? <Film size={20} className="text-gray-300" /> : <ImageIcon size={20} className="text-gray-300" />}
                        </div>
                      )}
                      <span className="absolute bottom-1 right-1 bg-black/60 text-white text-[9px] px-1 rounded">
                        {o.postType === 'video' ? 'Video' : `${(o.imageUrls || []).length} photos`}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {o.posterType === 'business' ? (
                              <Store size={13} className="text-cyan-500 flex-shrink-0" />
                            ) : (
                              <User size={13} className="text-gray-400 flex-shrink-0" />
                            )}
                            <p className="font-bold text-gray-900 text-sm truncate">{o.posterName || 'Unknown'}</p>
                          </div>
                          <p className="text-sm text-gray-600 mt-1 line-clamp-2">{o.caption || '(no caption)'}</p>
                        </div>
                        <button
                          onClick={() => handleDelete(o.id, o.caption)}
                          disabled={deletingId === o.id}
                          className="flex-shrink-0 text-gray-300 hover:text-red-500 transition disabled:opacity-50 p-1"
                          title="Delete"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-xs text-gray-500">
                        <span title={o.createdAtDate?.toLocaleString() || ''}>
                          {timeAgo(o.createdAtDate)}
                        </span>
                        <span className="flex items-center gap-1"><Heart size={11} /> {o.likeCount || 0}</span>
                        <span className="flex items-center gap-1"><MessageCircle size={11} /> {o.commentCount || 0}</span>
                        <span className="flex items-center gap-1"><Eye size={11} /> {o.viewCount || 0}</span>
                        {o.city && <span className="text-gray-400">{o.city}</span>}
                        {o.status && o.status !== 'active' && (
                          <span className="bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-semibold">
                            status: {o.status}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}