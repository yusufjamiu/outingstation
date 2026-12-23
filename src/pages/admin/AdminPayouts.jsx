import React, { useState, useEffect } from 'react';
import { collection, query, where, getDocs, doc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import { getBusinessPrivate } from '../../utils/businessPrivate';
import { Wallet, MapPin, Car, CheckCircle2 } from 'lucide-react';

// Money page: payouts to owners and refunds to guests.
//
// Both are fully MANUAL for now, because Paystack isn't activated for
// transfers/refunds yet. The money arrives in OutingStation's own bank
// account, so:
// - PAYOUTS: send the owner's share (ownerPayout) by bank transfer to the
//   account shown, then press "Mark as Paid".
// - REFUNDS: send the guest's refund by bank transfer to the account the
//   guest typed in when cancelling, then press "Mark as Refunded".
//   (Nothing updates this automatically — Paystack isn't involved.)
// - A refund created from an admin dispute decision has no bank details,
//   because the guest never saw the cancel form — email the guest and ask.
// - "Payout already sent" refunds (manual_reconciliation) mean the owner
//   was already paid before the guest cancelled: recover the money from
//   the owner, refund the guest, then mark it refunded.

export default function AdminPayouts() {
  const [tab, setTab] = useState('payouts'); // 'payouts' | 'refunds'
  const [statusView, setStatusView] = useState('owed'); // 'owed' | 'done'
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState('');

  useEffect(() => { loadBookings(); }, [tab]);

  const loadBookings = async () => {
    setLoading(true);
    try {
      if (tab === 'payouts') {
        const snap = await getDocs(query(collection(db, 'bookings'), where('confirmationStatus', '==', 'confirmed')));
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(b => b.payoutStatus === 'manual_pending' || b.payoutStatus === 'paid_out')
          .sort((a, b) => (b.payoutMarkedAt?.seconds || 0) - (a.payoutMarkedAt?.seconds || 0));

        // ✅ NEW — closes the "only shows bank NAME, not the account
        // number" gap. Unlike a refund (which goes back to the guest's
        // original payment method automatically — nothing to look up),
        // a payout genuinely needs admin to see the owner's actual
        // account number to send it manually. Fetched from the SAME
        // businesses/ doc osb_profile_screen.dart's Payout section
        // already writes bankAccountNumber/bankName/accountName to —
        // one fetch per unique agency, not per booking, to avoid
        // hitting Firestore once per row for agencies that appear
        // multiple times in this list.
        const agencyIds = [...new Set(list.map(b => b.agencyId).filter(Boolean))];
        const agencyBankDetails = {};
        await Promise.all(agencyIds.map(async (agencyId) => {
          try {
            const bizDoc = await getDoc(doc(db, 'businesses', agencyId));
            if (bizDoc.exists()) {
              const biz = { ...bizDoc.data(), ...(await getBusinessPrivate(agencyId)) };
              // ✅ FIXED — was substituting the literal string 'Not set'
              // as a stand-in VALUE whenever bankName/bankAccountNumber
              // were missing, which meant the object below was always
              // truthy (the business doc itself exists, even if its
              // bank fields don't) — so the "No bank details on file"
              // warning never actually triggered, and the card showed
              // "Not set — Not set" as if it were real data instead.
              // Now only populates this at all when BOTH fields
              // genuinely have real values — otherwise leaves it
              // undefined, which correctly falls through to the warning.
              if (biz.bankName && biz.bankAccountNumber) {
                agencyBankDetails[agencyId] = {
                  bankName: biz.bankName,
                  accountNumber: biz.bankAccountNumber,
                  accountName: biz.accountName || '',
                };
              }
            }
          } catch (err) {
            console.error(`Failed to load bank details for agency ${agencyId}:`, err);
          }
        }));

        setBookings(list.map(b => ({ ...b, _bankDetails: agencyBankDetails[b.agencyId] || null })));
      } else {
        // ✅ NEW — refunds. No single "== confirmed" filter to start
        // from since a refund can happen on a booking at any
        // confirmation stage; filters directly on refundStatus instead.
        const snap = await getDocs(query(collection(db, 'bookings'), where('refundStatus', 'in', ['manual_pending', 'manual_reconciliation', 'refunded'])));
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.cancelledAt?.seconds || 0) - (a.cancelledAt?.seconds || 0));
        setBookings(list);
      }
    } catch (err) {
      console.error(err);
    }
    setLoading(false);
  };

  const markPayoutPaid = async (bookingId) => {
    if (!window.confirm('Confirm you have ALREADY sent this payment to the owner by bank transfer? This cannot be undone from here.')) return;
    setActingId(bookingId);
    try {
      await updateDoc(doc(db, 'bookings', bookingId), { payoutStatus: 'paid_out', payoutPaidAt: serverTimestamp() });
      setBookings(prev => prev.map(b => b.id === bookingId ? { ...b, payoutStatus: 'paid_out' } : b));
    } catch (err) {
      console.error(err);
      alert('Failed to update. Please try again.');
    }
    setActingId('');
  };

  // Refunds are sent by hand from your bank, so this button is the only
  // way a refund is recorded as done — see the file-level comment.
  const markRefundDone = async (bookingId) => {
    if (!window.confirm('Confirm you have ALREADY sent this refund to the guest by bank transfer? This cannot be undone from here.')) return;
    setActingId(bookingId);
    try {
      await updateDoc(doc(db, 'bookings', bookingId), { refundStatus: 'refunded', refundedAt: serverTimestamp() });
      setBookings(prev => prev.map(b => b.id === bookingId ? { ...b, refundStatus: 'refunded' } : b));
    } catch (err) {
      console.error(err);
      alert('Failed to update. Please try again.');
    }
    setActingId('');
  };

  const isPayouts = tab === 'payouts';
  const owedField = isPayouts ? 'payoutStatus' : 'refundStatus';
  const doneValue = isPayouts ? 'paid_out' : 'refunded';
  const amountField = isPayouts ? 'ownerPayout' : 'refundAmount';

  // A refund is "owed" while it's waiting on you (manual_pending), or
  // while it's blocked because the owner was already paid
  // (manual_reconciliation — needs sorting out with the owner first).
  const isOwed = (b) => isPayouts
    ? b.payoutStatus === 'manual_pending'
    : (b.refundStatus === 'manual_pending' || b.refundStatus === 'manual_reconciliation');
  const visible = bookings.filter(b => statusView === 'owed' ? isOwed(b) : b[owedField] === doneValue);
  const totalOwed = bookings.filter(isOwed).reduce((sum, b) => sum + Number(b[amountField] || 0), 0);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-2">
        <div>
          <h1 className="text-xl font-black text-gray-900 flex items-center gap-2">
            <Wallet size={22} className="text-cyan-500" /> Money
          </h1>
          <p className="text-sm text-gray-500 mt-1">Payouts to owners and refunds to guests. Both are sent by hand from your bank until Paystack is activated.</p>
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        {[['payouts', 'Payouts (to owners)'], ['refunds', 'Refunds (to guests)']].map(([key, label]) => (
          <button
            key={key}
            onClick={() => { setTab(key); setStatusView('owed'); }}
            className={`px-4 py-2 rounded-xl text-sm font-bold transition ${tab === key ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex gap-2 mb-6">
        <button
          onClick={() => setStatusView('owed')}
          className={`px-4 py-2 rounded-xl text-sm font-bold transition ${statusView === 'owed' ? (isPayouts ? 'bg-cyan-500 text-white' : 'bg-red-500 text-white') : 'bg-gray-100 text-gray-600'}`}
        >
          Owed
        </button>
        <button
          onClick={() => setStatusView('done')}
          className={`px-4 py-2 rounded-xl text-sm font-bold transition ${statusView === 'done' ? 'bg-gray-700 text-white' : 'bg-gray-100 text-gray-600'}`}
        >
          {isPayouts ? 'Paid' : 'Refunded'}
        </button>
      </div>

      {statusView === 'owed' && totalOwed > 0 && (
        <div className={`rounded-2xl px-5 py-4 mb-6 border ${isPayouts ? 'bg-cyan-50 border-cyan-200' : 'bg-red-50 border-red-200'}`}>
          <p className={`text-xs font-bold uppercase tracking-wide ${isPayouts ? 'text-cyan-700' : 'text-red-700'}`}>Total currently owed</p>
          <p className={`text-2xl font-black mt-1 ${isPayouts ? 'text-cyan-900' : 'text-red-900'}`}>₦{totalOwed.toLocaleString()}</p>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-gray-400">Loading...</p>
      ) : visible.length === 0 ? (
        <div className="bg-white rounded-3xl border-2 border-gray-100 p-10 text-center">
          <div className="w-14 h-14 bg-gray-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 size={22} className="text-gray-300" />
          </div>
          <h4 className="font-bold text-gray-800 mb-1">{statusView === 'owed' ? 'Nothing owed right now' : 'Nothing marked done yet'}</h4>
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map(b => {
            const isShortlet = b.type === 'shortlet';
            const isActing = actingId === b.id;
            return (
              <div key={b.id} className="bg-white rounded-2xl border-2 border-gray-100 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {isShortlet ? <MapPin size={16} className="text-amber-600" /> : <Car size={16} className="text-cyan-600" />}
                    <div>
                      <p className="font-bold text-gray-900 text-sm">{b.listingTitle}</p>
                      <p className="text-xs text-gray-400">
                        {isPayouts ? (b.agencyName || 'Unknown agency') : b.guestEmail} · {isShortlet ? 'Shortlet' : 'Ride'}
                      </p>
                    </div>
                  </div>
                  <span className={`text-lg font-black flex-shrink-0 ${isPayouts ? 'text-cyan-600' : 'text-red-600'}`}>
                    ₦{Number(b[amountField] || 0).toLocaleString()}
                  </span>
                </div>

                <div className="mt-3 flex items-center gap-4 text-xs text-gray-500">
                  {!isPayouts && <span className="font-mono">{b.paymentReference}</span>}
                  <span className="font-mono text-gray-400">{b.id}</span>
                </div>

                {/* Refunds are sent by bank transfer to the account the
                    GUEST typed in when cancelling. A refund from an admin
                    dispute decision has no details — email the guest. */}
                {!isPayouts && (
                  <div className="mt-2 bg-gray-50 rounded-lg px-3 py-2">
                    {b.refundBankName && b.refundAccountNumber ? (
                      <>
                        <p className="text-xs text-gray-600">
                          <span className="font-semibold text-gray-800">{b.refundBankName}</span> — {b.refundAccountNumber}
                        </p>
                        {b.refundAccountName && (
                          <p className="text-xs text-gray-500 mt-0.5">{b.refundAccountName}</p>
                        )}
                        <p className="text-[11px] text-gray-400 mt-1">Check that the name your bank app shows matches this name before sending.</p>
                      </>
                    ) : (
                      <p className="text-xs text-red-500">
                        No bank details on file. Email the guest and ask for their account number:{' '}
                        <a
                          className="underline"
                          href={`mailto:${b.guestEmail}?subject=${encodeURIComponent('Your OutingStation refund')}&body=${encodeURIComponent('Hello, please reply with your bank name, account number and account name so we can send your refund.')}`}
                        >
                          {b.guestEmail}
                        </a>
                      </p>
                    )}
                    {b.refundStatus === 'manual_reconciliation' && (
                      <p className="text-xs text-red-600 font-semibold mt-2">
                        The owner was already paid before this cancellation. Get the money back from the owner ({b.agencyName || 'unknown agency'}), then refund the guest.
                      </p>
                    )}
                  </div>
                )}

                {/* ✅ NEW — closes the "only shows bank name, not the
                    account number" gap. Unlike a refund, a payout
                    genuinely needs the full account number visible so
                    admin can actually send it manually in Paystack. */}
                {isPayouts && b.disputeStatus === 'reported' && (
                  <p className="mt-2 text-xs font-bold text-red-600 bg-red-50 rounded-lg px-3 py-2">
                    Dispute open on this booking. Do not pay the owner until it is resolved.
                  </p>
                )}
                {isPayouts && b.disputeStatus === 'resolved_refund_guest' && (
                  <p className="mt-2 text-xs font-bold text-red-600 bg-red-50 rounded-lg px-3 py-2">
                    This dispute was resolved in the guest's favour. Do not pay the owner.
                  </p>
                )}
                {isPayouts && (
                  <div className="mt-2 bg-gray-50 rounded-lg px-3 py-2">
                    {b._bankDetails ? (
                      <>
                        <p className="text-xs text-gray-600">
                          <span className="font-semibold text-gray-800">{b._bankDetails.bankName}</span> — {b._bankDetails.accountNumber}
                        </p>
                        {b._bankDetails.accountName && (
                          <p className="text-xs text-gray-500 mt-0.5">{b._bankDetails.accountName}</p>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-red-500">No bank details on file for this agency yet.</p>
                    )}
                  </div>
                )}

                {statusView === 'owed' ? (
                  <button
                    onClick={() => isPayouts ? markPayoutPaid(b.id) : markRefundDone(b.id)}
                    disabled={isActing}
                    className="mt-4 w-full flex items-center justify-center gap-2 bg-emerald-50 text-emerald-700 py-2.5 rounded-xl text-sm font-bold hover:bg-emerald-100 transition disabled:opacity-50"
                  >
                    <CheckCircle2 size={15} /> {isPayouts ? 'Mark as Paid' : 'Mark as Refunded'}
                  </button>
                ) : (
                  <div className="mt-4 bg-gray-50 rounded-xl px-3 py-2.5 flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    <p className="text-xs font-bold text-gray-700">{isPayouts ? 'Marked paid' : 'Refunded'}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}