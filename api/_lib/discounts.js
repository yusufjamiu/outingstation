// Discount codes — all the logic lives on the server so nobody can make
// up their own code. Called from api/notify.js (type starts with "discount_")
// so it doesn't use up one of Vercel's 12 function slots.
//
// Codes live in the "discount_codes" collection, doc id = <eventId>_<CODE>.
// Only the server can read or write that collection (see firestore.rules).
import { db, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where } from './fsCompat.js';

const clean = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
const docId = (eventId, code) => `${eventId}_${code}`;

async function eventForManageKey(manageKey) {
  if (!manageKey || typeof manageKey !== 'string') return null;
  const snap = await getDocs(query(collection(db, 'events'), where('manageKey', '==', manageKey)));
  if (snap.empty) return null;
  return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

// The real ticket price comes from the event itself, never from the browser.
export function serverTicketPrice(event, tierId) {
  const tiers = event.ticketTiers || [];
  if (event.hasTicketTiers && tiers.length > 0) {
    const t = tiers.find((x) => x.id === tierId);
    return t ? Number(t.price) || 0 : null;
  }
  return Number(event.ticketPrice) || 0;
}

// Returns { ok, perTicket, message } for one code row + a ticket price.
export function evaluateCode(row, price) {
  if (!row || row.active === false) return { ok: false, message: 'This code is not valid.' };
  if (row.expiresAt && Date.now() > row.expiresAt) return { ok: false, message: 'This code has expired.' };
  if (row.maxUses && (row.used || 0) >= row.maxUses) return { ok: false, message: 'This code has been used up.' };
  if (!price || price <= 0) return { ok: false, message: 'Codes do not apply to free tickets.' };
  let perTicket = row.kind === 'percent'
    ? Math.floor((price * Math.min(100, row.value)) / 100)
    : Math.min(price, Math.floor(row.value));
  if (perTicket <= 0) return { ok: false, message: 'This code gives no discount on this ticket.' };
  return { ok: true, perTicket };
}

export async function loadCode(eventId, rawCode) {
  const code = clean(rawCode);
  if (!code) return null;
  const snap = await getDoc(doc(db, 'discount_codes', docId(eventId, code)));
  return snap.exists() ? { code, ...snap.data() } : null;
}

export async function handleDiscount(body) {
  const { type } = body;

  if (type === 'discount_check') {
    const { eventId, tierId } = body;
    if (!eventId) return { status: 400, json: { valid: false, message: 'Missing event.' } };
    const evSnap = await getDoc(doc(db, 'events', eventId));
    if (!evSnap.exists()) return { status: 404, json: { valid: false, message: 'Event not found.' } };
    const ev = evSnap.data();
    const price = serverTicketPrice(ev, tierId || null);
    const row = await loadCode(eventId, body.code);
    if (!row) return { status: 200, json: { valid: false, message: 'This code is not valid.' } };
    const r = evaluateCode(row, price);
    if (!r.ok) return { status: 200, json: { valid: false, message: r.message } };
    return { status: 200, json: { valid: true, code: row.code, perTicket: r.perTicket, kind: row.kind, value: row.value } };
  }

  // everything below needs the organizer's manage link
  const ev = await eventForManageKey(body.manageKey);
  if (!ev) return { status: 403, json: { success: false, message: 'Invalid manage link.' } };

  if (type === 'discount_list') {
    const snap = await getDocs(query(collection(db, 'discount_codes'), where('eventId', '==', ev.id)));
    const codes = snap.docs.map((d) => d.data()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return { status: 200, json: { success: true, codes } };
  }

  if (type === 'discount_save') {
    const code = clean(body.code);
    const kind = body.kind === 'fixed' ? 'fixed' : 'percent';
    const value = Math.floor(Number(body.value));
    const maxUses = body.maxUses ? Math.floor(Number(body.maxUses)) : 0;
    const expiresAt = body.expiresAt ? Number(body.expiresAt) : 0;
    if (code.length < 3) return { status: 200, json: { success: false, message: 'Code must be at least 3 letters or numbers.' } };
    if (!(value > 0)) return { status: 200, json: { success: false, message: 'Enter a discount amount.' } };
    if (kind === 'percent' && value > 100) return { status: 200, json: { success: false, message: 'Percent cannot be more than 100.' } };
    const existing = await getDoc(doc(db, 'discount_codes', docId(ev.id, code)));
    if (existing.exists()) return { status: 200, json: { success: false, message: 'That code already exists for this event.' } };
    await setDoc(doc(db, 'discount_codes', docId(ev.id, code)), {
      eventId: ev.id, code, kind, value, maxUses, expiresAt, used: 0, active: true, createdAt: Date.now(),
    });
    return { status: 200, json: { success: true } };
  }

  if (type === 'discount_toggle') {
    const code = clean(body.code);
    const ref = doc(db, 'discount_codes', docId(ev.id, code));
    const snap = await getDoc(ref);
    if (!snap.exists()) return { status: 200, json: { success: false, message: 'Code not found.' } };
    await updateDoc(ref, { active: !!body.active });
    return { status: 200, json: { success: true } };
  }

  return { status: 400, json: { success: false, message: 'Unknown action.' } };
}