// Book a Ride: emails, in-app alerts, safety reports, ratings, driver fee.
// Called from api/notify.js (types starting with "ride_" / "driver_fee_")
// so it doesn't use up a Vercel function slot.
import nodemailer from 'nodemailer';
import {
  db, doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, query, where,
  serverTimestamp,
} from './fsCompat.js';

const ADMIN_EMAIL = 'admin@outingstation.com';
const DEFAULT_FEE_NAIRA = 5000;
const DEFAULT_FEE_DAYS = 30;

// Fee and period are set by the admin (app_config/ride). 0 naira means free.
export async function getRideConfig() {
  try {
    const s = await getDoc(doc(db, 'app_config', 'ride'));
    const d = s.exists() ? s.data() : {};
    const fee = Number(d.driverFeeNaira);
    const days = Number(d.feeDays);
    return {
      fee: Number.isFinite(fee) && fee >= 0 ? fee : DEFAULT_FEE_NAIRA,
      days: Number.isFinite(days) && days >= 1 ? Math.floor(days) : DEFAULT_FEE_DAYS,
    };
  } catch {
    return { fee: DEFAULT_FEE_NAIRA, days: DEFAULT_FEE_DAYS };
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isEmail = (s) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
const toDate = (t) => (t && typeof t.toDate === 'function' ? t.toDate() : null);
const whenText = (t) => {
  const d = toDate(t);
  return d ? d.toLocaleString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
};

function mailer() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
}
async function send(to, subject, html) {
  const list = [].concat(to).filter(isEmail);
  if (!list.length) return;
  await mailer().sendMail({ from: `"OutingStation" <${process.env.GMAIL_USER}>`, to: list.join(','), subject, html });
}
const wrap = (title, rows, foot) => `
  <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px">
    <h2 style="margin:0 0 12px;color:#111827">${esc(title)}</h2>
    <table cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;color:#374151">
      ${rows.filter(Boolean).map(([k, v]) => `<tr><td style="padding:5px 0;font-weight:700;width:110px;vertical-align:top">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}
    </table>
    ${foot ? `<p style="margin-top:16px;font-size:12px;color:#6B7280">${esc(foot)}</p>` : ''}
  </div>`;

async function notify(userId, title, message, link) {
  if (!userId) return;
  await addDoc(collection(db, 'notifications'), {
    userId, title, message, type: 'ride', read: false, createdAt: serverTimestamp(),
    ...(link ? { link } : {}),
  });
}
async function userEmail(uid) {
  if (!uid) return '';
  const s = await getDoc(doc(db, 'users', uid));
  return s.exists() ? String(s.data().email || '') : '';
}
async function loadRide(rideId) {
  const id = String(rideId || '').slice(0, 80);
  if (!id) return null;
  const s = await getDoc(doc(db, 'ride_requests', id));
  return s.exists() ? { id: s.id, ref: s.ref, ...s.data() } : null;
}

// New open request → email + in-app alert to approved drivers in that city
async function rideAlert(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'open' || r.alertSentAt) return { status: 200, json: { success: true, skipped: true } };
  await updateDoc(r.ref, { alertSentAt: serverTimestamp() });
  const snap = await getDocs(query(collection(db, 'driver_applications'), where('status', '==', 'approved'), where('city', '==', r.city)));
  const now = Date.now();
  const cfg = await getRideConfig();
  const drivers = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((d) => {
    const paid = toDate(d.paidUntil);
    const nv = (v) => { const x = String(v || ''); return !x || x === 'Standard' ? 'Car' : x === 'Yellow bus' ? 'Danfo' : x; };
    return d.id !== r.riderId && (cfg.fee === 0 || (paid && paid.getTime() > now)) && nv(d.vehicleType) === nv(r.vehicleType)
      && Number(d.seats || 4) >= Number(r.passengers || 1)
      && (r.needAC !== true || d.hasAC === true);
  });
  // Prefer drivers who are online within 15 km of the pickup. If none are
  // online nearby (or the pickup has no map point), alert every driver in the state.
  const km = (lat1, lng1, lat2, lng2) => {
    const rad = (x) => (x * Math.PI) / 180;
    const h = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  };
  const away = {};
  let targets = drivers;
  if (typeof r.pickupLat === 'number' && typeof r.pickupLng === 'number') {
    const nearby = drivers.filter((d) => {
      const seen = toDate(d.locAt);
      if (!d.online || !seen || now - seen.getTime() > 20 * 60 * 1000) return false;
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return false;
      const dist = km(r.pickupLat, r.pickupLng, d.lat, d.lng);
      away[d.id] = dist;
      return dist <= 15;
    });
    if (nearby.length) targets = nearby;
  }
  const emails = [];
  for (const d of targets) {
    const dist = away[d.id];
    await notify(d.userId || d.id, 'New ride request', `${r.pickup} to ${r.dropoff}, ${whenText(r.rideAt)}${dist != null ? `. ${dist.toFixed(1)} km from you` : ''}`, 'ride:driver');
    const e = await userEmail(d.userId || d.id);
    if (isEmail(e)) emails.push(e);
  }
  if (emails.length) {
    await Promise.all(emails.map((e) => send(e, `New ride request in ${r.city}`, wrap('New ride request', [
      ['From', r.pickup], ['To', r.dropoff], ['When', whenText(r.rideAt)],
      ['Car', `${r.vehicleType}, ${r.passengers} passenger(s)`],
    ], 'Open the OutingStation app, go to Book a ride, and tap "Send your price".')).catch(() => {})));
  }
  return { status: 200, json: { success: true, drivers: targets.length } };
}

// Driver sent a price → tell the rider (one alert per driver price)
async function rideQuoted(body) {
  const r = await loadRide(body.rideId);
  const driverId = String(body.driverId || '').slice(0, 80);
  if (!r || r.status !== 'open' || !driverId) return { status: 200, json: { success: true, skipped: true } };
  const offerRef = doc(db, 'ride_requests', r.id, 'offers', driverId);
  const snap = await getDoc(offerRef);
  if (!snap.exists()) return { status: 200, json: { success: true, skipped: true } };
  const o = snap.data();
  const key = String(o.price);
  if (o.notifiedFor === key) return { status: 200, json: { success: true, skipped: true } };
  await updateDoc(offerRef, { notifiedFor: key });
  const price = `₦${Number(o.price).toLocaleString()}`;
  await notify(r.riderId, 'A driver sent you a price', `${o.driverName} will take you for ${price}. Open My rides to choose a driver.`, 'ride:rider');
  const e = await userEmail(r.riderId);
  await send(e, 'A driver sent you a price', wrap('A driver sent you a price', [
    ['Driver', o.driverName], ['Price', price],
    ['Trip', `${r.pickup} to ${r.dropoff}`],
  ], 'Open the OutingStation app, go to My rides, and accept the price you like. More drivers may send prices too.')).catch(() => {});
  return { status: 200, json: { success: true } };
}

// Rider accepted → safety emails to next of kin + tell the driver
async function rideConfirmed(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'confirmed' || r.kinSentAt) return { status: 200, json: { success: true, skipped: true } };
  await updateDoc(r.ref, { kinSentAt: serverTimestamp() });
  await notify(r.driverId, 'Ride confirmed', `${r.riderName} accepted. ${r.pickup} to ${r.dropoff}, ${whenText(r.rideAt)}`, 'ride:driver');

  const appSnap = await getDoc(doc(db, 'driver_applications', r.driverId));
  const app = appSnap.exists() ? appSnap.data() : {};
  const riderFirst = String(r.riderName || 'A rider').split(' ')[0];

  // Driver's next of kin: rider's first name and the trip only
  if (isEmail(app.nextOfKinEmail)) {
    await send(app.nextOfKinEmail, `${app.fullName} has a ride booked`, wrap(`${app.fullName} has a ride booked`, [
      ['Rider', riderFirst], ['Pickup', r.pickup], ['Drop-off', r.dropoff], ['When', whenText(r.rideAt)],
    ], 'You are getting this because the driver added you as a safety contact on OutingStation.')).catch(() => {});
  }
  // Rider's chosen contact: driver details
  if (isEmail(r.shareEmail)) {
    await send(r.shareEmail, `${r.riderName || 'Someone'} is taking a ride`, wrap(`${r.riderName || 'Someone'} is taking a ride`, [
      ['Driver', app.fullName || r.driverName], ['Car', r.carInfo], ['Pickup', r.pickup], ['Drop-off', r.dropoff], ['When', whenText(r.rideAt)],
    ], 'You are getting this because they chose to share their trip with you on OutingStation.')).catch(() => {});
  }
  return { status: 200, json: { success: true } };
}

// Driver marked the ride completed → tell the safety contacts and the rider
async function rideCompleted(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'completed' || r.completedMailAt) return { status: 200, json: { success: true, skipped: true } };
  await updateDoc(r.ref, { completedMailAt: serverTimestamp() });
  await notify(r.riderId, 'Ride completed', `Your ride with ${r.driverName || 'your driver'} is complete. Please rate it in My rides.`, 'ride:rider');
  const appSnap = r.driverId ? await getDoc(doc(db, 'driver_applications', r.driverId)) : null;
  const app = appSnap && appSnap.exists() ? appSnap.data() : {};
  if (isEmail(r.shareEmail)) {
    await send(r.shareEmail, `${r.riderName || 'Someone'} has finished their ride`, wrap(`${r.riderName || 'Someone'} has finished their ride`, [
      ['Driver', app.fullName || r.driverName], ['Pickup', r.pickup], ['Drop-off', r.dropoff], ['When', whenText(r.rideAt)],
    ], 'The driver marked the ride as completed. You are getting this because they chose to share their trip with you on OutingStation.')).catch(() => {});
  }
  if (isEmail(app.nextOfKinEmail)) {
    await send(app.nextOfKinEmail, `${app.fullName} finished a ride`, wrap(`${app.fullName} finished a ride`, [
      ['Pickup', r.pickup], ['Drop-off', r.dropoff], ['When', whenText(r.rideAt)],
    ], 'You are getting this because the driver added you as a safety contact on OutingStation.')).catch(() => {});
  }
  return { status: 200, json: { success: true } };
}

// Report or emergency → admin inbox
async function rideReport(body) {
  const r = await loadRide(body.rideId);
  if (!r) return { status: 404, json: { success: false } };
  const role = body.role === 'driver' ? 'driver' : 'rider';
  const message = String(body.message || '').slice(0, 800);
  const sos = !!body.sos;
  const loc = (r.driverLat && r.driverLng) ? `https://www.google.com/maps?q=${r.driverLat},${r.driverLng}` : '';
  await addDoc(collection(db, 'ride_reports'), {
    rideId: r.id, role, message, sos, riderId: r.riderId, driverId: r.driverId || null, createdAt: serverTimestamp(), handled: false,
  });
  await send(ADMIN_EMAIL, `${sos ? '🚨 EMERGENCY' : '⚠️ Ride report'}: ${r.riderName} / ${r.driverName || 'no driver'}`, wrap(sos ? 'Emergency on a ride' : 'Ride report', [
    ['Reported by', role], ['Message', message || '(none)'],
    ['Rider', `${r.riderName} ${r.riderPhone}`], ['Driver', `${r.driverName || ''} ${r.driverPhone || ''}`],
    ['Car', r.carInfo], ['Trip', `${r.pickup} to ${r.dropoff}`], ['When', whenText(r.rideAt)],
    ['Driver location', loc], ['Ride ID', r.id],
  ]));
  return { status: 200, json: { success: true } };
}

