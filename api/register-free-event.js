import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore, doc, getDoc, setDoc, updateDoc,
  increment, serverTimestamp, collection, query, where, getDocs,
  runTransaction
} from 'firebase/firestore';
import { createMailer, sendTicketEmail } from './_lib/ticket-email.js';
import { resendHandler } from './_lib/resend-tickets.js';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

function generateTicketId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const random = Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `OS-${new Date().getFullYear()}-${random}`;
}

function formatEventDate(event) {
  const startRaw = event.date || event.startDate;
  if (!startRaw) return 'TBD';

  const startDate = startRaw.toDate ? startRaw.toDate() : new Date(startRaw);
  const fullOpts = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };

  // ✅ Multi-day events (event.endDate set and different from the start
  // day) render as a range, e.g. "Saturday, January 2 – Sunday, January
  // 3, 2027". Both ends always carry their weekday name — only the
  // YEAR is dropped from the start side when both days share a year,
  // to avoid "...2027 – ...2027" repeating itself.
  const endRaw = event.endDate;
  if (!endRaw) {
    return startDate.toLocaleDateString('en-US', fullOpts);
  }

  const endDate = endRaw.toDate ? endRaw.toDate() : new Date(endRaw);
  const sameDay =
    startDate.getFullYear() === endDate.getFullYear() &&
    startDate.getMonth() === endDate.getMonth() &&
    startDate.getDate() === endDate.getDate();

  if (sameDay) {
    return startDate.toLocaleDateString('en-US', fullOpts);
  }

  const sameYear = startDate.getFullYear() === endDate.getFullYear();
  const startLabel = startDate.toLocaleDateString(
    'en-US',
    sameYear ? { weekday: 'long', month: 'long', day: 'numeric' } : fullOpts
  );
  const endLabel = endDate.toLocaleDateString('en-US', fullOpts);

  return `${startLabel} – ${endLabel}`;
}

