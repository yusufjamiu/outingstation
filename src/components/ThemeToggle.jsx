import { useEffect, useState } from 'react';
import { Sun, Moon, MonitorSmartphone } from 'lucide-react';
import { getThemeMode, setThemeMode } from '../utils/theme';

const ORDER = ['system', 'light', 'dark'];
const LABEL = { system: 'Same as device', light: 'Light', dark: 'Dark' };

// One button that cycles: same as device, light, dark.
export default function ThemeToggle({ className = '', showLabel = false, onColor = false }) {
  const [mode, setMode] = useState(getThemeMode());

  useEffect(() => {
    const sync = () => setMode(getThemeMode());
    window.addEventListener('os-theme-change', sync);
    return () => window.removeEventListener('os-theme-change', sync);
  }, []);

  const next = () => {
    const n = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
    setThemeMode(n);
    setMode(n);
  };

  const Icon = mode === 'dark' ? Moon : mode === 'light' ? Sun : MonitorSmartphone;
  return (
    <button
      type="button"
      onClick={next}
      title={`Appearance: ${LABEL[mode]}`}
      aria-label={`Appearance: ${LABEL[mode]}. Tap to change.`}
      className={`inline-flex items-center gap-2 rounded-full p-2 transition ${onColor ? 'text-white hover:bg-white/10' : 'text-gray-600 hover:bg-gray-100'} ${className}`}
    >
      <Icon size={18} />
      {showLabel && <span className="text-sm font-medium">{LABEL[mode]}</span>}
    </button>
  );
}
