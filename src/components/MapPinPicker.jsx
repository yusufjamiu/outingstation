import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, LocateFixed, X } from 'lucide-react';

const LAGOS = { lat: 6.5244, lng: 3.3792 };

// "Pick on map": opens a map, the person taps or drags the pin, and we hand
// back a Google Maps link for that exact spot. Free map tiles, no API key.
export default function MapPinPicker({ value, onPick, label = 'Pick on map' }) {
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState(null);
  const [locating, setLocating] = useState(false);
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  const startAt = () => {
    const m = (value || '').match(/(?:@|[?&](?:q|query|ll)=)(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    return m ? { lat: parseFloat(m[1]), lng: parseFloat(m[2]) } : null;
  };

  useEffect(() => {
    if (!open || !boxRef.current) return undefined;
    const begin = startAt() || LAGOS;
    const map = L.map(boxRef.current, { zoomControl: true }).setView([begin.lat, begin.lng], startAt() ? 16 : 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    const icon = L.divIcon({
      className: '',
      html: '<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#06b6d4;border:3px solid #fff;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.4)"></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 22],
    });
    const place = (lat, lng) => {
      setPoint({ lat, lng });
      if (markerRef.current) markerRef.current.setLatLng([lat, lng]);
      else {
        markerRef.current = L.marker([lat, lng], { icon, draggable: true }).addTo(map);
        markerRef.current.on('dragend', () => {
          const p = markerRef.current.getLatLng();
          setPoint({ lat: p.lat, lng: p.lng });
        });
      }
    };
    if (startAt()) place(begin.lat, begin.lng);
    map.on('click', (e) => place(e.latlng.lat, e.latlng.lng));
    mapRef.current = { map, place };
    setTimeout(() => map.invalidateSize(), 150);
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const useMyLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (mapRef.current) {
          mapRef.current.map.setView([latitude, longitude], 17);
          mapRef.current.place(latitude, longitude);
        }
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const confirm = () => {
    if (!point) return;
    onPick(`https://www.google.com/maps?q=${point.lat.toFixed(6)},${point.lng.toFixed(6)}`);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-700 hover:bg-cyan-100"
      >
        <MapPin size={14} /> {label}
      </button>

      {open && (
        <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-2xl overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
              <p className="font-bold text-gray-900 text-sm">Tap the map to drop the pin</p>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-full hover:bg-gray-100" aria-label="Close"><X size={18} /></button>
            </div>
            <div ref={boxRef} style={{ height: 380 }} className="w-full" />
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-gray-200">
              <button type="button" onClick={useMyLocation} className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 hover:text-cyan-600">
                <LocateFixed size={14} /> {locating ? 'Finding you...' : 'Use my location'}
              </button>
              <button
                type="button"
                onClick={confirm}
                disabled={!point}
                className="rounded-xl bg-cyan-500 px-5 py-2 text-sm font-bold text-white disabled:opacity-40"
              >
                Use this pin
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
