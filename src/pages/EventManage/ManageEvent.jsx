import { useState, useEffect, useRef } from 'react';
import { parseManageParam, manageLinkPath } from '../../utils/manageLink';
import { useParams, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { 
  Calendar, Clock, MapPin, Users, Download, CheckCircle, XCircle,
  Ticket, Mail, Search, Filter, AlertCircle, Layers, UserPlus, FileSpreadsheet, FileText,
  Lock, Plus, Trash2, Copy, Link as LinkIcon, Send, ScanLine
} from 'lucide-react';
import { collection, query, where, getDocs, doc, updateDoc } from 'firebase/firestore';

// Why a paid ticket was flagged at purchase time (set by the payment server).
const FLAG_REASONS = {
  paused_tier: 'Bought a ticket type that was paused',
  paused_event: 'Bought while sales were paused',
  bad_discount_code: 'Used a discount code that is not valid',
  price_mismatch: 'Paid a different price than the ticket price',
  underpaid: 'Paid less than the ticket price',
};
import { db } from '../../firebase';
import PublicNavbar from '../../components/PublicNavbar';
import Footer from '../../components/Footer';
import VendorStandsManager from '../../components/VendorStandsManager';
import { manageWrite } from '../../utils/manageApi';
import TicketScanner from '../../components/TicketScanner';
import { formatEventDateFull, formatEventTime } from '../../utils/dateTimeHelpers';
// ✅ NEW, SheetJS, for the Excel (.xlsx) export option alongside CSV
import * as XLSX from 'xlsx';

// ✅ NEW, multi-day check-in support. A single-day event's ticket keeps
// the original one-time checkedIn/status toggle (untouched below). A
// multi-day event instead tracks WHICH calendar days a ticket has been
// checked in on, so checking a guest in on day 1 doesn't permanently
// lock them out of day 2's scan.
function getTodayKey() {
  // en-CA renders as YYYY-MM-DD in the browser's LOCAL timezone, what
  // we want for "which calendar day is it right now for this staff
  // member", not a UTC day boundary.
  return new Date().toLocaleDateString('en-CA');
}

function isMultiDayEvent(ev) {
  if (!ev) return false;
  const startRaw = ev.date || ev.startDate;
  const endRaw = ev.endDate;
  if (!startRaw || !endRaw) return false;
  const start = startRaw.toDate ? startRaw.toDate() : new Date(startRaw);
  const end = endRaw.toDate ? endRaw.toDate() : new Date(endRaw);
  return (
    start.getFullYear() !== end.getFullYear() ||
    start.getMonth() !== end.getMonth() ||
    start.getDate() !== end.getDate()
  );
}

export default function ManageEvent() {
  const { manageKey: manageParam } = useParams();
  // the secret key itself, once the event has been found
  const [resolvedKey, setResolvedKey] = useState('');
  const manageKey = resolvedKey || manageParam;
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [event, setEvent] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  // ✅ Tier filter
  const [filterTier, setFilterTier] = useState('all');
  const [stats, setStats] = useState({
    totalSold: 0,
    totalCheckedIn: 0,
    totalRevenue: 0,
    tierBreakdown: [], // ✅ Per-tier stats
  });
  // ✅ NEW, Invite Guests panel state. Lets the organizer add more
  // invited guests after the event is already live, reusing the exact
  // same /api/invite-guest endpoint the approval flow calls for the
  // original invite list, same ticket generation, same dedupe, same
  // email template, just triggered from here instead.
  const [inviteEmailsText, setInviteEmailsText] = useState('');
  const [sendingInvites, setSendingInvites] = useState(false);
  const [inviteResult, setInviteResult] = useState(null);
  // ✅ CHANGED, was `editingMax`, only tracking a group's max-guests
  // edit. Now `editingGroup` tracks a full in-progress edit (name, code,
  // AND max together) keyed by group id, so organizers can rename a
  // group or change its code, not just raise the limit.
  const [editingGroup, setEditingGroup] = useState({}); // { [groupId]: { groupName, code, maxGuests } }
  const [savingGroups, setSavingGroups] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMax, setNewGroupMax] = useState(5);
  // ✅ NEW, optional custom code when adding a new group, mirrors the
  // same field added to SubmitEventPage.jsx's GroupCodeBuilder
  const [newGroupCode, setNewGroupCode] = useState('');
  // ✅ NEW, "Resend ticket emails" state. `resend` is null until a bulk
  // resend starts, then tracks live progress + any failures.
  const [resend, setResend] = useState(null); // { running, stopped, done, total, sent, skipped, failed: [{ ticketId, name, email, error }] }
  const stopResendRef = useRef(false);
  // Gate scanner: the full-screen camera scanner, and the link the organizer
  // can hand to gate staff so they can scan without the rest of this page.
  const [showScanner, setShowScanner] = useState(false);
  const [gateLink, setGateLink] = useState('');
  const [gateBusy, setGateBusy] = useState(false);

  const loadGateLink = async (reset = false) => {
    if (!event?.manageKey) return;
    if (reset && !window.confirm('Make a new gate link? The old link will stop working.')) return;
    setGateBusy(true);
    try {
      const res = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'scan_link', manageKey: event.manageKey, reset }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || 'Could not make the link');
      setGateLink(`https://www.outingstation.com/scan/${data.scanKey}`);
      if (reset) toast.success('New gate link made');
    } catch (e) {
      toast.error(e.message || 'Could not make the link');
    }
    setGateBusy(false);
  };

  useEffect(() => {
    loadEventAndTickets();
  }, [manageParam]);

  const loadEventAndTickets = async () => {
    try {
      setLoading(true);

      const eventsRef = collection(db, 'events');
      const parsed = parseManageParam(manageKey);
      const q = parsed.prefix
        ? query(eventsRef, where('manageKey', '>=', parsed.prefix), where('manageKey', '<=', parsed.prefix + '\uf8ff'))
        : query(eventsRef, where('manageKey', '==', parsed.full));
      const eventsSnapshot = await getDocs(q);

      if (eventsSnapshot.empty) {
        toast.error('Invalid or expired management link');
        navigate('/');
        return;
      }

      const eventDoc = eventsSnapshot.docs[0];
      const eventData = { id: eventDoc.id, ...eventDoc.data() };
      setEvent(eventData);
      if (eventData.manageKey) setResolvedKey(eventData.manageKey);
      // Show the readable link in the address bar (old links change to it)
      try {
        const nice = manageLinkPath(eventData);
        if (nice && window.location.pathname !== nice) window.history.replaceState(null, '', nice);
      } catch (e) { /* ignore */ }

      const ticketsRef = collection(db, 'tickets');
      const ticketsQuery = query(ticketsRef, where('eventId', '==', eventDoc.id));
      const ticketsSnapshot = await getDocs(ticketsQuery);

      const ticketsData = ticketsSnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      setTickets(ticketsData);

      // ✅ CHANGED, for a multi-day event, "checked in" now means
      // "checked in TODAY" (per checkedInDates), not "ever checked in
      // on any day", matches what the organizer actually wants to see
      // on a live attendance dashboard during a multi-day event.
      const multiDay = isMultiDayEvent(eventData);
      const todayKey = getTodayKey();
      const isCheckedInNow = (t) => multiDay
        ? (t.checkedInDates || []).includes(todayKey)
        : !!t.checkedIn;

      // ✅ Calculate stats
      const totalSold = ticketsData.reduce((sum, t) => sum + (t.quantity || 1), 0);
      const totalCheckedIn = ticketsData.filter(isCheckedInNow).reduce((sum, t) => sum + (t.quantity || 1), 0);
      const totalRevenue = ticketsData.reduce((sum, t) => {
        return sum + ((t.ticketPrice || 0) * (t.quantity || 1));
      }, 0);

      // ✅ Per-tier breakdown
      const tierMap = {};
      ticketsData.forEach(t => {
        const tierName = t.tierName || 'Standard';
        if (!tierMap[tierName]) {
          tierMap[tierName] = { name: tierName, sold: 0, revenue: 0, checkedIn: 0 };
        }
        tierMap[tierName].sold += (t.quantity || 1);
        tierMap[tierName].revenue += (t.ticketPrice || 0) * (t.quantity || 1);
        if (isCheckedInNow(t)) tierMap[tierName].checkedIn += (t.quantity || 1);
      });
      const tierBreakdown = Object.values(tierMap);

      setStats({ totalSold, totalCheckedIn, totalRevenue, tierBreakdown });

    } catch (err) {
      console.error('Error loading event:', err);
      toast.error('Failed to load event data');
    }
    setLoading(false);
  };

  // ✅ NEW, parses the pasted email list (newline or comma-separated,
  // same tolerant parsing as SubmitEventPage.jsx's invite step) and
  // sends them to /api/invite-guest. Reloads tickets afterward so newly
  // invited guests show up in the ticket list immediately, same as any
  // other ticket.
  const handleSendInvites = async () => {
    const candidates = inviteEmailsText.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const emails = [...new Set(candidates.filter(e => emailRegex.test(e)).map(e => e.toLowerCase()))];

    if (emails.length === 0) {
      toast.error('Enter at least one valid email');
      return;
    }

    setSendingInvites(true);
    setInviteResult(null);
    try {
      const res = await fetch('/api/invite-guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: event.id, emails }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send invites');

      setInviteResult(data);
      if (data.issuedCount > 0) {
        toast.success(`💌 ${data.issuedCount} invite${data.issuedCount !== 1 ? 's' : ''} sent`);
        setInviteEmailsText('');
        loadEventAndTickets(); // refresh ticket list to show the new invites
      } else {
        toast.error('No new invites sent, everyone on that list already has a ticket');
      }
    } catch (err) {
      console.error('Error sending invites:', err);
      toast.error('Failed to send invites: ' + err.message);
    } finally {
      setSendingInvites(false);
    }
  };

  // ✅ NEW, same code-generation logic as SubmitEventPage.jsx's
  // GroupCodeBuilder, duplicated here rather than shared since this is a
  // separate file with no shared utils module for it yet. Keeping the
  // exact same shape (name + random suffix) so codes look consistent
  // regardless of whether a group was created at submission or added
  // later from here.
  const generateGroupCode = (groupName) => {
    const base = (groupName || 'GROUP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'GROUP';
    const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
    return `${base}${suffix}`;
  };

  // ✅ NEW, raises (or lowers, but never below usedGuests) an existing
  // group's maxGuests. Writes the whole groupCodes array back, Firestore
  // ✅ CHANGED, was handleUpdateGroupMax, only ever touching maxGuests.
  // Now saves groupName, code, AND maxGuests together from one edit
  // session, so an organizer can rename a group or change its code, not
  // just raise the limit. Validates: code isn't blank, code doesn't
  // collide with another group's code on this same event (case/format-
  // insensitive, normalizes both sides the same way generation does),
  // and the new max never drops below guests already checked in under
  // that code.
  const handleSaveGroupEdit = async (groupId) => {
    const draft = editingGroup[groupId];
    if (!draft) return;

    const newMax = parseInt(draft.maxGuests, 10);
    if (!newMax || newMax < 1) {
      toast.error('Enter a valid number for max guests');
      return;
    }
    // ✅ FIXED, was forcibly uppercasing AND stripping non-alphanumeric
    // characters from whatever the organizer typed here, e.g.
    // "sarah-vip" silently became "SARAHVIP". Gate matching already
    // compares both sides case-insensitively at comparison time, so the
    // STORED code never needed to already be uppercase, and it never
    // strips special characters either. Now saves exactly what was
    // typed (trimmed of leading/trailing whitespace only).
    const savedCode = (draft.code || '').trim();
    if (!savedCode) {
      toast.error('Code cannot be blank');
      return;
    }
    if (!draft.groupName?.trim()) {
      toast.error('Group name cannot be blank');
      return;
    }

    const currentGroups = event.groupCodes || [];
    const target = currentGroups.find(g => g.id === groupId);
    if (target && newMax < (target.usedGuests || 0)) {
      toast.error(`Can't set limit below ${target.usedGuests}, that many guests already used this code`);
      return;
    }
    // ✅ FIXED, collision check now mirrors gate-matching exactly:
    // case-insensitive only, no character stripping. "sarah-vip" and
    // "sarahvip" are genuinely different codes and shouldn't be flagged
    // as a collision with each other.
    const collision = currentGroups.find(g => g.id !== groupId &&
      (g.code || '').toUpperCase() === savedCode.toUpperCase());
    if (collision) {
      toast.error(`"${collision.groupName}" already uses this code, pick a different one`);
      return;
    }

    setSavingGroups(true);
    try {
      const updatedGroups = currentGroups.map(g => g.id === groupId
        ? { ...g, groupName: draft.groupName.trim(), code: savedCode, maxGuests: newMax }
        : g);
      await manageWrite(event.manageKey, 'group_codes', { groupCodes: updatedGroups });
      setEvent(prev => ({ ...prev, groupCodes: updatedGroups }));
      setEditingGroup(prev => { const next = { ...prev }; delete next[groupId]; return next; });
      toast.success('Group updated');
    } catch (err) {
      console.error('Error updating group:', err);
      toast.error('Failed to update group');
    } finally {
      setSavingGroups(false);
    }
  };

  // ✅ CHANGED, now accepts an optional custom code (newGroupCode),
  // matching SubmitEventPage.jsx's GroupCodeBuilder. Falls back to
  // auto-generation when left blank, and checks for a collision against
  // every existing group on this event before saving.
  const handleAddGroup = async () => {
    if (!newGroupName.trim()) {
      toast.error('Enter a group name');
      return;
    }
    if (!newGroupMax || newGroupMax < 1) {
      toast.error('Enter a valid guest limit');
      return;
    }

    const currentGroups = event.groupCodes || [];
    // ✅ FIXED, was forcibly uppercasing AND stripping non-alphanumeric
    // characters. Now preserves exactly what was typed (trimmed only);
    // collision check still compares case-insensitively (matching
    // gate-logic exactly) without stripping any characters.
    const customTrimmed = newGroupCode.trim();
    if (customTrimmed) {
      const collision = currentGroups.find(g => (g.code || '').toUpperCase() === customTrimmed.toUpperCase());
      if (collision) {
        toast.error(`"${collision.groupName}" already uses this code, pick a different one`);
        return;
      }
    }

    setSavingGroups(true);
    try {
      const newGroup = {
        id: `group_${Date.now()}`,
        code: customTrimmed || generateGroupCode(newGroupName),
        groupName: newGroupName.trim(),
        maxGuests: newGroupMax,
        usedGuests: 0,
      };
      const updatedGroups = [...currentGroups, newGroup];
      await manageWrite(event.manageKey, 'group_codes', { groupCodes: updatedGroups });
      setEvent(prev => ({ ...prev, groupCodes: updatedGroups }));
      setNewGroupName('');
      setNewGroupMax(5);
      setNewGroupCode('');
      toast.success(`Group added, code: ${newGroup.code}`);
    } catch (err) {
      console.error('Error adding group:', err);
      toast.error('Failed to add group');
    } finally {
      setSavingGroups(false);
    }
  };

  const handleCheckIn = async (ticketId, currentStatus) => {
    try {
      const ticketRef = doc(db, 'tickets', ticketId);

      // ✅ NEW, multi-day events check in PER DAY instead of flipping a
      // single permanent `status: 'used'` flag. A guest checked in on
      // day 1 can still be checked in again on day 2, their ticket
      // never gets permanently stuck as "Already Used".
      if (isMultiDayEvent(event)) {
        const ticket = tickets.find(t => t.id === ticketId);
        const existingDates = ticket?.checkedInDates || [];
        const todayKey = getTodayKey();
        const alreadyToday = existingDates.includes(todayKey);
        // ✅ NEW, day-based tickets: a ticket bought for specific days
        // can't be checked in on any other day.
        const allowedDays = ticket?.validDays || [];
        if (!alreadyToday && allowedDays.length > 0 && !allowedDays.includes(todayKey)) {
          const list = allowedDays.map(k => new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })).join(', ');
          toast.error(`Wrong day, this ticket is only valid on: ${list}`);
          return;
        }
        const updatedDates = alreadyToday
          ? existingDates.filter(d => d !== todayKey)
          : [...existingDates, todayKey];

        await updateDoc(ticketRef, {
          checkedInDates: updatedDates,
          // `checkedIn` stays true once they've attended ANY day, kept
          // for stats/export compatibility. `status` is deliberately
          // left alone (stays 'valid') for multi-day tickets,
          // VerifyTicket.jsx decides "used today" from checkedInDates,
          // not from status, for these.
          checkedIn: updatedDates.length > 0,
        });

        setTickets(prev => prev.map(t =>
          t.id === ticketId
            ? { ...t, checkedInDates: updatedDates, checkedIn: updatedDates.length > 0 }
            : t
        ));

        setStats(prev => ({
          ...prev,
          totalCheckedIn: alreadyToday ? prev.totalCheckedIn - 1 : prev.totalCheckedIn + 1,
        }));

        toast.success(alreadyToday ? 'Checked out (today)' : '✅ Checked in for today!');
        return;
      }

      // ── Single-day events, unchanged original behavior ──────────────
      // ✅ FIXED, was only ever toggling `checkedIn`. VerifyTicket.jsx
      // (the public gate-scan page) has a complete, already-built
      // "⚠️ Already Used" state, but it's driven by `status === 'used'`,
      // a field this handler never touched. That meant a ticket could be
      // checked in here and still scan as fully "valid" every time,
      // including a screenshot-shared copy after the real holder already
      // entered. `checkedIn` is kept too (unchanged) since stats/filtering
      // elsewhere already depend on that boolean.
      await updateDoc(ticketRef, {
        checkedIn: !currentStatus,
        status: !currentStatus ? 'used' : 'valid',
      });

      setTickets(prev => prev.map(ticket =>
        ticket.id === ticketId
          ? { ...ticket, checkedIn: !currentStatus, status: !currentStatus ? 'used' : 'valid' }
          : ticket
      ));

      setStats(prev => ({
        ...prev,
        totalCheckedIn: currentStatus
          ? prev.totalCheckedIn - 1
          : prev.totalCheckedIn + 1
      }));

      toast.success(currentStatus ? 'Checked out' : '✅ Checked in!');
    } catch (err) {
      console.error('Error updating check-in:', err);
      toast.error('Failed to update check-in status');
    }
  };

  // ✅ NEW, resend ticket emails. The server (/api/resend-tickets) takes
  // at most 5 tickets per call, so a bulk resend goes out in batches of 5
  // with live progress. Auth is the same manageKey that protects this page.
  const RESEND_BATCH = 5;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const callResend = async (ticketIds, overrideEmail) => {
    const res = await fetch('/api/register-free-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend', eventId: event.id, manageKey, ticketIds, overrideEmail }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Resend failed');
    return data.results || [];
  };

  // One person: pre-fills their email so a mistyped address can be fixed
  // before sending. A changed address is saved on their registration.
  const handleResendOne = async (ticket) => {
    const typed = window.prompt(
      `Send ${ticket.buyerName}'s ticket to this email (edit it if it was mistyped):`,
      ticket.buyerEmail || ''
    );
    if (typed === null) return;
    const email = typed.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      toast.error('Enter a valid email address');
      return;
    }
    const changed = email !== (ticket.buyerEmail || '').toLowerCase();
    const toastId = toast.loading('Sending ticket...');
    try {
      const [r] = await callResend([ticket.id], changed ? email : undefined);
      if (r?.status === 'sent') {
        toast.success(`Ticket sent to ${r.email}`, { id: toastId });
        setTickets(prev => prev.map(t => t.id === ticket.id
          ? { ...t, buyerEmail: r.email, emailStatus: 'sent', emailError: null }
          : t));
      } else {
        toast.error(r?.error || 'Could not send the ticket', { id: toastId });
      }
    } catch (err) {
      toast.error(err.message, { id: toastId });
    }
  };

  // Everyone with an email (or only the ones that failed last time).
  // Sent successfully in the last 24 hours (so we don't email them twice)
  const sentRecently = (t) => {
    if (t.emailStatus !== 'sent') return false;
    const ms = t.emailLastSentAt?.toMillis ? t.emailLastSentAt.toMillis() : 0;
    return ms > Date.now() - 24 * 60 * 60 * 1000;
  };

  // mode: 'all' | 'failed' | 'remaining'  (true/false kept for old calls)
  const handleResendAll = async (mode = 'all') => {
    if (mode === true) mode = 'failed';
    if (mode === false) mode = 'all';
    const onlyFailed = mode === 'failed';
    const failedIds = new Set((resend?.failed || []).map(f => f.ticketId));
    const pool = tickets.filter(t => t.buyerEmail && (
      mode === 'all' ? true
      : mode === 'remaining' ? !sentRecently(t)
      : (t.emailStatus === 'failed' || failedIds.has(t.id))
    ));
    if (pool.length === 0) return;

    const ok = window.confirm(
      onlyFailed
        ? `Send the ticket email again to the ${pool.length} registration${pool.length !== 1 ? 's' : ''} that failed?`
        : mode === 'remaining'
        ? `Send the ticket email to the ${pool.length} people who have not received it yet today?`
        : `Send the ticket email to all ${pool.length} registered people?\n\nPeople who already received it will get a second copy. Keep this tab open until it finishes.`
    );
    if (!ok) return;

    stopResendRef.current = false;
    let sent = 0;
    let skipped = 0;
    const failed = [];
    const sentIds = new Set();
    const failedMap = new Map();
    setResend({ running: true, stopped: false, done: 0, total: pool.length, sent: 0, skipped: 0, failed: [] });

    for (let i = 0; i < pool.length; i += RESEND_BATCH) {
      if (stopResendRef.current) break;
      const chunk = pool.slice(i, i + RESEND_BATCH);
      let results;
      try {
        results = await callResend(chunk.map(t => t.id));
      } catch (err) {
        results = chunk.map(t => ({ ticketId: t.id, status: 'failed', error: err.message }));
      }
      results.forEach(r => {
        const t = chunk.find(c => c.id === r.ticketId);
        if (r.status === 'sent') {
          sent++;
          sentIds.add(r.ticketId);
        } else if (r.status === 'skipped') {
          skipped++;
        } else {
          failed.push({ ticketId: r.ticketId, name: r.name || t?.buyerName, email: r.email || t?.buyerEmail, error: r.error });
          failedMap.set(r.ticketId, r.error || 'Failed');
        }
      });
      setResend({
        running: true, stopped: false,
        done: Math.min(i + RESEND_BATCH, pool.length), total: pool.length,
        sent, skipped, failed: [...failed],
      });
      // Gmail blocks accounts that log in too often ("Too many login
      // attempts"). If that happens, stop right away instead of piling on.
      if (results.some(r => /too many login|454-4\.7\.0/i.test(r.error || ''))) {
        stopResendRef.current = true;
        toast.error('Gmail is limiting sending right now. Wait about an hour, then press "Retry failed".');
        break;
      }
      // Gentle pace: ~5 emails every 8 seconds keeps Gmail happy.
      if (i + RESEND_BATCH < pool.length) await new Promise(r => setTimeout(r, 8000));
    }

    const stopped = stopResendRef.current;
    setResend(prev => ({ ...prev, running: false, stopped }));
    setTickets(prev => prev.map(t =>
      sentIds.has(t.id) ? { ...t, emailStatus: 'sent', emailError: null }
        : failedMap.has(t.id) ? { ...t, emailStatus: 'failed', emailError: failedMap.get(t.id) }
        : t));
    if (failed.length === 0 && !stopped) toast.success(`✅ Sent to ${sent} people`);
    else toast(`${sent} sent, ${failed.length} failed${stopped ? ' (stopped early)' : ''}`);
  };

  // ✅ NEW, free registration flag, drives several display tweaks below
  const isFreeRegistration = event?.ticketingOption === 'free_registration';
  // ✅ NEW, for code-gated events, the REAL total capacity is the sum of
  // every group's own maxGuests, not event.ticketsAvailable. That field
  // is either null (private free events, per the earlier fix) or an
  // admin-set default from the paid-ticketing setup modal (defaults to
  // 100) that has nothing to do with the organizer's actual groups,
  // raising a group's limit or adding a new group never touched it,
  // which is exactly why the "out of 100" stat never moved. This
  // recomputes live from event.groupCodes on every render, so it
  // updates the moment a group is edited.
  const isCodeGated = event?.privacyMode === 'code_gated';
  const groupTotalCapacity = isCodeGated
    ? (event.groupCodes || []).reduce((sum, g) => sum + (g.maxGuests || 0), 0)
    : null;
  const groupTotalUsed = isCodeGated
    ? (event.groupCodes || []).reduce((sum, g) => sum + (g.usedGuests || 0), 0)
    : null;
  const displayCapacity = isCodeGated ? groupTotalCapacity : event?.ticketsAvailable;

  // ✅ NEW, the actual gap: organizers of unlisted/code-gated private
  // events had no way to grab their event's shareable link from Manage
  // Event at all. Invite-only doesn't need this (guests get emailed
  // directly), but unlisted and code-gated both genuinely require the
  // organizer to copy and share this URL, that's the only way anyone
  // reaches the event page in the first place. Mirrors EventDetails.jsx's
  // canonicalUrl logic exactly (slug when available, id otherwise).
  const eventShareUrl = event
    ? (event.slug
        ? `https://www.outingstation.com/e/${event.slug}`
        : `https://www.outingstation.com/event/${event.id}`)
    : '';

  const handleCopyLink = () => {
    navigator.clipboard.writeText(eventShareUrl);
    toast.success('Link copied!');
  };

  // ✅ NEW, shared row-building logic, used by both exportToCSV and
  // exportToExcel so the two formats never drift out of sync with each other
  const getExportData = () => {
    const customQuestions = event?.customQuestions || [];

    const headers = isFreeRegistration
      ? ['Ticket ID', 'Buyer Name', 'Email', 'Phone', 'Group Size', 'Guest Names', ...customQuestions.map(q => q.label), 'Registered On', 'Checked In']
      : ['Ticket ID', 'Buyer Name', 'Email', 'Tier', 'Quantity', 'Ticket Price', 'Service Fee', 'Total Paid', 'Purchase Date', 'Checked In', ...customQuestions.map(q => q.label)];

    const rows = filteredTickets.map(ticket => {
      if (isFreeRegistration) {
        return [
          ticket.ticketId,
          ticket.buyerName,
          ticket.buyerEmail,
          ticket.buyerPhone || 'N/A',
          ticket.groupSize || ticket.quantity || 1,
          (ticket.guests || []).map(g => g.name).join('; ') || 'N/A',
          ...customQuestions.map(q => ticket.customAnswers?.[q.id] || ''),
          ticket.purchasedAt?.seconds
            ? new Date(ticket.purchasedAt.seconds * 1000).toLocaleDateString()
            : 'N/A',
          ticket.checkedIn ? 'Yes' : 'No'
        ];
      }
      return [
        ticket.ticketId,
        ticket.buyerName,
        ticket.buyerEmail,
        ticket.tierName || 'Standard',
        ticket.quantity || 1,
        `₦${((ticket.ticketPrice || 0) * (ticket.quantity || 1))?.toLocaleString()}`,
        `₦${((ticket.serviceFee || 0) * (ticket.quantity || 1))?.toLocaleString()}`,
        `₦${ticket.totalPaid?.toLocaleString()}`,
        ticket.purchasedAt?.seconds
          ? new Date(ticket.purchasedAt.seconds * 1000).toLocaleDateString()
          : 'N/A',
        ticket.checkedIn ? 'Yes' : 'No',
        ...customQuestions.map(q => ticket.customAnswers?.[q.id] || '')
      ];
    });

    return { headers, rows };
  };

  const exportToCSV = () => {
    const { headers, rows } = getExportData();

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${event.title}-attendees-${Date.now()}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);

    toast.success('✅ Attendee list exported (CSV)!');
  };

  // ✅ NEW, Excel export via SheetJS, reusing the same headers/rows as CSV
  // so both formats always show identical data
  const exportToExcel = () => {
    const { headers, rows } = getExportData();

    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);

    // ✅ auto-size columns roughly by content length, so the sheet doesn't
    // open with everything crammed into default-width columns
    const colWidths = headers.map((header, colIndex) => {
      const maxLen = Math.max(
        header.length,
        ...rows.map(row => String(row[colIndex] ?? '').length)
      );
      return { wch: Math.min(Math.max(maxLen + 2, 10), 40) };
    });
    worksheet['!cols'] = colWidths;

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendees');

    XLSX.writeFile(workbook, `${event.title}-attendees-${Date.now()}.xlsx`);

    toast.success('✅ Attendee list exported (Excel)!');
  };

  // ✅ Get unique tier names from tickets for filter dropdown
  // ✅ NEW, pause / resume ticket sales. A paused ticket type (or the
  // whole event, when it has just one price) can't be bought until the
  // organizer resumes it. Tickets already sold are untouched.
  const [savingPause, setSavingPause] = useState(null);

  // ✅ NEW, discount codes. Everything goes through the server
  // (/api/notify, type "discount_*"), which checks the manage link.
  const [codes, setCodes] = useState([]);
  const [codeForm, setCodeForm] = useState({ code: '', kind: 'percent', value: '', maxUses: '', expires: '' });
  const [savingCode, setSavingCode] = useState(false);

  const callDiscountApi = async (payload) => {
    const res = await fetch('/api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, manageKey }),
    });
    return res.json();
  };

  const loadCodes = async () => {
    try {
      const data = await callDiscountApi({ type: 'discount_list' });
      if (data.success) setCodes(data.codes || []);
    } catch (e) { console.error('Load codes failed', e); }
  };

  useEffect(() => {
    if (event?.id) loadCodes();
  }, [event?.id]);

  const createCode = async () => {
    setSavingCode(true);
    try {
      const data = await callDiscountApi({
        type: 'discount_save',
        code: codeForm.code,
        kind: codeForm.kind,
        value: codeForm.value,
        maxUses: codeForm.maxUses,
        expiresAt: codeForm.expires ? new Date(codeForm.expires + 'T23:59:59').getTime() : 0,
      });
      if (data.success) {
        toast.success('Code created');
        setCodeForm({ code: '', kind: 'percent', value: '', maxUses: '', expires: '' });
        loadCodes();
      } else {
        toast.error(data.message || 'Could not create the code');
      }
    } catch (e) {
      toast.error('Could not create the code. Try again.');
    }
    setSavingCode(false);
  };

  const toggleCode = async (c) => {
    try {
      const data = await callDiscountApi({ type: 'discount_toggle', code: c.code, active: c.active === false });
      if (data.success) loadCodes(); else toast.error(data.message || 'Could not update');
    } catch (e) { toast.error('Could not update. Try again.'); }
  };

  const toggleTierPause = async (tierId) => {
    setSavingPause(tierId);
    try {
      const updatedTiers = (event.ticketTiers || []).map(t =>
        t.id === tierId ? { ...t, paused: !t.paused } : t
      );
      const nextPaused = updatedTiers.find(t => t.id === tierId)?.paused === true;
      await manageWrite(event.manageKey, 'tier_paused', { tierId, paused: nextPaused });
      setEvent(prev => ({ ...prev, ticketTiers: updatedTiers }));
      const nowPaused = updatedTiers.find(t => t.id === tierId)?.paused;
      toast.success(nowPaused ? 'Ticket sales paused' : 'Ticket sales resumed');
    } catch (err) {
      console.error('Error pausing tier:', err);
      toast.error('Could not update. Please try again.');
    }
    setSavingPause(null);
  };

  const toggleEventSalesPause = async () => {
    setSavingPause('event');
    try {
      const next = !event.salesPaused;
      await manageWrite(event.manageKey, 'sales_paused', { paused: next });
      setEvent(prev => ({ ...prev, salesPaused: next }));
      toast.success(next ? 'Ticket sales paused' : 'Ticket sales resumed');
    } catch (err) {
      console.error('Error pausing sales:', err);
      toast.error('Could not update. Please try again.');
    }
    setSavingPause(null);
  };

  const uniqueTiers = [...new Set(tickets.map(t => t.tierName).filter(Boolean))];
  const hasTierData = uniqueTiers.length > 0 && !isFreeRegistration;

  // ✅ NEW, "checked in" for a multi-day event means "checked in
  // TODAY", mirroring the same isCheckedInNow logic used for the stats
  // cards above. Single-day events are unaffected (ticket.checkedIn as
  // always).
  const multiDayEvent = isMultiDayEvent(event);
  const todayKey = getTodayKey();
  const isCheckedInNow = (ticket) => multiDayEvent
    ? (ticket.checkedInDates || []).includes(todayKey)
    : !!ticket.checkedIn;

  // ✅ Filter tickets, includes tier filter
  const filteredTickets = tickets.filter(ticket => {
    const matchesSearch =
      ticket.buyerName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      ticket.buyerEmail?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (!!searchTerm.replace(/\D/g, '').replace(/^0+/, '') && (ticket.buyerPhone || '').replace(/\D/g, '').includes(searchTerm.replace(/\D/g, '').replace(/^0+/, ''))) ||
      ticket.ticketId?.toLowerCase().includes(searchTerm.toLowerCase());

    const checkedInNow = isCheckedInNow(ticket);
    const matchesFilter =
      filterStatus === 'all' ||
      (filterStatus === 'checked-in' && checkedInNow) ||
      (filterStatus === 'not-checked-in' && !checkedInNow);

    const matchesTier =
      filterTier === 'all' ||
      (ticket.tierName || 'Standard') === filterTier;

    return matchesSearch && matchesFilter && matchesTier;
  });

  // ✅ NEW, counts for the Resend Ticket Emails panel
  const resendableCount = tickets.filter(t => t.buyerEmail).length;
  const failedEmailCount = tickets.filter(t => t.emailStatus === 'failed').length;
  const sentTodayCount = tickets.filter(t => t.buyerEmail && sentRecently(t)).length;
  const remainingCount = resendableCount - sentTodayCount;

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <PublicNavbar />
        <div className="flex justify-center items-center py-20">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500"></div>
        </div>
        <Footer />
      </div>
    );
  }

  if (!event) {
    return (
      <div className="min-h-screen bg-gray-50">
        <PublicNavbar />
        <div className="max-w-4xl mx-auto px-4 py-20 text-center">
          <AlertCircle size={64} className="mx-auto text-red-500 mb-4" />
          <h1 className="text-2xl font-bold text-gray-900 mb-4">Invalid Management Link</h1>
          <p className="text-gray-600 mb-6">This link is invalid or has expired.</p>
          <button onClick={() => navigate('/')} className="px-6 py-2 bg-cyan-500 text-white rounded-lg hover:bg-cyan-600">
            Go Home
          </button>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {showScanner && event && (
        <TicketScanner
          auth={{ manageKey: event.manageKey }}
          eventTitle={event.title}
          onClose={() => { setShowScanner(false); loadEventAndTickets(); }}
        />
      )}
      <PublicNavbar />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8">

        {/* Event Header */}
        <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm mb-5 sm:mb-6 overflow-hidden">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-3">
                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 break-words min-w-0">{event.title}</h1>
                {/* ✅ NEW, private event badge */}
                {event.visibility === 'private' && (
                  <span className="inline-flex items-center gap-1 bg-purple-100 text-purple-700 px-3 py-1 rounded-full text-sm font-semibold">
                    🔒 {event.privacyMode === 'invite_only' ? 'Invite-only' : event.privacyMode === 'code_gated' ? 'Code-gated' : 'Unlisted'}
                  </span>
                )}
                {isFreeRegistration && (
                  <span className="inline-flex items-center gap-1 bg-cyan-100 text-cyan-700 px-3 py-1 rounded-full text-sm font-semibold">
                    <UserPlus size={14} />Free Registration
                  </span>
                )}
              </div>
              <div className="grid gap-2.5 text-sm text-gray-700 sm:flex sm:flex-wrap sm:gap-x-6 sm:gap-y-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-full bg-cyan-50 text-cyan-600 flex items-center justify-center flex-shrink-0"><Calendar size={16} /></span>
                  <span className="min-w-0 break-words">{formatEventDateFull(event)}</span>
                </div>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-full bg-cyan-50 text-cyan-600 flex items-center justify-center flex-shrink-0"><Clock size={16} /></span>
                  <span className="min-w-0 break-words">{formatEventTime(event)}</span>
                </div>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-full bg-cyan-50 text-cyan-600 flex items-center justify-center flex-shrink-0"><MapPin size={16} /></span>
                  <span className="min-w-0 break-words">{event.location}</span>
                </div>
              </div>
            </div>
            {/* ✅ NEW, Excel export added alongside CSV */}
            <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-shrink-0">
              <button
                onClick={exportToCSV}
                className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-100 text-gray-700 rounded-xl font-semibold hover:bg-gray-200 transition"
              >
                <FileText size={18} />
                CSV
              </button>
              <button
                onClick={exportToExcel}
                className="flex items-center justify-center gap-2 px-4 py-2.5 bg-cyan-500 text-white rounded-xl font-semibold hover:bg-cyan-600 transition"
              >
                <FileSpreadsheet size={18} />
                Excel
              </button>
            </div>
          </div>
        </div>

        {/* Gate scanner */}
        <div className="bg-white rounded-2xl shadow-sm mb-5 sm:mb-6 overflow-hidden">
          <div className="p-5 sm:p-6" style={{ background: 'linear-gradient(135deg, #5ADAEE 0%, #47A2B6 100%)' }}>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-11 h-11 rounded-2xl bg-white/30 flex items-center justify-center flex-shrink-0">
                  <ScanLine size={24} className="text-gray-900" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-lg font-extrabold text-gray-900 leading-tight">Scan tickets at the gate</h2>
                  <p className="text-sm text-gray-900/75 mt-1">Scan a guest's QR code, see their details and tap Check in. No searching for names.</p>
                </div>
              </div>
              <button
                onClick={() => setShowScanner(true)}
                className="flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-3.5 bg-gray-900 text-white rounded-xl font-bold shadow-lg hover:bg-black transition flex-shrink-0"
              >
                <ScanLine size={20} /> Start scanning
              </button>
            </div>
          </div>
          <div className="p-5 sm:p-6">
            <p className="text-sm font-bold text-gray-900">Gate team link</p>
            <p className="text-xs text-gray-500 mb-3">Send this to your gate staff. They can scan and check guests in, nothing else.</p>
            {gateLink ? (
              <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 space-y-3 sm:space-y-0 sm:flex sm:items-center sm:gap-2">
                <span className="block sm:flex-1 min-w-0 text-sm text-gray-700 truncate font-mono">{gateLink}</span>
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-shrink-0">
                  <button
                    onClick={() => { navigator.clipboard.writeText(gateLink); toast.success('Gate link copied'); }}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 bg-cyan-600 text-white rounded-lg text-xs font-bold hover:bg-cyan-700 transition"
                  >
                    <Copy size={14} /> Copy
                  </button>
                  <button
                    onClick={() => loadGateLink(true)}
                    disabled={gateBusy}
                    className="px-3 py-2 bg-gray-200 text-gray-700 rounded-lg text-xs font-bold hover:bg-gray-300 transition"
                  >
                    New link
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => loadGateLink(false)}
                disabled={gateBusy}
                className="px-4 py-2.5 bg-gray-100 text-gray-800 rounded-xl text-sm font-semibold hover:bg-gray-200 transition disabled:opacity-60"
              >
                {gateBusy ? 'Making link...' : 'Get gate team link'}
              </button>
            )}
          </div>
        </div>

        {/* ✅ NEW, Share Link section. Only for unlisted and code-gated
            private events, invite-only guests already get their ticket
            emailed directly, so there's nothing for the organizer to
            share here. This is the piece that was genuinely missing:
            without this, an organizer had no way to actually get their
            event's URL to hand out. */}
        {event.visibility === 'private' && (event.privacyMode === 'unlisted' || event.privacyMode === 'code_gated') && (
          <div className="bg-white rounded-xl p-6 shadow-sm mb-6 border-2 border-purple-100">
            <div className="flex items-center gap-2 mb-1">
              <LinkIcon size={20} className="text-purple-600" />
              <h2 className="text-lg font-bold text-gray-900">Your Event Link</h2>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              {event.privacyMode === 'code_gated'
                ? 'Share this link along with each group\'s code, guests need both to register.'
                : 'This is the only way anyone finds this event, it\'s hidden from search, browse, and AI recommendations.'}
            </p>
            <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
              <span className="flex-1 text-sm text-gray-700 truncate font-mono">{eventShareUrl}</span>
              <button
                onClick={handleCopyLink}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 text-white rounded-lg text-xs font-bold hover:bg-purple-700 transition flex-shrink-0"
              >
                <Copy size={14} /> Copy
              </button>
            </div>
          </div>
        )}

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-6 mb-5 sm:mb-6">
          <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm">
            <div className="flex items-center gap-2 sm:gap-3 mb-2">
              <Ticket className="text-cyan-500" size={24} />
              {/* ✅ Label reads "Registered" instead of "Sold" for free-registration events */}
              <p className="text-sm text-gray-600">{isFreeRegistration ? 'Total Registered' : 'Total Sold'}</p>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{stats.totalSold}</p>
            <p className="text-xs text-gray-500 mt-1">
              {/* ✅ FIXED, was always event.ticketsAvailable, which for
                  code-gated events is either null or a disconnected
                  admin-set default (see comment above) */}
              {displayCapacity != null ? `out of ${displayCapacity} available` : ''}
            </p>
          </div>

          <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm">
            <div className="flex items-center gap-2 sm:gap-3 mb-2">
              <CheckCircle className="text-green-500" size={24} />
              <p className="text-sm text-gray-600">Checked In</p>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{stats.totalCheckedIn}</p>
            <p className="text-xs text-gray-500 mt-1">
              {stats.totalSold > 0 ? Math.round((stats.totalCheckedIn / stats.totalSold) * 100) : 0}% attendance
            </p>
          </div>

          <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm">
            <div className="flex items-center gap-2 sm:gap-3 mb-2">
              <Users className="text-purple-500" size={24} />
              <p className="text-sm text-gray-600">Attendees</p>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900">{tickets.length}</p>
            <p className="text-xs text-gray-500 mt-1">unique {isFreeRegistration ? 'registrations' : 'buyers'}</p>
          </div>

          {/* ✅ NEW, for free registration events, show "Spots Remaining"
              instead of "Your Revenue" since there's no money involved */}
          {isFreeRegistration ? (
            <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm">
              <div className="flex items-center gap-2 sm:gap-3 mb-2">
                <UserPlus className="text-cyan-500" size={24} />
                <p className="text-sm text-gray-600">Spots Remaining</p>
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-gray-900">
                {/* ✅ FIXED, for code-gated events, remaining is now
                    computed from the sum of every group's own
                    (maxGuests - usedGuests), not the disconnected
                    event.ticketsAvailable field */}
                {isCodeGated
                  ? Math.max(0, groupTotalCapacity - groupTotalUsed)
                  : Math.max(0, (event.ticketsAvailable || 0) - stats.totalSold)}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {displayCapacity != null ? `out of ${displayCapacity}` : ''}
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm">
              <div className="flex items-center gap-2 sm:gap-3 mb-2">
                <span className="text-2xl">💰</span>
                <p className="text-sm text-gray-600">Your Revenue</p>
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-gray-900">₦{stats.totalRevenue.toLocaleString()}</p>
              <p className="text-xs text-gray-500 mt-1">ticket sales only</p>
            </div>
          )}
        </div>

        {/* ✅ NEW, Invite Guests panel, only for invite-only private events.
            Lets the organizer add more guests any time after launch, not
            just the original list from submission, reuses the exact same
            endpoint (and therefore the exact same ticket/email behavior)
            as the automatic invite issued on approval. */}
        {event.visibility === 'private' && event.privacyMode === 'invite_only' && (
          <div className="bg-white rounded-xl p-6 shadow-sm mb-6 border-2 border-purple-100">
            <div className="flex items-center gap-2 mb-1">
              <UserPlus size={20} className="text-purple-600" />
              <h2 className="text-lg font-bold text-gray-900">Invite More Guests</h2>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              Each guest gets a comped ticket and QR code by email instantly, no payment, no registration form.
            </p>
            <textarea
              value={inviteEmailsText}
              onChange={(e) => setInviteEmailsText(e.target.value)}
              rows={4}
              placeholder={'guest1@gmail.com\nguest2@gmail.com\nguest3@gmail.com'}
              className="w-full px-4 py-3 border-2 border-gray-200 rounded-xl text-sm focus:outline-none focus:border-purple-400 transition resize-none"
            />
            <div className="flex items-center justify-between mt-3">
              <p className="text-xs text-gray-400">One per line or comma-separated. Already-invited guests are skipped automatically.</p>
              <button
                onClick={handleSendInvites}
                disabled={sendingInvites || !inviteEmailsText.trim()}
                className="flex items-center gap-2 px-5 py-2.5 bg-purple-600 text-white rounded-xl text-sm font-bold hover:bg-purple-700 transition disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
              >
                {sendingInvites ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                    Sending...
                  </>
                ) : (
                  <>💌 Send Invites</>
                )}
              </button>
            </div>

            {inviteResult && (
              <div className="mt-4 pt-4 border-t border-gray-100 space-y-2">
                {inviteResult.issued.length > 0 && (
                  <div className="flex items-start gap-2">
                    <span className="text-green-500 mt-0.5">✅</span>
                    <p className="text-sm text-gray-700">
                      Sent to: {inviteResult.issued.map(i => i.email).join(', ')}
                    </p>
                  </div>
                )}
                {inviteResult.skipped.length > 0 && (
                  <div className="flex items-start gap-2">
                    <span className="text-amber-500 mt-0.5">⚠️</span>
                    <p className="text-sm text-gray-500">
                      Skipped (already invited): {inviteResult.skipped.map(s => s.email).join(', ')}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ✅ NEW, Group Codes editor, only for code-gated private events.
            Lets the organizer raise an existing group's guest limit and
            add entirely new groups any time after launch. */}
        {event.visibility === 'private' && event.privacyMode === 'code_gated' && (
          <div className="bg-white rounded-xl p-6 shadow-sm mb-6 border-2 border-purple-100">
            <div className="flex items-center gap-2 mb-1">
              <Lock size={20} className="text-purple-600" />
              <h2 className="text-lg font-bold text-gray-900">Group Codes</h2>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              Each group has its own code and guest limit. Raise a limit or add a new group any time.
            </p>

            <div className="space-y-3 mb-5">
              {(event.groupCodes || []).map((group) => {
                const remaining = (group.maxGuests || 0) - (group.usedGuests || 0);
                const draft = editingGroup[group.id];
                const isEditing = draft !== undefined;
                return (
                  <div key={group.id} className="border border-gray-200 rounded-xl p-4">
                    {isEditing ? (
                      // ✅ CHANGED, full edit mode: name, code, and max
                      // all editable together, not just max. Renaming
                      // the group or changing its code takes effect the
                      // moment Save is pressed, existing guests who
                      // already used the OLD code are unaffected
                      // (usedGuests travels with the group regardless of
                      // what its code/name currently are).
                      <div className="space-y-2">
                        <div>
                          <label className="text-xs font-bold text-gray-500 mb-1 block">Group name</label>
                          <input
                            type="text"
                            value={draft.groupName}
                            onChange={(e) => setEditingGroup(prev => ({ ...prev, [group.id]: { ...prev[group.id], groupName: e.target.value } }))}
                            className="w-full px-3 py-2 border-2 border-purple-200 rounded-lg text-sm focus:outline-none focus:border-purple-400"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold text-gray-500 mb-1 block">Code</label>
                          <input
                            type="text"
                            value={draft.code}
                            onChange={(e) => setEditingGroup(prev => ({ ...prev, [group.id]: { ...prev[group.id], code: e.target.value } }))}
                            className="w-full px-3 py-2 border-2 border-purple-200 rounded-lg text-sm font-mono tracking-wide focus:outline-none focus:border-purple-400"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <label className="text-xs font-bold text-gray-500 mb-1 block">Max guests</label>
                            <input
                              type="number"
                              min={group.usedGuests || 0}
                              value={draft.maxGuests}
                              onChange={(e) => setEditingGroup(prev => ({ ...prev, [group.id]: { ...prev[group.id], maxGuests: e.target.value } }))}
                              className="w-full px-3 py-2 border-2 border-purple-200 rounded-lg text-sm text-center focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <button
                            onClick={() => handleSaveGroupEdit(group.id)}
                            disabled={savingGroups}
                            className="px-4 py-2 bg-purple-600 text-white rounded-lg text-xs font-bold hover:bg-purple-700 transition disabled:opacity-50 self-end"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setEditingGroup(prev => { const n = { ...prev }; delete n[group.id]; return n; })}
                            className="px-2 py-2 text-gray-400 hover:text-gray-600 text-xs self-end"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <p className="font-bold text-gray-900 text-sm">{group.groupName}</p>
                          <p className="text-xs text-gray-400 font-mono mt-0.5">{group.code}</p>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <p className="text-sm font-bold text-gray-800">{group.usedGuests || 0} / {group.maxGuests || 0}</p>
                            <p className="text-xs text-gray-400">{remaining} left</p>
                          </div>
                          {/* ✅ CHANGED, "Raise limit" → "Edit", opens
                              the full name/code/max edit above instead
                              of a max-only inline field */}
                          <button
                            onClick={() => setEditingGroup(prev => ({ ...prev, [group.id]: { groupName: group.groupName, code: group.code, maxGuests: group.maxGuests || 0 } }))}
                            className="px-3 py-1.5 border-2 border-purple-200 text-purple-600 rounded-lg text-xs font-bold hover:bg-purple-50 transition"
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    )}
                    {/* progress bar */}
                    <div className="mt-3 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-purple-500 transition-all"
                        style={{ width: `${group.maxGuests ? Math.min(100, ((group.usedGuests || 0) / group.maxGuests) * 100) : 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              {(!event.groupCodes || event.groupCodes.length === 0) && (
                <p className="text-sm text-gray-400 text-center py-4">No groups yet, add one below.</p>
              )}
            </div>

            <div className="border-t border-gray-100 pt-4">
              <p className="text-xs font-bold text-gray-600 mb-2">Add a new group</p>
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="e.g. Marketing Team"
                  className="flex-1 px-3 py-2.5 border-2 border-gray-200 rounded-xl text-sm focus:outline-none focus:border-purple-400 transition"
                />
                {/* ✅ NEW, optional custom code when adding a new group,
                    same as SubmitEventPage.jsx. Blank = auto-generated. */}
                <input
                  type="text"
                  value={newGroupCode}
                  onChange={(e) => setNewGroupCode(e.target.value)}
                  placeholder="Custom code (optional)"
                  maxLength={20}
                  className="flex-1 px-3 py-2.5 border-2 border-gray-200 rounded-xl text-sm font-mono focus:outline-none focus:border-purple-400 transition"
                />
              </div>
              <div className="flex gap-2">
                {/* ✅ FIXED, max guests was stepper-only (click + up to
                    100), meaning setting a group to e.g. 250 people meant
                    clicking + 250 times. Now directly typeable, with the
                    stepper still available for quick small adjustments.
                    Cap raised from 100 to 5000, a company/school
                    allocation genuinely can be that large. */}
                <div className="flex items-center gap-1 border-2 border-gray-200 rounded-xl px-2">
                  <button type="button" onClick={() => setNewGroupMax(Math.max(1, newGroupMax - 1))}
                    className="w-7 h-7 text-gray-500 font-bold hover:text-purple-600 transition">−</button>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={newGroupMax}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      setNewGroupMax(Number.isFinite(v) ? Math.max(1, Math.min(5000, v)) : 1);
                    }}
                    className="w-14 text-center text-sm font-black text-gray-800 border-0 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button type="button" onClick={() => setNewGroupMax(Math.min(5000, newGroupMax + 1))}
                    className="w-7 h-7 text-gray-500 font-bold hover:text-purple-600 transition">+</button>
                </div>
                <button
                  onClick={handleAddGroup}
                  disabled={savingGroups || !newGroupName.trim()}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-xl text-sm font-bold hover:from-purple-700 hover:to-pink-700 transition disabled:opacity-50 flex-shrink-0"
                >
                  <Plus size={16} /> Add
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ✅ NEW, Pause / resume ticket sales */}
        {!isFreeRegistration && (event.hasTicketTiers || event.ticketingEnabled) && (
          <div className="bg-white rounded-xl p-6 shadow-sm mb-6 border-2 border-amber-100">
            <div className="flex items-center gap-2 mb-1">
              <Ticket size={20} className="text-amber-600" />
              <h2 className="text-lg font-bold text-gray-900">Ticket Sales</h2>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              Pause a ticket type to stop people buying it. Tickets already sold stay valid. Resume any time.
            </p>

            {event.hasTicketTiers && (event.ticketTiers || []).length > 0 ? (
              <div className="space-y-2">
                {event.ticketTiers.map(tier => (
                  <div key={tier.id} className="flex items-center justify-between gap-3 border border-gray-200 rounded-lg px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 truncate">
                        {tier.name} <span className="text-gray-400 font-normal">· ₦{Number(tier.price || 0).toLocaleString()}</span>
                      </p>
                      <p className={`text-xs font-semibold ${tier.paused ? 'text-amber-600' : 'text-green-600'}`}>
                        {tier.paused ? 'Paused, not for sale' : 'On sale'}
                      </p>
                    </div>
                    <button
                      onClick={() => toggleTierPause(tier.id)}
                      disabled={savingPause === tier.id}
                      className={`flex-shrink-0 px-4 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-50 ${
                        tier.paused ? 'bg-green-500 text-white hover:bg-green-600' : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                      }`}
                    >
                      {savingPause === tier.id ? '...' : tier.paused ? 'Resume sales' : 'Pause sales'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 border border-gray-200 rounded-lg px-4 py-3">
                <p className={`text-sm font-semibold ${event.salesPaused ? 'text-amber-600' : 'text-green-600'}`}>
                  {event.salesPaused ? 'Paused, tickets not for sale' : 'Tickets on sale'}
                </p>
                <button
                  onClick={toggleEventSalesPause}
                  disabled={savingPause === 'event'}
                  className={`flex-shrink-0 px-4 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-50 ${
                    event.salesPaused ? 'bg-green-500 text-white hover:bg-green-600' : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                  }`}
                >
                  {savingPause === 'event' ? '...' : event.salesPaused ? 'Resume sales' : 'Pause sales'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* ✅ NEW, Discount codes */}
        {!isFreeRegistration && (event.hasTicketTiers || event.ticketingEnabled) && (
          <div className="bg-white rounded-xl p-6 shadow-sm mb-6 border-2 border-green-100">
            <div className="flex items-center gap-2 mb-1">
              <Ticket size={20} className="text-green-600" />
              <h2 className="text-lg font-bold text-gray-900">Discount Codes</h2>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              Make a code (like EARLY20) and share it. Buyers type it at checkout to pay less. It takes money off the ticket price only, not the fees.
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">
              <input
                value={codeForm.code}
                onChange={(e) => setCodeForm({ ...codeForm, code: e.target.value.toUpperCase() })}
                placeholder="CODE"
                maxLength={20}
                className="col-span-2 sm:col-span-1 px-3 py-2 border border-gray-300 rounded-lg text-sm uppercase"
              />
              <select
                value={codeForm.kind}
                onChange={(e) => setCodeForm({ ...codeForm, kind: e.target.value })}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
              >
                <option value="percent">% off</option>
                <option value="fixed">₦ off</option>
              </select>
              <input
                type="number" min="1"
                value={codeForm.value}
                onChange={(e) => setCodeForm({ ...codeForm, value: e.target.value })}
                placeholder={codeForm.kind === 'percent' ? 'e.g. 20' : 'e.g. 1000'}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
              <input
                type="number" min="1"
                value={codeForm.maxUses}
                onChange={(e) => setCodeForm({ ...codeForm, maxUses: e.target.value })}
                placeholder="Max uses (optional)"
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
              <input
                type="date"
                value={codeForm.expires}
                onChange={(e) => setCodeForm({ ...codeForm, expires: e.target.value })}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
                title="Last day (optional)"
              />
            </div>
            <button
              onClick={createCode}
              disabled={savingCode || !codeForm.code || !codeForm.value}
              className="px-4 py-2 bg-green-500 text-white rounded-lg text-sm font-semibold hover:bg-green-600 disabled:opacity-50"
            >
              {savingCode ? 'Saving...' : 'Create code'}
            </button>

            {codes.length > 0 && (
              <div className="mt-4 space-y-2">
                {codes.map(c => (
                  <div key={c.code} className="flex items-center justify-between gap-3 border border-gray-200 rounded-lg px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900 font-mono">{c.code}</p>
                      <p className="text-xs text-gray-500">
                        {c.kind === 'percent' ? `${c.value}% off` : `₦${Number(c.value).toLocaleString()} off`}
                        {' · '}used {c.used || 0}{c.maxUses ? ` of ${c.maxUses}` : ''}
                        {c.expiresAt ? ` · ends ${new Date(c.expiresAt).toLocaleDateString()}` : ''}
                      </p>
                    </div>
                    <button
                      onClick={() => toggleCode(c)}
                      className={`flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        c.active === false ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      {c.active === false ? 'Turn on' : 'Turn off'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ✅ Tier Breakdown, shown when event has tiers (never for free registration) */}
        {hasTierData && stats.tierBreakdown.length > 0 && (
          <div className="bg-white rounded-xl p-6 shadow-sm mb-6">
            <div className="flex items-center gap-2 mb-4">
              <Layers size={20} className="text-cyan-600" />
              <h2 className="text-lg font-bold text-gray-900">Ticket Tiers Breakdown</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {stats.tierBreakdown.map((tier, i) => (
                <div key={i} className="border-2 border-gray-100 rounded-xl p-4">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-bold text-gray-800">{tier.name}</span>
                    <span className="text-xs bg-cyan-100 text-cyan-700 px-2 py-0.5 rounded-full font-semibold">
                      {tier.sold} sold
                    </span>
                  </div>
                  <div className="space-y-1.5 text-sm">
                    <div className="flex justify-between text-gray-600">
                      <span>Checked in:</span>
                      <span className="font-semibold text-green-600">
                        {tier.checkedIn} / {tier.sold}
                      </span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>Revenue:</span>
                      <span className="font-bold text-cyan-600">₦{tier.revenue.toLocaleString()}</span>
                    </div>
                  </div>
                  {/* Progress bar */}
                  <div className="mt-3 bg-gray-100 rounded-full h-1.5">
                    <div
                      className="bg-green-500 h-1.5 rounded-full transition-all"
                      style={{ width: `${tier.sold > 0 ? (tier.checkedIn / tier.sold) * 100 : 0}%` }}
                    />
                  </div>
                  <p className="text-xs text-gray-400 mt-1">
                    {tier.sold > 0 ? Math.round((tier.checkedIn / tier.sold) * 100) : 0}% checked in
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ✅ Vendor Stands, organizer's stand builder + application review */}
        <div className="mb-6">
          <VendorStandsManager event={event} onEventUpdate={setEvent} manageKey={event.manageKey} />
        </div>

        {/* ✅ NEW, Resend Ticket Emails. Some registrants never receive
            their email (full inbox, spam folder, mistyped address). This
            re-sends tickets to everyone, or just the ones that failed. */}
        <div className="bg-white rounded-xl p-6 shadow-sm mb-6 border-2 border-cyan-100">
          <div className="flex items-start justify-between flex-wrap gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Mail size={20} className="text-cyan-600" />
                <h2 className="text-lg font-bold text-gray-900">Resend Ticket Emails</h2>
              </div>
              <p className="text-sm text-gray-500">
                Some guests never get their email (full inbox, spam folder, a typo). Send everyone their ticket again, or use the mail button on a row to fix one address.
              </p>
              {failedEmailCount > 0 && (
                <p className="text-sm text-red-600 mt-1">
                  ⚠️ {failedEmailCount} registration{failedEmailCount !== 1 ? 's' : ''} had an email that failed to send.
                </p>
              )}
            </div>
            <div className="flex gap-2 flex-wrap">
              {sentTodayCount > 0 && remainingCount > 0 && (
                <button
                  onClick={() => handleResendAll('remaining')}
                  disabled={resend?.running}
                  className="px-4 py-2.5 bg-gray-900 text-white rounded-xl text-sm font-bold hover:bg-gray-800 transition disabled:opacity-50"
                >
                  Send to remaining ({remainingCount})
                </button>
              )}
              {failedEmailCount > 0 && (
                <button
                  onClick={() => handleResendAll('failed')}
                  disabled={resend?.running}
                  className="px-4 py-2.5 border-2 border-red-200 text-red-600 rounded-xl text-sm font-bold hover:bg-red-50 transition disabled:opacity-50"
                >
                  Retry failed ({failedEmailCount})
                </button>
              )}
              <button
                onClick={() => handleResendAll('all')}
                disabled={resend?.running || resendableCount === 0}
                className="flex items-center gap-2 px-5 py-2.5 bg-cyan-500 text-white rounded-xl text-sm font-bold hover:bg-cyan-600 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Send size={16} /> Resend to all ({resendableCount})
              </button>
            </div>
          </div>

          {resend && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <div className="flex items-center justify-between text-sm mb-2">
                <span className="font-semibold text-gray-800">
                  {resend.running ? 'Sending…' : resend.stopped ? 'Stopped' : 'Finished'}, {resend.done} of {resend.total}
                </span>
                {resend.running && (
                  <button onClick={() => { stopResendRef.current = true; }} className="text-xs font-bold text-red-600 hover:underline">
                    Stop
                  </button>
                )}
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-cyan-500 transition-all"
                  style={{ width: `${resend.total ? (resend.done / resend.total) * 100 : 0}%` }}
                />
              </div>
              <p className="text-xs text-gray-500 mt-2">
                ✅ {resend.sent} sent
                {resend.skipped > 0 && ` · ${resend.skipped} skipped (no email)`}
                {resend.failed.length > 0 && ` · ❌ ${resend.failed.length} failed`}
              </p>
              {resend.running && (
                <p className="text-xs text-amber-600 mt-1">Keep this tab open until it finishes.</p>
              )}
              {resend.failed.length > 0 && (
                <div className="mt-3 bg-red-50 border border-red-100 rounded-lg p-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-bold text-red-700">Could not send to:</p>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(resend.failed.map(f => f.email).filter(Boolean).join('\n'));
                        toast.success('Emails copied');
                      }}
                      className="text-xs font-bold text-red-700 hover:underline"
                    >
                      Copy emails
                    </button>
                  </div>
                  <ul className="space-y-1 max-h-40 overflow-y-auto">
                    {resend.failed.map(f => (
                      <li key={f.ticketId} className="text-xs text-red-800">
                        <strong>{f.name || 'Guest'}</strong>, {f.email || 'no email'}{f.error ? ` (${f.error})` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Search and Filter */}
        <div className="bg-white rounded-xl p-6 shadow-sm mb-6">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
              <input
                type="text"
                placeholder="Search by name, email, phone number, or ticket ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent"
              />
            </div>
            <div className="flex items-center gap-2">
              <Filter size={20} className="text-gray-400" />
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent"
              >
                <option value="all">All Status</option>
                <option value="checked-in">Checked In</option>
                <option value="not-checked-in">Not Checked In</option>
              </select>
            </div>
            {/* ✅ Tier filter, only shown when tickets have tier data */}
            {hasTierData && (
              <div className="flex items-center gap-2">
                <Layers size={18} className="text-gray-400" />
                <select
                  value={filterTier}
                  onChange={(e) => setFilterTier(e.target.value)}
                  className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-cyan-400 focus:border-transparent"
                >
                  <option value="all">All Tiers</option>
                  {uniqueTiers.map(tier => (
                    <option key={tier} value={tier}>{tier}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Tickets that need the organizer's attention */}
        {tickets.some(t => t.flagged) && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm font-bold text-amber-800">
              {tickets.filter(t => t.flagged).length} ticket{tickets.filter(t => t.flagged).length === 1 ? '' : 's'} need a look
            </p>
            <ul className="mt-2 space-y-1">
              {tickets.filter(t => t.flagged).map(t => (
                <li key={t.id} className="text-xs text-amber-800">
                  <span className="font-semibold">{t.buyerName}</span> ({t.ticketId}): {FLAG_REASONS[t.flagged] || 'Flagged at purchase'}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Tickets Table */}
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Ticket ID</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Buyer Info</th>
                  {/* ✅ NEW, one column per custom question, so every
                      attendee's answers are visible directly in the table
                      without needing to click anything */}
                  {(event.customQuestions || []).length > 0 && (event.customQuestions || []).map(q => (
                    <th key={q.id} className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider max-w-[160px]">
                      {q.label}
                    </th>
                  ))}
                  {/* ✅ Tier column, shown when tickets have tier data */}
                  {hasTierData && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Tier</th>
                  )}
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {isFreeRegistration ? 'Group Size' : 'Quantity'}
                  </th>
                  {/* ✅ "Total Paid" column hidden entirely for free registration, always ₦0, pure noise */}
                  {!isFreeRegistration && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Total Paid</th>
                  )}
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {isFreeRegistration ? 'Registered On' : 'Purchase Date'}
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Action</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {filteredTickets.length === 0 ? (
                  <tr>
                    <td colSpan={
                      2 // Ticket ID + Buyer Info
                      + (event.customQuestions || []).length
                      + (hasTierData ? 1 : 0)
                      + 1 // Quantity/Group Size
                      + (!isFreeRegistration ? 1 : 0) // Total Paid
                      + 2 // Date + Status
                      + 1 // Action
                    } className="px-6 py-12 text-center text-gray-500">
                      {searchTerm || filterStatus !== 'all' || filterTier !== 'all'
                        ? 'No tickets match your search'
                        : (isFreeRegistration ? 'No registrations yet' : 'No tickets sold yet')}
                    </td>
                  </tr>
                ) : (
                  filteredTickets.map((ticket) => {
                    // ✅ NEW, per-ticket "checked in" reads as "today"
                    // for multi-day events, "ever" for single-day ones.
                    const checkedInNow = isCheckedInNow(ticket);
                    return (
                    <tr key={ticket.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm font-mono font-semibold text-cyan-600">
                          {ticket.ticketId}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div>
                          <p className="text-sm font-medium text-gray-900">{ticket.buyerName}</p>
                          <p className="text-xs text-gray-500">{ticket.buyerEmail}</p>
                          {/* ✅ NEW, flags registrations whose email didn't send */}
                          {ticket.emailStatus === 'failed' && (
                            <p className="text-xs text-red-500 mt-0.5" title={ticket.emailError || ''}>⚠️ Email failed to send</p>
                          )}
                          {ticket.flagged && (
                            <p className="text-xs text-amber-600 mt-0.5">⚠️ {FLAG_REASONS[ticket.flagged] || 'Flagged at purchase'}</p>
                          )}
                          {ticket.buyerPhone && (
                            <p className="text-xs text-gray-400">{ticket.buyerPhone}</p>
                          )}
                          {/* ✅ NEW, show guest names inline for free registration group registrations */}
                          {isFreeRegistration && ticket.guests?.length > 0 && (
                            <p className="text-xs text-cyan-600 mt-0.5">
                              + {ticket.guests.map(g => g.name).join(', ')}
                            </p>
                          )}
                        </div>
                      </td>
                      {/* ✅ NEW, one answer cell per custom question, always
                          visible for every attendee (no toggle needed) */}
                      {(event.customQuestions || []).map(q => (
                        <td key={q.id} className="px-6 py-4 max-w-[160px]">
                          <span className="text-sm text-gray-700">
                            {ticket.customAnswers?.[q.id] || <span className="text-gray-300 italic">,</span>}
                          </span>
                        </td>
                      ))}
                      {/* ✅ Tier cell */}
                      {hasTierData && (
                        <td className="px-6 py-4 whitespace-nowrap">
                          {ticket.tierName ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-cyan-100 text-cyan-700">
                              <Layers size={10} />
                              {ticket.tierName}
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400">Standard</span>
                          )}
                        </td>
                      )}
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm font-semibold text-gray-900">
                          {ticket.groupSize || ticket.quantity || 1}
                        </span>
                      </td>
                      {!isFreeRegistration && (
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="text-sm font-semibold text-gray-900">
                            ₦{((ticket.ticketPrice || 0) * (ticket.quantity || 1)).toLocaleString()}
                          </span>
                        </td>
                      )}
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                        {ticket.purchasedAt?.seconds 
                          ? new Date(ticket.purchasedAt.seconds * 1000).toLocaleDateString()
                          : 'N/A'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {checkedInNow ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800">
                            <CheckCircle size={14} />
                            {multiDayEvent ? 'Checked In Today' : 'Checked In'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-yellow-100 text-yellow-800">
                            <XCircle size={14} />
                            {multiDayEvent ? 'Not Checked In Today' : 'Not Checked In'}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleCheckIn(ticket.id, checkedInNow)}
                          className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                            checkedInNow
                              ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                              : 'bg-cyan-500 text-white hover:bg-cyan-600'
                          }`}
                        >
                          {/* ✅ Button reflects group size for free-registration group registrations */}
                          {checkedInNow
                            ? 'Undo'
                            : (isFreeRegistration && (ticket.groupSize || 1) > 1
                                ? `Check In (${ticket.groupSize})`
                                : (multiDayEvent ? 'Check In (Today)' : 'Check In'))}
                        </button>
                        {/* ✅ NEW, resend this person's ticket (or fix a mistyped email) */}
                        <button
                          onClick={() => handleResendOne(ticket)}
                          title="Resend ticket email"
                          aria-label={`Resend ticket email to ${ticket.buyerName}`}
                          className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:text-cyan-600 hover:border-cyan-300 transition"
                        >
                          <Mail size={16} />
                        </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer tip */}
        <div className="mt-6 bg-blue-50 rounded-xl p-4 border border-blue-200">
          <p className="text-sm text-blue-800">
            💡 <strong>Tip:</strong> Use the search bar to quickly find attendees at the door.
            {hasTierData && ' Filter by tier to see specific ticket types.'}
            {isFreeRegistration && ' A "Check In (N)" button means the registration covers a group, confirm everyone listed has arrived before checking in.'}
            {' '}Click "Check In" to mark their arrival. Export the full list as CSV or Excel anytime!
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}