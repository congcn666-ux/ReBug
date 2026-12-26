import { useState, useSyncExternalStore } from 'react';

export type Theme = 'system' | 'dark' | 'light';

const media = window.matchMedia('(prefers-color-scheme: light)');

function subscribe(update: () => void) {
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

function readTheme(): Theme {
  try {
    const value = localStorage.getItem('theme');
    if (value === 'light' || value === 'system') return value;
  } catch {
    // Storage may be unavailable in an embedded browser.
  }
  return 'dark';
}

export function useTheme() {
  const [theme, setThemeState] = useState(readTheme);
  const systemLight = useSyncExternalStore(subscribe, () => media.matches);
  const light = theme === 'system' ? systemLight : theme === 'light';
  function setTheme(next: Theme) {
    setThemeState(next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      // The preference still applies until the window closes.
    }
  }
  return { theme, light, setTheme };
}
