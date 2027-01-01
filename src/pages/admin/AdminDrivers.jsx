import { useState, useEffect } from 'react';
import { collection, getDocs, getDoc, updateDoc, setDoc, doc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import { AdminSidebar } from '../../components/AdminSidebar';
import { Menu, Check, X, Phone, Car, Ban } from 'lucide-react';
import toast from 'react-hot-toast';

const when = (ts) => {
  const d = ts?.toDate ? ts.toDate() : null;
  return d ? d.toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
};

const dateOf = (ts) => (ts?.toDate ? ts.toDate() : null);
const dayText = (ts) => {
  const d = dateOf(ts);
  return d ? d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : 'not set';
};
const isPast = (ts) => { const d = dateOf(ts); return !d || d.getTime() < Date.now(); };

const STATUS_STYLE = {
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
  suspended: 'bg-red-100 text-red-700',
  open: 'bg-blue-100 text-blue-700',
  quoted: 'bg-amber-100 text-amber-700',
  confirmed: 'bg-green-100 text-green-700',
  completed: 'bg-gray-100 text-gray-600',
  cancelled: 'bg-red-100 text-red-700',
};

function DriverFeeCard() {
  const [fee, setFee] = useState('5000');
  const [days, setDays] = useState('30');
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    getDoc(doc(db, 'app_config', 'ride')).then((s) => {
      const d = s.exists() ? s.data() : {};
      if (Number.isFinite(Number(d.driverFeeNaira))) setFee(String(d.driverFeeNaira));
      if (Number.isFinite(Number(d.feeDays))) setDays(String(d.feeDays));
    }).catch(() => {}).finally(() => setReady(true));
  }, []);
  const save = async () => {
    const f = Number(fee);
    const d = Number(days);
    if (!Number.isFinite(f) || f < 0) { toast.error('Fee must be 0 or more'); return; }
    if (!Number.isFinite(d) || d < 1) { toast.error('Days must be 1 or more'); return; }
    setSaving(true);
    try {
      await setDoc(doc(db, 'app_config', 'ride'), { driverFeeNaira: Math.round(f), feeDays: Math.floor(d), updatedAt: serverTimestamp() }, { merge: true });
      toast.success(f === 0 ? 'Saved. Drivers are free now' : 'Saved');
    } catch (e) {
      console.error(e);
      toast.error('Could not save');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <p className="font-bold text-gray-900">Driver fee</p>
      <p className="text-xs text-gray-500 mb-3">Set the fee drivers pay. Put 0 to make it free (for a free month). Changes apply straight away.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-gray-600">Fee (₦)
          <input type="number" min="0" value={fee} onChange={(e) => setFee(e.target.value)} disabled={!ready}
            className="block mt-1 w-32 px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-900" />
        </label>
        <label className="text-xs font-semibold text-gray-600">Days it covers
          <input type="number" min="1" value={days} onChange={(e) => setDays(e.target.value)} disabled={!ready}
            className="block mt-1 w-28 px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-900" />
        </label>
        <button onClick={save} disabled={saving || !ready}
          className="px-4 py-2 bg-cyan-500 text-white rounded-lg text-sm font-bold disabled:opacity-50">{saving ? 'Saving...' : 'Save'}</button>
        {Number(fee) === 0 && ready && <span className="text-xs font-semibold text-green-700 bg-green-100 px-2 py-1 rounded-full">Free for all drivers</span>}
      </div>
    </div>
  );
}

