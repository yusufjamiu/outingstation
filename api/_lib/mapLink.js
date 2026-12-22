// api/_lib/mapLink.js
// Turns a Google Maps link (including short share links like
// maps.app.goo.gl/xxxx) into { lat, lng }. Browsers can't follow those
// redirects themselves (CORS), so the server does it.
// Only Google Maps hosts are followed, so this can't be used to reach
// anything else.

const ALLOWED_HOSTS = [
  'maps.app.goo.gl', 'goo.gl', 'g.co',
  'google.com', 'www.google.com', 'maps.google.com', 'google.com.ng', 'www.google.com.ng',
  'consent.google.com',
];

function parseCoords(url) {
  const patterns = [
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&](?:q|query|ll|destination|daddr)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/,
  ];
  for (const re of patterns) {
    const m = url.match(re);
    if (m) {
      const lat = parseFloat(m[1]);
      const lng = parseFloat(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
    }
  }
  return null;
}

function hostAllowed(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return u.startsWith('https://') && ALLOWED_HOSTS.includes(h);
  } catch {
    return false;
  }
}

export async function resolveMapLink(link) {
  let url = String(link || '').trim();
  if (!hostAllowed(url)) return null;
  const direct = parseCoords(url);
  if (direct) return direct;

  for (let i = 0; i < 5; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    let res;
    try {
      res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 OutingStation' } });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
    const loc = res.headers.get('location');
    if (!loc) return null;
    url = new URL(loc, url).toString();
    if (!hostAllowed(url)) return null;
    // Google sometimes sends a cookie-consent page first; the real map
    // link is inside its "continue" parameter.
    if (new URL(url).hostname === 'consent.google.com') {
      const cont = new URL(url).searchParams.get('continue');
      if (!cont || !hostAllowed(cont)) return null;
      url = cont;
    }
    const p = parseCoords(url);
    if (p) return p;
  }
  return null;
}