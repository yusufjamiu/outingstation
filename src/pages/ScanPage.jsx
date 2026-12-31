import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { ScanLine } from 'lucide-react';
import TicketScanner from '../components/TicketScanner';

// Link for the gate team: /scan/:scanKey. Staff can scan and check guests in,
// and nothing else about the event.
export default function ScanPage() {
  const { scanKey } = useParams();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [bad, setBad] = useState(false);

  useEffect(() => {
    fetch('/api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'scan_stats', scanKey, todayKey: new Date().toLocaleDateString('en-CA') }),
    })
      .then((r) => r.json())
      .then((d) => { if (d && d.success) setTitle(d.title || ''); else setBad(true); })
      .catch(() => setBad(true));
  }, [scanKey]);

  if (open) return <TicketScanner auth={{ scanKey }} eventTitle={title} onClose={() => setOpen(false)} />;

  return (
    <div className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center px-6 text-center">
      <img src="/logo.png" alt="" className="h-10 mb-8 opacity-90" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      <p className="text-sm text-white/60 mb-1">Gate scanner</p>
      <h1 className="text-3xl font-extrabold mb-8">{bad ? 'This link is not valid' : (title || 'Loading...')}</h1>
      {bad ? (
        <p className="text-white/70 max-w-sm">Ask the organizer for a new gate link.</p>
      ) : (
        <button
          onClick={() => setOpen(true)}
          disabled={!title}
          className="flex items-center gap-3 px-8 py-5 rounded-2xl bg-cyan-400 text-gray-900 text-xl font-extrabold disabled:opacity-50"
        >
          <ScanLine size={26} /> Start scanning
        </button>
      )}
    </div>
  );
}
