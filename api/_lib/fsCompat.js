// Server-side Firestore access for the api/ routes.
//
// WHY THIS FILE EXISTS: the web SDK talks to Firestore as an anonymous
// visitor, so the security rules had to leave money fields on `bookings`
// open to everyone (the webhook and cron could not sign in). Here the
// server signs in as ONE dedicated "server" user instead. The security
// rules (isServer()) then allow ONLY that user to write payment fields.
//
// SETUP (once):
//  1. Firebase Console -> Authentication -> Add user (email + password).
//  2. Vercel env vars: SERVER_EMAIL and SERVER_PASSWORD (that user's login).
//  3. Put that user's UID into firestore.rules (isServer()).
//
// The functions below keep the same names the route files already use, so
// the routes only needed their import line changed.
//
// The folder name starts with an underscore on purpose: Vercel does not
// turn it into an endpoint, so it does NOT count toward the 12-function limit.

import { initializeApp, getApps } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import * as fs from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
export const db = fs.getFirestore(app);
const auth = getAuth(app);

// Signs in once per server instance, then reuses the session.
let authPromise = null;
function ensureAuth() {
  if (auth.currentUser) return Promise.resolve();
  if (!authPromise) {
    const email = process.env.SERVER_EMAIL;
    const password = process.env.SERVER_PASSWORD;
    if (!email || !password) {
      return Promise.reject(new Error('SERVER_EMAIL / SERVER_PASSWORD are not set in Vercel environment variables'));
    }
    authPromise = signInWithEmailAndPassword(auth, email, password)
      .then(() => undefined)
      .catch((err) => { authPromise = null; throw err; });
  }
  return authPromise;
}

// Building queries/refs needs no sign-in, so these are plain re-exports.
export const doc = fs.doc;
export const collection = fs.collection;
export const query = fs.query;
export const where = fs.where;
export const serverTimestamp = fs.serverTimestamp;
export const increment = fs.increment;
export const deleteField = fs.deleteField;

// Anything that actually talks to Firestore signs in first.
export const getDoc = async (...a) => { await ensureAuth(); return fs.getDoc(...a); };
export const getDocs = async (...a) => { await ensureAuth(); return fs.getDocs(...a); };
export const setDoc = async (...a) => { await ensureAuth(); return fs.setDoc(...a); };
export const updateDoc = async (...a) => { await ensureAuth(); return fs.updateDoc(...a); };
export const deleteDoc = async (...a) => { await ensureAuth(); return fs.deleteDoc(...a); };
export const addDoc = async (...a) => { await ensureAuth(); return fs.addDoc(...a); };
export const runTransaction = async (...a) => { await ensureAuth(); return fs.runTransaction(...a); };