// Rider rated a completed ride → add to the driver's public profile
async function rideRatingApply(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'completed' || !r.rating || r.ratingCounted || !r.driverId) return { status: 200, json: { success: true, skipped: true } };
  const stars = Math.min(5, Math.max(1, Number(r.rating) || 0));
  await updateDoc(r.ref, { ratingCounted: true });
  const pref = doc(db, 'driver_profiles', r.driverId);
  const ps = await getDoc(pref);
  const p = ps.exists() ? ps.data() : {};
  const sum = (Number(p.ratingSum) || 0) + stars;
  const count = (Number(p.ratingCount) || 0) + 1;
  await setDoc(pref, { ratingSum: sum, ratingCount: count, ratingAvg: Math.round((sum / count) * 10) / 10 }, { merge: true });
  return { status: 200, json: { success: true } };
}

// Driver is close to the pickup → tell the rider (once)
async function rideNear(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'confirmed' || r.nearSentAt) return { status: 200, json: { success: true, skipped: true } };
  await updateDoc(r.ref, { nearSentAt: serverTimestamp() });
  await notify(r.riderId, 'Your driver is almost there', `${r.driverName || 'Your driver'} is about 2 minutes away. Get ready at the pickup point.`, 'ride:rider');
  return { status: 200, json: { success: true } };
}

