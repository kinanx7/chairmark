import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useI18n } from './i18n';

const Theme = createContext(null);
const key = 'chairmarks-theme';
const darkPreference = '(prefers-color-scheme: dark)';

function savedTheme() {
  try {
    const theme = localStorage.getItem(key);
    return theme === 'light' || theme === 'dark' ? theme : null;
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(savedTheme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(darkPreference).matches);
  const dark = (preference ?? (systemDark ? 'dark' : 'light')) === 'dark';

  useEffect(() => {
    const media = window.matchMedia(darkPreference);
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#171310' : '#faf9f6');
  }, [dark]);

  function toggle() {
    const next = dark ? 'light' : 'dark';
    setPreference(next);
    try { localStorage.setItem(key, next); } catch { /* Keep the current session preference. */ }
  }

  return <Theme.Provider value={{ dark, toggle }}>{children}</Theme.Provider>;
}

export function ThemeButton() {
  const { t } = useI18n();
  const { dark, toggle } = useContext(Theme);
  const label = t(dark ? 'Switch to light mode' : 'Switch to dark mode');
  const Icon = dark ? Sun : Moon;
  return <button type="button" className="icon-button theme-toggle" onClick={toggle} aria-label={label} title={label}>
    <Icon size={17} aria-hidden="true" />
  </button>;
}