function formatEventTime(event) {
  if (event.time) return event.time;
  if (event.dailyStartTime) return `${event.dailyStartTime} - ${event.dailyEndTime || ''}`;
  return 'TBD';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Organizer "resend ticket" requests share this endpoint (one less function)
  if (req.body?.action === 'resend') return resendHandler(req, res);

  try {
    const {
      eventId, buyerName, buyerEmail, buyerPhone,
      groupSize = 1, guests = [], customAnswers = {}, userId = null,
      // ✅ NEW — the group code this registration came through, if this
      // is a code-gated private event. When present, buyerEmail/
      // buyerPhone become optional (name-only is the default for group
      // invites per spec) and capacity is checked against this specific
      // group's own remaining allowance instead of the event's overall
      // ticketsAvailable.
      groupCode = null,
    } = req.body;

    if (!eventId || !buyerName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    // ✅ NEW — email/phone are only mandatory for the normal (non-group)
    // registration flow. Group invites default to name-only.
    if (!groupCode && (!buyerEmail || !buyerPhone)) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    if (buyerEmail && !/\S+@\S+\.\S+/.test(buyerEmail)) {
      return res.status(400).json({ error: 'Invalid email address' });
    }

    const eventRef = doc(db, 'events', eventId);
    const eventSnap = await getDoc(eventRef);
    if (!eventSnap.exists()) {
      return res.status(404).json({ error: 'Event not found' });
    }
    const eventData = eventSnap.data();

    if (eventData.ticketingOption !== 'free_registration') {
      return res.status(400).json({ error: 'This event does not use free registration' });
    }

    // ✅ NEW — group-code branch. Validates + reserves capacity for this
    // SPECIFIC group atomically via a transaction, so two people
    // registering with the same code at the same moment can never both
    // slip past the check and overshoot that group's limit — a plain
    // read-then-write (like the normal flow below uses) can't guarantee
    // that under concurrent requests.
    let matchedGroup = null;
    let safeGroupSize;

    if (groupCode) {
      const normalizedCode = groupCode.toUpperCase().trim();
      try {
        matchedGroup = await runTransaction(db, async (transaction) => {
          const freshEventSnap = await transaction.get(eventRef);
          if (!freshEventSnap.exists()) throw new Error('Event not found');
          const freshEventData = freshEventSnap.data();

          const groups = freshEventData.groupCodes || [];
          const groupIndex = groups.findIndex(g => (g.code || '').toUpperCase() === normalizedCode);
          if (groupIndex === -1) throw new Error('Invalid group code');

          const group = groups[groupIndex];
          const remaining = (group.maxGuests || 0) - (group.usedGuests || 0);
          const requestedSize = Math.max(1, parseInt(groupSize) || 1);
          if (requestedSize > remaining) {
            throw new Error(remaining <= 0
              ? `"${group.groupName}"'s guest limit has already been reached`
              : `Only ${remaining} spot(s) left for "${group.groupName}"`);
          }

          const updatedGroups = groups.map((g, i) =>
            i === groupIndex ? { ...g, usedGuests: (g.usedGuests || 0) + requestedSize } : g
          );
          transaction.update(eventRef, {
            groupCodes: updatedGroups,
            ticketsSold: increment(requestedSize),
          });

          safeGroupSize = requestedSize;
          return group; // pre-update snapshot is fine — only groupName/code are used below
        });
      } catch (txErr) {
        return res.status(400).json({ error: txErr.message || 'Could not validate group code' });
      }
    } else {
      // ✅ Enforce organizer's group size cap (hard platform ceiling of 6)
      // — unchanged normal-flow logic.
      const maxGroupSize = Math.min(eventData.maxGroupSize || 1, 6);
      safeGroupSize = Math.max(1, Math.min(parseInt(groupSize) || 1, maxGroupSize));

      // ✅ Capacity check — event-wide, unchanged.
      const currentSold = eventData.ticketsSold || 0;
      const capacity = eventData.ticketsAvailable || null;
      if (capacity != null && currentSold + safeGroupSize > capacity) {
        return res.status(400).json({ error: 'Not enough spots remaining for this group size' });
      }
    }

    // ✅ Dedupe — one registration per email per event. Only runs when an
    // email was actually provided (group invites default to name-only).
    const normalizedEmail = buyerEmail ? buyerEmail.toLowerCase().trim() : null;
    if (normalizedEmail) {
      const existingQuery = query(
        collection(db, 'tickets'),
        where('eventId', '==', eventId),
        where('buyerEmail', '==', normalizedEmail)
      );
      const existingSnap = await getDocs(existingQuery);
      if (!existingSnap.empty) {
        return res.status(400).json({ error: 'You have already registered for this event' });
      }
    }

    // ✅ Validate required custom questions
    const questions = eventData.customQuestions || [];
    for (const q of questions) {
      if (q.required && !customAnswers[q.id]) {
        return res.status(400).json({ error: `Missing required answer: ${q.label}` });
      }
    }

    // ✅ Validate guest names present for the chosen group size
    const cleanGuests = (guests || []).slice(0, safeGroupSize - 1).map(g => ({
      name: (g.name || '').trim(),
      email: (g.email || '').trim() || null,
      phone: (g.phone || '').trim() || null,
    }));
    if (cleanGuests.length < safeGroupSize - 1 || cleanGuests.some(g => !g.name)) {
      return res.status(400).json({ error: 'All guest names are required for the selected group size' });
    }

    const ticketId = generateTicketId();

    const ticketData = {
      ticketId,
      eventId,
      eventTitle: eventData.title,
      buyerName: buyerName.trim(),
      buyerEmail: normalizedEmail,
      buyerPhone: buyerPhone ? buyerPhone.trim() : null,
      quantity: safeGroupSize,
      groupSize: safeGroupSize,
      guests: cleanGuests,
      customAnswers,
      ticketPrice: 0,
      serviceFee: 0,
      paystackFee: 0,
      subtotal: 0,
      creditsApplied: 0,
      totalPaid: 0,
      paymentReference: null,
      eventDate: formatEventDate(eventData),
      eventTime: formatEventTime(eventData),
      status: 'valid',
      checkedIn: false,
      userId: userId || null,
      purchasedAt: serverTimestamp(),
      tierId: null,
      tierName: null,
      isFreeRegistration: true,
      // ✅ NEW — tags the ticket with which group unlocked it, so it
      // shows up on the ticket itself ("Invited by: Sarah's Family")
      // and in Manage Event's ticket list, exactly as requested.
      invitedBy: matchedGroup ? matchedGroup.groupName : null,
      groupCode: matchedGroup ? (groupCode || '').toUpperCase().trim() : null,
      // ✅ NEW — no ticket field currently records whether the underlying
      // event was private at all. invitedBy only exists for group-code
      // tickets, and isInvited (on invite-guest.js's tickets) only exists
      // for invite-only ones — an UNLISTED private event's ticket looked
      // completely identical to a regular public one, with nothing to
      // group/filter/badge it by. Stamping this directly at creation time
      // means "My Tickets" can cleanly split Public vs Private without
      // needing to separately fetch and check each ticket's event doc.
      isPrivateEvent: eventData.visibility === 'private',
    };

    // NOTE: no payment happened here, so unlike the Paystack webhook this
    // write is not verifying a charge — it's the registration itself.
    await setDoc(doc(db, 'tickets', ticketId), ticketData);

    // ✅ NEW — group-code registrations already had ticketsSold
    // incremented atomically inside the transaction above (alongside the
    // group's own usedGuests update) — incrementing it again here would
    // double-count. Only the normal (non-group) flow needs this separate
    // update.
    if (!matchedGroup) {
      await updateDoc(eventRef, {
        ticketsSold: increment(safeGroupSize)
      });
    }

    // ✅ NEW — group invites default to name-only, so there may be no
    // email to send a confirmation to at all. That's fine — the
    // RegistrationConfirmedModal on the page already shows the QR code
    // immediately after submit, so a guest with no email still walks
    // away with something to scan at the gate.
    if (buyerEmail) {
      try {
        // Shared template + inline QR (api/_lib/ticket-email.js) — the same
        // module the organizer's "Resend ticket" buttons use.
        await sendTicketEmail(createMailer(), ticketData, eventData);
        console.log(`📧 Free registration email sent to: ${buyerEmail}`);
        // ✅ NEW — remember the outcome on the ticket, so Manage Event can
        // flag registrations whose email failed to send.
        await updateDoc(doc(db, 'tickets', ticketId), {
          emailStatus: 'sent',
          emailLastSentAt: serverTimestamp(),
          emailSendCount: 1,
        });
      } catch (emailErr) {
        // Don't fail the whole registration if the email fails to send —
        // the registration itself already succeeded and was saved above.
        console.error('❌ Failed to send registration email:', emailErr);
        try {
          await updateDoc(doc(db, 'tickets', ticketId), {
            emailStatus: 'failed',
            emailError: String(emailErr?.message || emailErr).slice(0, 200),
          });
        } catch (_) { /* best effort */ }
      }
    }

    console.log(`✅ Free registration saved: ${ticketId} (${safeGroupSize} people) for event ${eventId}`);

    return res.status(200).json({
      success: true,
      ticketId,
      groupSize: safeGroupSize,
    });

  } catch (error) {
    console.error('❌ Free registration error:', error);
    console.error('❌ Stack:', error.stack);
    return res.status(500).json({
      error: 'Registration failed',
      message: error.message
    });
  }
}