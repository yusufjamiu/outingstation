// pages/admin/AdminReports.jsx
// Reports sent by people from the Moments feed. Each row shows the Moment,
// the reason and who posted it. Admin can remove the Moment or dismiss the report.

import { useState, useEffect } from 'react';
import { Menu, Flag, Film, Trash2, Check } from 'lucide-react';
import { AdminSidebar } from '../../components/AdminSidebar';
import { collection, getDocs, getDoc, doc, deleteDoc, updateDoc, query, orderBy } from 'firebase/firestore';
import { db } from '../../firebase';
import toast from 'react-hot-toast';

const TABS = ['new', 'done'];

function timeAgo(date) {
  if (!date) return 'Unknown';
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function AdminReports() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('new');
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    load();
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'reported_content'), orderBy('createdAt', 'desc')));
      const list = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data();
          let outing = null;
          if (data.outingId) {
            try {
              const o = await getDoc(doc(db, 'outings', data.outingId));
              if (o.exists()) outing = { id: o.id, ...o.data() };
            } catch (e) {
              outing = null;
            }
          }
          return {
            id: d.id,
            ...data,
            outing,
            createdAtDate: data.createdAt?.toDate ? data.createdAt.toDate() : null,
          };
        })
      );
      setReports(list);
    } catch (err) {
      console.error('Error loading reports:', err);
      toast.error('Could not load reports');
    }
    setLoading(false);
  };

  const setStatus = (id, status) =>
    setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));

  const dismiss = async (r) => {
    setBusyId(r.id);
    try {
      await updateDoc(doc(db, 'reported_content', r.id), { status: 'dismissed' });
      setStatus(r.id, 'dismissed');
      toast.success('Report dismissed');
    } catch (err) {
      console.error(err);
      toast.error('Could not update the report');
    }
    setBusyId('');
  };

  const removeMoment = async (r) => {
    if (!window.confirm('Remove this Moment for everyone? This cannot be undone.')) return;
    setBusyId(r.id);
    try {
      await deleteDoc(doc(db, 'outings', r.outingId));
      await updateDoc(doc(db, 'reported_content', r.id), { status: 'removed' });
      setReports((prev) =>
        prev.map((x) => (x.outingId === r.outingId ? { ...x, status: 'removed', outing: null } : x))
      );
      toast.success('Moment removed');
    } catch (err) {
      console.error(err);
      toast.error('Could not remove the Moment');
    }
    setBusyId('');
  };

  const isNew = (r) => !r.status || r.status === 'new';
  const filtered = reports.filter((r) => (activeTab === 'new' ? isNew(r) : !isNew(r)));
  const newCount = reports.filter(isNew).length;

  return (
    <div className="flex h-screen bg-gray-50">
      <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 lg:px-8 py-4 sticky top-0 z-30">
          <div className="flex items-center gap-4">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 hover:bg-gray-100 rounded-lg">
              <Menu size={24} />
            </button>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Reports</h2>
            <span className="text-xs bg-gray-100 text-gray-600 px-2.5 py-1 rounded-full font-semibold">
              {newCount} new
            </span>
          </div>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">
          <div className="max-w-4xl mx-auto">
            <div className="flex flex-wrap items-center gap-2 mb-6">
              {TABS.map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-full text-sm font-semibold transition ${
                    activeTab === tab ? 'bg-cyan-500 text-white' : 'bg-white text-gray-600 border border-gray-200 hover:border-cyan-400'
                  }`}
                >
                  {tab === 'new' ? 'New' : 'Done'}
                </button>
              ))}
              <button
                onClick={load}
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
                <Flag size={40} className="mx-auto text-gray-300 mb-3" />
                <p className="text-gray-500">{activeTab === 'new' ? 'No new reports.' : 'Nothing here yet.'}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filtered.map((r) => {
                  const o = r.outing;
                  const thumb = o && (o.thumbnailUrl || (o.imageUrls && o.imageUrls[0]));
                  return (
                    <div key={r.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex items-start gap-4">
                      <div className="w-16 h-24 rounded-lg bg-gray-100 overflow-hidden flex-shrink-0">
                        {thumb ? (
                          <img src={thumb} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Film size={20} className="text-gray-300" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <span className="inline-block bg-red-50 text-red-600 text-xs font-bold px-2.5 py-1 rounded-full">
                          {r.reason || 'No reason given'}
                        </span>
                        {o ? (
                          <>
                            <p className="font-bold text-gray-900 text-sm mt-2 truncate">{o.posterName || 'Unknown'}</p>
                            <p className="text-sm text-gray-600 mt-0.5 line-clamp-2">{o.caption || '(no caption)'}</p>
                            {o.videoUrl && (
                              <a href={o.videoUrl} target="_blank" rel="noreferrer" className="text-xs text-cyan-600 font-semibold mt-1 inline-block">
                                Watch video
                              </a>
                            )}
                          </>
                        ) : (
                          <p className="text-sm text-gray-500 mt-2">
                            {r.status === 'removed' ? 'This Moment was removed.' : 'This Moment no longer exists.'}
                          </p>
                        )}
                        <p className="text-xs text-gray-400 mt-2" title={r.createdAtDate?.toLocaleString() || ''}>
                          Reported {timeAgo(r.createdAtDate)}
                        </p>

                        {isNew(r) && (
                          <div className="flex flex-wrap gap-2 mt-3">
                            {o && (
                              <button
                                onClick={() => removeMoment(r)}
                                disabled={busyId === r.id}
                                className="flex items-center gap-1.5 bg-red-500 text-white text-xs font-bold px-3 py-2 rounded-lg hover:bg-red-600 disabled:opacity-50"
                              >
                                <Trash2 size={13} /> Remove Moment
                              </button>
                            )}
                            <button
                              onClick={() => dismiss(r)}
                              disabled={busyId === r.id}
                              className="flex items-center gap-1.5 bg-white text-gray-700 border border-gray-200 text-xs font-bold px-3 py-2 rounded-lg hover:border-cyan-400 disabled:opacity-50"
                            >
                              <Check size={13} /> Dismiss
                            </button>
                          </div>
                        )}
                        {!isNew(r) && (
                          <p className="text-xs text-gray-500 mt-2 capitalize">{r.status}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
