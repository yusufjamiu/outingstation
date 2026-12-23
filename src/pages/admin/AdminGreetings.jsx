import { useState, useEffect } from 'react';
import { Menu, Trash2, Pencil, ImagePlus, PartyPopper } from 'lucide-react';
import { AdminSidebar } from '../../components/AdminSidebar';
import { collection, getDocs, doc, addDoc, updateDoc, deleteDoc, query, orderBy, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import { uploadToCloudinary } from '../../services/cloudinaryService';
import toast from 'react-hot-toast';

const PRESETS = [
  { label: 'New Year', title: 'Happy New Year!', message: 'Wishing you a new year full of great outings, good company and unforgettable moments. Thank you for being part of OutingStation.' },
  { label: 'Ramadan', title: 'Ramadan Kareem', message: 'Wishing you and your family a blessed and peaceful Ramadan from all of us at OutingStation.' },
  { label: 'Eid', title: 'Eid Mubarak!', message: 'Eid Mubarak from all of us at OutingStation. May your day be filled with joy, family and good food.' },
  { label: 'Christmas', title: 'Merry Christmas!', message: 'Merry Christmas from OutingStation. Wishing you a joyful season with the people you love.' },
];

const EMPTY = { title: '', message: '', imageUrl: '', buttonText: '', buttonLink: '', startAt: '', endAt: '', active: true };

// datetime-local wants "YYYY-MM-DDTHH:mm" in local time.
function toInput(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function status(g) {
  const now = Date.now();
  const s = g.startAt?.toDate ? g.startAt.toDate().getTime() : 0;
  const e = g.endAt?.toDate ? g.endAt.toDate().getTime() : 0;
  if (!g.active) return { text: 'Paused', cls: 'bg-gray-100 text-gray-600' };
  if (now < s) return { text: 'Scheduled', cls: 'bg-amber-100 text-amber-700' };
  if (now > e) return { text: 'Ended', cls: 'bg-gray-100 text-gray-500' };
  return { text: 'Showing now', cls: 'bg-emerald-100 text-emerald-700' };
}

export default function AdminGreetings() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => { load(); }, []);

  const load = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'greetings'), orderBy('createdAt', 'desc')));
      setList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) {
      console.error(err);
      toast.error('Failed to load greetings');
    }
    setLoading(false);
  };

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const onImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToCloudinary(file, 'greetings');
      set('imageUrl', url);
    } catch {
      toast.error('Image upload failed');
    }
    setUploading(false);
  };

  const reset = () => { setForm(EMPTY); setEditingId(''); };

  const save = async () => {
    if (!form.title.trim() || !form.message.trim()) return toast.error('Add a title and a message');
    if (!form.startAt || !form.endAt) return toast.error('Choose a start and an end date');
    const start = new Date(form.startAt);
    const end = new Date(form.endAt);
    if (end <= start) return toast.error('The end must be after the start');
    let link = form.buttonLink.trim();
    if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
    setSaving(true);
    try {
      const data = {
        title: form.title.trim(),
        message: form.message.trim(),
        imageUrl: form.imageUrl || '',
        buttonText: form.buttonText.trim(),
        buttonLink: link,
        startAt: Timestamp.fromDate(start),
        endAt: Timestamp.fromDate(end),
        active: !!form.active,
      };
      if (editingId) {
        await updateDoc(doc(db, 'greetings', editingId), data);
        toast.success('Greeting updated');
      } else {
        await addDoc(collection(db, 'greetings'), { ...data, createdAt: serverTimestamp() });
        toast.success('Greeting saved');
      }
      reset();
      load();
    } catch (err) {
      console.error(err);
      toast.error('Could not save');
    }
    setSaving(false);
  };

  const edit = (g) => {
    setEditingId(g.id);
    setForm({
      title: g.title || '', message: g.message || '', imageUrl: g.imageUrl || '',
      buttonText: g.buttonText || '', buttonLink: g.buttonLink || '',
      startAt: toInput(g.startAt), endAt: toInput(g.endAt), active: g.active !== false,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggle = async (g) => {
    await updateDoc(doc(db, 'greetings', g.id), { active: !g.active });
    setList(prev => prev.map(x => x.id === g.id ? { ...x, active: !g.active } : x));
  };

  const remove = async (g) => {
    if (!window.confirm(`Delete "${g.title}"?`)) return;
    await deleteDoc(doc(db, 'greetings', g.id));
    setList(prev => prev.filter(x => x.id !== g.id));
    toast.success('Deleted');
  };

  const input = 'w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:border-cyan-400 focus:outline-none';

  return (
    <div className="flex h-screen bg-gray-50">
      <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 lg:px-8 py-4 sticky top-0 z-30">
          <div className="flex items-center gap-4">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 hover:bg-gray-100 rounded-lg"><Menu size={24} /></button>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Holiday greetings</h2>
          </div>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">
          <div className="max-w-3xl mx-auto space-y-8">

            <section className="bg-white rounded-2xl border border-gray-200 p-5">
              <h3 className="font-bold text-gray-900 mb-1">{editingId ? 'Edit greeting' : 'New greeting'}</h3>
              <p className="text-xs text-gray-500 mb-4">Shows once per person, the first time they open the website or app between the start and end dates.</p>

              {!editingId && (
                <div className="flex flex-wrap gap-2 mb-4">
                  {PRESETS.map(p => (
                    <button key={p.label} onClick={() => setForm(f => ({ ...f, title: p.title, message: p.message }))}
                      className="px-3 py-1.5 rounded-full text-xs font-semibold bg-cyan-50 text-cyan-700 hover:bg-cyan-100">
                      {p.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                <input className={input} placeholder="Title" value={form.title} onChange={e => set('title', e.target.value)} maxLength={60} />
                <textarea className={input} rows={4} placeholder="Message" value={form.message} onChange={e => set('message', e.target.value)} maxLength={400} />

                <div className="flex items-center gap-3">
                  {form.imageUrl ? (
                    <img src={form.imageUrl} alt="" className="h-20 w-20 rounded-xl object-cover border border-gray-200" />
                  ) : (
                    <div className="h-20 w-20 rounded-xl bg-gray-100 flex items-center justify-center text-gray-400"><PartyPopper size={24} /></div>
                  )}
                  <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 cursor-pointer hover:border-cyan-400">
                    <ImagePlus size={16} /> {uploading ? 'Uploading...' : form.imageUrl ? 'Change picture' : 'Add picture'}
                    <input type="file" accept="image/*" className="hidden" onChange={onImage} disabled={uploading} />
                  </label>
                  {form.imageUrl && <button onClick={() => set('imageUrl', '')} className="text-xs text-gray-500 underline">Remove</button>}
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-gray-600">Starts</label>
                    <input type="datetime-local" className={input} value={form.startAt} onChange={e => set('startAt', e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-gray-600">Ends</label>
                    <input type="datetime-local" className={input} value={form.endAt} onChange={e => set('endAt', e.target.value)} />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <input className={input} placeholder="Button text (optional)" value={form.buttonText} onChange={e => set('buttonText', e.target.value)} maxLength={24} />
                  <input className={input} placeholder="Button link (optional)" value={form.buttonLink} onChange={e => set('buttonLink', e.target.value)} />
                </div>

                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={form.active} onChange={e => set('active', e.target.checked)} /> Turned on
                </label>

                <div className="flex gap-2 pt-1">
                  <button onClick={save} disabled={saving || uploading} className="px-5 py-2.5 rounded-xl bg-cyan-500 text-white text-sm font-bold disabled:opacity-50">
                    {saving ? 'Saving...' : editingId ? 'Save changes' : 'Save greeting'}
                  </button>
                  {editingId && <button onClick={reset} className="px-5 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600">Cancel</button>}
                </div>
              </div>
            </section>

            <section>
              <h3 className="font-bold text-gray-900 mb-3">All greetings</h3>
              {loading ? (
                <p className="text-sm text-gray-500">Loading...</p>
              ) : list.length === 0 ? (
                <p className="text-sm text-gray-500">No greetings yet.</p>
              ) : (
                <div className="space-y-3">
                  {list.map(g => {
                    const st = status(g);
                    return (
                      <div key={g.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex gap-4">
                        {g.imageUrl ? <img src={g.imageUrl} alt="" className="h-16 w-16 rounded-xl object-cover" /> : <div className="h-16 w-16 rounded-xl bg-gray-100" />}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-bold text-gray-900 truncate">{g.title}</p>
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${st.cls}`}>{st.text}</span>
                          </div>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {g.startAt?.toDate?.().toLocaleString()} to {g.endAt?.toDate?.().toLocaleString()}
                          </p>
                          <div className="flex gap-3 mt-2 text-xs">
                            <button onClick={() => edit(g)} className="flex items-center gap-1 text-cyan-600 font-semibold"><Pencil size={12} /> Edit</button>
                            <button onClick={() => toggle(g)} className="text-gray-600 font-semibold">{g.active ? 'Pause' : 'Turn on'}</button>
                            <button onClick={() => remove(g)} className="flex items-center gap-1 text-red-500 font-semibold"><Trash2 size={12} /> Delete</button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
