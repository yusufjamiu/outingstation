import { doc, getDoc, setDoc, updateDoc, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

// Bank and ID details live in a private document under each business:
// businesses/{id}/private/details. Only the owner, admin and the server can read it.
export const PRIVATE_FIELDS = [
  'bankAccountNumber', 'bankCode', 'bankName', 'accountName',
  'govIdUrl', 'cacUrl', 'recipientLastAccountNumber',
];

export const privateRef = (businessId) => doc(db, 'businesses', businessId, 'private', 'details');

export async function getBusinessPrivate(businessId) {
  try {
    const snap = await getDoc(privateRef(businessId));
    return snap.exists() ? snap.data() : {};
  } catch {
    return {};
  }
}

// Adds the private fields onto each business so existing screens keep working.
export async function mergePrivate(list) {
  const extras = await Promise.all(list.map(b => getBusinessPrivate(b.id)));
  return list.map((b, i) => ({ ...b, ...extras[i] }));
}

export async function savePrivate(businessId, data) {
  await setDoc(privateRef(businessId), { ...data, updatedAt: serverTimestamp() }, { merge: true });
}

// Admin only: moves any bank/ID details still sitting on the public business
// document into the private one. Quietly does nothing when there is nothing to move.
export async function moveLegacyToPrivate(list) {
  for (const b of list) {
    const found = PRIVATE_FIELDS.filter(f => b[f] !== undefined && b[f] !== null);
    if (found.length === 0) continue;
    const priv = {};
    const wipe = {};
    try {
      const existing = await getBusinessPrivate(b.id);
      found.forEach(f => { if (existing[f] === undefined) priv[f] = b[f]; wipe[f] = deleteField(); });
      if (Object.keys(priv).length) {
        await setDoc(privateRef(b.id), { ...priv, updatedAt: serverTimestamp() }, { merge: true });
      }
      await updateDoc(doc(db, 'businesses', b.id), wipe);
    } catch (e) {
      console.error('Could not secure business', b.id, e);
    }
  }
}
