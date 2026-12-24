// Sends a change from the private manage page to the server, which checks
// the manage key before changing anything (see api/_lib/manageEvent.js).
export async function manageWrite(manageKey, action, payload) {
  const res = await fetch('/api/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'manage_event', manageKey, action, payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message || 'Could not save');
  return data;
}
