// Manage links read like "/manage/8th-annual-symposium-0b96fd7e0ec0":
// the event name, then the first 12 characters of the secret key.
// The full 32-character link keeps working too.
export function manageLink(ev, origin = 'https://www.outingstation.com') {
  const key = ev && ev.manageKey;
  if (!key) return null;
  return ev.slug ? `${origin}/manage/${ev.slug}-${key.slice(0, 12)}` : `${origin}/manage/${key}`;
}

export function manageLinkPath(ev) {
  const key = ev && ev.manageKey;
  if (!key) return '';
  return ev.slug ? `/manage/${ev.slug}-${key.slice(0, 12)}` : `/manage/${key}`;
}

// Turns what is in the address bar into something we can look up.
// Returns { full } for the old 32-character link, { prefix } for the new one.
export function parseManageParam(param) {
  const p = (param || '').trim();
  if (/^[0-9a-f]{32}$/i.test(p)) return { full: p };
  const tail = p.split('-').pop();
  if (/^[0-9a-f]{10,31}$/i.test(tail)) return { prefix: tail.toLowerCase() };
  return { full: p };
}
