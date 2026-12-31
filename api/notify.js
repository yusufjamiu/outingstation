// api/notify.js
//
// ✅ CONSOLIDATED, this file replaces four separate routes:
// notify-dispute.js, notify-dispute-resolved.js,
// notify-business-approved.js, and notify-driver-assigned.js.
//
// Why: Vercel's Hobby plan hard-caps a deployment at 12 Serverless
// Functions. Every file under api/ counts as one, and this project
// crossed that limit (16 files, confirmed via the actual Vercel error:
// "No more than 12 Serverless Functions can be added to a Deployment on
// the Hobby plan"). These four files were all doing the same underlying
// thing, build an HTML email, send it via nodemailer, with different
// templates. Merging them into one file dispatching on a `type` field
// keeps every email exactly as it was, just under one roof instead of
// four, freeing up 3 function slots for what's still coming
// (transfer.js's logic, folded into refund.js rather than as a new
// file, and the two cron jobs still ahead).
//
// Callers: update each call site to POST to /api/notify with the
// appropriate `type` added to the existing body, nothing else about
// the request shape changes. See the bottom of this file for the exact
// type values.

import nodemailer from 'nodemailer';

// ⚠️ ASSUMPTION, carried over unchanged from notify-dispute.js: matches
// the Reply-To address already used in paystack-webhook.js's booking
// confirmation emails. Change here if the real admin inbox differs.
const ADMIN_EMAIL = 'admin@outingstation.com';

// ⚠️ FIXED, renamed the destructured param from `type` to `bookingType`
// to avoid colliding with the outer dispatch `type` field
// ('dispute_reported' etc.) that selects WHICH email to send. The
// original four separate files each safely used `type` for the
// booking's own type ('shortlet'/'ride') since there was no dispatch
// field to collide with; merging them into one dispatcher creates that
// collision, so callers now send this as `bookingType` instead. See the
// call-site updates in my_bookings_screen.dart /
// osb_bookings_screen.dart / OSBDashboard.jsx.
function buildDisputeReportedEmail({ bookingId, listingTitle, guestEmail, amount, disputeReason, bookingType }) {
  return {
    to: ADMIN_EMAIL,
    from: `"OutingStation Alerts" <${process.env.GMAIL_USER}>`,
    subject: `🚨 Dispute reported, ${listingTitle || 'Booking'}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
        <div style="background: #FEF2F2; border: 2px solid #FCA5A5; border-radius: 12px; padding: 20px;">
          <p style="margin: 0 0 4px; color: #991B1B; font-weight: 800; font-size: 13px; text-transform: uppercase; letter-spacing: 1px;">Dispute Reported</p>
          <h2 style="margin: 0 0 16px; color: #7F1D1D; font-size: 18px;">${listingTitle || 'Booking'}</h2>
          <table cellpadding="0" cellspacing="0" style="width: 100%; font-size: 13px; color: #374151;">
            <tr><td style="padding: 4px 0; font-weight: 700;">Booking Type:</td><td>${bookingType === 'shortlet' ? 'Shortlet' : 'Ride'}</td></tr>
            <tr><td style="padding: 4px 0; font-weight: 700;">Booking ID:</td><td style="font-family: monospace;">${bookingId}</td></tr>
            <tr><td style="padding: 4px 0; font-weight: 700;">Guest:</td><td>${guestEmail || 'Unknown'}</td></tr>
            <tr><td style="padding: 4px 0; font-weight: 700;">Amount:</td><td>₦${Number(amount || 0).toLocaleString()}</td></tr>
          </table>
          <div style="margin-top: 16px; padding: 14px; background: white; border-radius: 8px;">
            <p style="margin: 0 0 4px; font-weight: 700; font-size: 12px; color: #991B1B;">Guest's Message:</p>
            <p style="margin: 0; font-size: 13px; color: #374151;">${disputeReason}</p>
          </div>
          <p style="margin: 16px 0 0; font-size: 12px; color: #991B1B;">
            This booking's payout is held until resolved. Review it in the admin dashboard.
          </p>
        </div>
      </div>
    `,
  };
}

