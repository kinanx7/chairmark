import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';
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

export function ThemeSetting() {
  const { t } = useI18n();
  const { dark, toggle } = useContext(Theme);
  return <label className="setting-row"><strong>{t('Dark mode')}</strong>
    <input type="checkbox" role="switch" checked={dark} onChange={toggle} />
  </label>;
}
