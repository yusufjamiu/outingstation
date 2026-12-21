import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  Calendar, Clock, MapPin, Mail, Phone, Users, Copy, Check, Ticket, UserPlus
} from 'lucide-react';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

function parseEventDate(dateStr) {
  if (!dateStr) return null;
  try {
    const months = {
      'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3,
      'May': 4, 'Jun': 5, 'Jul': 6, 'Aug': 7,
      'Sep': 8, 'Oct': 9, 'Nov': 10, 'Dec': 11,
      'January': 0, 'February': 1, 'March': 2, 'April': 3,
      'June': 5, 'July': 6, 'August': 7, 'September': 8,
      'October': 9, 'November': 10, 'December': 11,
    };
    const cleaned = dateStr.replace(/,/g, '').trim();
    const parts = cleaned.split(' ').filter(p => p);
    let month = null, day = null, year = null;
    for (const part of parts) {
      if (months[part] !== undefined) {
        month = months[part];
      } else if (!isNaN(parseInt(part))) {
        const num = parseInt(part);
        if (num > 1000) year = num;
        else day = num;
      }
    }
    if (month !== null && day !== null && year !== null) {
      return new Date(year, month, day);
    }
    return null;
  } catch (e) {
    return null;
  }
}

function isEventOver(eventDateStr) {
  const eventDate = parseEventDate(eventDateStr);
  if (!eventDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return eventDate < today;
}

// ✅ NEW — multi-day check-in support, mirrors the same helpers in
// ManageEvent.jsx exactly (same day-boundary rules), so a ticket
// checked in on day 1 doesn't permanently scan as "Already Used" on
// day 2.
function getTodayKey() {
  return new Date().toLocaleDateString('en-CA');
}

function toJsDate(raw) {
  if (!raw) return null;
  return raw.toDate ? raw.toDate() : new Date(raw);
}

function isMultiDayEvent(ev) {
  if (!ev) return false;
  const start = toJsDate(ev.date || ev.startDate);
  const end = toJsDate(ev.endDate);
  if (!start || !end) return false;
  return (
    start.getFullYear() !== end.getFullYear() ||
    start.getMonth() !== end.getMonth() ||
    start.getDate() !== end.getDate()
  );
}

export default function VerifyTicket() {
  const { ticketId } = useParams();
  const [ticket, setTicket] = useState(null);
  // ✅ NEW — the underlying event doc, fetched alongside the ticket
  // whenever it's a regular event ticket (not an experience booking).
  // Needed to know whether the event spans multiple days and to get
  // the real end date, instead of re-parsing the display date string.
  const [eventData, setEventData] = useState(null);
  // NEW — true when the loaded doc came from `experienceBookings`
  // instead of `tickets`. Drives every field-name and wording swap
  // below (bookingId vs ticketId, sessionDate vs eventDate, guestCount
  // vs quantity, amountPaid vs totalPaid, etc.) since the two
  // collections don't share a schema.
  const [isBooking, setIsBooking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    loadTicket();
  }, [ticketId]);

  const loadTicket = async () => {
    try {
      setLoading(true);
      const ticketDoc = await getDoc(doc(db, 'tickets', ticketId));
      if (ticketDoc.exists()) {
        const ticketData = { id: ticketDoc.id, ...ticketDoc.data() };
        setTicket(ticketData);
        setIsBooking(false);

        // ✅ NEW — fetch the real event doc so multi-day check-in/expiry
        // can be computed from actual date fields, not the formatted
        // display string.
        if (ticketData.eventId) {
          try {
            const eventSnap = await getDoc(doc(db, 'events', ticketData.eventId));
            if (eventSnap.exists()) setEventData(eventSnap.data());
          } catch (evErr) {
            console.error('Error loading event for ticket:', evErr);
          }
        }
      } else {
        // NEW — fall back to experienceBookings. QR codes and
        // confirmation emails for Experience session bookings
        // (SessionBookingSection.jsx, paystack-webhook.js's
        // generateExperienceBookingEmail) point at this exact same
        // /verify-ticket/:id URL, but the ID is a bookingId that only
        // exists in this separate collection. Without this fallback
        // every experience booking scan 404'd here — same shape of gap
        // as shortlets/experiences 404ing on EventDetails.jsx before
        // those fallbacks were added.
        const bookingDoc = await getDoc(doc(db, 'experienceBookings', ticketId));
        if (bookingDoc.exists()) {
          setTicket({ id: bookingDoc.id, ...bookingDoc.data() });
          setIsBooking(true);
        } else {
          setNotFound(true);
        }
      }
    } catch (err) {
      console.error('Error loading ticket:', err);
      setNotFound(true);
    }
    setLoading(false);
  };

  const handleCopy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (e) {
      // clipboard can be blocked (older browsers, insecure context) — the
      // ID is still on screen to read out, so fail quietly
    }
  };

  if (loading) {
    return (
      <PageShell>
        <div className="vt-card animate-pulse" aria-busy="true" aria-live="polite">
          <div className="h-64 bg-slate-200" />
          <div className="p-6 space-y-4">
            <div className="h-5 w-2/3 rounded bg-slate-200" />
            <div className="h-4 w-1/2 rounded bg-slate-100" />
            <div className="h-4 w-3/5 rounded bg-slate-100" />
          </div>
        </div>
        <p className="mt-6 text-center text-sm" style={{ color: 'var(--vt-muted)' }}>
          Checking this ticket…
        </p>
      </PageShell>
    );
  }

  if (notFound) {
    return (
      <PageShell>
        <div className="vt-card">
          <StatusPanel
            status="invalid"
            label="Ticket not found"
            description="This ticket ID doesn't exist, or the code was copied incorrectly."
            badge="Invalid"
          />
          <div className="vt-body">
            <p className="vt-label">ID that was scanned</p>
            <p className="vt-display vt-id" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{ticketId}</p>
            <Link to="/" className="vt-btn">Go to OutingStation</Link>
          </div>
        </div>
      </PageShell>
    );
  }

  // NEW — date field, "over" check, valid/used flags all branch on
  // isBooking since experienceBookings has no `status` field the way
  // tickets does — it uses paidStatus + checkedIn instead.
  const relevantDate = isBooking ? ticket.sessionDate : ticket.eventDate;

  // ✅ NEW — multi-day support. Only applies to real event tickets
  // (never bookings, which are single-session).
  const multiDayEvent = !isBooking && isMultiDayEvent(eventData);
  const todayKey = getTodayKey();
  const checkedInToday = (ticket.checkedInDates || []).includes(todayKey);

  // ✅ NEW — day-based tickets. validDays is empty/missing for tickets that
  // work on every day. Otherwise the ticket only works on the listed days.
  const validDays = !isBooking && Array.isArray(ticket.validDays) ? ticket.validDays : [];
  const hasDayLimit = multiDayEvent && validDays.length > 0;
  const wrongDay = hasDayLimit && !validDays.includes(todayKey);
  const allDaysPassed = hasDayLimit && validDays.every(k => k < todayKey);
  const dayLabel = (k) => new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const validDaysText = validDays.map(dayLabel).join(', ');

  // ✅ CHANGED — "is this fully over" now reads the real end date from
  // the fetched event doc when available (accurate for a multi-day
  // event, which previously could show "Event Has Ended" the instant
  // day 1 passed, because the old string-parsing fallback below grabs
  // whichever date LOOKS last in the display text — not reliably the
  // actual end date). Falls back to the old parse only when there's no
  // event doc to read (bookings, or the event failed to load).
  const realEndDate = !isBooking && eventData
    ? (toJsDate(eventData.endDate) || toJsDate(eventData.date || eventData.startDate))
    : null;
  const eventOver = allDaysPassed ? true : realEndDate
    ? (() => {
        const d = new Date(realEndDate);
        d.setHours(0, 0, 0, 0);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return d < today;
      })()
    : isEventOver(relevantDate);

  // ✅ CHANGED — for a multi-day event, valid/used is decided by
  // whether TODAY's date is already in checkedInDates, not by the
  // permanent `status` flag ManageEvent.jsx used to set once and never
  // reset. Single-day events and bookings are completely unchanged.
  const isValid = isBooking
    ? (ticket.paidStatus === 'paid' && !ticket.checkedIn)
    : multiDayEvent
      ? !checkedInToday
      : ticket.status === 'valid';
  const isUsed = isBooking
    ? ticket.checkedIn === true
    : multiDayEvent
      ? checkedInToday
      : ticket.status === 'used';

  const getStatus = () => {
    if (eventOver) return 'expired';
    if (wrongDay) return 'wrongday';
    if (isValid) return 'valid';
    if (isUsed) return 'used';
    return 'invalid';
  };

  const status = getStatus();

  const statusConfig = {
    valid: {
      label: isBooking ? 'Valid booking' : 'Valid ticket',
      description: isBooking
        ? 'This booking is confirmed for the session.'
        : 'This ticket is authentic and valid for entry.',
      badge: 'Valid',
    },
    used: {
      label: isBooking
        ? 'Already checked in'
        : (multiDayEvent ? 'Already checked in today' : 'Already used'),
      description: isBooking
        ? 'This guest has already been checked in for this session.'
        : multiDayEvent
          ? 'This ticket was checked in earlier today. It becomes valid again on the next day of the event.'
          : 'This ticket has already been scanned for entry.',
      badge: multiDayEvent ? 'Used today' : 'Used',
    },
    wrongday: {
      label: 'Wrong day',
      description: `This ticket is only valid on: ${validDaysText}. Do not let this guest in today.`,
      badge: 'Not today',
    },
    expired: {
      label: isBooking ? 'Session has passed' : 'Event has ended',
      description: isBooking
        ? `This session took place on ${relevantDate}. Check-in is no longer available.`
        : `This event took place on ${relevantDate}. The ticket is no longer valid for entry.`,
      badge: 'Expired',
    },
    invalid: {
      label: isBooking ? 'Booking not valid' : 'Ticket not valid',
      description: isBooking ? 'This booking is not valid.' : 'This ticket is not valid.',
      badge: 'Invalid',
    },
  };

  const config = statusConfig[status];

  // Tier — null for old tickets, no UI impact whatsoever. Naturally
  // absent (undefined) on experienceBookings docs, so this whole block
  // stays inert for a booking without needing an explicit isBooking guard.
  const tierName = ticket.tierName;
  const hasTier = tierName && tierName.trim().length > 0;
  // free-registration flag, mirrors the treatment in
  // my_tickets_screen.dart / the ticket emails: no payment breakdown to
  // show, "people" instead of "tickets", guest names if any. Also
  // naturally absent on a booking doc.
  const isFreeRegistration = ticket.isFreeRegistration === true;
  // "Invited by" applies to BOTH free and paid group-code
  // tickets (register-free-event.js and paystack-webhook.js both set
  // this field the same way), so it's checked independently of
  // isFreeRegistration. Absent on bookings — experiences don't have
  // group-code private access.
  const invitedBy = ticket.invitedBy;
  const hasInvitedBy = invitedBy && invitedBy.trim().length > 0;
  const guests = ticket.guests || [];

  const headerTitle = isBooking ? ticket.experienceTitle : ticket.eventTitle;
  const headerImage = isBooking ? null : ticket.eventImageUrl;
  const timeText = isBooking ? ticket.sessionTime : ticket.eventTime;
  const locationText = isBooking ? ticket.experienceLocation : ticket.eventLocation;
  const idValue = isBooking ? ticket.bookingId : ticket.ticketId;

  // The headcount is the one number gate staff must read at a glance
  const headcount = isBooking ? ticket.guestCount : (ticket.groupSize || ticket.quantity || 1);
  const headcountLabel = isBooking
    ? (headcount > 1 ? 'guests' : 'guest')
    : isFreeRegistration
      ? (headcount > 1 ? 'people' : 'person')
      : (headcount > 1 ? 'tickets' : 'ticket');

  return (
    <PageShell>
      <article className="vt-card" aria-label={`${config.label}: ${headerTitle || 'event'}`}>

        <StatusPanel
          status={status}
          label={config.label}
          description={config.description}
          badge={config.badge}
        >
          {hasDayLimit && (
            <span className="vt-pill">Valid: {validDaysText}</span>
          )}
          {hasTier && (
            <span className="vt-pill">
              <Ticket size={13} aria-hidden="true" />
              {tierName}
            </span>
          )}
          {isBooking && (
            <span className="vt-pill">Experience booking</span>
          )}
        </StatusPanel>

        {/* Event */}
        <section className="vt-body">
          <div className="flex items-center gap-4">
            {headerImage && (
              <img
                src={headerImage}
                alt=""
                className="vt-thumb"
                loading="lazy"
              />
            )}
            <h2 className="vt-display vt-title">{headerTitle}</h2>
          </div>

          <ul className="vt-facts">
            {relevantDate && (
              <li><span className="vt-icon"><Calendar size={16} aria-hidden="true" /></span><span>{relevantDate}</span></li>
            )}
            {timeText && (
              <li><span className="vt-icon"><Clock size={16} aria-hidden="true" /></span><span>{timeText}</span></li>
            )}
            {locationText && (
              <li><span className="vt-icon"><MapPin size={16} aria-hidden="true" /></span><span>{locationText}</span></li>
            )}
          </ul>

          {multiDayEvent && (
            <DayTrack eventData={eventData} ticket={ticket} todayKey={todayKey} />
          )}
        </section>

        {/* Perforation */}
        <div className="vt-perf" aria-hidden="true">
          <span className="vt-notch vt-notch-l" />
          <span className="vt-notch vt-notch-r" />
        </div>

        {/* Holder */}
        <section className="vt-body vt-body-lower">
          <p className="vt-label">{isBooking ? 'Guest' : 'Ticket holder'}</p>
          <div className="flex items-center justify-between gap-4">
            <h3 className="vt-display vt-name">{ticket.buyerName}</h3>
            <div className="vt-count" aria-label={`${headcount} ${headcountLabel}`}>
              <span className="vt-display vt-count-num">{headcount}</span>
              <span className="vt-count-label">{headcountLabel}</span>
            </div>
          </div>

          {hasInvitedBy && (
            <p className="vt-invited">
              <UserPlus size={14} aria-hidden="true" />
              Invited by <strong>{invitedBy}</strong>
            </p>
          )}

          {(ticket.buyerEmail || ticket.buyerPhone) && (
            <ul className="vt-contact">
              {ticket.buyerEmail && (
                <li><Mail size={14} aria-hidden="true" /><span style={{ overflowWrap: 'anywhere' }}>{ticket.buyerEmail}</span></li>
              )}
              {ticket.buyerPhone && (
                <li><Phone size={14} aria-hidden="true" /><span>{ticket.buyerPhone}</span></li>
              )}
            </ul>
          )}

          {/* guest names for free-registration group registrations, so the
              person checking people in at the gate can see who's covered
              by this one ticket. */}
          {isFreeRegistration && guests.length > 0 && (
            <div className="vt-guests">
              <p className="vt-label flex items-center gap-1.5">
                <Users size={13} aria-hidden="true" /> Also covered
              </p>
              <ul className="flex flex-wrap gap-2">
                {guests.map((g, i) => g.name ? (
                  <li key={i} className="vt-chip">{g.name}</li>
                ) : null)}
              </ul>
            </div>
          )}
        </section>

        {/* ID + cost */}
        <footer className="vt-foot">
          <div className="min-w-0">
            <p className="vt-label">{isBooking ? 'Booking ID' : 'Ticket ID'}</p>
            <p className="vt-display vt-id">{idValue}</p>
          </div>
          <button
            type="button"
            className="vt-copy"
            onClick={() => handleCopy(idValue)}
            aria-label="Copy ID"
          >
            {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </footer>

        <div className="vt-cost">
          {isFreeRegistration ? (
            <>
              <span className="vt-label" style={{ margin: 0 }}>Cost</span>
              <span className="vt-free">Free</span>
            </>
          ) : (
            <>
              <span className="vt-label" style={{ margin: 0 }}>Amount paid</span>
              <span className="vt-display vt-amount">
                ₦{(isBooking ? ticket.amountPaid : ticket.totalPaid)?.toLocaleString()}
                {ticket.creditsApplied > 0 && (
                  <small> + ₦{ticket.creditsApplied?.toLocaleString()} credits</small>
                )}
              </span>
            </>
          )}
        </div>

        {/* FIXED — free-registration tickets have no payment reference at
            all (paymentReference is null, no charge ever happened), so
            this row stays hidden for them. Bookings always have one. */}
        {!isFreeRegistration && (ticket.paymentReference || ticket.paymentRef) && (
          <p className="vt-ref">
            Payment reference: <span>{ticket.paymentReference || ticket.paymentRef}</span>
          </p>
        )}
      </article>

      <p className="mt-6 text-center text-xs" style={{ color: 'var(--vt-muted)' }}>
        Verified by <span style={{ color: '#0E7490', fontWeight: 600 }}>OutingStation</span>
      </p>
    </PageShell>
  );
}

