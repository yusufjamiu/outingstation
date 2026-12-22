// src/components/LocationMapCard.jsx
//
// "Where is it?" card for details pages: a clean map preview with a pin,
// distance from the visitor, estimated walking / driving time, and a
// "Get directions" button (opens Google Maps for the exact route).
//
// Pin source (first match wins):
//  1. coordinates inside the Google Maps link (short share links are
//     resolved by /api/notify -> resolve_map_link)
//  2. the address, looked up on OpenStreetMap (shown as "Approximate")
//  3. nothing found -> the card hides itself. Never a made-up pin.
//
// Walking / driving times are ESTIMATES from straight-line distance.
// Free map tiles (OpenStreetMap + CARTO), no API key.

import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Navigation, Footprints, Car, LocateFixed } from 'lucide-react';

const memoryCache = new Map();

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

async function pointFromLink(link) {
  const direct = parseCoords(link);
  if (direct) return direct;
  if (!/^https:\/\/(maps\.app\.goo\.gl|goo\.gl|g\.co|(www\.)?google\.[a-z.]+)\//i.test(link)) return null;
  try {
    const res = await fetch('/api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'resolve_map_link', url: link }),
    });
    const data = await res.json();
    if (data.success && typeof data.lat === 'number') return { lat: data.lat, lng: data.lng };
  } catch (e) {
    console.warn('Map link lookup failed', e);
  }
  return null;
}

async function pointFromAddress(query) {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ng&q=${encodeURIComponent(query)}`);
    const list = await res.json();
    if (Array.isArray(list) && list.length) return { lat: parseFloat(list[0].lat), lng: parseFloat(list[0].lon) };
  } catch (e) {
    console.warn('Address lookup failed', e);
  }
  return null;
}

function distanceKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function fmtMinutes(mins) {
  const m = Math.max(1, Math.round(mins));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

// Roads are longer than the straight line, so add 30%.
const walkText = (km) => (km > 6 ? 'Too far to walk' : `${fmtMinutes((km * 1.3) / 4.8 * 60)} walk`);
const driveText = (km) => `${fmtMinutes((km * 1.3) / (km < 15 ? 22 : 40) * 60)} drive`;
const distText = (km) => (km < 1 ? `${Math.round(km * 1000)} m away` : `${km.toFixed(km < 10 ? 1 : 0)} km away`);

const pinIcon = (color) =>
  L.divIcon({
    className: '',
    iconSize: [36, 44],
    iconAnchor: [18, 44],
    html: `<svg width="36" height="44" viewBox="0 0 24 30" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))"><path d="M12 0C5.4 0 0 5.2 0 11.7 0 20 12 30 12 30s12-10 12-18.3C24 5.2 18.6 0 12 0z" fill="${color}"/><circle cx="12" cy="11.5" r="4.5" fill="#fff"/></svg>`,
  });

const userIcon = L.divIcon({
  className: '',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
  html: '<div style="width:20px;height:20px;border-radius:50%;background:#2563EB;border:3px solid #fff;box-shadow:0 0 6px rgba(0,0,0,.4)"></div>',
});

