// The rules for chart colours, and the arithmetic behind them (plan 2.6 charts package 4, task 2.6.7). No import: Node's
// test runner and the command line both read this file as it is. tests/web/palette.test.mjs runs the rules on the values of
// web/client/src/tokens.js; docs/reference/charts/palette.md says which colour does which work and how to change one.
//
//   node tests/web/palette-rules.mjs "<hex,hex,…>" --theme light|dark [--pairs all] [--steps]
//
// tries a list of colours: as series in this order (--pairs all: in any order, so that each two of them are held to the
// distances of neighbours), or with --steps as ordered steps.
// Exit 0: every rule holds. 1: a rule fails. 2: something it cannot read, so nothing was judged.
//
// Written from the published sources, not from another program (D-2.6-i):
// - OKLab: Björn Ottosson, "A perceptual color space for image processing" (2020, matrices as updated on 2021-01-25),
//   https://bottosson.github.io/posts/oklab/. A distance here is the Euclidean distance in OKLab, times 100.
// - Colour blindness: G. M. Machado, M. M. Oliveira and L. A. F. Fernandes, "A Physiologically-based Model for Simulation
//   of Color Vision Deficiency", IEEE TVCG 15(6), 2009, table 1, severity 1.0,
//   https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html. Applied to linear RGB; a result
//   outside 0 to 1 is cut to it, as a screen would.
// - Contrast and relative luminance: WCAG 2.2, https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio.

// ---- The limits (fixed in the plan before this code was written; a colour is changed to meet them, never the reverse) ---

export const LIMITS = {
  cvdDistance: 8, // under protanopia and under deuteranopia
  normalDistance: 15,
  everyPairDistance: { light: 9, dark: 6 }, // any two series colours, side by side or not, with normal vision
  lightness: { light: [0.43, 0.78], dark: [0.48, 0.70] }, // of a series colour
  chroma: 0.10, // of a series colour, at least
  surfaceContrast: 3, // a series colour on the surface
  stepGap: 0.06, // lightness between two ordered steps
  stepContrast: 2, // the weakest step on the surface
  hueSpread: 10, // degrees of the OKLab hue angle within "one hue"
  armLightness: 0.01, // between the two arms of a diverging set, step by step
  greyChroma: 0.01, // below it a colour is a grey and has no hue
  textContrast: 4.5,
};

/** The surface charts are drawn on. The test holds these equal to tokens.js. */
export const SURFACES = { light: '#ffffff', dark: '#191919' };

/** The series colours that may stay below 3:1 on the surface, because every chart has a table. The test names them again,
 *  each with its ratio, so a fifth needs a change in both places, and on the page. */
export const BELOW_SURFACE_CONTRAST = { light: ['#f47230', '#00b894', '#f2a600', '#ee7fac'], dark: [] };

// ---- Colour arithmetic -------------------------------------------------------------------------------------------------

/** `#rrggbb` as three numbers from 0 to 1. Anything else stops the check: a value that is not read must not pass. */
export function parseHex(value) {
  const m = typeof value === 'string' && value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) throw new Error(`not a hex colour (#rrggbb): ${JSON.stringify(value)}`);
  return m.slice(1).map((x) => parseInt(x, 16) / 255);
}

/** sRGB's transfer function, undone (IEC 61966-2-1). WCAG 2 writes 0.03928 for 0.04045; no 8-bit value lies between. */
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linearRgb = (hex) => parseHex(hex).map(toLinear);
const times = (matrix, v) => matrix.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

const RGB_TO_LMS = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LMS_TO_LAB = [
  [0.2104542553, 0.7936177850, -0.0040720468],
  [1.9779984951, -2.4285922050, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.8086757660],
];
const linearToOklab = (rgb) => times(LMS_TO_LAB, times(RGB_TO_LMS, rgb).map(Math.cbrt));

/** A colour in OKLab: [L, a, b], L from 0 to 1. */
export const oklab = (hex) => linearToOklab(linearRgb(hex));
export const lightness = (hex) => oklab(hex)[0];
export const chroma = (hex) => Math.hypot(oklab(hex)[1], oklab(hex)[2]);
/** The OKLab hue angle in degrees, from 0 to 360. */
export const hue = (hex) => (Math.atan2(oklab(hex)[2], oklab(hex)[1]) * 180 / Math.PI + 360) % 360;

