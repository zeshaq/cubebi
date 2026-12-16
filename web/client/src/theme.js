import { useEffect, useState } from 'react';
import { CHART } from './tokens.js';

// The chart colours come from the design tokens (tokens.js, the single source; plan 2.0 package 1). The categorical
// palette's validation note is kept there, beside the values.
export const PALETTE = CHART;
export const MAX_SERIES = PALETTE.light.series.length;

const mq = () => window.matchMedia('(prefers-color-scheme: dark)');
export function currentMode() {
  const t = document.documentElement.dataset.theme;
  if (t === 'light' || t === 'dark') return t;
  return mq().matches ? 'dark' : 'light';
}

export function setThemePref(pref) {
  if (pref === 'light' || pref === 'dark') {
    document.documentElement.dataset.theme = pref;
    localStorage.setItem('cubebi-theme', pref);
  } else {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem('cubebi-theme');
  }
  window.dispatchEvent(new Event('cubebi-theme'));
}

export function useMode() {
  const [mode, setMode] = useState(currentMode);
  useEffect(() => {
    const update = () => setMode(currentMode());
    const m = mq();
    m.addEventListener('change', update);
    window.addEventListener('cubebi-theme', update);
    return () => {
      m.removeEventListener('change', update);
      window.removeEventListener('cubebi-theme', update);
    };
  }, []);
  return mode;
}