function buildDisputeResolvedEmail({ bookingId, listingTitle, guestEmail, amount, decision }) {
  const isRefund = decision === 'resolved_refund_guest';
  return {
    to: guestEmail,
    from: `"OutingStation" <${process.env.GMAIL_USER}>`,
    subject: isRefund ? `✅ Refund approved, ${listingTitle}` : `Your dispute has been reviewed, ${listingTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
        <div style="background: ${isRefund ? '#EFF6FF' : '#F0FDF4'}; border-radius: 16px; padding: 24px;">
          <h2 style="margin: 0 0 12px; color: #0F172A; font-size: 18px;">${listingTitle}</h2>
          <p style="margin: 0 0 16px; font-size: 14px; color: #374151; line-height: 1.6;">
            ${isRefund
              ? `We've reviewed the issue you reported and approved a refund of ₦${Number(amount || 0).toLocaleString()}. It will be processed back to your original payment method.`
              : `We've reviewed the issue you reported. After looking into it, we've released the booking as completed and the host's payment has been approved.`}
          </p>
          <p style="margin: 0; font-size: 12px; color: #64748B;">
            Questions about this decision? Reply to this email or reach us in the app.
          </p>
        </div>
      </div>
    `,
  };
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function buildClaimDecidedEmail({ claimantEmail, claimantName, placeTitle, approved }) {
  const place = escHtml(placeTitle);
  const name = escHtml(claimantName || 'there');
  return {
    to: claimantEmail,
    from: `"OutingStation" <${process.env.GMAIL_USER}>`,
    subject: approved ? `✅ ${placeTitle} is now yours on OutingStation` : `Update on your claim for ${placeTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
        <div style="background: #ECFEFF; border-radius: 16px; padding: 28px;">
          <h1 style="margin: 0 0 10px; color: #0F172A; font-size: 22px;">${approved ? 'Your claim was approved 🎉' : 'Your claim was not approved'}</h1>
          <p style="margin: 0 0 12px; color: #475569; font-size: 14px;">Hi ${name},</p>
          <p style="margin: 0; color: #334155; font-size: 14px; line-height: 1.6;">
            ${approved
              ? `<strong>${place}</strong> is now linked to your account. Open OutingStation to update its photos, details and contacts any time.`
              : `We could not confirm that you own <strong>${place}</strong>. If you think this is a mistake, reply to this email with proof of ownership and we will look again.`}
          </p>
        </div>
      </div>`,
  };
}

function buildBusinessApprovedEmail({ ownerEmail, businessName, businessType }) {
  const isListingType = businessType === 'Shortlet' || businessType === 'Ride Provider';
  const nextStepLabel = businessType === 'Shortlet'
    ? 'add your first property listing'
    : businessType === 'Ride Provider'
    ? 'add your first vehicle'
    : 'set up your pricing and business hours';
  return {
    to: ownerEmail,
    from: `"OutingStation Business" <${process.env.GMAIL_USER}>`,
    subject: `✅ ${businessName} is approved!`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
        <div style="background: #ECFEFF; border-radius: 16px; padding: 28px; text-align: center;">
          <p style="margin: 0 0 6px; color: #0891B2; font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 1.5px;">OutingStation Business</p>
          <h1 style="margin: 0 0 8px; color: #0F172A; font-size: 24px;">You're approved! 🎉</h1>
          <p style="margin: 0 0 20px; color: #475569; font-size: 14px;">
            <strong>${businessName}</strong> is now live on OutingStation.
          </p>
          <div style="background: white; border-radius: 12px; padding: 18px; text-align: left;">
            <p style="margin: 0; font-size: 13px; color: #334155; line-height: 1.6;">
              Open the app and head to OSB to ${nextStepLabel}${isListingType ? ', guests can book it the moment it goes live' : ''}.
            </p>
          </div>
        </div>
      </div>
    `,
  };
}

function buildEventTransferredEmail({ role, to, eventTitle, newOwnerName, hasAccount, bankCleared }) {
  const title = escHtml(eventTitle);
  const isNew = role === 'new';
  const body = isNew
    ? `<p style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.6;"><strong>${title}</strong> has been transferred to you. You can now manage it, check guests in and see sales.</p>
       <p style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.6;">${hasAccount ? 'Open <strong>Manage Events</strong> in the OutingStation app or on the website to see it.' : 'Create an OutingStation account with this email address and the event will appear in <strong>Manage Events</strong>.'}</p>
       ${bankCleared ? '<p style="margin:0;color:#334155;font-size:14px;line-height:1.6;">Please add your own bank details so your payout can be sent to you. Money from tickets already sold is paid to your details.</p>' : ''}`
    : `<p style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.6;"><strong>${title}</strong> has been moved to another organizer by OutingStation. You no longer manage this event.</p>
       <p style="margin:0;color:#334155;font-size:14px;line-height:1.6;">If you think this is a mistake, reply to this email.</p>`;
  return {
    to,
    from: `"OutingStation" <${process.env.GMAIL_USER}>`,
    subject: isNew ? `An event was transferred to you: ${eventTitle}` : `Your event was transferred: ${eventTitle}`,
    html: `<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
      <div style="background:#ECFEFF;border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 14px;color:#0F172A;font-size:22px;">${isNew ? 'Event transferred to you' : 'Event transferred'}</h1>
        ${body}
      </div></div>`,
  };
}

