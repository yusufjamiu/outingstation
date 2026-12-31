// Gate scanner: look a ticket up and check guests in.
//
// Called from api/notify.js (types starting with "scan_") so it does not use
// up a Vercel function slot.
//
// Two kinds of access:
//  - the private manage key (the organizer), and
//  - a separate "gate team" key, so staff can scan without getting the
//    rest of the manage page. The gate key lives in `event_secrets`, a
//    collection only the server can read, so it never appears on the
//    public event page.
import crypto from 'crypto';
import { db, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where } from './fsCompat.js';

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const toInt = (v, d = 1) => (Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d);
const toDate = (raw) => {
  if (!raw) return null;
  if (typeof raw.toDate === 'function') return raw.toDate();
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
};
const dayKeyOf = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
};
const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(k);

async function eventByManageKey(manageKey) {
  if (!validKey(manageKey)) return null;
  const snap = await getDocs(query(collection(db, 'events'), where('manageKey', '==', manageKey)));
  if (snap.empty) return null;
  return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

async function eventByScanKey(scanKey) {
  if (!validKey(scanKey)) return null;
  const snap = await getDocs(query(collection(db, 'event_secrets'), where('scanKey', '==', scanKey)));
  if (snap.empty) return null;
  const evSnap = await getDoc(doc(db, 'events', snap.docs[0].id));
  if (!evSnap.exists()) return null;
  return { id: evSnap.id, ...evSnap.data() };
}

async function resolveEvent(body) {
  if (body.manageKey) return { event: await eventByManageKey(body.manageKey), isOrganizer: true };
  if (body.scanKey) return { event: await eventByScanKey(body.scanKey), isOrganizer: false };
  return { event: null, isOrganizer: false };
}

// The QR holds a link ending in the ticket id. Staff may also type the id.
function ticketIdFrom(raw) {
  const s = str(raw, 300).trim();
  if (!s) return '';
  const m = s.match(/verify-ticket\/([^/?#\s]+)/i);
  const id = (m ? m[1] : s).replace(/[^A-Za-z0-9_-]/g, '');
  return id.slice(0, 120);
}

function isMultiDay(ev) {
  const start = toDate(ev.date || ev.startDate);
  const end = toDate(ev.endDate);
  if (!start || !end) return false;
  return dayKeyOf(start) !== dayKeyOf(end);
}

function lastDayKey(ev) {
  const end = toDate(ev.endDate) || toDate(ev.date || ev.startDate);
  return end ? dayKeyOf(end) : null;
}

function dayLabel(k) {
  try {
    return new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  } catch (e) { return k; }
}

// Works out what the screen should say about this ticket right now.
function judge(ticket, event, todayKey) {
  const qty = Math.max(1, toInt(ticket.quantity, 1));
  const multi = isMultiDay(event);
  const status = ticket.status || 'valid';

  if (ticket.eventId !== event.id) return { result: 'wrong_event', qty, admitted: 0 };
  if (status !== 'valid' && status !== 'used') return { result: 'cancelled', qty, admitted: 0 };

  if (multi) {
    const byDay = ticket.admittedByDay || {};
    const dates = ticket.checkedInDates || [];
    const admitted = dates.includes(todayKey) ? qty : Math.min(qty, toInt(byDay[todayKey], 0));
    const last = lastDayKey(event);
    const allowed = Array.isArray(ticket.validDays) ? ticket.validDays : [];
    if (allowed.length > 0 && !allowed.includes(todayKey) && admitted === 0) {
      const over = allowed.every((k) => k < todayKey);
      return { result: over ? 'expired' : 'wrong_day', qty, admitted, allowedText: allowed.map(dayLabel).join(', ') };
    }
    if (last && todayKey > last) return { result: 'expired', qty, admitted };
    if (admitted >= qty) return { result: 'used', qty, admitted, scope: 'today' };
    return { result: 'valid', qty, admitted };
  }

  const done = status === 'used' || ticket.checkedIn === true;
  const admitted = done ? qty : Math.min(qty, toInt(ticket.admitted, 0));
  const last = lastDayKey(event);
  if (last && todayKey > last && admitted === 0) return { result: 'expired', qty, admitted };
  if (admitted >= qty) return { result: 'used', qty, admitted, scope: 'ticket' };
  return { result: 'valid', qty, admitted };
}

async function summary(event, todayKey) {
  const snap = await getDocs(query(collection(db, 'tickets'), where('eventId', '==', event.id)));
  const multi = isMultiDay(event);
  let total = 0;
  let inside = 0;
  snap.forEach((d) => {
    const t = d.data();
    const st = t.status || 'valid';
    if (st !== 'valid' && st !== 'used') return;
    const qty = Math.max(1, toInt(t.quantity, 1));
    total += qty;
    if (multi) {
      const dates = t.checkedInDates || [];
      inside += dates.includes(todayKey) ? qty : Math.min(qty, toInt((t.admittedByDay || {})[todayKey], 0));
    } else {
      inside += (st === 'used' || t.checkedIn === true) ? qty : Math.min(qty, toInt(t.admitted, 0));
    }
  });
  return { total, inside };
}

function ticketCard(ticket, j, event) {
  const guests = Array.isArray(ticket.guests) ? ticket.guests : [];
  return {
    id: ticket.id,
    name: str(ticket.buyerName, 120),
    email: str(ticket.buyerEmail, 160),
    phone: str(ticket.buyerPhone, 40),
    quantity: j.qty,
    admitted: j.admitted,
    tier: str(ticket.tierName || ticket.ticketType, 80),
    guests: guests.map((g) => str(g && g.name, 80)).filter(Boolean).slice(0, 20),
    eventTitle: str(event.title, 140),
  };
}

export async function handleScan(body) {
  const { type } = body || {};
  const { event, isOrganizer } = await resolveEvent(body || {});
  if (!event) return { status: 403, json: { success: false, message: 'This link is not valid anymore.' } };

  const todayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(body.todayKey || '')) ? body.todayKey : dayKeyOf(new Date());
  const multi = isMultiDay(event);

  // The organizer gets (or makes) the link to hand to the gate team.
  if (type === 'scan_link') {
    if (!isOrganizer) return { status: 403, json: { success: false, message: 'Only the organizer can do this.' } };
    const ref = doc(db, 'event_secrets', event.id);
    const snap = await getDoc(ref);
    let scanKey = snap.exists() ? snap.data().scanKey : null;
    if (!scanKey || body.reset === true) {
      scanKey = crypto.randomBytes(18).toString('base64url');
      await setDoc(ref, { scanKey, eventId: event.id, updatedAt: Date.now() }, { merge: true });
    }
    return { status: 200, json: { success: true, scanKey } };
  }

  if (type === 'scan_stats') {
    const s = await summary(event, todayKey);
    return { status: 200, json: { success: true, ...s, multiDay: multi, title: str(event.title, 140) } };
  }

  const ticketId = ticketIdFrom(body.code);
  if (!ticketId) return { status: 400, json: { success: false, message: 'No ticket code' } };
  const ref = doc(db, 'tickets', ticketId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return { status: 200, json: { success: true, result: 'not_found', code: ticketId } };
  }
  const ticket = { id: snap.id, ...snap.data() };
  const j = judge(ticket, event, todayKey);

  if (type === 'scan_lookup') {
    if (j.result === 'wrong_event') {
      return { status: 200, json: { success: true, result: 'wrong_event', code: ticketId } };
    }
    const s = await summary(event, todayKey);
    return {
      status: 200,
      json: {
        success: true,
        result: j.result,
        scope: j.scope || null,
        allowedText: j.allowedText || null,
        multiDay: multi,
        ticket: ticketCard(ticket, j, event),
        lastCheckInAt: ticket.lastCheckInAt || null,
        counts: s,
      },
    };
  }

  if (type === 'scan_checkin' || type === 'scan_undo') {
    if (j.result !== 'valid' && !(type === 'scan_undo' && (j.result === 'used' || j.admitted > 0))) {
      return { status: 200, json: { success: true, result: j.result, changed: false } };
    }
    const qty = j.qty;
    const count = Math.max(1, Math.min(qty, toInt(body.count, 1)));
    const update = { lastCheckInAt: Date.now() };

    if (type === 'scan_checkin') {
      const now = Math.min(qty, j.admitted + count);
      if (multi) {
        const byDay = { ...(ticket.admittedByDay || {}), [todayKey]: now };
        let dates = ticket.checkedInDates || [];
        if (now >= qty && !dates.includes(todayKey)) dates = [...dates, todayKey];
        update.admittedByDay = byDay;
        update.checkedInDates = dates;
        update.checkedIn = dates.length > 0;
      } else {
        update.admitted = now;
        update.checkedIn = now >= qty;
        update.status = now >= qty ? 'used' : 'valid';
      }
    } else {
      const now = Math.max(0, j.admitted - count);
      if (multi) {
        const byDay = { ...(ticket.admittedByDay || {}), [todayKey]: now };
        const dates = (ticket.checkedInDates || []).filter((k) => k !== todayKey);
        update.admittedByDay = byDay;
        update.checkedInDates = dates;
        update.checkedIn = dates.length > 0;
      } else {
        update.admitted = now;
        update.checkedIn = false;
        update.status = 'valid';
      }
    }
    await updateDoc(ref, update);
    const after = { ...ticket, ...update };
    const j2 = judge(after, event, todayKey);
    const s = await summary(event, todayKey);
    return {
      status: 200,
      json: { success: true, changed: true, result: j2.result, ticket: ticketCard(after, j2, event), counts: s },
    };
  }

  return { status: 400, json: { success: false, message: 'Unknown action' } };
}
