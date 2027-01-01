import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  collection, doc, addDoc, getDoc, setDoc, updateDoc, onSnapshot, query, where,
  serverTimestamp, Timestamp, arrayUnion, runTransaction, writeBatch,
} from 'firebase/firestore';
import { Car, MapPin, Phone, MessageCircle, Star, Navigation, AlertTriangle, LocateFixed } from 'lucide-react';
import toast from 'react-hot-toast';
import { RecaptchaVerifier, linkWithPhoneNumber } from 'firebase/auth';
import { auth, db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import { uploadToCloudinary } from '../services/cloudinaryService';

const CITIES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'FCT (Abuja)', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo',
  'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

function Steps({ step, total, heading, sub }) {
  return (
    <div className="mb-4">
      <div className="flex gap-1.5 mb-4">
        {Array.from({ length: total }).map((_, i) => <div key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-cyan-400' : 'bg-gray-200'}`} />)}
      </div>
      <p className="text-xs font-bold text-gray-400">Step {step + 1} of {total}</p>
      <h2 className="text-2xl font-black text-gray-900 leading-tight">{heading}</h2>
      <p className="text-sm text-gray-500 mt-1">{sub}</p>
    </div>
  );
}

function NavButtons({ step, last, onBack, onNext, nextLabel, busy }) {
  return (
    <div className="flex gap-3 mt-6">
      {step > 0 && <button type="button" onClick={onBack} className="px-5 py-3 border border-gray-300 rounded-xl font-semibold text-gray-700">Back</button>}
      <button type="button" onClick={onNext} disabled={busy} className="flex-1 py-3 bg-cyan-500 hover:bg-cyan-600 text-white rounded-xl font-bold disabled:opacity-60">
        {busy ? 'Please wait...' : (last ? nextLabel : 'Next')}
      </button>
    </div>
  );
}

const RIDER_TERMS = 'OutingStation connects riders with independent drivers. OutingStation is not a transport company and does not employ drivers. The price is agreed between you and the driver, and you pay the driver directly after the ride. Check the driver, car and plate before you get in. You can share your trip with a contact. Use the Report button if anything feels wrong, and call 112 in an emergency. You must be 18 or older to book. Cancel early if your plans change.';
const DRIVER_TERMS = 'You drive as an independent driver, not as an employee of OutingStation. You confirm that your licence and vehicle papers (and your insurance, if you have it) are valid and belong to you, and that you will keep them up to date. You are responsible for your car, your fuel, your taxes and following Nigerian traffic and transport laws. You agree to treat riders with respect and to drive safely. OutingStation may suspend or remove you for safety reports, false documents or poor behaviour. The monthly fee keeps your driver account active. Your safety contact receives a short email about each confirmed ride.';

// name, description, max people, can have air conditioning
const VEHICLES = [
  ['Car', 'Sedan, SUV or hatchback', 7, true], ['Van', 'Family van or minibus', 12, true],
  ['Hummer bus', 'Hiace-type bus', 18, true], ['Korope', 'Small mini-bus', 14, false],
  ['Danfo', 'Yellow city bus', 18, false], ['Coaster bus', 'Large coach, for groups', 30, true],
];
const CAR_BODIES = ['Sedan', 'SUV', 'Hatchback'];
const normVehicle = (v) => (!v || v === 'Standard' ? 'Car' : v === 'Yellow bus' ? 'Danfo' : v);
const vehicleMax = (n) => (VEHICLES.find(v => v[0] === normVehicle(n)) || VEHICLES[0])[2];
const vehicleHasAc = (n) => (VEHICLES.find(v => v[0] === normVehicle(n)) || VEHICLES[0])[3];

const STATUS_LABEL = { open: 'Waiting for a driver', quoted: 'Driver sent a price', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
const STATUS_STYLE = {
  open: 'bg-blue-100 text-blue-700', quoted: 'bg-amber-100 text-amber-700', confirmed: 'bg-green-100 text-green-700',
  completed: 'bg-gray-100 text-gray-600', cancelled: 'bg-red-100 text-red-700',
};

const naira = (n) => `₦${Math.round(Number(n) || 0).toLocaleString()}`;
const when = (ts) => {
  const d = ts?.toDate ? ts.toDate() : null;
  return d ? d.toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
};
const waLink = (phone, text) => {
  let p = String(phone || '').replace(/[^0-9]/g, '');
  if (p.startsWith('0')) p = `234${p.slice(1)}`;
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
};
const callApi = async (type, body) => {
  try {
    const r = await fetch('/api/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, ...body }) });
    return await r.json();
  } catch { return { success: false }; }
};

function StatusPill({ status }) {
  return <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATUS_STYLE[status] || ''}`}>{STATUS_LABEL[status] || status}</span>;
}

const kmBetween = (lat1, lng1, lat2, lng2) => {
  const rad = (x) => (x * Math.PI) / 180;
  const h = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

function DriverRating({ driverId }) {
  const [p, setP] = useState(null);
  useEffect(() => { getDoc(doc(db, 'driver_profiles', driverId)).then(s => setP(s.data() || null)).catch(() => {}); }, [driverId]);
  if (!p || !p.ratingCount) return <span className="text-xs text-gray-500">New driver</span>;
  return <span className="text-xs text-gray-500 flex items-center gap-1"><Star size={12} className="text-amber-500 fill-amber-500" /> {p.ratingAvg} ({p.ratingCount})</span>;
}

// ───────────────────────── Phone verification ─────────────────────────
function PhoneGate({ currentUser, onVerified }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [number, setNumber] = useState('');

  const normalise = (raw) => {
    const d = raw.replace(/[^0-9+]/g, '');
    if (d.startsWith('+')) return d.length >= 11 ? d : null;
    if (d.startsWith('234')) return d.length >= 13 ? `+${d}` : null;
    if (d.startsWith('0') && d.length === 11) return `+234${d.slice(1)}`;
    if (d.length === 10) return `+234${d}`;
    return null;
  };

  const send = async () => {
    const n = normalise(phone);
    if (!n) return toast.error('Enter a valid phone number');
    setBusy(true);
    try {
      if (window.__rideRecaptcha) { try { window.__rideRecaptcha.clear(); } catch { /* ignore */ } }
      window.__rideRecaptcha = new RecaptchaVerifier(auth, 'ride-recaptcha', { size: 'invisible' });
      const res = await linkWithPhoneNumber(currentUser, n, window.__rideRecaptcha);
      setNumber(n);
      setConfirmation(res);
    } catch (e) {
      console.error(e);
      toast.error(e.code === 'auth/invalid-phone-number' ? 'That phone number is not valid'
        : e.code === 'auth/provider-already-linked' ? 'A phone is already linked to this account'
        : 'Could not send the code. Try again.');
    } finally { setBusy(false); }
  };

  const verify = async () => {
    if (code.trim().length < 6) return toast.error('Enter the 6-digit code');
    setBusy(true);
    try {
      await confirmation.confirm(code.trim());
      await currentUser.reload();
      await auth.currentUser?.getIdToken(true);
      try { await updateDoc(doc(db, 'users', currentUser.uid), { phone: auth.currentUser?.phoneNumber || number }); } catch { /* ignore */ }
      toast.success('Phone verified');
      onVerified();
    } catch (e) {
      console.error(e);
      toast.error(e.code === 'auth/credential-already-in-use' ? 'This number is already used by another account'
        : e.code === 'auth/invalid-verification-code' ? 'Wrong code. Check it and try again.' : 'Could not verify. Try again.');
    } finally { setBusy(false); }
  };

  const inp = 'w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-xl text-[15px] font-medium placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-cyan-400';
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 sm:p-7">
      <Steps step={confirmation ? 1 : 0} total={2} heading={confirmation ? 'Enter the code' : 'Verify your phone'}
        sub={confirmation ? `We sent a 6-digit code to ${number}.` : 'Drivers and riders call each other, so we confirm every phone number once.'} />
      {!confirmation ? (
        <>
          <label className="block text-sm font-bold text-gray-700 mb-1.5">Phone number</label>
          <input className={inp} placeholder="e.g. 0803 000 0000" value={phone} onChange={e => setPhone(e.target.value)} />
          <p className="text-xs text-gray-500 mt-1.5">Nigerian numbers work without +234. For other countries, start with +.</p>
        </>
      ) : (
        <>
          <label className="block text-sm font-bold text-gray-700 mb-1.5">Code</label>
          <input className={`${inp} text-xl tracking-[0.5em] font-bold`} maxLength={6} inputMode="numeric" placeholder="------" value={code} onChange={e => setCode(e.target.value)} />
        </>
      )}
      <div id="ride-recaptcha" />
      <NavButtons step={confirmation ? 1 : 0} last onBack={() => { setConfirmation(null); setCode(''); }} onNext={confirmation ? verify : send} nextLabel={confirmation ? 'Verify' : 'Send code'} busy={busy} />
    </div>
  );
}

// ───────────────────────── Request a ride ─────────────────────────
function RequestTab({ currentUser, userProfile, onDone }) {
  const [params] = useSearchParams();
  const [f, setF] = useState({
    pickup: '', dropoff: params.get('to') || '', city: 'Lagos', date: '', time: '16:00',
    vehicle: 'Car', needAC: false, passengers: 1, note: '', share: '',
  });
  const [coords, setCoords] = useState(null);
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(0);
  const [verified, setVerified] = useState(!!currentUser?.phoneNumber);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  useEffect(() => {
    const c = userProfile?.city;
    if (c && CITIES.includes(c)) setF(p => ({ ...p, city: c }));
  }, [userProfile]);

  const useMyLocation = () => {
    if (!navigator.geolocation) return toast.error('Location is not available on this device');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude, longitude } = pos.coords;
      setCoords({ lat: latitude, lng: longitude });
      let text = 'My current location';
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`);
        const j = await r.json();
        if (j?.display_name) text = j.display_name.split(',').slice(0, 3).join(',').trim();
      } catch { /* keep default */ }
      set('pickup', text);
    }, () => toast.error('Allow location in your browser, or type the pickup'), { enableHighAccuracy: true, timeout: 12000 });
  };

  const next = () => {
    if (step === 0) {
      if (!f.pickup.trim() || !f.dropoff.trim()) return toast.error('Enter pickup and drop-off');
      if (!f.city) return toast.error('Choose your state');
    }
    if (step === 1) {
      if (!f.date) return toast.error('Pick a date');
      if (!(new Date(`${f.date}T${f.time}`) > new Date())) return toast.error('Pick a time in the future');
    }
    if (step < 2) setStep(step + 1); else submit();
  };

  const submit = async () => {
    if (!currentUser) return toast.error('Log in to book a ride');
    const at = new Date(`${f.date}T${f.time}`);
    if (!agreed) return toast.error('Please accept the rider terms');
    if (f.share.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.share.trim())) return toast.error('Enter a valid email to share your trip');
    const phone = currentUser.phoneNumber || auth.currentUser?.phoneNumber || '';
    if (!phone) return toast.error('Verify your phone number first');
    setSaving(true);
    try {
      const ref = await addDoc(collection(db, 'ride_requests'), {
        riderId: currentUser.uid,
        riderName: userProfile?.name || currentUser.displayName || '',
        riderPhone: phone,
        pickup: f.pickup.trim(), pickupLat: coords?.lat ?? null, pickupLng: coords?.lng ?? null,
        dropoff: dropoffLabel(f.dropoff), dropoffLink: mapLinkOf(f.dropoff) || (f.dropoff.trim() === (params.get('to') || '').trim() ? (params.get('link') || '') : ''), city: f.city,
        rideAt: Timestamp.fromDate(at), passengers: f.passengers, vehicleType: f.vehicle, needAC: !!(f.needAC && vehicleHasAc(f.vehicle)),
        note: f.note.trim(), shareEmail: f.share.trim(), eventId: params.get('event') || null, eventTitle: params.get('title') || null,
        termsAcceptedAt: serverTimestamp(), status: 'open', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      callApi('ride_alert', { rideId: ref.id });
      toast.success('Request sent. A driver will send you a price.');
      onDone();
    } catch (e) {
      console.error(e);
      toast.error('Could not send your request. Try again.');
    } finally { setSaving(false); }
  };

  if (currentUser && !verified) return <PhoneGate currentUser={currentUser} onVerified={() => setVerified(true)} />;
  const inp = 'w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-xl text-[15px] font-medium placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-cyan-400';
  const lab = 'block text-sm font-bold text-gray-700 mb-1.5 mt-5';
  const heads = ['Where are you going?', 'When and who?', 'Check and send'];
  const subs = ['Tell us where to pick you up and where to go.', 'Pick the time and the car that fits your group.', 'Make sure it looks right, then send it to drivers.'];
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 sm:p-7">
      <Steps step={step} total={3} heading={heads[step]} sub={subs[step]} />
      {step === 0 && (
        <>
          <label className={lab} style={{ marginTop: 0 }}>Pickup</label>
          <input className={inp} placeholder="Where should we pick you up?" value={f.pickup} onChange={e => { set('pickup', e.target.value); setCoords(null); }} />
          <button type="button" onClick={useMyLocation} className="mt-2 text-sm text-cyan-600 font-semibold flex items-center gap-1"><LocateFixed size={14} /> Use my current location</button>
          <label className={lab}>Drop-off</label>
          <input className={inp} placeholder="Type a place, or paste a map link" value={f.dropoff} onChange={e => set('dropoff', e.target.value)} />
          {mapLinkOf(f.dropoff) && <p className="text-xs text-gray-600 mt-1">Map link added. The driver can open it in Maps.</p>}
          <label className={lab}>State</label>
          <select className={inp} value={f.city} onChange={e => set('city', e.target.value)}>
            <option value="">Choose your state</option>
            {CITIES.map(c => <option key={c}>{c}</option>)}
          </select>
          <p className="text-xs text-gray-500 mt-1.5">Drivers in this state will see your request.</p>
        </>
      )}
      {step === 1 && (
        <>
          <label className={lab} style={{ marginTop: 0 }}>Date and time</label>
          <div className="flex gap-2">
            <input type="date" className={inp} min={new Date().toISOString().slice(0, 10)} value={f.date} onChange={e => set('date', e.target.value)} />
            <input type="time" className={inp} value={f.time} onChange={e => set('time', e.target.value)} />
          </div>
          <label className={lab}>What do you need?</label>
          <div className="grid grid-cols-2 gap-3">
            {VEHICLES.map(([n, sub, mx, ac]) => (
              <button type="button" key={n} onClick={() => { set('vehicle', n); if (!ac) set('needAC', false) }}
                className={`text-left p-4 rounded-2xl border-2 ${f.vehicle === n ? 'border-cyan-400 bg-cyan-50' : 'border-gray-200 bg-gray-50'}`}>
                <Car size={20} className={f.vehicle === n ? 'text-cyan-600' : 'text-gray-400'} />
                <p className="font-bold text-gray-900 text-sm mt-2">{n}</p><p className="text-xs text-gray-500">{sub}</p>
              </button>
            ))}
          </div>
          {vehicleHasAc(f.vehicle) && (
            <label className="flex items-center gap-3 mt-4 text-sm text-gray-800 font-semibold">
              <input type="checkbox" checked={f.needAC} onChange={e => set('needAC', e.target.checked)} className="w-5 h-5" />
              I need air conditioning (only drivers with AC will see it)
            </label>
          )}
        </>
      )}
      {step === 2 && (
        <>
          <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 text-sm text-gray-800 font-medium space-y-1.5">
            <p>From: {f.pickup}</p><p>To: {dropoffLabel(f.dropoff)}</p>
            <p>When: {f.date} {f.time}</p><p>{f.vehicle} · {f.city}</p>
          </div>
          <label className={lab}>Note for the driver (optional)</label>
          <textarea className={inp} rows={2} value={f.note} onChange={e => set('note', e.target.value)} placeholder="Luggage, landmarks, anything useful" />
          <label className={lab}>Share your trip with someone (optional)</label>
          <input className={inp} type="email" placeholder="Their email, so they know you're safe" value={f.share} onChange={e => set('share', e.target.value)} />
          <label className="flex items-start gap-2 mt-4 text-sm text-gray-700">
            <input type="checkbox" className="mt-1" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
            <span>I agree to the rider terms. <button type="button" className="underline" onClick={() => window.alert(RIDER_TERMS)}>Read</button></span>
          </label>
          <p className="text-xs text-gray-500 mt-2">A driver confirms the price. You pay the driver directly after the ride.</p>
        </>
      )}
      <NavButtons step={step} last={step === 2} onBack={() => setStep(step - 1)} onNext={next} nextLabel="Request ride" busy={saving} />
    </div>
  );
}