export default function AdminDrivers() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [tab, setTab] = useState('applications');
  const [filter, setFilter] = useState('pending');
  const [apps, setApps] = useState([]);
  const [rides, setRides] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [photo, setPhoto] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const [a, r] = await Promise.all([
        getDocs(collection(db, 'driver_applications')),
        getDocs(collection(db, 'ride_requests')),
      ]);
      setApps(a.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((x, y) => (y.createdAt?.seconds || 0) - (x.createdAt?.seconds || 0)));
      setRides(r.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((x, y) => (y.createdAt?.seconds || 0) - (x.createdAt?.seconds || 0)));
    } catch (e) {
      console.error(e);
      toast.error('Could not load');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const decide = async (app, status) => {
    let reason = '';
    if (status === 'rejected' || status === 'suspended') {
      reason = window.prompt(status === 'rejected' ? 'Reason for rejecting (the driver will see this):' : 'Reason for suspending (the driver will see this):') || '';
      if (!reason.trim()) return;
    }
    setBusyId(app.id);
    try {
      const update = { status, reviewedAt: serverTimestamp(), updatedAt: serverTimestamp() };
      if (status === 'rejected') update.rejectReason = reason.trim();
      if (status === 'suspended') update.suspendReason = reason.trim();
      if (status === 'approved') {
        update.rejectReason = null;
        update.suspendReason = null;
        // First approval: first month free
        if (!app.firstApprovedAt) {
          update.firstApprovedAt = serverTimestamp();
          update.paidUntil = Timestamp.fromDate(new Date(Date.now() + 30 * 86400000));
        }
      }
      await updateDoc(doc(db, 'driver_applications', app.id), update);
      if (status === 'approved') {
        await setDoc(doc(db, 'driver_profiles', app.id), {
          name: app.fullName || '', city: app.city || '', car: `${app.carMakeModel || ''} ${app.carColour || ''}`.trim(),
        }, { merge: true });
      }
      toast.success({ approved: 'Driver approved', rejected: 'Application rejected', suspended: 'Driver suspended' }[status]);
      await load();
    } catch (e) {
      console.error(e);
      toast.error('Failed');
    } finally {
      setBusyId(null);
    }
  };

  const shownApps = apps.filter(a => filter === 'all' || a.status === filter);
  const pendingCount = apps.filter(a => a.status === 'pending').length;

  return (
    <div className="flex h-screen bg-gray-50">
      <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 hover:bg-gray-100 rounded-lg"><Menu size={24} /></button>
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Drivers and rides</h2>
                <p className="text-sm text-gray-500">Approve drivers and watch ride requests</p>
              </div>
            </div>
            <button onClick={load} className="text-sm text-cyan-600 font-medium">↻ Refresh</button>
          </div>
          <div className="flex gap-2 mt-4">
            {[['applications', `Applications${pendingCount ? ` (${pendingCount})` : ''}`], ['rides', 'Ride requests']].map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)}
                className={`px-4 py-2 rounded-lg text-sm font-medium ${tab === k ? 'bg-cyan-500 text-white' : 'bg-gray-100 text-gray-600'}`}>{l}</button>
            ))}
          </div>
        </header>

        <div className="p-4 sm:p-6 lg:p-8 space-y-4">
          <DriverFeeCard />
          {loading && <p className="text-gray-500">Loading...</p>}

          {!loading && tab === 'applications' && (
            <>
              <div className="flex gap-2 flex-wrap">
                {['pending', 'approved', 'suspended', 'rejected', 'all'].map(f => (
                  <button key={f} onClick={() => setFilter(f)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize ${filter === f ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>{f}</button>
                ))}
              </div>
              {shownApps.length === 0 && <p className="text-gray-500 text-sm">Nothing here.</p>}
              {shownApps.map(a => (
                <div key={a.id} className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <p className="font-bold text-gray-900">{a.fullName}</p>
                      <p className="text-sm text-gray-500 flex items-center gap-1"><Phone size={13} /> {a.phone} · {a.city}</p>
                      <p className="text-sm text-gray-600 flex items-center gap-1 mt-1"><Car size={13} /> {a.vehicleType || "Car"}{a.bodyType ? ` (${a.bodyType})` : ""}{a.hasAC ? " · AC" : ""} · {a.carMakeModel}, {a.carColour} · {a.plate} · {a.seats} seats</p>
                      <p className="text-xs text-gray-400 mt-1">Applied {when(a.createdAt)}</p>
                      <p className={`text-xs mt-1 ${isPast(a.licenceExpiry) ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>Licence expires: {dayText(a.licenceExpiry)}{isPast(a.licenceExpiry) ? ' (expired)' : ''}</p>
                      <p className={`text-xs ${a.insuranceExpiry && isPast(a.insuranceExpiry) ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>Insurance: {a.insuranceExpiry ? `expires ${dayText(a.insuranceExpiry)}${isPast(a.insuranceExpiry) ? ' (expired)' : ''}` : 'not provided'}</p>
                      <p className={`text-xs ${a.roadworthyExpiry && isPast(a.roadworthyExpiry) ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>Roadworthy: {a.roadworthyExpiry ? `expires ${dayText(a.roadworthyExpiry)}${isPast(a.roadworthyExpiry) ? ' (expired)' : ''}` : 'not provided'}</p>
                      {a.status === 'approved' && (
                        <p className={`text-xs ${isPast(a.paidUntil) ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>Fee paid until: {dayText(a.paidUntil)}{isPast(a.paidUntil) ? ' (fee due)' : ''}</p>
                      )}
                      {a.nextOfKinEmail && <p className="text-xs text-gray-500">Safety contact: {a.nextOfKinName} {a.nextOfKinEmail}</p>}
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATUS_STYLE[a.status] || ''}`}>{a.status}</span>
                  </div>
                  <div className="flex gap-3 mt-4 flex-wrap">
                    {[['Licence', a.licenceUrl], ['Papers', a.vehiclePapersUrl], ['Insurance', a.insuranceUrl], ['Roadworthy', a.roadworthyUrl], ['ID', a.govIdUrl], ['Selfie', a.selfieUrl], ['Car', a.carUrl]].map(([l, u]) => u && (
                      <button key={l} onClick={() => setPhoto(u)} className="text-center">
                        <img src={u} alt={l} className="w-24 h-24 object-cover rounded-lg border border-gray-200" />
                        <span className="text-xs text-gray-500">{l}</span>
                      </button>
                    ))}
                  </div>
                  {a.status === 'suspended' && a.suspendReason && <p className="text-sm text-red-600 mt-3">Suspended: {a.suspendReason}</p>}
                  {a.status === 'rejected' && a.rejectReason && <p className="text-sm text-red-600 mt-3">Reason: {a.rejectReason}</p>}
                  {(a.status === 'pending' || a.status === 'rejected') && (
                    <div className="flex gap-2 mt-4">
                      <button disabled={busyId === a.id} onClick={() => decide(a, 'approved')}
                        className="flex items-center gap-1 px-4 py-2 bg-green-500 text-white rounded-lg text-sm font-medium disabled:opacity-50"><Check size={16} /> Approve</button>
                      {a.status === 'pending' && (
                        <button disabled={busyId === a.id} onClick={() => decide(a, 'rejected')}
                          className="flex items-center gap-1 px-4 py-2 bg-red-50 text-red-600 rounded-lg text-sm font-medium disabled:opacity-50"><X size={16} /> Reject</button>
                      )}
                    </div>
                  )}
                  {a.status === 'approved' && (
                    <button disabled={busyId === a.id} onClick={() => decide(a, 'suspended')}
                      className="mt-4 flex items-center gap-1 px-4 py-2 bg-red-50 text-red-600 rounded-lg text-sm font-medium disabled:opacity-50"><Ban size={16} /> Suspend driver</button>
                  )}
                  {a.status === 'suspended' && (
                    <button disabled={busyId === a.id} onClick={() => decide(a, 'approved')}
                      className="mt-4 flex items-center gap-1 px-4 py-2 bg-green-500 text-white rounded-lg text-sm font-medium disabled:opacity-50"><Check size={16} /> Reinstate</button>
                  )}
                </div>
              ))}
            </>
          )}

          {!loading && tab === 'rides' && (
            <>
              {rides.length === 0 && <p className="text-gray-500 text-sm">No ride requests yet.</p>}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                {[
                  ['Rides', rides.length],
                  ['Completed', rides.filter(r => r.status === 'completed').length],
                  ['Paid (recorded)', `₦${rides.reduce((a, r) => a + (Number(r.paidAmount) || 0), 0).toLocaleString()}`],
                  ['No-shows', rides.filter(r => r.noShow).length],
                ].map(([k, v]) => (
                  <div key={k} className="bg-white border border-gray-200 rounded-xl p-3">
                    <p className="text-xs text-gray-500">{k}</p>
                    <p className="text-xl font-black text-gray-900">{v}</p>
                  </div>
                ))}
              </div>
              <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
                {rides.map(r => (
                  <div key={r.id} className="p-4 flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900">{r.pickup} → {r.dropoff}</p>
                      <p className="text-sm text-gray-500">{r.city} · {when(r.rideAt)} · {r.vehicleType}</p>
                      <p className="text-xs text-gray-500 mt-1">Rider: {r.riderName} {r.riderPhone}</p>
                      {r.rating && <p className="text-xs text-amber-600">Rated {r.rating}/5 {r.ratingComment || ''}</p>}
                      {r.driverName && <p className="text-xs text-gray-500">Driver: {r.driverName} {r.driverPhone} · {r.quotedPrice ? `₦${Number(r.quotedPrice).toLocaleString()}` : ''}</p>}
                      {r.paidAmount && <p className="text-xs text-green-700">Paid ₦{Number(r.paidAmount).toLocaleString()} · {r.paidMethod || ''}</p>}
                      {r.riderRating && <p className="text-xs text-amber-600">Driver rated the rider {r.riderRating}/5</p>}
                      {r.noShow && <p className="text-xs text-red-600 font-semibold">Rider did not show up</p>}
                      {r.eventTitle && <p className="text-xs text-gray-400">Event: {r.eventTitle}</p>}
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATUS_STYLE[r.status] || ''}`}>{r.status}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </main>

      {photo && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4" onClick={() => setPhoto(null)}>
          <img src={photo} alt="" className="max-w-full max-h-full rounded-lg" />
        </div>
      )}
    </div>
  );
}
