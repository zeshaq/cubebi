// CubeBI's design tokens: the single source of the colours, spacing, type sizes, radii and shadows of the client (plan 2.0
// package 1, ADR 0033). This module has no imports, so Node's test runner reads it as it is (tests/web/contrast.test.mjs).
//
// styles.css keeps CSS variables, because the pages and the parts style themselves with var(--…). Its three blocks (the
// light `:root`, and the two dark blocks: the media query and `data-theme="dark"`) must hold exactly the variables below
// with exactly these values; the contrast test fails when one is missing, renamed or different, or when the two dark
// blocks differ. Change a value here and in all three blocks together, and run the test.
//
// Every colour is named by its role, not by its look. ROLE_VARS gives the CSS variable of each role: older variables
// kept their names (`--ink` is `text`, `--ink-2` is `muted`, `--hairline` is `divider`), new ones are named after the
// role. The full mapping is written down in docs/design/ui-patterns.md.

/** The CSS variable of each colour role. */
export const ROLE_VARS = {
  page: '--page', // the page behind everything
  surface: '--surface', // cards, bars, lists
  raised: '--raised', // menus, panels and dialogs above the page
  code: '--code', // code blocks
  wash: '--wash', // the tint under a selected item, a badge and a hovered button (an alpha colour)
  border: '--border', // the outline of cards and lists; never of a control (an alpha colour)
  divider: '--hairline', // lines between rows
  'control-border': '--control-border', // the outline of inputs, selects, buttons and control groups (3:1)
  text: '--ink',
  muted: '--ink-2',
  accent: '--accent',
  'accent-ink': '--accent-ink', // text on an accent fill
  danger: '--danger',
  'danger-ink': '--danger-ink', // text on a danger fill
  warning: '--warning',
  success: '--success',
  focus: '--focus', // the focus ring
  backdrop: '--backdrop', // the shade behind a modal dialog (an alpha colour)
};

/** Colour values per theme. The contrast test checks every pair of the pattern guide's list in both themes. */
export const THEMES = {
  light: {
    page: '#f9f9f9',
    surface: '#ffffff',
    raised: '#ffffff',
    code: '#f3f3f3',
    wash: 'rgba(35, 112, 205, 0.08)',
    border: 'rgba(11, 11, 11, 0.10)',
    divider: '#e7e7e7',
    'control-border': '#8a8a8a',
    text: '#191919',
    muted: '#666666',
    accent: '#2168be',
    'accent-ink': '#ffffff',
    danger: '#c42f30',
    'danger-ink': '#ffffff',
    warning: '#8f5b00',
    success: '#1b7a2b',
    focus: '#2168be',
    backdrop: 'rgba(0, 0, 0, 0.35)',
  },
  dark: {
    page: '#0b0b0b',
    surface: '#191919',
    raised: '#222222',
    code: '#222222',
    wash: 'rgba(51, 140, 237, 0.14)',
    border: 'rgba(255, 255, 255, 0.10)',
    divider: '#303030',
    'control-border': '#757575',
    text: '#efefef',
    muted: '#9c9c9c',
    accent: '#4b9aef',
    'accent-ink': '#0b0b0b',
    danger: '#ed7071',
    'danger-ink': '#0b0b0b',
    warning: '#e0a43a',
    success: '#53c556',
    focus: '#4b9aef',
    backdrop: 'rgba(0, 0, 0, 0.35)',
  },
};

/** Spacing, type sizes, radii and shadows: the same in both themes, declared once in the light `:root` block. */
export const SCALE = {
  '--space-1': '4px',
  '--space-2': '8px',
  '--space-3': '12px',
  '--space-4': '16px',
  '--space-5': '24px',
  '--space-6': '32px',
  '--text-xs': '11px',
  '--text-s': '12px',
  '--text-m': '14px',
  '--text-l': '17px',
  '--text-xl': '22px',
  '--radius-s': '6px',
  '--radius-m': '8px',
  '--radius-l': '10px',
  '--radius-full': '999px',
  '--shadow-pop': '0 8px 30px rgba(0, 0, 0, 0.18)',
};

// The chart colours. docs/reference/charts/palette.md says which colour does which work and how to change one;
// tests/web/palette.test.mjs checks them in both themes, in CI: colour-blind and normal distance, lightness, chroma and
// contrast on the surface (its rules are in tests/web/palette-rules.mjs). Four light series colours are below 3:1 on the
// surface, which is the reason every chart also offers a table view. Surface, ink, muted ink and grid are the colour
// roles above.

/** One blue from light to dark: the size of a value. */
const BLUES = [
  '#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced',
  '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e',
];

/** Per theme: `series` in their fixed order; `ramp`, the lowest value to the highest (the lowest is nearest the surface);
 *  `steps`, the first stage to the last; `diverging`, the lowest value to the highest with zero in the middle; `up` and
 *  `down`, a change written as text. */
export const CHART = {
  light: {
    series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
    ramp: BLUES,
    steps: ['#0e3d7e', '#1757ac', '#2370cd', '#519ced', '#84b9f3'],
    diverging: ['#be403e', '#ea877f', '#fcd6d2', '#efefef', '#cce3fd', '#6aabf1', '#2370cd'],
    surface: THEMES.light.surface, ink: THEMES.light.text, ink2: THEMES.light.muted, grid: THEMES.light.divider,
    axis: '#c2c2c2', spark: THEMES.light.accent, up: '#006c10', down: THEMES.light.danger,
  },
  dark: {
    series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
    ramp: [...BLUES].reverse(),
    steps: ['#b6d5f8', '#84b9f3', '#519ced', '#2370cd', '#1757ac'],
    diverging: ['#ee9b94', '#d04947', '#892223', '#383838', '#0f4a96', '#257de0', '#84b9f3'],
    surface: THEMES.dark.surface, ink: THEMES.dark.text, ink2: THEMES.dark.muted, grid: THEMES.dark.divider,
    axis: '#474747', spark: THEMES.dark.accent, up: '#53c556', down: THEMES.dark.danger,
  },
};
