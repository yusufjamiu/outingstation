// Moves bank and ID details out of the public business document into
// businesses/{id}/private/details. Safe to run many times.
import { db, doc, collection, getDocs, getDoc, setDoc, updateDoc, serverTimestamp, deleteField } from './fsCompat.js';

export const PRIVATE_FIELDS = ['bankAccountNumber', 'bankCode', 'bankName', 'accountName', 'govIdUrl', 'cacUrl', 'recipientLastAccountNumber'];

export async function getBusinessPrivate(businessId) {
  const snap = await getDoc(doc(db, 'businesses', businessId, 'private', 'details'));
  return snap.exists() ? snap.data() : {};
}

export async function sweepBusinessPrivate() {
  const snap = await getDocs(collection(db, 'businesses'));
  let moved = 0;
  for (const d of snap.docs) {
    const data = d.data();
    const found = PRIVATE_FIELDS.filter(f => data[f] !== undefined && data[f] !== null);
    if (found.length === 0) continue;
    const priv = {};
    const wipe = {};
    const existing = await getBusinessPrivate(d.id);
    // Never overwrite a newer private value with an old public one.
    for (const f of found) { if (existing[f] === undefined) priv[f] = data[f]; wipe[f] = deleteField(); }
    if (Object.keys(priv).length) {
      await setDoc(doc(db, 'businesses', d.id, 'private', 'details'), { ...priv, updatedAt: serverTimestamp() }, { merge: true });
    }
    await updateDoc(doc(db, 'businesses', d.id), wipe);
    moved++;
  }
  return moved;
}
