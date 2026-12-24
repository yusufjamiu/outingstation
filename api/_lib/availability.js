// Taken dates for a booking listing (shortlet or ride).
//
// Bookings are private, so the booking screens can no longer read them to
// check availability. They ask the server instead and get back only time
// ranges: no names, phones or amounts. Called from api/notify.js
// (type "taken_dates") so it doesn't use up a Vercel function slot.
import { db, getDocs, collection, query, where } from './fsCompat.js';

const DEFAULT_TRIP_BLOCK_HOURS = 3;

export async function handleTakenDates(body) {
  const listingId = String((body && body.listingId) || '').slice(0, 120);
  if (!listingId) return { status: 400, json: { success: false, message: 'Missing listing' } };

  const snap = await getDocs(query(
    collection(db, 'bookings'),
    where('listingId', '==', listingId),
    where('paymentStatus', '==', 'paid')
  ));

  const toDate = (t) => (t && typeof t.toDate === 'function' ? t.toDate() : null);
  const slots = [];
  snap.docs.forEach((d) => {
    const b = d.data();
    if (b.confirmationStatus === 'cancelled') return;
    const checkIn = toDate(b.checkInDate);
    const checkOut = toDate(b.checkOutDate);
    if (checkIn && checkOut) {
      slots.push({ start: checkIn.toISOString(), end: checkOut.toISOString() });
      return;
    }
    const trip = toDate(b.tripDateTime);
    if (trip) {
      const hours = b.bookingMode === 'hour' ? (Number(b.hours) || 1) : DEFAULT_TRIP_BLOCK_HOURS;
      slots.push({ start: trip.toISOString(), end: new Date(trip.getTime() + hours * 3600000).toISOString() });
    }
  });
  return { status: 200, json: { success: true, slots } };
}
