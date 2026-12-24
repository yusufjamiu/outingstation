// Changes made from the private manage page.
//
// The manage page has no login, only a secret key in the link. So the page
// no longer writes to the event itself. It sends the key and the change
// here, the server checks the key, and only these few settings can change.
// Called from api/notify.js (type "manage_event") so it doesn't use up a
// Vercel function slot.
import { db, doc, getDoc, getDocs, updateDoc, collection, query, where } from './fsCompat.js';

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

async function eventForKey(manageKey) {
  if (!manageKey || typeof manageKey !== 'string' || manageKey.length < 16) return null;
  const snap = await getDocs(query(collection(db, 'events'), where('manageKey', '==', manageKey)));
  if (snap.empty) return null;
  return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

export async function handleManageEvent(body) {
  const { manageKey, action, payload } = body || {};
  const event = await eventForKey(manageKey);
  if (!event) return { status: 403, json: { success: false, message: 'Invalid manage link' } };
  const ref = doc(db, 'events', event.id);
  const p = payload || {};

  if (action === 'sales_paused') {
    await updateDoc(ref, { salesPaused: p.paused === true });
    return { status: 200, json: { success: true } };
  }

  if (action === 'tier_paused') {
    // Only the paused flag of one tier changes. Prices and counts stay as stored.
    const tiers = Array.isArray(event.ticketTiers) ? event.ticketTiers : [];
    if (!tiers.some((t) => t.id === p.tierId)) {
      return { status: 400, json: { success: false, message: 'Unknown ticket type' } };
    }
    const updated = tiers.map((t) => (t.id === p.tierId ? { ...t, paused: p.paused === true } : t));
    await updateDoc(ref, { ticketTiers: updated });
    return { status: 200, json: { success: true } };
  }

  if (action === 'group_codes') {
    if (!Array.isArray(p.groupCodes) || p.groupCodes.length > 100) {
      return { status: 400, json: { success: false, message: 'Bad groups' } };
    }
    // Guests already used are kept from the database, never taken from the browser.
    const existing = new Map((event.groupCodes || []).map((g) => [g.id, g]));
    const clean = p.groupCodes.map((g) => ({
      id: str(g.id, 60),
      code: str(g.code, 30).toUpperCase(),
      groupName: str(g.groupName, 80),
      maxGuests: Math.max(0, Math.floor(num(g.maxGuests))),
      usedGuests: existing.has(g.id) ? num(existing.get(g.id).usedGuests) : 0,
    }));
    await updateDoc(ref, { groupCodes: clean });
    return { status: 200, json: { success: true, groupCodes: clean } };
  }

  if (action === 'vendor_stands') {
    const out = {};
    if (p.vendorStandsEnabled === true) out.vendorStandsEnabled = true;
    if (p.vendorStands !== undefined) {
      if (!Array.isArray(p.vendorStands) || p.vendorStands.length > 60) {
        return { status: 400, json: { success: false, message: 'Bad stands' } };
      }
      // Keep the fields the app already stores on each stand; trim the sizes.
      out.vendorStands = p.vendorStands.map((s) => {
        const copy = {};
        Object.keys(s || {}).slice(0, 30).forEach((k) => {
          const v = s[k];
          copy[k] = typeof v === 'string' ? v.slice(0, 500) : (typeof v === 'number' || typeof v === 'boolean' || v === null ? v : undefined);
          if (copy[k] === undefined) delete copy[k];
        });
        return copy;
      });
    }
    if (!Object.keys(out).length) return { status: 400, json: { success: false, message: 'Nothing to change' } };
    await updateDoc(ref, out);
    return { status: 200, json: { success: true } };
  }

  return { status: 400, json: { success: false, message: 'Unknown action' } };
}
