// Which tick a place gets. A place is "Verified Owner" only when an admin
// confirmed the owner (an approved claim or the admin switch).
// Government places get their own tick automatically.
export function placeBadge(place) {
  if (!place) return null;
  if (place.isGovernment === true) return 'government';
  if (place.ownerVerified === true || place.claimedBy) return 'owner';
  return null;
}
