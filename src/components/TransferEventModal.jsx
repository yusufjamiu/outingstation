import { useState } from 'react';
import { X, ArrowRightLeft } from 'lucide-react';
import { collection, query, where, getDocs, doc, updateDoc, addDoc, arrayUnion, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';

// Admin only. Moves an event to another person by email. Tickets already
// sold stay valid, because tickets point at the event, not at the owner.
export default function TransferEventModal({ event, onClose, onDone }) {
  const { currentUser } = useAuth();
  const [email, setEmail] = useState('');
  const [clearBank, setClearBank] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const oldEmail = (event.organizerEmail || event.submitterEmail || '').trim();
  const hasBank = !!(event.bankAccount && (event.bankAccount.accountNumber || event.bankAccount.accountName));

  const sendEmails = async (payload) => {
    try {
      await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'event_transferred', ...payload }),
      });
    } catch (e) { /* the transfer itself already worked */ }
  };

  const submit = async (e) => {
    e.preventDefault();
    const target = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) { setError('Enter a valid email address.'); return; }
    if (target === oldEmail.toLowerCase()) { setError('This person already owns the event.'); return; }
    if (!window.confirm(`Transfer "${event.title}" to ${target}? The current owner will lose access.`)) return;

    setBusy(true); setError('');
    try {
      const snap = await getDocs(query(collection(db, 'users'), where('email', '==', target)));
      const found = snap.docs[0] ? { id: snap.docs[0].id, ...snap.docs[0].data() } : null;
      const newName = found ? (found.name || found.displayName || found.fullName || target.split('@')[0]) : target.split('@')[0];
      const newEmail = found && found.email ? found.email : target;

      const update = {
        createdBy: found ? found.id : 'admin_approved',
        ownerId: found ? found.id : null,
        userId: found ? found.id : null,
        organizerName: newName,
        organizerEmail: newEmail,
        organizerPhone: (found && (found.phone || found.phoneNumber)) || '',
        submitterEmail: newEmail,
        submittedBy: newName,
        transferredAt: serverTimestamp(),
        transferHistory: arrayUnion({
          fromEmail: oldEmail || '',
          fromUid: event.createdBy || '',
          toEmail: newEmail,
          toUid: found ? found.id : '',
          at: Date.now(),
          by: (currentUser && currentUser.email) || 'admin',
          bankCleared: !!(clearBank && hasBank),
        }),
      };
      if (clearBank && hasBank) update.bankAccount = deleteField();
      await updateDoc(doc(db, 'events', event.id), update);

      // In-app notices (only for people who already have an account)
      const notices = [];
      if (found) {
        notices.push(addDoc(collection(db, 'notifications'), {
          userId: found.id,
          title: 'An event was transferred to you',
          message: `"${event.title}" is now yours to manage. Open Manage Events to see it.${clearBank && hasBank ? ' Add your bank details so you can be paid.' : ''}`,
          type: 'announcement', read: false, createdAt: serverTimestamp(),
        }));
      }
      if (event.createdBy && event.createdBy !== 'admin_approved') {
        notices.push(addDoc(collection(db, 'notifications'), {
          userId: event.createdBy,
          title: 'Your event was transferred',
          message: `"${event.title}" was moved to another organizer by OutingStation. You no longer manage it.`,
          type: 'announcement', read: false, createdAt: serverTimestamp(),
        }));
      }
      await Promise.allSettled(notices);

      const base = { eventTitle: event.title, newOwnerEmail: newEmail, newOwnerName: newName, hasAccount: !!found, bankCleared: !!(clearBank && hasBank) };
      await sendEmails({ ...base, role: 'new', to: newEmail });
      if (oldEmail) await sendEmails({ ...base, role: 'old', to: oldEmail });

      onDone({ ...event, ...update, transferredAt: null });
    } catch (err) {
      setError(err.message || 'Could not transfer the event.');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-2xl w-full max-w-md p-6 shadow-xl">
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-2">
            <ArrowRightLeft size={20} className="text-cyan-600" />
            <h2 className="text-lg font-bold text-gray-900">Transfer event</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-gray-500 hover:text-gray-800"><X size={20} /></button>
        </div>
        <p className="text-sm text-gray-600 mb-1 font-semibold">{event.title}</p>
        <p className="text-xs text-gray-500 mb-4">Current owner: {oldEmail || 'not set'}</p>

        <label className="block text-sm font-medium text-gray-700 mb-1">New owner's email</label>
        <input
          type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com" required autoFocus
          className="w-full px-4 py-3 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400"
        />
        <p className="text-xs text-gray-500 mt-2">If they have no account yet, the event waits for them. It shows up once they sign up with this email.</p>

        {hasBank && (
          <label className="flex items-start gap-2 mt-4 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={clearBank} onChange={(e) => setClearBank(e.target.checked)} className="mt-1 accent-cyan-500" />
            <span>Remove the old owner's bank details. The new owner adds their own. Money from tickets already sold is paid to the new owner's details.</span>
          </label>
        )}

        <ul className="text-xs text-gray-500 mt-4 space-y-1 list-disc pl-4">
          <li>Tickets already sold stay valid.</li>
          <li>The old owner loses access. Both people get an email.</li>
        </ul>

        {error && <p className="text-sm text-red-600 mt-3">{error}</p>}

        <div className="flex gap-3 mt-5">
          <button type="button" onClick={onClose} className="flex-1 py-3 rounded-xl bg-gray-100 text-gray-700 font-semibold">Cancel</button>
          <button type="submit" disabled={busy} className="flex-1 py-3 rounded-xl bg-cyan-500 text-white font-bold disabled:opacity-60">{busy ? 'Transferring...' : 'Transfer'}</button>
        </div>
      </form>
    </div>
  );
}