/** Machado, Oliveira and Fernandes 2009, table 1, severity 1.0. */
const CVD = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.011820, 0.042940, 0.968881],
  ],
};
const seenLab = (hex, vision) => {
  const rgb = linearRgb(hex);
  if (vision === 'normal') return linearToOklab(rgb);
  return linearToOklab(times(CVD[vision], rgb).map((v) => Math.min(1, Math.max(0, v))));
};

/** The distance of two colours, OKLab times 100, as seen with `vision`: normal, protanopia or deuteranopia. */
export function distance(a, b, vision = 'normal') {
  const x = seenLab(a, vision);
  const y = seenLab(b, vision);
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** The smaller of the two colour-blind distances. */
export const cvdDistance = (a, b) => Math.min(distance(a, b, 'protanopia'), distance(a, b, 'deuteranopia'));

/** WCAG 2 contrast ratio of two opaque colours. */
export function contrast(a, b) {
  const [x, y] = [a, b].map((hex) => {
    const [r, g, bl] = linearRgb(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  });
  return Math.max(x, y) / Math.min(x, y);
}

// ---- The rules ---------------------------------------------------------------------------------------------------------
// Each check returns the problems it found, an empty list when the rule holds: { rule, text }. `rule` is the rule's name,
// so that a test can tell which one failed. A list that is missing, too short or holds something else than hex colours
// throws: a check that reads nothing must not pass.

/** The list itself, once it holds at least `least` readable colours. */
function readList(colours, least, what) {
  if (!Array.isArray(colours) || colours.length < least) {
    throw new Error(`${what}: at least ${least} colours are needed, got ${Array.isArray(colours) ? colours.length : typeof colours}`);
  }
  colours.forEach(parseHex);
  return colours;
}
function readTheme(theme) {
  if (!Object.hasOwn(SURFACES, theme)) throw new Error(`the theme is light or dark, not ${JSON.stringify(theme)}`);
  return theme;
}

export const neighbours = (list) => list.slice(1).map((c, i) => [list[i], c]);
export const allPairs = (list) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b]));

/** The two distances for each pair. */
function checkDistances(pairs, name) {
  const problems = [];
  for (const [a, b] of pairs) {
    const cvd = cvdDistance(a, b);
    const normal = distance(a, b);
    if (!(cvd >= LIMITS.cvdDistance)) problems.push({ rule: `${name}: colour-blind distance`, text: `${a} and ${b} are ${cvd.toFixed(1)} apart, at least ${LIMITS.cvdDistance}` });
    if (!(normal >= LIMITS.normalDistance)) problems.push({ rule: `${name}: normal distance`, text: `${a} and ${b} are ${normal.toFixed(1)} apart, at least ${LIMITS.normalDistance}` });
  }
  return problems;
}
export const checkNeighbours = (colours) => checkDistances(neighbours(readList(colours, 2, 'neighbours')), 'neighbours');
/** Colours that may meet in any order, such as the first three series: each two are held to the distances of neighbours. */
export const checkAnyOrder = (colours, name = 'in any order') => checkDistances(allPairs(readList(colours, 2, name)), name);

/** Every pair of the series, side by side or not: a smaller distance than that of neighbours, and with normal vision only. */
export function checkEveryPair(colours, theme) {
  const limit = LIMITS.everyPairDistance[readTheme(theme)];
  return allPairs(readList(colours, 2, 'every pair')).filter(([a, b]) => !(distance(a, b) >= limit))
    .map(([a, b]) => ({ rule: 'every pair: normal distance', text: `${a} and ${b} are ${distance(a, b).toFixed(1)} apart, at least ${limit}` }));
}

/** Each series colour by itself: its lightness, its chroma, and its contrast with the surface. */
export function checkSeriesColours(colours, theme) {
  const [low, high] = LIMITS.lightness[readTheme(theme)];
  const problems = [];
  for (const c of readList(colours, 1, 'series')) {
    const l = lightness(c);
    const ch = chroma(c);
    const ratio = contrast(c, SURFACES[theme]);
    if (!(l >= low && l <= high)) problems.push({ rule: 'series: lightness', text: `${c} has lightness ${l.toFixed(3)}, from ${low} to ${high}` });
    if (!(ch >= LIMITS.chroma)) problems.push({ rule: 'series: chroma', text: `${c} has chroma ${ch.toFixed(3)}, at least ${LIMITS.chroma}` });
    if (!(ratio >= LIMITS.surfaceContrast) && !BELOW_SURFACE_CONTRAST[theme].includes(c.toLowerCase())) {
      problems.push({ rule: 'series: contrast on the surface', text: `${c} is ${ratio.toFixed(2)}:1, at least ${LIMITS.surfaceContrast}:1` });
    }
  }
  return problems;
}