// ───────────────────────── My rides ─────────────────────────
function RideCard({ r }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const ref = doc(db, 'ride_requests', r.id);

  const [offers, setOffers] = useState([]);
  useEffect(() => {
    if (r.status !== 'open') return undefined;
    return onSnapshot(collection(db, 'ride_requests', r.id, 'offers'), (s) => {
      setOffers(s.docs.map(d => d.data()).filter(o => (o.status || 'sent') === 'sent').sort((a, b) => (a.price || 0) - (b.price || 0)));
    }, () => setOffers([]));
  }, [r.id, r.status]);
  const acceptOffer = async (o) => {
    const batch = writeBatch(db);
    batch.update(ref, { status: 'confirmed', driverId: o.driverId, driverName: o.driverName, driverPhone: o.driverPhone, carInfo: o.carInfo, quotedPrice: o.price, updatedAt: serverTimestamp() });
    batch.update(doc(db, 'ride_requests', r.id, 'offers', o.driverId), { status: 'accepted', updatedAt: serverTimestamp() });
    await batch.commit();
    callApi('ride_confirmed', { rideId: r.id });
  };
  const declineOffer = (o) => updateDoc(doc(db, 'ride_requests', r.id, 'offers', o.driverId), { status: 'declined', updatedAt: serverTimestamp() });
  const accept = async () => { await updateDoc(ref, { status: 'confirmed', updatedAt: serverTimestamp() }); callApi('ride_confirmed', { rideId: r.id }); };
  const decline = async () => {
    await updateDoc(ref, { status: 'open', declinedBy: arrayUnion(r.driverId || ''), driverId: null, driverName: null, driverPhone: null, carInfo: null, quotedPrice: null, updatedAt: serverTimestamp() });
  };
  const cancel = async () => { if (window.confirm('Cancel this ride?')) await updateDoc(ref, { status: 'cancelled', updatedAt: serverTimestamp() }); };
  const rate = async () => {
    await updateDoc(ref, { rating: stars, ratingComment: comment.trim(), ratedAt: serverTimestamp() });
    callApi('ride_rating_apply', { rideId: r.id });
  };
  const report = async (sos) => {
    const message = window.prompt(sos ? 'What is happening? (optional)' : 'What happened?') || '';
    await callApi('ride_report', { rideId: r.id, role: 'rider', message, sos });
    toast.success(sos ? 'Emergency sent to the team. If you are in danger, call 112.' : 'Report sent. We will look into it.');
  };

  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold text-gray-900 text-sm">{when(r.rideAt)}</p><StatusPill status={r.status} />
      </div>
      <p className="text-sm text-gray-700 mt-2">{r.pickup} → {r.dropoff}</p>
      <p className="text-xs text-gray-500 mt-1">{normVehicle(r.vehicleType)}{r.needAC ? ' · AC' : ''} · {r.city}</p>

      {r.status === 'open' && (
        <div className="border-t border-gray-100 mt-3 pt-3">
          {!offers.length ? (
            <p className="text-sm text-gray-500">Waiting for drivers to send their prices. We will notify you.</p>
          ) : (
            <>
              <p className="font-bold text-gray-900 text-sm mb-2">{offers.length} driver{offers.length === 1 ? '' : 's'} sent a price</p>
              <div className="space-y-2">
                {offers.map(o => (
                  <div key={o.driverId} className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                    <div className="flex items-start gap-3">
                      {o.driverPhoto ? <img src={o.driverPhoto} alt="" className="w-12 h-12 rounded-full object-cover" /> : <div className="w-12 h-12 rounded-full bg-gray-200" />}
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-gray-900 text-sm">{o.driverName}</p>
                        <DriverRating driverId={o.driverId} />
                      </div>
                      <p className="text-xl font-black text-gray-900">{naira(o.price)}</p>
                    </div>
                    <p className="text-sm font-semibold text-gray-800 mt-2">{[normVehicle(o.vehicleType), o.bodyType, o.seats ? `${o.seats} seats` : '', o.hasAC ? 'AC' : ''].filter(Boolean).join(' · ')}</p>
                    {o.carInfo && <p className="text-xs text-gray-500">{o.carInfo}</p>}
                    <p className="text-xs font-semibold text-green-600 mt-1">Verified driver</p>
                    {(() => {
                      const km = (r.pickupLat != null && o.driverLat != null) ? kmBetween(r.pickupLat, r.pickupLng, o.driverLat, o.driverLng) : null;
                      return km != null ? <p className="text-xs font-semibold text-cyan-700 mt-1">{km.toFixed(1)} km from pickup · about {Math.max(1, Math.round(km / 20 * 60))} min away</p> : null;
                    })()}
                    <div className="flex gap-2 mt-2">
                      <button onClick={() => declineOffer(o)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm font-medium">Decline</button>
                      <button onClick={() => acceptOffer(o)} className="flex-1 py-2 bg-cyan-500 text-white rounded-lg text-sm font-bold">Accept</button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {r.status === 'quoted' && (
        <div className="border-t border-gray-100 mt-3 pt-3">
          <p className="text-sm text-gray-600">{r.driverName} will take you for</p>
          <p className="text-2xl font-black text-gray-900">{naira(r.quotedPrice)}</p>
          {r.carInfo && <p className="text-xs text-gray-500">{r.carInfo}</p>}
          {r.driverId && <DriverRating driverId={r.driverId} />}
          <div className="flex gap-2 mt-3">
            <button onClick={decline} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm font-medium">Decline</button>
            <button onClick={accept} className="flex-1 py-2 bg-cyan-500 text-white rounded-lg text-sm font-bold">Accept</button>
          </div>
        </div>
      )}

      {r.status === 'confirmed' && (
        <div className="border-t border-gray-100 mt-3 pt-3">
          <p className="font-bold text-gray-900 text-sm">{r.driverName} · {naira(r.quotedPrice)}</p>
          {r.carInfo && <p className="text-xs text-gray-500">{r.carInfo}</p>}
          <p className="text-xs text-gray-500 mt-1">Pay the driver directly after the ride.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            {r.driverPhone && <a href={`tel:${r.driverPhone}`} className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex items-center gap-1"><Phone size={14} /> Call</a>}
            {r.driverPhone && <a href={waLink(r.driverPhone, 'Hi, I booked a ride with you on OutingStation.')} target="_blank" rel="noreferrer" className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex items-center gap-1"><MessageCircle size={14} /> WhatsApp</a>}
            {r.driverLat && <a href={`https://www.google.com/maps?q=${r.driverLat},${r.driverLng}`} target="_blank" rel="noreferrer" className="px-3 py-2 bg-cyan-500 text-white rounded-lg text-sm flex items-center gap-1"><MapPin size={14} /> Driver location</a>}
            <button onClick={() => report(false)} className="px-3 py-2 border border-red-200 text-red-600 rounded-lg text-sm">Report</button>
            <button onClick={() => report(true)} className="px-3 py-2 bg-red-500 text-white rounded-lg text-sm flex items-center gap-1"><AlertTriangle size={14} /> Emergency</button>
          </div>
          <p className="text-xs text-gray-400 mt-2">Live map tracking is in the OutingStation app.</p>
        </div>
      )}

      {r.status === 'completed' && !r.rating && r.driverId && (
        <div className="border-t border-gray-100 mt-3 pt-3">
          <p className="text-sm font-semibold text-gray-800">How was your ride with {r.driverName}?</p>
          <div className="flex gap-1 my-2">
            {[1, 2, 3, 4, 5].map(i => (
              <button key={i} onClick={() => setStars(i)}><Star size={28} className={i <= stars ? 'text-amber-500 fill-amber-500' : 'text-gray-300'} /></button>
            ))}
          </div>
          <input className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm" placeholder="Add a comment (optional)" value={comment} onChange={e => setComment(e.target.value)} />
          <button disabled={!stars} onClick={rate} className="mt-2 px-4 py-2 bg-cyan-500 text-white rounded-lg text-sm font-bold disabled:opacity-50">Send rating</button>
        </div>
      )}
      {r.status === 'completed' && r.rating && <p className="text-sm text-gray-600 mt-3">You rated {r.rating}/5</p>}

      {['open', 'quoted', 'confirmed'].includes(r.status) && (
        <div className="text-right mt-2"><button onClick={cancel} className="text-sm text-red-500 font-medium">Cancel ride</button></div>
      )}
    </div>
  );
}

function MyRidesTab({ currentUser }) {
  const [rides, setRides] = useState(null);
  useEffect(() => {
    if (!currentUser) { setRides([]); return undefined; }
    return onSnapshot(query(collection(db, 'ride_requests'), where('riderId', '==', currentUser.uid)), (s) => {
      setRides(s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
    }, () => setRides([]));
  }, [currentUser]);
  if (rides === null) return <p className="text-gray-500">Loading...</p>;
  if (!rides.length) return <p className="text-gray-500 text-center py-10">No rides yet. Request one in the first tab.</p>;
  return <div className="space-y-3">{rides.map(r => <RideCard key={r.id} r={r} />)}</div>;
}

// ───────────────────────── Drive ─────────────────────────
function DriveTab({ currentUser, userProfile }) {
  const [app, setApp] = useState(undefined);
  const [f, setF] = useState({ name: '', phone: '', city: '', make: '', colour: '', plate: '', seats: 4, vehicleType: 'Car', bodyType: 'Sedan', hasAC: true, kinName: '', kinEmail: '', licExp: '', insExp: '', roadExp: '' });
  const [files, setFiles] = useState({});
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feeCfg, setFeeCfg] = useState({ fee: 5000, days: 30 });
  useEffect(() => {
    getDoc(doc(db, 'app_config', 'ride')).then((s) => {
      const d = s.exists() ? s.data() : {};
      const fee = Number(d.driverFeeNaira);
      const days = Number(d.feeDays);
      setFeeCfg({ fee: Number.isFinite(fee) && fee >= 0 ? fee : 5000, days: Number.isFinite(days) && days >= 1 ? days : 30 });
    }).catch(() => {});
  }, []);
  const [step, setStep] = useState(0);
  const [verified, setVerified] = useState(!!currentUser?.phoneNumber);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  const load = async () => {
    if (!currentUser) return setApp(null);
    const s = await getDoc(doc(db, 'driver_applications', currentUser.uid));
    setApp(s.exists() ? s.data() : null);
  };
  useEffect(() => { load().catch(() => setApp(null)); }, [currentUser]);
  useEffect(() => { if (userProfile) setF(p => ({ ...p, name: p.name || userProfile.name || '', phone: currentUser?.phoneNumber || p.phone || userProfile.phone || '' })); }, [userProfile, currentUser]);

  if (!currentUser) return <p className="text-gray-600 text-center py-10">Log in to apply as a driver.</p>;
  if (app === undefined) return <p className="text-gray-500">Loading...</p>;

  const next = () => {
    if (step === 0 && (!f.name.trim() || !f.phone.trim() || !f.city)) return toast.error('Enter your name, phone and state');
    if (step === 1 && (!f.make.trim() || !f.plate.trim())) return toast.error('Enter the car and plate number');
    if (step === 2) {
      for (const k of ['licence', 'papers']) if (!files[k]) return toast.error('Add your driving licence and vehicle papers');
      if (!f.licExp) return toast.error('Pick the licence expiry date');
      if (files.insurance && !f.insExp) return toast.error('Pick the insurance expiry date');
      if (files.roadworthy && !f.roadExp) return toast.error('Pick the roadworthiness expiry date');
    }
    if (step === 3) {
      if (!files.selfie || !files.car || !files.govId) return toast.error('Add your selfie, a photo of your car and your ID');
      if (f.kinEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.kinEmail.trim())) return toast.error('Enter a valid safety contact email');
    }
    if (step < 4) setStep(step + 1); else submit();
  };

  const submit = async () => {
    if (!f.name.trim() || !f.phone.trim() || !f.make.trim() || !f.plate.trim()) return toast.error('Fill in all the details');
    for (const k of ['licence', 'papers', 'selfie', 'car', 'govId']) if (!files[k]) return toast.error('Add all the required photos');
    if (!f.licExp) return toast.error('Pick the licence expiry date');
    if (files.insurance && !f.insExp) return toast.error('Pick the insurance expiry date');
    if (files.roadworthy && !f.roadExp) return toast.error('Pick the roadworthiness expiry date');
    if (f.kinEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.kinEmail.trim())) return toast.error('Enter a valid safety contact email');
    if (!agreed) return toast.error('Please accept the driver terms');
    setSaving(true);
    try {
      const up = {};
      for (const k of Object.keys(files)) up[k] = await uploadToCloudinary(files[k], 'drivers');
      await setDoc(doc(db, 'driver_applications', currentUser.uid), {
        userId: currentUser.uid, fullName: f.name.trim(), phone: currentUser.phoneNumber || f.phone.trim(), phoneVerified: true, city: f.city,
        vehicleType: f.vehicleType, bodyType: f.vehicleType === 'Car' ? f.bodyType : null, hasAC: vehicleHasAc(f.vehicleType) ? f.hasAC : false, carMakeModel: f.make.trim(), carColour: f.colour.trim(), plate: f.plate.trim().toUpperCase(), seats: f.seats,
        licenceUrl: up.licence, licenceExpiry: Timestamp.fromDate(new Date(f.licExp)),
        selfieUrl: up.selfie, carUrl: up.car, vehiclePapersUrl: up.papers,
        ...(up.insurance ? { insuranceUrl: up.insurance, insuranceExpiry: Timestamp.fromDate(new Date(f.insExp)) } : {}),
        ...(up.roadworthy ? { roadworthyUrl: up.roadworthy, roadworthyExpiry: Timestamp.fromDate(new Date(f.roadExp)) } : {}),
        govIdUrl: up.govId,
        nextOfKinName: f.kinName.trim(), nextOfKinEmail: f.kinEmail.trim(),
        termsAcceptedAt: serverTimestamp(), status: 'pending', rejectReason: null,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await load();
    } catch (e) { console.error(e); toast.error('Could not send. Try again.'); } finally { setSaving(false); }
  };

  const msgBox = (title, body, btn) => (
    <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center">
      <h3 className="text-lg font-black text-gray-900">{title}</h3>
      <p className="text-gray-500 text-sm mt-2">{body}</p>
      {btn}
    </div>
  );

  if (app) {
    const now = new Date();
    const toD = (t) => (t?.toDate ? t.toDate() : null);
    if (app.status === 'pending') return msgBox('Application received', 'We are checking your documents, usually within 24 to 48 hours. You will get a notification when you are approved. Then come back here and you can start taking rides.');
    if (app.status === 'rejected') return msgBox('Application not approved', app.rejectReason || 'You can apply again.', <button onClick={() => setApp(null)} className="mt-4 px-4 py-2 bg-cyan-500 text-white rounded-lg text-sm font-bold">Apply again</button>);
    if (app.status === 'suspended') return msgBox('Account suspended', app.suspendReason || 'Contact OutingStation support.');
    if (app.status === 'approved') {
      const lic = toD(app.licenceExpiry); const ins = toD(app.insuranceExpiry); const road = toD(app.roadworthyExpiry); const paid = toD(app.paidUntil);
      if (!lic || lic < now || (ins && ins < now) || (road && road < now)) return msgBox('Documents expired', 'Open the OutingStation app to send your new documents.');
      const free = feeCfg.fee === 0;
      if (!free && (!paid || paid < now)) return msgBox('Monthly fee due', `Open the OutingStation app to pay the ₦${feeCfg.fee.toLocaleString()} monthly fee.`);
      return <DriverDashboard app={app} currentUser={currentUser} paidUntil={paid} free={free} />;
    }
  }

  if (!verified) return <PhoneGate currentUser={currentUser} onVerified={() => { setVerified(true); set('phone', auth.currentUser?.phoneNumber || ''); }} />;
  const inp = 'w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-xl text-[15px] font-medium placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-cyan-400';
  const lab = 'block text-sm font-bold text-gray-700 mb-1.5 mt-5';
  const photo = (k, label) => (
    <label className={`flex flex-col items-center justify-center text-center gap-1 h-28 rounded-2xl border-2 cursor-pointer text-xs font-semibold ${files[k] ? 'border-cyan-400 bg-cyan-50 text-cyan-700' : 'border-dashed border-gray-300 bg-gray-50 text-gray-500'}`}>
      <span>{files[k] ? '✓ ' : ''}{label}</span>
      {files[k] && <span className="text-[10px] font-normal truncate max-w-[90%]">{files[k].name}</span>}
      <input type="file" accept="image/*" className="hidden" onChange={e => setFiles(p => ({ ...p, [k]: e.target.files?.[0] || null }))} />
    </label>
  );
  const heads = ['About you', 'Your car', 'Your documents', 'Photos and safety', 'Check and send'];
  const subs = [
    'Riders will see your name and phone after they accept your price.',
    'Tell us about the car you will drive.',
    'Clear photos of valid documents. Only our team sees them.',
    'A selfie and your car, plus someone we can email for your safety.',
    'Make sure everything is right, then send it for review.',
  ];
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 sm:p-7">
      <Steps step={step} total={5} heading={heads[step]} sub={subs[step]} />
      {step === 0 && (
        <>
          <label className={lab} style={{ marginTop: 0 }}>Full name</label>
          <input className={inp} placeholder="Your full name" value={f.name} onChange={e => set('name', e.target.value)} />
          <label className={lab}>Phone number</label>
          <input className={inp} readOnly placeholder="Verified phone number" value={currentUser.phoneNumber || f.phone} />
          <label className={lab}>State you drive in</label>
          <select className={inp} value={f.city} onChange={e => set('city', e.target.value)}>
            <option value="">Choose your state</option>
            {CITIES.map(c => <option key={c}>{c}</option>)}
          </select>
        </>
      )}
      {step === 1 && (
        <>
          <label className={lab} style={{ marginTop: 0 }}>What do you drive?</label>
          <div className="flex flex-wrap gap-2">
            {VEHICLES.map(([n, , mx, ac]) => (
              <button type="button" key={n} onClick={() => { set('vehicleType', n); if (!ac) set('hasAC', false); if (f.seats > mx) set('seats', mx); }}
                className={`px-4 py-2 rounded-full text-sm font-semibold border ${f.vehicleType === n ? 'bg-cyan-500 text-white border-cyan-500' : 'bg-white text-gray-700 border-gray-200'}`}>{n}</button>
            ))}
          </div>
          {f.vehicleType === 'Car' && (
            <>
              <label className={lab}>Type of car</label>
              <div className="flex gap-2">
                {CAR_BODIES.map(b => (
                  <button type="button" key={b} onClick={() => set('bodyType', b)} className={`px-4 py-2 rounded-full text-sm font-semibold border ${f.bodyType === b ? 'bg-cyan-500 text-white border-cyan-500' : 'bg-white text-gray-700 border-gray-200'}`}>{b}</button>
                ))}
              </div>
            </>
          )}
          {vehicleHasAc(f.vehicleType) && (
            <label className="flex items-center gap-3 mt-4 text-sm text-gray-800 font-semibold">
              <input type="checkbox" checked={f.hasAC} onChange={e => set('hasAC', e.target.checked)} className="w-5 h-5" /> My vehicle has air conditioning
            </label>
          )}
          <label className={lab}>Car make and model</label>
          <input className={inp} placeholder="e.g. Toyota Camry 2015" value={f.make} onChange={e => set('make', e.target.value)} />
          <label className={lab}>Car colour</label>
          <input className={inp} placeholder="e.g. Silver" value={f.colour} onChange={e => set('colour', e.target.value)} />
          <label className={lab}>Plate number</label>
          <input className={inp} placeholder="e.g. ABC 123 XY" value={f.plate} onChange={e => set('plate', e.target.value)} />
          <label className={lab}>Seats for passengers</label>
          <div className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-xl px-3 py-2">
            <button type="button" disabled={f.seats <= 2} onClick={() => set('seats', f.seats - 1)} className="w-10 h-10 rounded-full border border-gray-300 disabled:opacity-40">−</button>
            <span className="text-xl font-black">{f.seats}</span>
            <button type="button" disabled={f.seats >= vehicleMax(f.vehicleType)} onClick={() => set('seats', f.seats + 1)} className="w-10 h-10 rounded-full border border-gray-300 disabled:opacity-40">+</button>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <label className={lab} style={{ marginTop: 0 }}>Photos</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{photo('licence', 'Driving licence')}{photo('papers', 'Vehicle papers')}{photo('insurance', 'Insurance (if you have)')}{photo('roadworthy', 'Roadworthy (if you have)')}</div>
          <label className={lab}>Expiry dates</label>
          <div className="grid sm:grid-cols-3 gap-3">
            <label className="block text-xs text-gray-600">Roadworthy expires (if added)<input type="date" className={`${inp} mt-1`} value={f.roadExp} onChange={e => set('roadExp', e.target.value)} /></label>
            <label className="block text-xs text-gray-600">Licence expires<input type="date" className={`${inp} mt-1`} value={f.licExp} onChange={e => set('licExp', e.target.value)} /></label>
            <label className="block text-xs text-gray-600">Insurance expires (if added)<input type="date" className={`${inp} mt-1`} value={f.insExp} onChange={e => set('insExp', e.target.value)} /></label>
          </div>
        </>
      )}
      {step === 3 && (
        <>
          <label className={lab} style={{ marginTop: 0 }}>Photos</label>
          <div className="grid grid-cols-3 gap-3">{photo('selfie', 'Selfie')}{photo('car', 'Your car')}{photo('govId', 'ID (NIN or passport)')}</div>
          <label className={lab}>Safety contact (optional)</label>
          <p className="text-xs text-gray-500 mb-2">They get a short email for each confirmed ride, with the rider's first name and the trip.</p>
          <input className={inp} placeholder="Their name" value={f.kinName} onChange={e => set('kinName', e.target.value)} />
          <input className={`${inp} mt-3`} type="email" placeholder="Their email" value={f.kinEmail} onChange={e => set('kinEmail', e.target.value)} />
        </>
      )}
      {step === 4 && (
        <>
          <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 text-sm text-gray-800 font-medium space-y-1.5">
            <p>{f.name} · {f.phone}</p><p>{f.city}</p>
            <p>{f.vehicleType}{f.vehicleType === 'Car' ? ` (${f.bodyType})` : ''}{vehicleHasAc(f.vehicleType) && f.hasAC ? ', AC' : ''} · {f.make}, {f.colour} · {f.plate.toUpperCase()} · {f.seats} seats</p>
            <p>Licence expires {f.licExp}{files.insurance ? ` · Insurance expires ${f.insExp}` : ''}{files.roadworthy ? ` · Roadworthy expires ${f.roadExp}` : ''}</p>
            {f.kinEmail && <p>Safety contact: {f.kinEmail}</p>}
          </div>
          <label className="flex items-start gap-2 mt-4 text-sm text-gray-700">
            <input type="checkbox" className="mt-1" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
            <span>I agree to the driver terms. <button type="button" className="underline" onClick={() => window.alert(DRIVER_TERMS)}>Read</button></span>
          </label>
        </>
      )}
      <NavButtons step={step} last={step === 4} onBack={() => setStep(step - 1)} onNext={next} nextLabel="Send application" busy={saving} />
    </div>
  );
}

function OpenOffer({ r, uid, onSend }) {
  const [o, setO] = useState(undefined);
  useEffect(() => onSnapshot(doc(db, 'ride_requests', r.id, 'offers', uid), (s) => setO(s.exists() ? s.data() : null), () => setO(null)), [r.id, uid]);
  if (o === undefined) return null;
  if (!o) return <button onClick={() => onSend()} className="mt-3 w-full py-2 bg-cyan-500 text-white rounded-lg text-sm font-bold">Send your price</button>;
  if (o.status === 'declined') return <p className="mt-3 text-sm text-gray-500">The rider passed on your price of {naira(o.price)}</p>;
  return (
    <div className="mt-3 flex items-center justify-between gap-2">
      <p className="text-sm font-semibold text-gray-800">Your price: {naira(o.price)}. Waiting for the rider.</p>
      <button onClick={() => onSend(o.price)} className="text-sm font-bold text-cyan-600">Change</button>
    </div>
  );
}

function RiderBadge({ riderId }) {
  const [st, setSt] = useState(null);
  useEffect(() => { if (riderId) getDoc(doc(db, 'rider_stats', riderId)).then(s => setSt(s.exists() ? s.data() : {})).catch(() => setSt(null)); }, [riderId]);
  if (st === null) return null;
  const n = Number(st.ratingCount) || 0;
  const ns = Number(st.noShows) || 0;
  return <p className={`text-xs font-bold ${ns ? 'text-red-600' : 'text-gray-500'}`}>{n ? `Rider rating ${st.ratingAvg} (${n})` : 'New rider'}{ns ? ` · ${ns} no-show${ns === 1 ? '' : 's'}` : ''}</p>;
}

function DriverDashboard({ app, currentUser, paidUntil, free }) {
  const [fin, setFin] = useState(null);
  const [open, setOpen] = useState([]);
  const [jobs, setJobs] = useState([]);
  const daysLeft = paidUntil ? Math.max(0, Math.ceil((paidUntil - new Date()) / 86400000)) : 0;

  useEffect(() => onSnapshot(query(collection(db, 'ride_requests'), where('status', '==', 'open'), where('city', '==', app.city)), (s) => {
    const now = new Date();
    setOpen(s.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(r => r.riderId !== currentUser.uid && normVehicle(r.vehicleType) === normVehicle(app.vehicleType) && (r.needAC !== true || app.hasAC === true) && !(r.declinedBy || []).includes(currentUser.uid) && (!r.rideAt?.toDate || r.rideAt.toDate() > now))
      .sort((a, b) => (a.rideAt?.seconds || 0) - (b.rideAt?.seconds || 0)));
  }, () => setOpen([])), [app.city, app.vehicleType, currentUser.uid]);

  useEffect(() => onSnapshot(query(collection(db, 'ride_requests'), where('driverId', '==', currentUser.uid)), (s) => {
    setJobs(s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.rideAt?.seconds || 0) - (a.rideAt?.seconds || 0)));
  }, () => setJobs([])), [currentUser.uid]);

  const take = async (r, current) => {
    const raw = window.prompt(current ? 'Change your price in naira:' : 'Your price in naira (e.g. 15000):', current ? String(current) : '');
    const price = parseInt(raw, 10);
    if (!price || price < 500) return;
    try {
      const offerRef = doc(db, 'ride_requests', r.id, 'offers', currentUser.uid);
      if (current) {
        await updateDoc(offerRef, { price, updatedAt: serverTimestamp() });
      } else {
        await setDoc(offerRef, {
          driverId: currentUser.uid, driverName: app.fullName, driverPhone: app.phone,
          carInfo: `${app.carMakeModel} · ${app.carColour} · ${app.plate}`, driverPhoto: app.selfieUrl || '', vehicleType: normVehicle(app.vehicleType), bodyType: app.bodyType || '', seats: app.seats || null, hasAC: app.hasAC === true, price, status: 'sent',
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      }
      callApi('ride_quoted', { rideId: r.id, driverId: currentUser.uid });
      toast.success('Price sent. The rider will pick a driver.');
    } catch { toast.error('This ride is no longer open'); }
  };
  const complete = (r) => setFin({ id: r.id, amount: r.quotedPrice ? String(r.quotedPrice) : '', method: 'Cash' });
  const confirmComplete = async () => {
    const paid = parseInt(fin.amount, 10);
    await updateDoc(doc(db, 'ride_requests', fin.id), { status: 'completed', ...(paid > 0 ? { paidAmount: paid } : {}), paidMethod: fin.method, updatedAt: serverTimestamp() });
    callApi('ride_completed', { rideId: fin.id });
    setFin(null);
  };
  const noShow = async (r) => {
    if (!window.confirm('Rider did not show up? This cancels the ride and adds a no-show to the rider record.')) return;
    await updateDoc(doc(db, 'ride_requests', r.id), { status: 'cancelled', noShow: true, updatedAt: serverTimestamp() });
    callApi('ride_no_show', { rideId: r.id });
  };
  const rateRider = async (r, n) => {
    await updateDoc(doc(db, 'ride_requests', r.id), { riderRating: n });
    callApi('ride_rider_rating_apply', { rideId: r.id });
  };
  const dir = (text) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(text)}`;
  const report = async (r, sos) => {
    const message = window.prompt('What happened?') || '';
    await callApi('ride_report', { rideId: r.id, role: 'driver', message, sos });
    toast.success('Sent to the team.');
  };

  return (
    <div className="space-y-6">
      <div className={`rounded-xl px-4 py-2 text-sm font-semibold ${!free && daysLeft <= 5 ? 'bg-amber-100 text-amber-800' : 'bg-cyan-50 text-gray-800'}`}>
        {free
          ? 'No driver fee right now. To share your live location, use the OutingStation app.'
          : `Active for ${daysLeft} more day${daysLeft === 1 ? '' : 's'}. To share your live location or pay the fee, use the OutingStation app.`}
      </div>
      <details className="bg-white border border-gray-200 rounded-xl p-4 text-sm text-gray-700">
        <summary className="font-bold text-gray-900 cursor-pointer">How it works for drivers</summary>
        <ol className="list-decimal ml-5 mt-3 space-y-1.5">
          <li>Open requests below match your vehicle type, your seats and the state you drive in.</li>
          <li>Tap a request, then send your price. You can send one even if other drivers have.</li>
          <li>The rider sees your photo, rating and price, then picks a driver. You get a notification if you are chosen.</li>
          <li>Call or WhatsApp the rider, then go to the pickup. Use Directions to find them.</li>
          <li>When the trip ends, tap Complete. The rider then rates you.</li>
          <li>Keep your documents valid and pay the monthly fee to keep receiving requests.</li>
        </ol>
        <p className="mt-3 text-xs text-gray-500">Open the app and tap Go online to get alerts for pickups near you.</p>
      </details>
      <section>
        <h3 className="font-black text-gray-900 mb-2">Open requests in {app.city}</h3>
        {!open.length && <p className="text-sm text-gray-500">No open requests right now.</p>}
        <div className="space-y-3">
          {open.map(r => (
            <div key={r.id} className="bg-white border border-gray-200 rounded-2xl p-4">
              <p className="font-bold text-gray-900 text-sm">{when(r.rideAt)}</p>
              <p className="text-sm text-gray-700 mt-1">{r.pickup} → {r.dropoff}</p>
              {r.dropoffLink && <a href={r.dropoffLink} target="_blank" rel="noreferrer" className="text-xs font-bold text-cyan-700 underline">Open drop-off in Maps</a>}
              <p className="text-xs text-gray-500">{normVehicle(r.vehicleType)}{r.needAC ? ' · AC' : ''}{r.eventTitle ? ` · Going to ${r.eventTitle}` : ''}</p>
              {r.note && <p className="text-xs text-gray-500">Note: {r.note}</p>}
              <RiderBadge riderId={r.riderId} />
              <OpenOffer r={r} uid={currentUser.uid} onSend={(cur) => take(r, cur)} />
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3 className="font-black text-gray-900 mb-2">My jobs</h3>
        {!jobs.length && <p className="text-sm text-gray-500">No jobs yet.</p>}
        <div className="space-y-3">
          {jobs.map(r => (
            <div key={r.id} className="bg-white border border-gray-200 rounded-2xl p-4">
              <div className="flex justify-between gap-2"><p className="font-bold text-gray-900 text-sm">{when(r.rideAt)}</p><StatusPill status={r.status} /></div>
              <p className="text-sm text-gray-700 mt-1">{r.pickup} → {r.dropoff}</p>
              <p className="text-xs text-gray-500">{r.riderName} · {naira(r.quotedPrice)}</p>
              <RiderBadge riderId={r.riderId} />
              {r.status === 'completed' && !r.riderRating && (
                <div className="mt-2 flex items-center gap-1 text-xs text-gray-600">Rate this rider:
                  {[1, 2, 3, 4, 5].map(n => <button key={n} onClick={() => rateRider(r, n)} className="p-1" aria-label={`${n} stars`}><Star size={18} className="text-amber-500" /></button>)}
                </div>
              )}
              {r.status === 'completed' && r.rating && <p className="text-xs text-amber-600 mt-1">Rider rated you {r.rating}/5</p>}
              {fin && fin.id === r.id && (
                <div className="mt-3 p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-2">
                  <p className="text-sm font-bold text-gray-900">How much did the rider pay you?</p>
                  <input type="number" value={fin.amount} onChange={e => setFin({ ...fin, amount: e.target.value })} placeholder="Amount in naira" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  <div className="flex gap-2">
                    {['Cash', 'Transfer'].map(m => <button key={m} onClick={() => setFin({ ...fin, method: m })} className={`px-3 py-1.5 rounded-full text-sm border ${fin.method === m ? 'bg-cyan-100 border-cyan-400 font-bold' : 'border-gray-300'}`}>{m}</button>)}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={confirmComplete} className="px-3 py-2 bg-green-500 text-white rounded-lg text-sm font-bold">Mark completed</button>
                    <button onClick={() => setFin(null)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm">Cancel</button>
                  </div>
                </div>
              )}
              {r.status === 'confirmed' && (
                <div className="flex flex-wrap gap-2 mt-3">
                  <a href={dir(r.pickup)} target="_blank" rel="noreferrer" className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex items-center gap-1"><Navigation size={14} /> Go to pickup</a>
                  <a href={r.dropoffLink || dir(r.dropoff)} target="_blank" rel="noreferrer" className="px-3 py-2 border border-gray-300 rounded-lg text-sm">To drop-off</a>
                  {r.riderPhone && <a href={`tel:${r.riderPhone}`} className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex items-center gap-1"><Phone size={14} /> Call</a>}
                  {r.riderPhone && <a href={waLink(r.riderPhone, 'Hi, I am your OutingStation driver.')} target="_blank" rel="noreferrer" className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex items-center gap-1"><MessageCircle size={14} /> WhatsApp</a>}
                  <button onClick={() => report(r, false)} className="px-3 py-2 border border-red-200 text-red-600 rounded-lg text-sm">Report</button>
                  <button onClick={() => noShow(r)} className="px-3 py-2 border border-red-200 text-red-600 rounded-lg text-sm">Rider did not show up</button>
                  <button onClick={() => complete(r)} className="px-3 py-2 bg-green-500 text-white rounded-lg text-sm font-bold">Mark completed</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// ───────────────────────── Page ─────────────────────────
const MAP_LINK_RE = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.apple\.com|waze\.com\/ul)[^\s]*/i;
const mapLinkOf = (t) => (String(t || '').match(MAP_LINK_RE) || [])[0] || '';
const dropoffLabel = (t) => { const x = String(t || '').trim(); if (!mapLinkOf(x)) return x; const n = x.replace(MAP_LINK_RE, '').replace(/\s+/g, ' ').trim(); return n || 'Place from map link'; };

export default function BookRidePage() {
  const { currentUser, userProfile } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') || 'request');

  const tabs = [['request', 'Request a ride'], ['rides', 'My rides'], ['drive', 'Drive with us']];
  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <div className="max-w-2xl mx-auto px-4 py-8">
        <div className="flex items-center gap-3 mb-1"><Car className="text-cyan-500" /><h1 className="text-2xl font-black text-gray-900">Book a ride</h1></div>
        <p className="text-sm text-gray-500 mb-5">Tell us where you are going. A driver sends you a price.</p>
        {!currentUser && (
          <div className="bg-cyan-50 border border-cyan-100 rounded-xl p-3 mb-4 text-sm text-gray-700">
            <button className="font-bold text-cyan-600" onClick={() => navigate('/login')}>Log in</button> to book a ride or drive.
          </div>
        )}
        <div className="flex gap-2 mb-5 overflow-x-auto">
          {tabs.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap ${tab === k ? 'bg-cyan-500 text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>{l}</button>
          ))}
        </div>
        {tab === 'request' && <RequestTab currentUser={currentUser} userProfile={userProfile} onDone={() => setTab('rides')} />}
        {tab === 'rides' && <MyRidesTab currentUser={currentUser} />}
        {tab === 'drive' && <DriveTab currentUser={currentUser} userProfile={userProfile} />}
      </div>
      <Footer />
    </div>
  );
}
