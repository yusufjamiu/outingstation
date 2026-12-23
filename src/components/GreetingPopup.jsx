import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { X } from 'lucide-react';
import { db } from '../firebase';

const SEEN_KEY = 'os_seen_greetings';

function readSeen() {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch { return []; }
}

// Shows the current holiday greeting once per person per greeting.
export default function GreetingPopup() {
  const [greeting, setGreeting] = useState(null);

  useEffect(() => {
    if (window.location.pathname.startsWith('/admin')) return;
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'greetings'), where('active', '==', true)));
        const now = Date.now();
        const seen = readSeen();
        const live = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(g => {
            const s = g.startAt?.toDate ? g.startAt.toDate().getTime() : 0;
            const e = g.endAt?.toDate ? g.endAt.toDate().getTime() : 0;
            return now >= s && now <= e && !seen.includes(g.id);
          })
          .sort((a, b) => (b.startAt?.seconds || 0) - (a.startAt?.seconds || 0));
        if (!cancelled && live.length) setGreeting(live[0]);
      } catch {
        /* greetings are optional, never block the site */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const close = () => {
    if (greeting) {
      try { localStorage.setItem(SEEN_KEY, JSON.stringify([...readSeen(), greeting.id].slice(-30))); } catch { /* ignore */ }
    }
    setGreeting(null);
  };

  if (!greeting) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 px-5" role="dialog" aria-modal="true" aria-label={greeting.title}>
      <div className="relative w-full max-w-sm overflow-hidden rounded-3xl bg-white shadow-2xl">
        <button onClick={close} className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white" aria-label="Close">
          <X size={18} />
        </button>
        {greeting.imageUrl && <img src={greeting.imageUrl} alt="" className="h-56 w-full object-cover" />}
        <div className="px-6 pb-6 pt-5 text-center">
          <h2 className="text-2xl font-extrabold text-gray-900">{greeting.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">{greeting.message}</p>
          {greeting.buttonText && greeting.buttonLink ? (
            <a href={greeting.buttonLink} target="_blank" rel="noreferrer" onClick={close}
              className="mt-5 inline-block w-full rounded-xl bg-cyan-500 py-3 text-sm font-bold text-white">
              {greeting.buttonText}
            </a>
          ) : null}
          <button onClick={close} className="mt-3 w-full py-2 text-sm font-semibold text-gray-500">
            {greeting.buttonText && greeting.buttonLink ? 'Maybe later' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