/** The widest angle between the hues of two of the colours, in degrees. */
export function hueSpread(colours) {
  const angles = colours.map(hue);
  return Math.max(0, ...allPairs(angles).map(([a, b]) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))));
}
function checkOneHue(colours, name) {
  const greys = colours.filter((c) => chroma(c) < LIMITS.greyChroma);
  if (greys.length) return [{ rule: `${name}: one hue`, text: `${greys.join(', ')} is a grey and has no hue` }];
  const spread = hueSpread(colours);
  return spread <= LIMITS.hueSpread ? []
    : [{ rule: `${name}: one hue`, text: `the hues lie ${spread.toFixed(1)} degrees apart, at most ${LIMITS.hueSpread}` }];
}
function checkDirection(colours, name) {
  const change = neighbours(colours.map(lightness)).map(([a, b]) => b - a);
  return change.every((d) => d > 0) || change.every((d) => d < 0) ? []
    : [{ rule: `${name}: lightness in one direction`, text: `the lightness goes ${colours.map((c) => lightness(c).toFixed(3)).join(', ')}` }];
}

/** A ramp for the size of a value: lightness in one direction, one hue. */
export function checkRamp(colours) {
  readList(colours, 3, 'ramp');
  return [...checkDirection(colours, 'ramp'), ...checkOneHue(colours, 'ramp')];
}

/** Ordered steps (a funnel): a ramp whose steps are told apart, and none of which fades into the surface. */
export function checkSteps(colours, theme) {
  readList(colours, 2, 'steps');
  const surface = SURFACES[readTheme(theme)];
  const problems = checkDirection(colours, 'steps');
  for (const [a, b] of neighbours(colours)) {
    const gap = Math.abs(lightness(a) - lightness(b));
    if (!(gap >= LIMITS.stepGap)) problems.push({ rule: 'steps: lightness apart', text: `${a} and ${b} are ${gap.toFixed(3)} apart in lightness, at least ${LIMITS.stepGap}` });
  }
  problems.push(...checkOneHue(colours, 'steps'));
  for (const c of colours) {
    const ratio = contrast(c, surface);
    if (!(ratio >= LIMITS.stepContrast)) problems.push({ rule: 'steps: contrast on the surface', text: `${c} is ${ratio.toFixed(2)}:1, at least ${LIMITS.stepContrast}:1` });
  }
  return problems;
}

/** Below and above a middle: an odd number of colours, lowest to highest, the grey middle between two arms. Both arms go
 *  towards the surface, and the middle is the colour nearest to it, so that zero is the weakest mark. */
export function checkDiverging(colours, theme) {
  readList(colours, 3, 'diverging');
  const surface = SURFACES[readTheme(theme)];
  if (colours.length % 2 === 0) throw new Error(`diverging: an odd number of colours is needed, got ${colours.length}`);
  const half = (colours.length - 1) / 2;
  const low = colours.slice(0, half);
  const high = colours.slice(half + 1);
  const problems = [];
  low.forEach((a, i) => {
    const b = colours[colours.length - 1 - i];
    const gap = Math.abs(lightness(a) - lightness(b));
    if (!(gap <= LIMITS.armLightness)) problems.push({ rule: 'diverging: arms equal in lightness', text: `${a} and ${b} are ${gap.toFixed(3)} apart in lightness, at most ${LIMITS.armLightness}` });
  });
  for (const [name, arm] of [['low', low], ['high', [...high].reverse()]]) { // each from its end to the step beside the middle
    const change = neighbours(arm.map(lightness)).map(([a, b]) => b - a);
    if (!change.every((d) => (theme === 'light' ? d > 0 : d < 0))) {
      problems.push({ rule: 'diverging: direction', text: `from its end to the middle the lightness of the ${name} arm goes ${arm.map((c) => lightness(c).toFixed(3)).join(', ')}, not ${theme === 'light' ? 'up' : 'down'} at every step` });
    }
  }
  problems.push(...checkOneHue(low, 'diverging, low arm'), ...checkOneHue(high, 'diverging, high arm'));
  problems.push(...checkDistances([[colours[0], colours[colours.length - 1]]], 'diverging ends'));
  const grey = chroma(colours[half]);
  if (!(grey < LIMITS.greyChroma)) problems.push({ rule: 'diverging: grey middle', text: `${colours[half]} has chroma ${grey.toFixed(3)}, under ${LIMITS.greyChroma}` });
  const middle = contrast(colours[half], surface);
  for (const c of [...low, ...high]) {
    const ratio = contrast(c, surface);
    if (!(ratio > middle)) problems.push({ rule: 'diverging: middle', text: `the middle ${colours[half]} is ${middle.toFixed(2)}:1 on the surface and ${c} is ${ratio.toFixed(2)}:1; the middle must be the lowest` });
  }
  return problems;
}

