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
  const idLabel = isFree ? 'Registration ID' : 'Ticket ID';
  const headline = resent ? 'Here is your ticket' : isFree ? "You're registered!" : 'Your ticket is ready';
  const groupSize = ticket.groupSize || ticket.quantity || 1;
  const venue = event.address || event.location || 'To be announced';

  const guestLines = (ticket.guests || [])
    .map((g) => `<div style="padding:2px 0;font-size:14px;color:#3D5F69;">+ ${esc(g.name)}</div>`)
    .join('');

  const dayChips = multiDay
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0 4px;"><tr>${days
        .map(
          (d) => `<td style="padding:0 8px 8px 0;"><div style="background:#E4F7FA;border-radius:12px;padding:8px 14px;">
            <div style="font-size:11px;color:#47A2B6;font-weight:700;">Day ${d.n}</div>
            <div style="font-size:14px;color:#0A2F3A;font-weight:700;">${esc(d.label)}</div></div></td>`
        )
        .join('')}</tr></table>
       <p style="margin:0 0 4px;font-size:13px;color:#3D5F69;line-height:1.5;">This is a ${days.length}-day event. <strong>The same QR code works on every day</strong>, so show it at the entrance each day.</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${esc(headline)}</title>
</head>
<body style="margin:0;padding:0;background:#E4F7FA;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#0A2F3A;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#E4F7FA" style="background:#E4F7FA;">
<tr><td align="center" style="padding:32px 14px;">

  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;border-radius:28px;overflow:hidden;background:#ffffff;box-shadow:0 18px 50px -24px rgba(10,47,58,0.55);">

    <tr><td bgcolor="#0A2F3A" style="background:#0A2F3A;padding:30px 32px 34px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;padding-right:12px;"><img src="${logoSrc}" width="44" height="44" alt="" style="display:block;border-radius:12px;"></td>
        <td style="vertical-align:middle;font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;">OutingStation</td>
      </tr></table>
      <h1 style="margin:26px 0 6px;font-size:32px;line-height:1.1;font-weight:800;color:#5ADAEE;letter-spacing:-0.5px;">${esc(headline)}</h1>
      <p style="margin:0;font-size:16px;line-height:1.4;color:#ffffff;">${esc(event.title)}</p>
    </td></tr>

    <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:28px 32px 6px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="padding:0 0 12px;">
          <div style="font-size:12px;font-weight:700;color:#47A2B6;">Date</div>
          <div style="font-size:16px;font-weight:600;color:#0A2F3A;line-height:1.35;">${esc(ticket.eventDate)}</div>
        </td></tr>
        <tr><td style="padding:0 0 12px;">
          <div style="font-size:12px;font-weight:700;color:#47A2B6;">Time</div>
          <div style="font-size:16px;font-weight:600;color:#0A2F3A;">${esc(ticket.eventTime)}${multiDay ? ' each day' : ''}</div>
        </td></tr>
        <tr><td style="padding:0 0 4px;">
          <div style="font-size:12px;font-weight:700;color:#47A2B6;">Venue</div>
          <div style="font-size:16px;font-weight:600;color:#0A2F3A;line-height:1.35;">${esc(venue)}</div>
        </td></tr>
      </table>
      ${dayChips}
    </td></tr>

    <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:8px 32px 0;"><div style="border-top:2px dashed #BFE6EE;font-size:0;line-height:0;">&nbsp;</div></td></tr>

    <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:22px 32px 8px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:top;padding-right:16px;">
          <div style="background:#E4F7FA;border:2px dashed #5ADAEE;border-radius:16px;padding:14px 16px;">
            <div style="font-size:12px;font-weight:700;color:#47A2B6;">${idLabel}</div>
            <div style="margin-top:2px;font-size:19px;font-weight:800;color:#0A2F3A;font-family:'Courier New',monospace;letter-spacing:0.5px;">${esc(ticket.ticketId)}</div>
          </div>
          <div style="margin-top:16px;font-size:12px;font-weight:700;color:#47A2B6;">Registered by</div>
          <div style="font-size:16px;font-weight:700;color:#0A2F3A;">${esc(ticket.buyerName)}</div>
          ${groupSize > 1 ? `<div style="margin-top:12px;font-size:12px;font-weight:700;color:#47A2B6;">Group of ${groupSize}</div>${guestLines}` : ''}
        </td>
        <td width="170" style="vertical-align:top;text-align:center;width:170px;">
          <div style="display:inline-block;background:#ffffff;border:2px solid #BFE6EE;border-radius:18px;padding:10px;">
            <img src="${qrSrc}" width="140" height="140" alt="Ticket QR code" style="display:block;border-radius:6px;">
          </div>
          <div style="margin-top:8px;font-size:12px;color:#5B7C86;">Scan at the entrance</div>
        </td>
      </tr></table>
    </td></tr>

    <tr><td bgcolor="#ffffff" align="center" style="background:#ffffff;padding:20px 32px 6px;">
      <a href="${verifyUrl}" style="display:inline-block;background:#0A2F3A;color:#5ADAEE;text-decoration:none;font-weight:700;font-size:16px;padding:14px 30px;border-radius:999px;">Open my ticket online</a>
    </td></tr>

    ${groupSize > 1 ? `<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:14px 32px 0;">
      <div style="background:#FFF7E0;border-radius:14px;padding:12px 16px;font-size:13px;line-height:1.55;color:#7A5200;"><strong>Please arrive together.</strong> This registration covers all ${groupSize} people listed above.</div>
    </td></tr>` : ''}

    <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:18px 32px 30px;">
      <div style="font-size:13px;line-height:1.6;color:#3D5F69;">Save this email or take a screenshot of the QR code. If the code does not show, tap <strong>Open my ticket online</strong> and show that page at the entrance.</div>
    </td></tr>

    <tr><td bgcolor="#0A2F3A" align="center" style="background:#0A2F3A;padding:22px 32px;">
      <div style="font-size:13px;color:#ffffff;line-height:1.6;">Questions? Just reply to this email.</div>
      <div style="margin-top:4px;font-size:12px;color:#8FC3CF;">&copy; ${new Date().getFullYear()} OutingStation &middot; <a href="${SITE}" style="color:#5ADAEE;text-decoration:none;">outingstation.com</a></div>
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
