// Shared ticket-email module — used by api/register-free-event.js (the
// first email) and api/resend-tickets.js (organizer-triggered resends), so
// both always send the exact same design.
//
// The leading underscore on the folder keeps Vercel from deploying this as
// its own endpoint.
import nodemailer from 'nodemailer';
import { LOGO_PNG_BASE64 } from './logo-b64.js';

const SITE = 'https://www.outingstation.com';

const esc = (value = '') =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const toJsDate = (raw) => (raw && raw.toDate ? raw.toDate() : new Date(raw));

// ── Days of the event, e.g. [{ n: 1, label: 'Sat, Jan 2' }, { n: 2, label: 'Sun, Jan 3' }]
// Uses the same toLocaleDateString approach as formatEventDate() in
// register-free-event.js so the weekday labels always agree with the
// "Saturday, January 2 – Sunday, January 3, 2027" line.
export function getEventDays(event) {
  const startRaw = event?.date || event?.startDate;
  const endRaw = event?.endDate;
  if (!startRaw) return [];
  const start = toJsDate(startRaw);
  const end = endRaw ? toJsDate(endRaw) : start;
  // compare by calendar day (ignoring time-of-day) so a 9:00 start and a
  // midnight end date still produce every day in between
  const first = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  const days = [];
  // hard cap at 7 days so a bad endDate can never produce a giant email
  for (let d = new Date(first); d <= last && days.length < 7; d.setDate(d.getDate() + 1)) {
    days.push({ n: days.length + 1, label: d.toLocaleDateString('en-US', opts) });
  }
  return days;
}

export function buildTicketEmail(ticket, event, { qrSrc, logoSrc, resent = false } = {}) {
  const verifyUrl = `${SITE}/verify-ticket/${ticket.ticketId}`;
  const days = getEventDays(event);
  const multiDay = days.length > 1;
  const isFree = ticket.isFreeRegistration !== false && !(ticket.totalPaid > 0);
  const idLabel = isFree ? 'REGISTRATION ID' : 'TICKET ID';
  const headline = resent ? 'Your ticket' : isFree ? "You're Registered!" : 'Your ticket is ready!';
  const groupSize = ticket.groupSize || ticket.quantity || 1;
  const venue = event.address || event.location || 'To be announced';

  const guestLines = (ticket.guests || [])
    .map((g) => `<div style="font-size:13px;color:#B8C4C9;padding-top:2px;">+ ${esc(g.name)}</div>`)
    .join('');

  // Compact one-liner for multi-day events (instead of big chips)
  const multiDayNote = multiDay
    ? `<div style="margin-top:8px;font-size:13px;line-height:1.5;color:#7FD6E6;">${days
        .map((d) => `<strong>Day ${d.n}:</strong> ${esc(d.label)}`)
        .join(' &nbsp;&middot;&nbsp; ')}<br><span style="color:#B8C4C9;">Same QR code works every day.</span></div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${esc(headline)}</title>
</head>
<body style="margin:0;padding:0;background:#0B1A1F;font-family:'Segoe UI',Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0B1A1F" style="background:#0B1A1F;">
<tr><td align="center" style="padding:20px 12px;">

  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;border-radius:24px;overflow:hidden;background:#111111;">

    <tr><td bgcolor="#0891B2" align="center" style="background:#0891B2;background-image:linear-gradient(135deg,#06B6D4,#0E7490);padding:22px 20px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;padding-right:8px;"><img src="${logoSrc}" width="26" height="26" alt="" style="display:block;border-radius:7px;"></td>
        <td style="vertical-align:middle;font-size:13px;letter-spacing:2px;font-weight:700;color:#D9F6FB;">OUTINGSTATION</td>
      </tr></table>
      <div style="margin-top:8px;font-size:28px;line-height:1.15;font-weight:800;color:#ffffff;">&#9989; ${esc(headline)}</div>
    </td></tr>

    <tr><td bgcolor="#111111" style="background:#111111;padding:22px 24px 6px;">
      <div style="font-size:21px;line-height:1.25;font-weight:700;color:#ffffff;">${esc(event.title)}</div>
      <div style="margin-top:12px;font-size:15px;line-height:1.5;color:#D5DEE2;">&#128197; ${esc(ticket.eventDate)}</div>
      <div style="margin-top:4px;font-size:15px;line-height:1.5;color:#D5DEE2;">&#128339; ${esc(ticket.eventTime)}${multiDay ? ' each day' : ''}</div>
      <div style="margin-top:4px;font-size:15px;line-height:1.5;color:#D5DEE2;">&#128205; ${esc(venue)}</div>
      ${multiDayNote}
    </td></tr>

    <tr><td bgcolor="#111111" style="background:#111111;padding:14px 24px 0;"><div style="border-top:1px dashed #3A4A50;font-size:0;line-height:0;">&nbsp;</div></td></tr>

    <tr><td bgcolor="#111111" style="background:#111111;padding:16px 24px 8px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:top;padding-right:12px;">
          <div style="background:#16282E;border:1px dashed #06B6D4;border-radius:14px;padding:12px 14px;">
            <div style="font-size:11px;letter-spacing:1.5px;font-weight:700;color:#2BB8D2;">${idLabel}</div>
            <div style="margin-top:3px;font-size:14px;font-weight:700;color:#ffffff;font-family:'Courier New',monospace;white-space:nowrap;">${esc(ticket.ticketId)}</div>
          </div>
          <div style="margin-top:12px;font-size:11px;letter-spacing:1.5px;color:#8FA1A8;">REGISTERED BY</div>
          <div style="font-size:15px;font-weight:700;color:#ffffff;">${esc(ticket.buyerName)}</div>
          ${groupSize > 1 ? `<div style="margin-top:8px;font-size:11px;letter-spacing:1.5px;color:#8FA1A8;">GROUP OF ${groupSize}</div>${guestLines}` : ''}
        </td>
        <td width="150" style="vertical-align:top;text-align:center;width:150px;">
          <div style="display:inline-block;background:#ffffff;border-radius:14px;padding:8px;">
            <img src="${qrSrc}" width="120" height="120" alt="Ticket QR code" style="display:block;">
          </div>
          <div style="margin-top:6px;font-size:12px;color:#8FA1A8;">Scan at the entrance</div>
        </td>
      </tr></table>
    </td></tr>

    <tr><td bgcolor="#111111" align="center" style="background:#111111;padding:6px 24px 16px;">
      <div style="font-size:12px;line-height:1.6;color:#8FA1A8;">QR not showing? <a href="${verifyUrl}" style="color:#2BB8D2;font-weight:700;text-decoration:underline;">Open your ticket online</a></div>
    </td></tr>

    <tr><td bgcolor="#0E7490" align="center" style="background:#0E7490;background-image:linear-gradient(135deg,#0E7490,#06B6D4);padding:14px 20px;">
      <div style="font-size:12px;color:#D9F6FB;">&copy; ${new Date().getFullYear()} OutingStation &middot; Questions? Just reply to this email.</div>
    </td></tr>

  </table>
</td></tr>
</table>
</body>
</html>`;
}

