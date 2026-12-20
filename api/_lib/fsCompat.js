// Server-side Firestore access for the api/ routes, using the Firebase
// ADMIN SDK instead of the web (client) SDK.
//
// WHY: the web SDK talks to Firestore as an anonymous visitor, so the
// security rules had to leave money fields on `bookings` open to everyone
// (the webhook and cron could not sign in). The Admin SDK is a trusted
// server identity: it is not subject to the rules, so the rules can now
// be locked down for everyone else.
//
// HOW: this file exposes the same function names the route files already
// use (doc, getDoc, getDocs, updateDoc, query, where, ...) so a route only
// needs its import line changed — the rest of its code stays as it was.
//
// SETUP (once): Vercel env var FIREBASE_SERVICE_ACCOUNT = the full JSON of
// a Firebase service-account key (Firebase Console -> Project settings ->
// Service accounts -> Generate new private key).
//
// The folder name starts with an underscore on purpose: Vercel does not
// turn it into an endpoint, so it does NOT count toward the 12-function limit.

import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

let _db = null;
function getDb() {
  if (_db) return _db;
  let app;
  if (getApps().length) {
    app = getApps()[0];
  } else {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set in Vercel environment variables');
    let sa;
    try {
      sa = JSON.parse(raw);
    } catch {
      // also accept the key pasted as base64
      sa = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    }
    if (sa.private_key) sa.private_key = sa.private_key.replace(/\\n/g, '\n');
    app = initializeApp({ credential: cert(sa) });
  }
  _db = getFirestore(app);
  try { _db.settings({ ignoreUndefinedProperties: true }); } catch { /* already set */ }
  return _db;
}

// Token passed around as `db` — the real handle is fetched lazily so that
// importing this file never throws (e.g. during a build).
export const db = { __adminDb: true };

export const doc = (_db, ...segments) => getDb().doc(segments.join('/'));
export const collection = (_db, ...segments) => getDb().collection(segments.join('/'));
export const where = (field, op, value) => ({ __where: [field, op, value] });
export const query = (coll, ...constraints) =>
  constraints.reduce((q, c) => (c && c.__where ? q.where(...c.__where) : q), coll);

const wrapSnap = (snap) => ({
  id: snap.id,
  ref: snap.ref,
  exists: () => snap.exists,
  data: () => snap.data(),
});

export const getDoc = async (ref) => wrapSnap(await ref.get());
export const getDocs = async (q) => {
  const snap = await q.get();
  const docs = snap.docs.map(wrapSnap);
  return { empty: snap.empty, size: snap.size, docs, forEach: (fn) => docs.forEach(fn) };
};

export const setDoc = (ref, data, options) => (options ? ref.set(data, options) : ref.set(data));
export const updateDoc = (ref, data) => ref.update(data);
export const deleteDoc = (ref) => ref.delete();
export const addDoc = (coll, data) => coll.add(data);

export const serverTimestamp = () => FieldValue.serverTimestamp();
export const increment = (n) => FieldValue.increment(n);

export const runTransaction = (_db, fn) =>
  getDb().runTransaction((t) =>
    fn({
      get: async (ref) => wrapSnap(await t.get(ref)),
      update: (ref, data) => t.update(ref, data),
      set: (ref, data, options) => (options ? t.set(ref, data, options) : t.set(ref, data)),
      delete: (ref) => t.delete(ref),
    })
  );