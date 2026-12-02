import { useEffect, useState } from 'react';

// Categorical palette, validated on 2026-12-02 for colour-blind separation and contrast against
// both surfaces. The validator was an external tool (the data-visualisation skill bundled with
// Claude Code); it is not in this repository. It passed in light and dark; a light-mode contrast
// warning on four hues is the reason every chart also offers a table view. Re-validate before
// changing any colour.
export const PALETTE = {
  light: {
    series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
    surface: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2',
    spark: '#c2c2c2', up: '#006c10', down: '#dc3c3d',
  },
  dark: {
    series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
    surface: '#191919', ink: '#efefef', ink2: '#9c9c9c', grid: '#303030', axis: '#474747',
    spark: '#474747', up: '#53c556', down: '#eb6263',
  },
};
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