/** A colour used for text on the surface. */
export function checkText(colour, theme, name = 'text') {
  const ratio = contrast(colour, SURFACES[readTheme(theme)]);
  return ratio >= LIMITS.textContrast ? []
    : [{ rule: `${name}: contrast as text`, text: `${colour} is ${ratio.toFixed(2)}:1, at least ${LIMITS.textContrast}:1` }];
}

/** Every rule on the chart colours of one theme (an entry of `CHART` in tokens.js). */
export function checkChart(chart, theme) {
  return [
    ...checkNeighbours(chart.series),
    ...checkAnyOrder(readList(chart.series, 3, 'series').slice(0, 3), 'first three, in any order'),
    ...checkEveryPair(chart.series, theme),
    ...checkSeriesColours(chart.series, theme),
    ...checkSteps(chart.steps, theme),
    ...checkRamp(chart.ramp),
    ...checkDiverging(chart.diverging, theme),
    ...checkText(chart.up, theme, 'up'),
    ...checkText(chart.down, theme, 'down'),
  ];
}

// ---- The command line --------------------------------------------------------------------------------------------------

const USAGE = 'usage: node tests/web/palette-rules.mjs "<hex,hex,…>" --theme light|dark [--pairs all] [--steps]';

/** Judges the colours of a command line: the lines to print and the exit code. */
export function run(args) {
  let list;
  let theme;
  let anyOrder = false;
  let steps = false;
  try {
    const rest = [...args];
    while (rest.length) {
      const arg = rest.shift();
      if (arg === '--theme') theme = readTheme(rest.shift());
      else if (arg === '--pairs') {
        const which = rest.shift();
        if (which !== 'all') throw new Error(`--pairs takes the word all, not ${JSON.stringify(which)}`);
        anyOrder = true;
      } else if (arg === '--steps') steps = true;
      else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
      else if (list) throw new Error('give the colours as one text, separated by commas');
      else list = arg.split(',').map((c) => c.trim());
    }
    if (!list) throw new Error('no colours given');
    if (!theme) throw new Error('--theme is missing');
    if (steps && anyOrder) throw new Error('--pairs all is for series, not for --steps');

    const problems = steps ? checkSteps(list, theme)
      : [...(anyOrder ? checkAnyOrder(list) : checkNeighbours(list)), ...checkEveryPair(list, theme), ...checkSeriesColours(list, theme)];
    const lines = list.map((c) => {
      const ratio = contrast(c, SURFACES[theme]);
      const allowed = !steps && ratio < LIMITS.surfaceContrast && BELOW_SURFACE_CONTRAST[theme].includes(c.toLowerCase());
      return `${c}  lightness ${lightness(c).toFixed(3)}  chroma ${chroma(c).toFixed(3)}  ${ratio.toFixed(2)}:1 on ${SURFACES[theme]}${allowed ? ' (below 3:1, allowed by name)' : ''}`;
    });
    if (!steps) {
      const pairs = (anyOrder ? allPairs : neighbours)(list);
      const least = (of, f) => Math.min(...of.map(([a, b]) => f(a, b))).toFixed(1);
      lines.push(`${anyOrder ? 'in any order' : 'neighbours'}: closest ${least(pairs, cvdDistance)} colour-blind, ${least(pairs, distance)} normal`);
      lines.push(`every pair: closest ${least(allPairs(list), distance)} normal`);
    }
    for (const p of problems) lines.push(`FAIL ${p.rule}: ${p.text}`);
    lines.push(problems.length ? `${problems.length} problem(s)` : 'Every rule holds.');
    return { code: problems.length ? 1 : 0, lines };
  } catch (e) {
    return { code: 2, lines: [`not judged: ${e.message}`, USAGE] };
  }
}

// Only when Node was started with this file, not when a test imports it.
if (globalThis.process?.argv[1]?.endsWith('palette-rules.mjs')) {
  const { code, lines } = run(process.argv.slice(2));
  (code === 2 ? console.error : console.log)(lines.join('\n'));
  process.exitCode = code;
}