// Driver rated the rider → add to the rider's record
async function rideRiderRatingApply(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'completed' || !r.riderRating || r.riderRatingCounted || !r.riderId) return { status: 200, json: { success: true, skipped: true } };
  const stars = Math.min(5, Math.max(1, Number(r.riderRating) || 0));
  await updateDoc(r.ref, { riderRatingCounted: true });
  const ref = doc(db, 'rider_stats', r.riderId);
  const s = await getDoc(ref);
  const p = s.exists() ? s.data() : {};
  const sum = (Number(p.ratingSum) || 0) + stars;
  const count = (Number(p.ratingCount) || 0) + 1;
  await setDoc(ref, { ratingSum: sum, ratingCount: count, ratingAvg: Math.round((sum / count) * 10) / 10 }, { merge: true });
  return { status: 200, json: { success: true } };
}

// Driver reported the rider did not show up → record it and tell the rider
async function rideNoShow(body) {
  const r = await loadRide(body.rideId);
  if (!r || r.status !== 'cancelled' || r.noShow !== true || r.noShowCounted || !r.riderId) return { status: 200, json: { success: true, skipped: true } };
  await updateDoc(r.ref, { noShowCounted: true });
  const ref = doc(db, 'rider_stats', r.riderId);
  const s = await getDoc(ref);
  const n = (s.exists() ? Number(s.data().noShows) || 0 : 0) + 1;
  await setDoc(ref, { noShows: n }, { merge: true });
  await notify(r.riderId, 'Ride cancelled: missed pickup', `${r.driverName || 'Your driver'} reported that the pickup did not happen. After 3 missed pickups, booking is paused.`, 'ride:rider');
  return { status: 200, json: { success: true } };
}

