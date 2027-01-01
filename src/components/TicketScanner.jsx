import { useState, useEffect, useRef, useCallback } from 'react';
import jsQR from 'jsqr';
import { X, CheckCircle, AlertTriangle, XCircle, Phone, Mail, Users, Undo2, ScanLine, Keyboard } from 'lucide-react';

// Full-screen gate scanner. Used on the organizer's manage page and on the
// gate team link (/scan/:scanKey). Everything goes through /api/notify, which
// checks the key and decides what the ticket status is.

const todayKey = () => new Date().toLocaleDateString('en-CA');

async function scanCall(auth, type, extra = {}) {
  const res = await fetch('/api/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, ...auth, todayKey: todayKey(), ...extra }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message || 'Could not reach the server. Check your internet.');
  return data;
}

// Short sounds so staff can scan without reading the screen.
let audioCtx = null;
function tone(freqs, ms = 140) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    let t = audioCtx.currentTime;
    freqs.forEach((f) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      o.connect(g).connect(audioCtx.destination);
      o.start(t);
      o.stop(t + ms / 1000 + 0.02);
      t += ms / 1000;
    });
  } catch (e) { /* sound is a bonus only */ }
}
const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } };
const feedback = (kind) => {
  if (kind === 'good') { tone([880, 1320], 110); buzz(60); }
  else if (kind === 'warn') { tone([660, 520], 160); buzz([80, 60, 80]); }
  else { tone([220, 180], 220); buzz([200, 80, 200]); }
};

const BANNERS = {
  valid:       { tone: 'good', bg: 'bg-green-600', Icon: CheckCircle, title: 'Valid ticket' },
  checked:     { tone: 'good', bg: 'bg-green-600', Icon: CheckCircle, title: 'Checked in' },
  used:        { tone: 'warn', bg: 'bg-amber-500', Icon: AlertTriangle, title: 'Ticket already used' },
  wrong_day:   { tone: 'warn', bg: 'bg-amber-500', Icon: AlertTriangle, title: 'Wrong day' },
  expired:     { tone: 'bad',  bg: 'bg-red-600',   Icon: XCircle, title: 'Ticket expired' },
  wrong_event: { tone: 'bad',  bg: 'bg-red-600',   Icon: XCircle, title: 'Wrong event' },
  cancelled:   { tone: 'bad',  bg: 'bg-red-600',   Icon: XCircle, title: 'Ticket cancelled' },
  not_found:   { tone: 'bad',  bg: 'bg-red-600',   Icon: XCircle, title: 'Ticket not found' },
};

function timeText(ms) {
  if (!ms) return '';
  try { return new Date(ms).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }); } catch (e) { return ''; }
}