export function buildTicketText(ticket, event) {
  return [
    `${event.title}`,
    `${ticket.eventDate} | ${ticket.eventTime}`,
    `${event.address || event.location || ''}`,
    '',
    `${ticket.isFreeRegistration !== false ? 'Registration' : 'Ticket'} ID: ${ticket.ticketId}`,
    `Registered by: ${ticket.buyerName}`,
    '',
    `Open your ticket (QR code): ${SITE}/verify-ticket/${ticket.ticketId}`,
    '',
    '- OutingStation',
  ].join('\n');
}

// Generates the QR as a PNG buffer so it can be attached inline (cid:) and
// never depends on a third-party image server being reachable. If the
// `qrcode` package isn't installed, returns null and the caller falls back
// to the old api.qrserver.com image.
async function makeQrPng(url) {
  try {
    const mod = await import('qrcode');
    const QRCode = mod.default || mod;
    return await QRCode.toBuffer(url, {
      width: 360,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0A2F3A', light: '#FFFFFF' },
    });
  } catch (err) {
    console.warn('qrcode package unavailable, falling back to hosted QR image:', err.message);
    return null;
  }
}

export function createMailer() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
}

// Sends one ticket email. `to` overrides ticket.buyerEmail (used to fix a
// mistyped address). Throws if the send fails — callers decide what to do.
export async function sendTicketEmail(transporter, ticket, event, { to, resent = false } = {}) {
  const recipient = to || ticket.buyerEmail;
  if (!recipient) throw new Error('No email address on this ticket');

  const verifyUrl = `${SITE}/verify-ticket/${ticket.ticketId}`;
  const qrPng = await makeQrPng(verifyUrl);
  const attachments = [
    { filename: 'logo.png', content: Buffer.from(LOGO_PNG_BASE64, 'base64'), cid: 'oslogo', contentDisposition: 'inline' },
  ];
  let qrSrc;
  if (qrPng) {
    attachments.push({ filename: `ticket-${ticket.ticketId}.png`, content: qrPng, cid: 'ticketqr', contentDisposition: 'inline' });
    qrSrc = 'cid:ticketqr';
  } else {
    qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(verifyUrl)}&color=0A2F3A&bgcolor=ffffff`;
  }

  return transporter.sendMail({
    from: `"OutingStation" <${process.env.GMAIL_USER}>`,
    to: recipient,
    subject: resent ? `Your ticket: ${event.title}` : `✅ You're Registered — ${event.title}`,
    text: buildTicketText(ticket, event),
    html: buildTicketEmail(ticket, event, { qrSrc, logoSrc: 'cid:oslogo', resent }),
    attachments,
  });
}