function buildContentReportedEmail({ reason, poster, caption }) {
  return {
    to: ADMIN_EMAIL,
    from: `"OutingStation" <${process.env.GMAIL_USER}>`,
    subject: `A Moment was reported: ${reason || "No reason"}`,
    html: `<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
      <div style="background:#FEF2F2;border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 14px;color:#0F172A;font-size:22px;">A Moment was reported</h1>
        <p style="margin:0 0 8px;color:#334155;font-size:14px;line-height:1.6;"><strong>Reason:</strong> ${escHtml(reason || 'No reason given')}</p>
        <p style="margin:0 0 8px;color:#334155;font-size:14px;line-height:1.6;"><strong>Posted by:</strong> ${escHtml(poster || 'Unknown')}</p>
        <p style="margin:0 0 16px;color:#334155;font-size:14px;line-height:1.6;"><strong>Caption:</strong> ${escHtml((caption || '(none)').slice(0, 200))}</p>
        <a href="https://www.outingstation.com/admin/reports" style="display:inline-block;background:#0891B2;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:10px;">Review in Admin</a>
      </div></div>`,
  };
}

function buildDriverAssignedEmail({ guestEmail, listingTitle, driverName, driverPhone }) {
  return {
    to: guestEmail,
    from: `"OutingStation" <${process.env.GMAIL_USER}>`,
    subject: `🚗 Your driver is assigned, ${listingTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
        <div style="background: #EFF6FF; border-radius: 16px; padding: 24px;">
          <p style="margin: 0 0 4px; color: #1D4ED8; font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 1px;">Driver Assigned</p>
          <h2 style="margin: 0 0 16px; color: #0F172A; font-size: 18px;">${listingTitle}</h2>
          <div style="background: white; border-radius: 12px; padding: 16px;">
            <p style="margin: 0 0 4px; font-size: 15px; font-weight: 700; color: #0F172A;">${driverName}</p>
            <p style="margin: 0; font-size: 14px; color: #475569;">${driverPhone || ''}</p>
          </div>
          <p style="margin: 16px 0 0; font-size: 12px; color: #64748B;">
            View full trip details anytime under Profile → My Bookings in the app.
          </p>
        </div>
      </div>
    `,
  };
}