export default function LocationMapCard({ mapsLink, address, city, name, accent = '#06B6D4' }) {
  const [dest, setDest] = useState(null); // { lat, lng, exact }
  const [resolving, setResolving] = useState(true);
  const [user, setUser] = useState(null);
  const [locState, setLocState] = useState('idle'); // idle | asking | denied | ready
  const mapEl = useRef(null);
  const mapRef = useRef(null);

  // ── find the pin ──
  useEffect(() => {
    let cancelled = false;
    const key = `${mapsLink || ''}|${address || ''}|${city || ''}|${name || ''}`;
    (async () => {
      if (memoryCache.has(key)) {
        if (!cancelled) { setDest(memoryCache.get(key)); setResolving(false); }
        return;
      }
      let result = null;
      if ((mapsLink || '').trim()) {
        const p = await pointFromLink(mapsLink.trim());
        if (p) result = { ...p, exact: true };
      }
      if (!result) {
        // Try the most specific search first, then looser ones.
        const clean = (v) => (v ? String(v).trim() : '');
        const addr = clean(address);
        const place = clean(name);
        const town = clean(city);
        const noNumber = addr.replace(/^\s*\d+[a-zA-Z]?\s*,?\s*/, '');
        const tries = [
          [addr, town],
          [noNumber, town],
          [place, addr],
          [place, town],
        ]
          .map((parts) => parts.filter(Boolean).join(', '))
          .filter((q, i, a) => q && a.indexOf(q) === i);
        for (const q of tries) {
          const p = await pointFromAddress(q);
          if (p) { result = { ...p, exact: false }; break; }
        }
        // last resort: the town itself, clearly labelled as an area
        if (!result && town) {
          const p = await pointFromAddress(town);
          if (p) result = { ...p, exact: false, area: true };
        }
      }
      memoryCache.set(key, result);
      if (!cancelled) { setDest(result); setResolving(false); }
    })();
    return () => { cancelled = true; };
  }, [mapsLink, address, city, name]);

  // ── where is the visitor ──
  const askLocation = () => {
    if (!navigator.geolocation) { setLocState('denied'); return; }
    setLocState('asking');
    navigator.geolocation.getCurrentPosition(
      (pos) => { setUser({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setLocState('ready'); },
      () => setLocState('denied'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  };

  useEffect(() => {
    // If the visitor already allowed location for this site, use it quietly.
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') askLocation(); }).catch(() => {});
    }
  }, []);

  // ── draw the map ──
  useEffect(() => {
    if (!dest || !mapEl.current) return;
    if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; }
    const map = L.map(mapEl.current, {
      zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false,
      touchZoom: false, boxZoom: false, keyboard: false, attributionControl: true,
    });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      subdomains: 'abcd', maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    }).addTo(map);
    L.marker([dest.lat, dest.lng], { icon: pinIcon(accent) }).addTo(map);
    if (user) {
      L.marker([user.lat, user.lng], { icon: userIcon }).addTo(map);
      map.fitBounds([[dest.lat, dest.lng], [user.lat, user.lng]], { padding: [48, 48], maxZoom: 16 });
    } else {
      map.setView([dest.lat, dest.lng], 15);
    }
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, [dest, user, accent]);

  if (resolving || !dest) return null;

  const km = user ? distanceKm(user, dest) : null;
  const directions = () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`, '_blank', 'noopener');

  return (
    <div className="mt-4 rounded-2xl border border-gray-200 bg-white overflow-hidden">
      <div className="relative cursor-pointer" onClick={directions}>
        <div ref={mapEl} style={{ height: 190, width: '100%' }} />
        {!dest.exact && (
          <span className="absolute top-2 left-2 z-[500] bg-white/90 text-gray-600 text-[11px] font-semibold px-2.5 py-1 rounded-full">
            {dest.area ? 'Approximate area' : 'Approximate location'}
          </span>
        )}
      </div>
      <div className="p-4">
        {km != null ? (
          <>
            <p className="font-extrabold text-gray-900">{distText(km)}</p>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <div className="flex items-center gap-2 bg-gray-100 rounded-xl px-3 py-2 text-sm font-semibold text-gray-700">
                <Footprints size={16} /> <span className="truncate">{walkText(km)}</span>
              </div>
              <div className="flex items-center gap-2 bg-gray-100 rounded-xl px-3 py-2 text-sm font-semibold text-gray-700">
                <Car size={16} /> <span className="truncate">{driveText(km)}</span>
              </div>
            </div>
            <p className="text-[11px] text-gray-400 mt-1.5">Times are estimates. Tap Get directions for the exact route.</p>
          </>
        ) : locState === 'asking' ? (
          <p className="text-sm text-gray-500">Finding your distance...</p>
        ) : (
          <button onClick={askLocation} className="flex items-center gap-2 text-sm font-bold" style={{ color: accent }}>
            <LocateFixed size={16} />
            {locState === 'denied' ? 'Location is blocked. Allow it in your browser to see the distance.' : 'Show distance from me'}
          </button>
        )}
        <button
          onClick={directions}
          className="mt-3 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border font-bold text-sm hover:bg-gray-50 transition"
          style={{ color: accent, borderColor: accent }}
        >
          <Navigation size={16} /> Get directions
        </button>
      </div>
    </div>
  );
}