/* ───────────────────────── presentation ───────────────────────── */

// Colors belong to the status, not to the brand: the whole top of the
// pass turns green / amber / slate / rose so a glance across a dark
// entrance is enough to know the answer.
const STATUS_THEME = {
  valid:   { from: '#14B88A', to: '#047857' },
  used:    { from: '#F5A524', to: '#C2410C' },
  expired: { from: '#6B7C8F', to: '#1F2D3D' },
  wrongday: { from: '#F5A524', to: '#B91C1C' },
  invalid: { from: '#FB6F84', to: '#9F1239' },
};

const GLYPHS = {
  valid:   'M30 50 L43 63 L67 36',
  used:    'M48 28 V55 M48 67 V68',
  expired: 'M48 28 V49 L62 58',
  wrongday: 'M48 28 V55 M48 67 V68',
  invalid: 'M34 34 L62 62 M62 34 L34 62',
};

function PageShell({ children }) {
  return (
    <div className="vt-root min-h-screen">
      <style>{VT_CSS}</style>
      <Navbar />
      <main className="mx-auto w-full max-w-md px-4 pt-8 pb-20">
        {children}
      </main>
      <Footer />
    </div>
  );
}

function StatusPanel({ status, label, description, badge, children }) {
  const theme = STATUS_THEME[status];
  return (
    <header
      className="vt-panel"
      role="status"
      aria-live="polite"
      style={{ '--from': theme.from, '--to': theme.to }}
    >
      {/* signal rings — the ripple a scanner sends out */}
      <span className="vt-signal vt-signal-1" aria-hidden="true" />
      <span className="vt-signal vt-signal-2" aria-hidden="true" />
      <span className="vt-signal vt-signal-3" aria-hidden="true" />

      <span className="vt-badge">{badge}</span>

      <svg className="vt-mark" viewBox="0 0 96 96" width="96" height="96" aria-hidden="true">
        <circle className="vt-ring" cx="48" cy="48" r="44" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
        <path className="vt-glyph" d={GLYPHS[status]} fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>

      <h1 className="vt-display vt-status">{label}</h1>
      <p className="vt-desc">{description}</p>
      {children && <div className="vt-panel-extra">{children}</div>}
    </header>
  );
}

