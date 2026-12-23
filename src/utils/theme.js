// Light / dark / follow-the-device. Saved in localStorage as "os_theme".
const KEY = 'os_theme';

export function getThemeMode() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function isDarkNow(mode = getThemeMode()) {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

export function applyTheme(mode = getThemeMode()) {
  const dark = isDarkNow(mode);
  document.documentElement.classList.toggle('dark', dark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0E1117' : '#ffffff');
  return dark;
}

export function setThemeMode(mode) {
  try {
    if (mode === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch { /* private mode */ }
  applyTheme(mode);
  window.dispatchEvent(new Event('os-theme-change'));
}

// Follows the device when no choice has been saved.
export function watchSystemTheme() {
  if (!window.matchMedia) return () => {};
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => { if (getThemeMode() === 'system') applyTheme('system'); };
  mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange);
  return () => (mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange));
}
