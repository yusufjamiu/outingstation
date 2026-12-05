// Called from api/register-free-event.js when the body has action: 'resend'
// (kept inside that endpoint so we don't use up another serverless function slot).
//
// Lets an event organizer re-send ticket emails — to everyone, to a few
// people, or to one person at a corrected address — straight from Manage
// Event.
//
// Body: { eventId, manageKey, ticketIds: string[] (max 5), overrideEmail?: string }
//
// Auth: the same secret manageKey that already protects the Manage Event
// page. The key must match the event's own manageKey, and every ticket
// must belong to that event.
//
// Why max 5 per call: each call opens one Gmail connection and sends
// sequentially with a short pause, so it stays well inside a serverless
// time limit. The Manage Event page sends the whole list in batches of 5
// and shows progress.
import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore, doc, getDoc, updateDoc, increment, serverTimestamp,
  collection, query, where, getDocs,
} from 'firebase/firestore';
import { createMailer, sendTicketEmail } from './ticket-email.js';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

const MAX_PER_CALL = 5;
const PAUSE_MS = 350; // gentle pacing so Gmail doesn't throttle a long run
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function resendHandler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { eventId, manageKey, ticketIds, overrideEmail } = req.body || {};

    if (!eventId || !manageKey || !Array.isArray(ticketIds) || ticketIds.length === 0) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    if (ticketIds.length > MAX_PER_CALL) {
      return res.status(400).json({ error: `Send at most ${MAX_PER_CALL} tickets per request` });
    }

    // ── Auth: manageKey must belong to this event ────────────────────
    const eventSnap = await getDoc(doc(db, 'events', eventId));
    if (!eventSnap.exists() || !eventSnap.data().manageKey || eventSnap.data().manageKey !== manageKey) {
      return res.status(403).json({ error: 'Not allowed' });
    }
    const event = { id: eventSnap.id, ...eventSnap.data() };

    // ── Optional corrected address (single ticket only) ──────────────
    let cleanOverride = null;
    if (overrideEmail) {
      if (ticketIds.length !== 1) {
        return res.status(400).json({ error: 'A corrected email can only be used for one ticket at a time' });
      }
      cleanOverride = String(overrideEmail).toLowerCase().trim();
      if (!EMAIL_RE.test(cleanOverride)) {
        return res.status(400).json({ error: 'Invalid email address' });
      }
      // keep the "one registration per email" rule intact
      const dupSnap = await getDocs(query(
        collection(db, 'tickets'),
        where('eventId', '==', eventId),
        where('buyerEmail', '==', cleanOverride),
      ));
      if (dupSnap.docs.some((d) => d.id !== ticketIds[0])) {
        return res.status(400).json({ error: 'That email already has a registration for this event' });
      }
    }

    const transporter = createMailer();
    const results = [];

    for (let i = 0; i < ticketIds.length; i++) {
      const ticketId = ticketIds[i];
      const ticketRef = doc(db, 'tickets', ticketId);
      try {
        const snap = await getDoc(ticketRef);
        if (!snap.exists() || snap.data().eventId !== eventId) {
          results.push({ ticketId, status: 'failed', error: 'Ticket not found for this event' });
          continue;
        }
        const ticket = snap.data();
        const target = cleanOverride || ticket.buyerEmail;
        if (!target) {
          results.push({ ticketId, name: ticket.buyerName, status: 'skipped', error: 'No email on this registration' });
          continue;
        }

        await sendTicketEmail(transporter, ticket, event, { to: target, resent: true });

        const patch = {
          emailStatus: 'sent',
          emailError: null,
          emailLastSentAt: serverTimestamp(),
          emailSendCount: increment(1),
        };
        if (cleanOverride) patch.buyerEmail = cleanOverride;
        await updateDoc(ticketRef, patch);

        results.push({ ticketId, name: ticket.buyerName, email: target, status: 'sent' });
      } catch (err) {
        console.error(`❌ Resend failed for ${ticketId}:`, err);
        const message = String(err?.message || err).slice(0, 200);
        try { await updateDoc(ticketRef, { emailStatus: 'failed', emailError: message }); } catch (_) { /* best effort */ }
        results.push({ ticketId, status: 'failed', error: message });
      }
      if (i < ticketIds.length - 1) await sleep(PAUSE_MS);
    }

    return res.status(200).json({ success: true, results });
  } catch (error) {
    console.error('❌ resend-tickets error:', error);
    return res.status(500).json({ error: 'Resend failed', message: error.message });
  }
}