// One chip per day of a multi-day event. Checked-in days carry a tick,
// today gets an outline, so door staff can see the whole run at a glance.
function DayTrack({ eventData, ticket, todayKey }) {
  const start = toJsDate(eventData.date || eventData.startDate);
  const end = toJsDate(eventData.endDate);
  if (!start || !end) return null;

  const days = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  while (cur <= last && days.length < 15) {
    days.push(new Date(cur));
    cur.setDate(cur.getDate() + 1);
  }
  if (days.length < 2 || days.length > 10) return null;

  const checkedDates = ticket.checkedInDates || [];
  const keyOf = (d) => d.toLocaleDateString('en-CA');
  const checkedCount = days.filter(d => checkedDates.includes(keyOf(d))).length;
  const todayIndex = days.findIndex(d => keyOf(d) === todayKey);

  const summary = todayIndex >= 0
    ? `Today is day ${todayIndex + 1} of ${days.length}. ${checkedCount} of ${days.length} days checked in.`
    : `Runs for ${days.length} days. ${checkedCount} of ${days.length} days checked in.`;

  return (
    <div className="vt-days">
      <ul className="vt-days-row">
        {days.map((d) => {
          const k = keyOf(d);
          const checked = checkedDates.includes(k);
          const isToday = k === todayKey;
          const allowed = !(ticket.validDays || []).length || ticket.validDays.includes(k);
          return (
            <li
              key={k}
              className={`vt-day${checked ? ' is-checked' : ''}${isToday ? ' is-today' : ''}${allowed ? '' : ' is-off'}`}
              aria-label={`${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${checked ? ', checked in' : ''}${isToday ? ', today' : ''}`}
            >
              <span className="vt-day-wk">{d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
              <span className="vt-display vt-day-num">{d.getDate()}</span>
              <span className="vt-day-tick">{checked ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}</span>
            </li>
          );
        })}
      </ul>
      <p className="vt-days-note">{summary}</p>
    </div>
  );
}

const VT_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Instrument+Sans:wght@400;500;600&display=swap');

.vt-root {
  --vt-bg: #E8F5F8;
  --vt-ink: #0B2F3A;
  --vt-muted: #5B7B85;
  --vt-line: #CFE3E8;
  --vt-brand: #0E7490;
  font-family: 'Instrument Sans', system-ui, sans-serif;
  color: var(--vt-ink);
  background: var(--vt-bg);
}
.vt-display {
  font-family: 'Bricolage Grotesque', 'Instrument Sans', system-ui, sans-serif;
  letter-spacing: -0.02em;
}

/* ── the pass ── */
.vt-card {
  position: relative;
  overflow: hidden;
  background: #fff;
  border-radius: 28px;
  box-shadow: 0 28px 50px -28px rgba(11, 47, 58, .45), 0 2px 6px rgba(11, 47, 58, .06);
}

/* ── status panel ── */
.vt-panel {
  position: relative;
  overflow: hidden;
  padding: 30px 24px 28px;
  text-align: center;
  color: #fff;
  background: linear-gradient(165deg, var(--from), var(--to));
}
.vt-signal {
  position: absolute;
  left: 50%;
  top: 94px;
  border: 1.5px solid rgba(255, 255, 255, .16);
  border-radius: 999px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.vt-signal-1 { width: 170px; height: 170px; }
.vt-signal-2 { width: 270px; height: 270px; border-color: rgba(255, 255, 255, .11); }
.vt-signal-3 { width: 380px; height: 380px; border-color: rgba(255, 255, 255, .07); }

.vt-badge {
  position: absolute;
  top: 16px;
  right: 16px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  background: rgba(255, 255, 255, .2);
  border: 1px solid rgba(255, 255, 255, .35);
  backdrop-filter: blur(6px);
}
.vt-mark { position: relative; display: block; margin: 8px auto 18px; }
.vt-ring { stroke-dasharray: 277; stroke-dashoffset: 277; animation: vt-draw .9s cubic-bezier(.65, 0, .35, 1) .1s forwards; }
.vt-glyph { stroke-dasharray: 100; stroke-dashoffset: 100; animation: vt-draw .5s ease-out .85s forwards; }
@keyframes vt-draw { to { stroke-dashoffset: 0; } }

.vt-status { position: relative; font-size: 31px; line-height: 1.08; font-weight: 800; margin: 0; }
.vt-desc { position: relative; max-width: 30ch; margin: 10px auto 0; font-size: 14.5px; line-height: 1.5; color: rgba(255, 255, 255, .88); }
.vt-panel-extra { position: relative; display: flex; justify-content: center; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
.vt-pill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 14px; border-radius: 999px;
  font-size: 13px; font-weight: 600;
  background: rgba(255, 255, 255, .2);
  border: 1px solid rgba(255, 255, 255, .35);
}

/* ── body ── */
.vt-body { padding: 24px 24px 20px; }
.vt-body-lower { padding-top: 20px; }
.vt-thumb { width: 64px; height: 64px; border-radius: 16px; object-fit: cover; flex-shrink: 0; box-shadow: 0 6px 14px -6px rgba(11, 47, 58, .4); }
.vt-title { margin: 0; font-size: 23px; line-height: 1.15; font-weight: 700; }
.vt-facts { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 12px; }
.vt-facts li { display: flex; align-items: flex-start; gap: 12px; font-size: 15px; line-height: 1.4; }
.vt-icon {
  display: grid; place-items: center; flex-shrink: 0;
  width: 32px; height: 32px; border-radius: 10px;
  color: var(--vt-brand); background: #E3F4F8;
}
.vt-facts li > span:last-child { padding-top: 5px; }

/* ── multi-day track ── */
.vt-days { margin-top: 20px; padding-top: 18px; border-top: 1px solid var(--vt-line); }
.vt-days-row { list-style: none; margin: 0; padding: 0; display: flex; gap: 8px; overflow-x: auto; }
.vt-day {
  flex: 1 0 52px; min-width: 52px; max-width: 80px;
  display: flex; flex-direction: column; align-items: center;
  padding: 8px 4px 6px; border-radius: 14px;
  background: #F1F7F9; color: var(--vt-muted);
}
.vt-day-wk { font-size: 12px; font-weight: 500; }
.vt-day-num { font-size: 21px; font-weight: 700; line-height: 1.15; color: var(--vt-ink); }
.vt-day-tick { height: 16px; display: grid; place-items: center; }
.vt-day.is-today { background: #fff; box-shadow: inset 0 0 0 2px var(--vt-brand); }
.vt-day.is-checked { background: #10B981; color: rgba(255, 255, 255, .9); }
.vt-day.is-checked .vt-day-num, .vt-day.is-checked .vt-day-tick { color: #fff; }
.vt-day.is-checked.is-today { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #10B981; }
.vt-day.is-off { opacity: .35; text-decoration: line-through; }
.vt-days-note { margin: 12px 0 0; font-size: 13px; color: var(--vt-muted); }

/* ── perforation ── */
.vt-perf { position: relative; height: 0; border-top: 2px dashed var(--vt-line); margin: 0 18px; }
.vt-notch {
  position: absolute; top: -13px; width: 26px; height: 26px;
  border-radius: 999px; background: var(--vt-bg);
  box-shadow: inset 0 3px 5px -3px rgba(11, 47, 58, .18);
}
.vt-notch-l { left: -31px; }
.vt-notch-r { right: -31px; }

/* ── holder ── */
.vt-label { margin: 0 0 6px; font-size: 13px; font-weight: 500; color: var(--vt-muted); }
.vt-name { margin: 0; font-size: 28px; line-height: 1.1; font-weight: 800; overflow-wrap: anywhere; }
.vt-count {
  flex-shrink: 0; display: flex; flex-direction: column; align-items: center;
  min-width: 64px; padding: 8px 12px 7px; border-radius: 18px;
  background: #E3F4F8; color: var(--vt-brand);
}
.vt-count-num { font-size: 30px; line-height: 1; font-weight: 800; font-variant-numeric: tabular-nums; }
.vt-count-label { margin-top: 3px; font-size: 12.5px; font-weight: 600; }
.vt-invited {
  display: inline-flex; align-items: center; gap: 7px;
  margin: 14px 0 0; padding: 6px 12px; border-radius: 999px;
  font-size: 13.5px; color: #5B21B6; background: #F3EEFF;
}
.vt-contact { list-style: none; margin: 16px 0 0; padding: 0; display: grid; gap: 8px; }
.vt-contact li { display: flex; align-items: flex-start; gap: 9px; font-size: 14px; color: #3E5C66; min-width: 0; }
.vt-contact svg { flex-shrink: 0; margin-top: 3px; color: var(--vt-muted); }
.vt-guests { margin-top: 18px; }
.vt-chip { padding: 5px 12px; border-radius: 999px; font-size: 13.5px; font-weight: 500; background: #F1F7F9; }

/* ── id + cost ── */
.vt-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin: 8px 24px 0; padding: 16px 18px;
  border-radius: 18px; background: #F3FAFC; border: 1.5px dashed #9ED5E1;
}
.vt-foot .vt-label { margin-bottom: 2px; }
.vt-id { margin: 0; font-size: 17px; font-weight: 700; letter-spacing: .02em; color: var(--vt-brand); font-variant-numeric: tabular-nums; white-space: nowrap; }
.vt-copy {
  flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px;
  padding: 8px 14px; border-radius: 999px; border: 0; cursor: pointer;
  font: 600 13px 'Instrument Sans', system-ui, sans-serif;
  color: var(--vt-brand); background: #fff; box-shadow: 0 1px 3px rgba(11, 47, 58, .15);
}
.vt-copy:hover { background: #E3F4F8; }
.vt-copy:focus-visible, .vt-btn:focus-visible { outline: 3px solid #22D3EE; outline-offset: 2px; }

.vt-cost { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px 24px 0; }
.vt-free { padding: 4px 14px; border-radius: 999px; font-size: 14px; font-weight: 700; color: #047857; background: #D8F5E8; }
.vt-amount { font-size: 24px; font-weight: 800; }
.vt-amount small { margin-left: 4px; font-family: 'Instrument Sans', system-ui, sans-serif; font-size: 13px; font-weight: 500; color: #7C3AED; letter-spacing: 0; }
.vt-ref { margin: 14px 24px 0; font-size: 12px; color: var(--vt-muted); overflow-wrap: anywhere; }
.vt-ref span { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.vt-card > :last-child { margin-bottom: 24px; }
.vt-cost:last-child { padding-bottom: 0; }

.vt-btn {
  display: block; margin-top: 22px; padding: 14px 18px; border-radius: 16px;
  text-align: center; font-weight: 600; color: #fff; background: var(--vt-brand);
  text-decoration: none;
}
.vt-btn:hover { background: #155E75; }

@media (prefers-reduced-motion: reduce) {
  .vt-ring, .vt-glyph { animation: none; stroke-dashoffset: 0; }
}
@media (max-width: 380px) {
  .vt-status { font-size: 27px; }
  .vt-name { font-size: 24px; }
}
`;