// Monthly fee: extend the driver's paid-until date (one time per reference)
export async function applyDriverFee({ reference, amountKobo, driverId }) {
  if (!reference || !driverId) return { ok: false, message: 'Missing details' };
  const cfg = await getRideConfig();
  if (Number(amountKobo) < cfg.fee * 100) return { ok: false, message: 'Amount too low' };
  const payRef = doc(db, 'driver_fee_payments', String(reference).replace(/[^A-Za-z0-9_-]/g, '_'));
  if ((await getDoc(payRef)).exists()) return { ok: true, already: true };
  const aRef = doc(db, 'driver_applications', driverId);
  const a = await getDoc(aRef);
  if (!a.exists()) return { ok: false, message: 'Driver not found' };
  const cur = toDate(a.data().paidUntil);
  const base = cur && cur.getTime() > Date.now() ? cur.getTime() : Date.now();
  const until = new Date(base + cfg.days * 86400000);
  await setDoc(payRef, { driverId, reference, amountKobo: Number(amountKobo), createdAt: serverTimestamp() });
  await updateDoc(aRef, { paidUntil: until, lastFeeAt: serverTimestamp() });
  return { ok: true, paidUntil: until.toISOString() };
}

async function driverFeeVerify(body) {
  const reference = String(body.reference || '').slice(0, 100);
  if (!reference) return { status: 400, json: { success: false, message: 'Missing reference' } };
  const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
  });
  const data = await res.json().catch(() => ({}));
  const d = data && data.data;
  if (!data.status || !d || d.status !== 'success') return { status: 200, json: { success: false, message: 'Payment not confirmed yet' } };
  const m = d.metadata && typeof d.metadata === 'object' ? d.metadata : {};
  if (m.purchase_type !== 'driver_fee') return { status: 400, json: { success: false, message: 'Not a driver fee payment' } };
  const out = await applyDriverFee({ reference, amountKobo: d.amount, driverId: m.driver_id });
  return { status: 200, json: { success: out.ok, message: out.message, paidUntil: out.paidUntil } };
}

export async function handleRides(body) {
  switch (body.type) {
    case 'ride_alert': return rideAlert(body);
    case 'ride_quoted': return rideQuoted(body);
    case 'ride_confirmed': return rideConfirmed(body);
    case 'ride_completed': return rideCompleted(body);
    case 'ride_near': return rideNear(body);
    case 'ride_rider_rating_apply': return rideRiderRatingApply(body);
    case 'ride_no_show': return rideNoShow(body);
    case 'ride_report': return rideReport(body);
    case 'ride_rating_apply': return rideRatingApply(body);
    case 'driver_fee_verify': return driverFeeVerify(body);
    default: return { status: 400, json: { success: false } };
  }
}
