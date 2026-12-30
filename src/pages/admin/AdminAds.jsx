import { useState, useEffect } from 'react';
import { Menu, Trash2, Pencil, ImagePlus, Megaphone } from 'lucide-react';
import { AdminSidebar } from '../../components/AdminSidebar';
import { collection, getDocs, doc, addDoc, updateDoc, deleteDoc, query, orderBy, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import { uploadToCloudinary } from '../../services/cloudinaryService';
import toast from 'react-hot-toast';

const EMPTY = {
  label: 'OS Ride', imageUrl: '', action: 'ride', buttonText: 'Book a ride', buttonLink: '',
  audience: 'all', endAt: '', active: true,
};

const ACTIONS = [
  { value: 'ride', label: 'Open Book a ride', text: 'Book a ride' },
  { value: 'driver', label: 'Open driver application', text: 'Become a driver' },
  { value: 'link', label: 'Open a web link', text: 'Learn more' },
  { value: 'none', label: 'No button', text: '' },
];

function toInput(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function status(a) {
  if (!a.active) return { text: 'Paused', cls: 'bg-gray-100 text-gray-600' };
  const e = a.endAt?.toDate ? a.endAt.toDate().getTime() : 0;
  if (e && Date.now() > e) return { text: 'Ended', cls: 'bg-gray-100 text-gray-500' };
  return { text: 'Showing in Moments', cls: 'bg-emerald-100 text-emerald-700' };
}

export default function AdminAds() {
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
      const snap = await getDocs(query(collection(db, 'promo_ads'), orderBy('createdAt', 'desc')));
      setList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) {
      console.error(err);
      toast.error('Failed to load ads');
    }
    setLoading(false);
  };

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const pickAction = (value) => {
    const a = ACTIONS.find(x => x.value === value);
    setForm(f => ({ ...f, action: value, buttonText: a ? a.text : '' }));
  };

  const onImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToCloudinary(file, 'promo_ads');
      set('imageUrl', url);
    } catch {
      toast.error('Picture upload failed');
    }
    setUploading(false);
  };

  const reset = () => { setForm(EMPTY); setEditingId(''); };

  const save = async () => {
    if (!form.imageUrl) return toast.error('Add the ad picture');
    let link = form.buttonLink.trim();
    if (form.action === 'link') {
      if (!link) return toast.error('Add the web link for the button');
      if (!/^https?:\/\//i.test(link)) link = 'https://' + link;
    }
    setSaving(true);
    try {
      const data = {
        owner: 'os',
        label: form.label.trim() || 'OS Ride',
        imageUrl: form.imageUrl,
        action: form.action,
        buttonText: form.action === 'none' ? '' : form.buttonText.trim(),
        buttonLink: form.action === 'link' ? link : '',
        audience: form.audience,
        endAt: form.endAt ? Timestamp.fromDate(new Date(form.endAt)) : null,
        active: !!form.active,
      };
      if (editingId) {
        await updateDoc(doc(db, 'promo_ads', editingId), data);
        toast.success('Ad updated');
      } else {
        await addDoc(collection(db, 'promo_ads'), { ...data, createdAt: serverTimestamp() });
        toast.success('Ad saved');
      }
      reset();
      load();
    } catch (err) {
      console.error(err);
      toast.error('Could not save');
    }
    setSaving(false);
  };

  const edit = (a) => {
    setEditingId(a.id);
    setForm({
      label: a.label || 'OS Ride', imageUrl: a.imageUrl || '', action: a.action || 'none',
      buttonText: a.buttonText || '', buttonLink: a.buttonLink || '',
      audience: a.audience || 'all', endAt: toInput(a.endAt), active: a.active !== false,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggle = async (a) => {
    await updateDoc(doc(db, 'promo_ads', a.id), { active: !a.active });
    setList(prev => prev.map(x => x.id === a.id ? { ...x, active: !a.active } : x));
  };

  const remove = async (a) => {
    if (!window.confirm('Delete this ad?')) return;
    await deleteDoc(doc(db, 'promo_ads', a.id));
    setList(prev => prev.filter(x => x.id !== a.id));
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
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Moments ads</h2>
          </div>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">
          <div className="max-w-3xl mx-auto space-y-8">

            <section className="bg-white rounded-2xl border border-gray-200 p-5">
              <h3 className="font-bold text-gray-900 mb-1">{editingId ? 'Edit ad' : 'New ad'}</h3>
              <p className="text-xs text-gray-500 mb-4">Shows in the app Moments feed, about one ad after every 5 moments. Use a tall picture (1080 x 1350 works best).</p>

              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  {form.imageUrl ? (
                    <img src={form.imageUrl} alt="" className="h-28 w-[90px] rounded-xl object-cover border border-gray-200" />
                  ) : (
                    <div className="h-28 w-[90px] rounded-xl bg-gray-100 flex items-center justify-center text-gray-400"><Megaphone size={24} /></div>
                  )}
                  <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 cursor-pointer hover:border-cyan-400">
                    <ImagePlus size={16} /> {uploading ? 'Uploading...' : form.imageUrl ? 'Change picture' : 'Add ad picture'}
                    <input type="file" accept="image/*" className="hidden" onChange={onImage} disabled={uploading} />
                  </label>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-gray-600">Small tag on the ad</label>
                    <input className={input} value={form.label} onChange={e => set('label', e.target.value)} maxLength={20} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-gray-600">Who sees it</label>
                    <select className={input} value={form.audience} onChange={e => set('audience', e.target.value)}>
                      <option value="all">Everyone</option>
                      <option value="non_drivers">People who are not drivers yet</option>
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-gray-600">Button does</label>
                    <select className={input} value={form.action} onChange={e => pickAction(e.target.value)}>
                      {ACTIONS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
                    </select>
                  </div>
                  {form.action !== 'none' && (
                    <div>
                      <label className="text-xs font-semibold text-gray-600">Button text</label>
                      <input className={input} value={form.buttonText} onChange={e => set('buttonText', e.target.value)} maxLength={24} />
                    </div>
                  )}
                </div>

                {form.action === 'link' && (
                  <input className={input} placeholder="Web link" value={form.buttonLink} onChange={e => set('buttonLink', e.target.value)} />
                )}

                <div>
                  <label className="text-xs font-semibold text-gray-600">Stops showing on (leave empty to run until you pause it)</label>
                  <input type="datetime-local" className={input} value={form.endAt} onChange={e => set('endAt', e.target.value)} />
                </div>

                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={form.active} onChange={e => set('active', e.target.checked)} /> Turned on
                </label>

                <div className="flex gap-2 pt-1">
                  <button onClick={save} disabled={saving || uploading} className="px-5 py-2.5 rounded-xl bg-cyan-500 text-white text-sm font-bold disabled:opacity-50">
                    {saving ? 'Saving...' : editingId ? 'Save changes' : 'Save ad'}
                  </button>
                  {editingId && <button onClick={reset} className="px-5 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600">Cancel</button>}
                </div>
              </div>
            </section>

            <section>
              <h3 className="font-bold text-gray-900 mb-3">All ads</h3>
              {loading ? (
                <p className="text-sm text-gray-500">Loading...</p>
              ) : list.length === 0 ? (
                <p className="text-sm text-gray-500">No ads yet.</p>
              ) : (
                <div className="space-y-3">
                  {list.map(a => {
                    const st = status(a);
                    return (
                      <div key={a.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex gap-4">
                        {a.imageUrl ? <img src={a.imageUrl} alt="" className="h-24 w-[76px] rounded-xl object-cover" /> : <div className="h-24 w-[76px] rounded-xl bg-gray-100" />}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-bold text-gray-900 truncate">{a.label || 'Ad'}</p>
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${st.cls}`}>{st.text}</span>
                          </div>
                          <p className="text-xs text-gray-500 mt-0.5">
                            Button: {a.action === 'none' ? 'none' : (a.buttonText || a.action)}
                            {' · '}{a.audience === 'non_drivers' ? 'Not drivers yet' : 'Everyone'}
                            {a.endAt?.toDate ? ` · ends ${a.endAt.toDate().toLocaleDateString()}` : ''}
                          </p>
                          <div className="flex gap-3 mt-2 text-xs">
                            <button onClick={() => edit(a)} className="flex items-center gap-1 text-cyan-600 font-semibold"><Pencil size={12} /> Edit</button>
                            <button onClick={() => toggle(a)} className="text-gray-600 font-semibold">{a.active ? 'Pause' : 'Turn on'}</button>
                            <button onClick={() => remove(a)} className="flex items-center gap-1 text-red-500 font-semibold"><Trash2 size={12} /> Delete</button>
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