// NEW, alerts admin when someone submits an event, place, or any listing
// for review. Recipient is always the fixed admin inbox (never taken from
// the request), and every submitted value is HTML-escaped so a listing
// title can't inject markup into the email.
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildListingSubmittedEmail({ listingKind, title, submittedBy, submitterEmail, city, listingId, ownedByUser }) {
  const kind = esc(listingKind || 'Listing');
  return {
    to: ADMIN_EMAIL, // replaced with the full admin list in the handler
    from: `"OutingStation Alerts" <${process.env.GMAIL_USER}>`,
    subject: `🆕 New ${listingKind || 'listing'} submitted, ${String(title || 'Untitled').slice(0, 80)}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
        <div style="background: #ECFEFF; border: 2px solid #A5F3FC; border-radius: 12px; padding: 20px;">
          <p style="margin: 0 0 4px; color: #0891B2; font-weight: 800; font-size: 13px; text-transform: uppercase; letter-spacing: 1px;">New ${kind} submitted</p>
          <h2 style="margin: 0 0 16px; color: #0F172A; font-size: 18px;">${esc(title || 'Untitled')}</h2>
          <table cellpadding="0" cellspacing="0" style="width: 100%; font-size: 13px; color: #374151;">
            <tr><td style="padding: 4px 0; font-weight: 700; width: 120px;">Type:</td><td>${kind}</td></tr>
            <tr><td style="padding: 4px 0; font-weight: 700;">Submitted by:</td><td>${esc(submittedBy || 'Unknown')}</td></tr>
            <tr><td style="padding: 4px 0; font-weight: 700;">Email:</td><td>${esc(submitterEmail || 'Unknown')}</td></tr>
            ${city ? `<tr><td style="padding: 4px 0; font-weight: 700;">City:</td><td>${esc(city)}</td></tr>` : ''}
            ${ownedByUser === false ? `<tr><td style="padding: 4px 0; font-weight: 700;">Ownership:</td><td>Listed by a user, not theirs (claimable later)</td></tr>` : ''}
            ${listingId ? `<tr><td style="padding: 4px 0; font-weight: 700;">ID:</td><td style="font-family: monospace;">${esc(listingId)}</td></tr>` : ''}
          </table>
          <p style="margin: 16px 0 0; font-size: 12px; color: #0E7490;">
            Open the admin dashboard to review and approve it.
          </p>
        </div>
      </div>
    `,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { type } = req.body;

  // Map link lookup shares this route too (turns a Google Maps share link
  // into coordinates for the map card on the website).
  if (type === 'resolve_map_link') {
    try {
      const { resolveMapLink } = await import('./_lib/mapLink.js');
      const point = await resolveMapLink(req.body.url);
      return res.status(200).json({ success: !!point, ...(point || {}) });
    } catch (err) {
      console.error('❌ resolve_map_link error:', err);
      return res.status(200).json({ success: false });
    }
  }

  // Changes from the private manage page (checked against the manage key)
  if (type === 'manage_event') {
    try {
      const { handleManageEvent } = await import('./_lib/manageEvent.js');
      const out = await handleManageEvent(req.body);
      return res.status(out.status).json(out.json);
    } catch (err) {
      console.error('❌ manage_event error:', err);
      return res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
    }
  }

  // Gate scanner: look up a ticket and check guests in
  if (typeof type === 'string' && type.startsWith('scan_')) {
    try {
      const { handleScan } = await import('./_lib/scanner.js');
      const out = await handleScan(req.body);
      return res.status(out.status).json(out.json);
    } catch (err) {
      console.error('❌ scanner error:', err);
      return res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
    }
  }

  // Taken dates for the booking screens (bookings themselves are private)
  if (type === 'taken_dates') {
    try {
      const { handleTakenDates } = await import('./_lib/availability.js');
      const out = await handleTakenDates(req.body);
      return res.status(out.status).json(out.json);
    } catch (err) {
      console.error('❌ taken_dates error:', err);
      return res.status(500).json({ success: false });
    }
  }

  // Book a Ride: alerts, safety emails, reports, ratings, driver fee
  if (typeof type === 'string' && (type.startsWith('ride_') || type === 'driver_fee_verify')) {
    try {
      const { handleRides } = await import('./_lib/rides.js');
      const out = await handleRides(req.body);
      return res.status(out.status).json(out.json);
    } catch (err) {
      console.error('❌ rides error:', err);
      return res.status(500).json({ success: false });
    }
  }

  // Discount codes share this route (keeps us under Vercel's 12-function limit)
  if (typeof type === 'string' && type.startsWith('discount_')) {
    try {
      const { handleDiscount } = await import('./_lib/discounts.js');
      const out = await handleDiscount(req.body);
      return res.status(out.status).json(out.json);
    } catch (err) {
      console.error('❌ discount error:', err);
      return res.status(500).json({ success: false, valid: false, message: 'Something went wrong. Try again.' });
    }
  }

  try {
    let email;
    switch (type) {
      case 'dispute_reported': {
        const { bookingId, disputeReason } = req.body;
        if (!bookingId || !disputeReason) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        email = buildDisputeReportedEmail(req.body);
        break;
      }
      case 'dispute_resolved': {
        const { bookingId, guestEmail, decision } = req.body;
        if (!bookingId || !guestEmail || !decision) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        email = buildDisputeResolvedEmail(req.body);
        break;
      }
      case 'business_approved': {
        const { ownerEmail, businessName } = req.body;
        if (!ownerEmail || !businessName) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        email = buildBusinessApprovedEmail(req.body);
        break;
      }
      case 'claim_decided': {
        const { claimantEmail, placeTitle } = req.body;
        if (!claimantEmail || !placeTitle) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        email = buildClaimDecidedEmail(req.body);
        break;
      }
      case 'driver_assigned': {
        const { guestEmail, driverName } = req.body;
        if (!guestEmail || !driverName) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        email = buildDriverAssignedEmail(req.body);
        break;
      }
      case 'event_transferred': {
        const { to, eventTitle, role } = req.body;
        const okMail = typeof to === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) && to.length < 120;
        if (!okMail || typeof eventTitle !== 'string' || !eventTitle || eventTitle.length > 200 || (role !== 'new' && role !== 'old')) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        // Only send for an event that was really just transferred to/from this address
        try {
          const { db, collection, query, where, getDocs } = await import('./_lib/fsCompat.js');
          const snap = await getDocs(query(collection(db, 'events'), where('title', '==', eventTitle)));
          const now = Date.now();
          const real = snap.docs.some((d) => {
            const h = d.data().transferHistory;
            const last = Array.isArray(h) && h.length ? h[h.length - 1] : null;
            if (!last || now - (last.at || 0) > 10 * 60 * 1000) return false;
            const want = role === 'new' ? last.toEmail : last.fromEmail;
            return typeof want === 'string' && want.toLowerCase() === to.toLowerCase();
          });
          if (!real) return res.status(200).json({ success: false });
        } catch (err) {
          console.error('transfer check failed:', err.message);
          return res.status(200).json({ success: false });
        }
        email = buildEventTransferredEmail(req.body);
        break;
      }
      case 'content_reported': {
        const { reportId } = req.body;
        if (typeof reportId !== 'string' || !reportId || reportId.length > 60) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        let report;
        try {
          const { db, doc, getDoc, updateDoc } = await import('./_lib/fsCompat.js');
          const ref = doc(db, 'reported_content', reportId);
          const snap = await getDoc(ref);
          if (!snap.exists()) return res.status(200).json({ success: false });
          report = snap.data();
          const created = report.createdAt && report.createdAt.toMillis ? report.createdAt.toMillis() : 0;
          if (report.emailedAt || Date.now() - created > 10 * 60 * 1000) {
            return res.status(200).json({ success: false });
          }
          let poster = '';
          let caption = '';
          try {
            const o = await getDoc(doc(db, 'outings', String(report.outingId || '')));
            if (o.exists()) {
              poster = o.data().posterName || '';
              caption = o.data().caption || '';
            }
          } catch (e) {}
          report = { ...report, poster, caption };
          try { await updateDoc(ref, { emailedAt: Date.now() }); } catch (e) {}
        } catch (err) {
          console.error('report check failed:', err.message);
          return res.status(200).json({ success: false });
        }
        email = buildContentReportedEmail(report);
        break;
      }
      case 'listing_submitted': {
        const { title } = req.body;
        if (!title) {
          return res.status(400).json({ error: 'Missing required fields' });
        }
        email = buildListingSubmittedEmail(req.body);
        // Every admin gets it automatically: anyone whose user doc has
        // role == "admin" (same rule the Firestore rules use), plus the
        // main inbox. If the lookup fails, the main inbox still gets it.
        try {
          const { db, collection, query, where, getDocs } = await import('./_lib/fsCompat.js');
          const snap = await getDocs(query(collection(db, 'users'), where('role', '==', 'admin')));
          const emails = new Set([ADMIN_EMAIL]);
          snap.forEach((d) => {
            const e = d.data().email;
            if (typeof e === 'string' && e.includes('@')) emails.add(e.trim().toLowerCase());
          });
          email.to = [...emails];
        } catch (err) {
          console.error('Could not load admin list, sending to main inbox only:', err.message);
        }
        break;
      }
      default:
        return res.status(400).json({ error: `Unknown notification type: ${type}` });
    }

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    });

    await transporter.sendMail({
      from: email.from,
      to: email.to,
      subject: email.subject,
      html: email.html,
    });

    console.log(`✅ Notification sent (${type}) to: ${[].concat(email.to).join(', ')}`);
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error(`❌ notify.js error (type: ${type}):`, error);
    // ✅ Still 200, not 500, matches every one of the four original
    // files' behavior: whatever Firestore write triggered this
    // notification already succeeded independently. A failed email
    // shouldn't read to the caller as "the underlying action failed,"
    // since it didn't.
    return res.status(200).json({ success: false, emailFailed: true });
  }
}

// ─── Call shapes, one per type ──────────────────────────────────────────
// { type: 'dispute_reported', bookingId, listingTitle, guestEmail, amount, disputeReason, bookingType }
// { type: 'dispute_resolved', bookingId, listingTitle, guestEmail, amount, decision }
// { type: 'business_approved', ownerEmail, businessName, businessType }
// { type: 'driver_assigned', guestEmail, listingTitle, driverName, driverPhone }
// { type: 'listing_submitted', listingKind, title, submittedBy, submitterEmail, city, listingId, ownedByUser }