export default function TicketScanner({ auth, onClose, eventTitle }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const lastScanRef = useRef({ code: '', at: 0 });
  const busyRef = useRef(false);
  const autoTimerRef = useRef(null);

  const [camError, setCamError] = useState('');
  const [counts, setCounts] = useState(null); // { total, inside }
  const [multiDay, setMultiDay] = useState(false);
  const [phase, setPhase] = useState('scanning'); // scanning | loading | result
  const [res, setRes] = useState(null); // lookup result
  const [checked, setChecked] = useState(false);
  const [admitCount, setAdmitCount] = useState(1);
  const [manual, setManual] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [err, setErr] = useState('');
  const [working, setWorking] = useState(false);
  const [auto, setAuto] = useState(() => {
    try { return localStorage.getItem('osScanAuto') === '1'; } catch (e) { return false; }
  });
  const autoRef = useRef(auto);
  useEffect(() => { autoRef.current = auto; try { localStorage.setItem('osScanAuto', auto ? '1' : '0'); } catch (e) { /* ignore */ } }, [auto]);

  const authRef = useRef(auth);
  authRef.current = auth;

  const loadStats = useCallback(async () => {
    try {
      const s = await scanCall(authRef.current, 'scan_stats');
      setCounts({ total: s.total, inside: s.inside });
      setMultiDay(!!s.multiDay);
    } catch (e) { /* the counter is a bonus */ }
  }, []);

  useEffect(() => { loadStats(); }, [loadStats]);

  // ---- camera ----
  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
  }, []);

  const handleCode = useCallback(async (raw) => {
    const code = String(raw || '').trim();
    if (!code || busyRef.current) return;
    const now = Date.now();
    if (lastScanRef.current.code === code && now - lastScanRef.current.at < 3000) return;
    lastScanRef.current = { code, at: now };
    busyRef.current = true;
    setErr(''); setChecked(false); setPhase('loading');
    try {
      const r = await scanCall(authRef.current, 'scan_lookup', { code });
      if (r.counts) setCounts(r.counts);
      if (r.multiDay !== undefined) setMultiDay(!!r.multiDay);
      setRes(r);
      const remaining = r.ticket ? Math.max(1, r.ticket.quantity - r.ticket.admitted) : 1;
      setAdmitCount(remaining);
      setPhase('result');
      const b = BANNERS[r.result] || BANNERS.not_found;
      feedback(b.tone);
      // Auto mode: a valid ticket is checked in straight away.
      if (autoRef.current && r.result === 'valid') {
        try {
          const c = await scanCall(authRef.current, 'scan_checkin', { code, count: remaining });
          if (c.counts) setCounts(c.counts);
          setRes((prev) => ({ ...prev, result: c.result, ticket: c.ticket || prev.ticket }));
          setChecked(true);
          feedback('good');
          autoTimerRef.current = setTimeout(() => nextScan(), 3000);
        } catch (e) { setErr(e.message); }
      }
    } catch (e) {
      setErr(e.message);
      setRes(null);
      setPhase('result');
      feedback('bad');
    } finally {
      busyRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startCamera = useCallback(async () => {
    setCamError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current;
      if (!v) return;
      v.srcObject = stream;
      await v.play();
      // Ask the camera to keep refocusing, so a QR held close becomes sharp fast.
      try {
        const track = stream.getVideoTracks()[0];
        const caps = track.getCapabilities ? track.getCapabilities() : {};
        if (caps.focusMode && caps.focusMode.includes('continuous')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        }
      } catch (e) { /* not supported, fine */ }
      // The phone's own QR reader is far better than jsQR, so use it when the
      // browser has one, and keep jsQR as the backup.
      let detector = null;
      try {
        if (typeof window.BarcodeDetector !== 'undefined') detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch (e) { detector = null; }
      let last = 0;
      let working = false;
      const loop = (ts) => {
        rafRef.current = requestAnimationFrame(loop);
        if (ts - last < 150) return;
        last = ts;
        if (busyRef.current || working || !v.videoWidth) return;
        working = true;
        const finish = () => { working = false; };
        const viaJsQR = () => {
          const c = canvasRef.current;
          if (!c) return;
          const w = Math.min(960, v.videoWidth);
          const h = Math.round((v.videoHeight / v.videoWidth) * w);
          c.width = w; c.height = h;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(v, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          let code = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (!code) {
            // Second try: the middle of the picture at full detail
            const cw = Math.round(v.videoWidth * 0.6);
            const ch = Math.round(v.videoHeight * 0.6);
            const sw = Math.min(cw, 900);
            const sh = Math.round((ch / cw) * sw);
            c.width = sw; c.height = sh;
            const ctx2 = c.getContext('2d', { willReadFrequently: true });
            ctx2.drawImage(v, Math.round((v.videoWidth - cw) / 2), Math.round((v.videoHeight - ch) / 2), cw, ch, 0, 0, sw, sh);
            const img2 = ctx2.getImageData(0, 0, sw, sh);
            code = jsQR(img2.data, sw, sh, { inversionAttempts: 'attemptBoth' });
          }
          if (code && code.data) handleCode(code.data);
        };
        if (detector) {
          detector.detect(v).then((found) => {
            if (found && found.length && found[0].rawValue) handleCode(found[0].rawValue);
            else viaJsQR();
          }).catch(() => { try { viaJsQR(); } catch (e) { /* ignore */ } }).finally(finish);
        } else {
          try { viaJsQR(); } catch (e) { /* ignore */ }
          finish();
        }
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (e) {
      setCamError('The camera is blocked or not available. Allow camera access in your browser, or type the ticket code below.');
      setShowManual(true);
    }
  }, [handleCode]);

  useEffect(() => {
    if (phase === 'scanning') startCamera();
    return () => { stopCamera(); };
  }, [phase, startCamera, stopCamera]);

  useEffect(() => () => { clearTimeout(autoTimerRef.current); stopCamera(); }, [stopCamera]);

  function nextScan() {
    clearTimeout(autoTimerRef.current);
    setRes(null); setChecked(false); setErr(''); setManual('');
    lastScanRef.current = { code: '', at: 0 };
    setPhase('scanning');
  }

  async function doCheckIn() {
    if (!res || !res.ticket || working) return;
    setWorking(true); setErr('');
    try {
      const c = await scanCall(authRef.current, 'scan_checkin', { code: res.ticket.id, count: admitCount });
      if (c.counts) setCounts(c.counts);
      if (c.changed === false) {
        setRes((prev) => ({ ...prev, result: c.result }));
        setErr('This ticket was just checked in on another phone.');
        feedback('warn');
      } else {
        setRes((prev) => ({ ...prev, result: c.result, ticket: c.ticket || prev.ticket }));
        setChecked(true);
        feedback('good');
      }
    } catch (e) { setErr(e.message); feedback('bad'); }
    setWorking(false);
  }

  async function doUndo() {
    if (!res || !res.ticket || working) return;
    setWorking(true); setErr('');
    try {
      const c = await scanCall(authRef.current, 'scan_undo', { code: res.ticket.id, count: admitCount });
      if (c.counts) setCounts(c.counts);
      setRes((prev) => ({ ...prev, result: c.result, ticket: c.ticket || prev.ticket }));
      setChecked(false);
      const remaining = c.ticket ? Math.max(1, c.ticket.quantity - c.ticket.admitted) : 1;
      setAdmitCount(remaining);
      clearTimeout(autoTimerRef.current);
    } catch (e) { setErr(e.message); }
    setWorking(false);
  }

  const t = res && res.ticket;
  const bannerKey = checked ? 'checked' : (res ? res.result : null);
  const banner = bannerKey ? BANNERS[bannerKey] : null;
  const remaining = t ? t.quantity - t.admitted : 0;
  const usedTitle = res && res.result === 'used' && !checked
    ? (res.scope === 'today' ? 'Ticket already used today' : 'Ticket already used')
    : null;

  return (
    <div className="fixed inset-0 z-[100] bg-gray-950 text-white flex flex-col">
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
        <div className="min-w-0">
          <p className="text-xs text-white/60 truncate">{eventTitle || 'Scan tickets'}</p>
          <p className="text-lg font-bold leading-tight">
            {counts ? `${counts.inside} of ${counts.total} in` : 'Scan tickets'}
            {multiDay && counts ? <span className="text-xs font-medium text-white/60 ml-2">today</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer select-none">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-cyan-400 w-4 h-4" />
            Auto check-in
          </label>
          <button onClick={onClose} className="p-2 rounded-full bg-white/10 hover:bg-white/20" aria-label="Close scanner"><X size={20} /></button>
        </div>
      </div>

      {phase !== 'result' && (
        <div className="flex-1 flex flex-col">
          <div className="relative flex-1 bg-black overflow-hidden">
            <video ref={videoRef} playsInline muted className="absolute inset-0 w-full h-full object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="relative w-64 h-64 sm:w-72 sm:h-72 rounded-3xl shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]">
                {['top-0 left-0 border-t-4 border-l-4 rounded-tl-2xl', 'top-0 right-0 border-t-4 border-r-4 rounded-tr-2xl', 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl'].map((c) => (
                  <span key={c} className={`absolute w-10 h-10 border-cyan-400 ${c}`} />
                ))}
                {phase === 'scanning' && !camError && <span className="absolute left-2 right-2 h-0.5 bg-cyan-400/80 shadow-[0_0_12px_3px_rgba(34,211,238,0.7)] animate-[scanline_2s_ease-in-out_infinite]" />}
              </div>
            </div>
            {phase === 'loading' && (
              <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                <p className="text-lg font-semibold animate-pulse">Checking ticket...</p>
              </div>
            )}
            {camError && (
              <div className="absolute inset-x-4 top-4 bg-amber-500 text-black text-sm rounded-xl p-3">{camError}</div>
            )}
            <p className="absolute bottom-4 inset-x-0 text-center text-sm text-white/80">Point the camera at the guest's QR code</p>
          </div>

          <div className="p-4 bg-gray-900 border-t border-white/10">
            {!showManual ? (
              <button onClick={() => setShowManual(true)} className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-white/10 text-sm font-semibold">
                <Keyboard size={18} /> Type the ticket code instead
              </button>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); handleCode(manual); }} className="flex gap-2">
                <input
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                  placeholder="Ticket code"
                  autoCapitalize="characters"
                  className="flex-1 px-4 py-3 rounded-xl bg-white text-gray-900 text-base outline-none"
                />
                <button type="submit" className="px-5 py-3 rounded-xl bg-cyan-500 text-gray-900 font-bold">Check</button>
              </form>
            )}
          </div>
        </div>
      )}

      {phase === 'result' && (
        <div className="flex-1 overflow-y-auto bg-gray-100 text-gray-900">
          {banner && (
            <div className={`${banner.bg} text-white px-5 pt-6 pb-9 flex items-center gap-4 rounded-b-3xl`}>
              <span className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center flex-shrink-0"><banner.Icon size={38} /></span>
              <div className="min-w-0">
                <p className="text-2xl font-extrabold leading-tight">{usedTitle || banner.title}</p>
                {res && res.result === 'used' && !checked && res.lastCheckInAt ? (
                  <p className="text-sm text-white/90 mt-1">Checked in at {timeText(res.lastCheckInAt)}</p>
                ) : null}
                {res && res.result === 'wrong_day' && res.allowedText ? (
                  <p className="text-sm text-white/90 mt-1">Valid on: {res.allowedText}</p>
                ) : null}
                {res && res.result === 'wrong_event' ? <p className="text-sm text-white/90 mt-1">This ticket is for a different event.</p> : null}
                {res && res.result === 'not_found' ? <p className="text-sm text-white/90 mt-1">Check the code and try again.</p> : null}
                {!res && err ? <p className="text-sm text-white/90 mt-1">{err}</p> : null}
              </div>
            </div>
          )}

          {t && (
            <div className="px-4 pb-4 -mt-5 relative space-y-3">
              <div className="bg-white rounded-3xl p-5 shadow-md">
                <div className="flex items-center gap-4">
                  <span className="w-14 h-14 rounded-2xl bg-cyan-100 text-cyan-800 font-extrabold text-xl flex items-center justify-center flex-shrink-0">
                    {String(t.name || '?').split(' ').filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || '?'}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs text-gray-500">Guest</p>
                    <p className="text-xl font-extrabold leading-tight break-words">{t.name || 'No name'}</p>
                  </div>
                </div>
                <div className="mt-4 space-y-2 text-base">
                  {t.phone ? (
                    <a href={`tel:${t.phone}`} className="flex items-center gap-3 bg-gray-50 rounded-xl px-3 py-2.5 text-gray-800"><Phone size={18} className="text-cyan-600 flex-shrink-0" />{t.phone}</a>
                  ) : null}
                  {t.email ? (
                    <p className="flex items-center gap-3 bg-gray-50 rounded-xl px-3 py-2.5 text-gray-800 break-all"><Mail size={18} className="text-cyan-600 flex-shrink-0" />{t.email}</p>
                  ) : null}
                  {!t.phone && !t.email ? <p className="text-sm text-gray-400">No phone or email on this ticket</p> : null}
                </div>
                <div className="mt-4 flex flex-wrap gap-2 text-sm">
                  {t.tier ? <span className="px-3 py-1 rounded-full bg-cyan-100 text-cyan-800 font-semibold">{t.tier}</span> : null}
                  <span className="px-3 py-1 rounded-full bg-gray-100 text-gray-700 font-semibold flex items-center gap-1"><Users size={14} />{t.quantity} {t.quantity === 1 ? 'person' : 'people'}</span>
                  {t.quantity > 1 ? <span className="px-3 py-1 rounded-full bg-gray-100 text-gray-700 font-semibold">{t.admitted} of {t.quantity} in</span> : null}
                </div>
                {t.guests && t.guests.length > 0 ? (
                  <div className="mt-3">
                    <p className="text-xs text-gray-500 mb-1">Other guests</p>
                    <div className="flex flex-wrap gap-2">{t.guests.map((g, i) => <span key={i} className="px-3 py-1 rounded-full bg-gray-100 text-sm">{g}</span>)}</div>
                  </div>
                ) : null}
              </div>

              {err ? <p className="text-sm text-red-600 bg-red-50 rounded-xl p-3">{err}</p> : null}

              {res && res.result === 'valid' && !checked && (
                <>
                  {remaining > 1 && (
                    <div className="bg-white rounded-2xl p-4 shadow-sm flex items-center justify-between">
                      <p className="font-semibold">How many are coming in now?</p>
                      <div className="flex items-center gap-3">
                        <button onClick={() => setAdmitCount((n) => Math.max(1, n - 1))} className="w-10 h-10 rounded-full bg-gray-100 text-xl font-bold">-</button>
                        <span className="text-xl font-extrabold w-6 text-center">{admitCount}</span>
                        <button onClick={() => setAdmitCount((n) => Math.min(remaining, n + 1))} className="w-10 h-10 rounded-full bg-gray-100 text-xl font-bold">+</button>
                      </div>
                    </div>
                  )}
                  <button onClick={doCheckIn} disabled={working} className="w-full py-5 rounded-2xl bg-green-600 text-white text-xl font-extrabold shadow-lg shadow-green-600/30 flex items-center justify-center gap-2 disabled:opacity-60">
                    <CheckCircle size={24} />{working ? 'Checking in...' : `Check in${remaining > 1 ? ` ${admitCount}` : ''}`}
                  </button>
                </>
              )}

              {checked && (
                <button onClick={doUndo} disabled={working} className="w-full py-3 rounded-2xl bg-white text-gray-700 font-semibold flex items-center justify-center gap-2 border border-gray-200">
                  <Undo2 size={18} /> Undo check-in
                </button>
              )}
            </div>
          )}

          <div className="p-4 pt-0">
            <button onClick={nextScan} className="w-full py-4 rounded-2xl bg-cyan-500 text-gray-900 text-lg font-extrabold flex items-center justify-center gap-2">
              <ScanLine size={22} /> Scan next ticket
            </button>
          </div>
        </div>
      )}

      <style>{`@keyframes scanline{0%{top:6%}50%{top:90%}100%{top:6%}}`}</style>
    </div>
  );
}
