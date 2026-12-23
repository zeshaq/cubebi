// The chart colours of web/client/src/tokens.js against the rules of palette-rules.mjs (plan 2.6 charts package 4, task
// 2.6.7). Node's built-in test runner, no dependency:
//   node --test 'tests/web/*.test.mjs'
//
// 1. The arithmetic gives known values, so a wrong matrix does not pass unseen.
// 2. Every rule holds in both themes, and the measured distances are the ones the palette was chosen with.
// 3. Only the four light series colours named here are below 3:1 on the surface.
// 4. Negative cases: the palette with one fault fails for exactly the rules named, and for no other.
// 5. A value that is no hex colour, a missing set and an empty one stop with a message. The command line too: exit 2.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BELOW_SURFACE_CONTRAST, SURFACES, allPairs, checkAnyOrder, checkChart, checkDiverging, checkEveryPair, checkNeighbours,
  checkRamp, checkSeriesColours, checkSteps, checkText, contrast, cvdDistance, distance, hue, hueSpread, lightness, neighbours, oklab, parseHex,
} from './palette-rules.mjs';

const { CHART, THEMES } = await import(new URL('../../web/client/src/tokens.js', import.meta.url).href);

const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got}, expected ${want} within ${by}`);
const least = (pairs, measure) => Math.min(...pairs.map(([a, b]) => measure(a, b)));
const swap = (list, i, j) => list.map((c, k) => (k === i ? list[j] : k === j ? list[i] : c));
const put = (list, i, c) => list.map((x, k) => (k === i ? c : x));

test('OKLab, the colour-blindness matrices and the contrast give known values', () => {
  // White, black and the primary colours of sRGB in OKLab, as the matrices of the OKLab article give them. The article's own
  // table has XYZ pairs, not these colours; of these, CSS Color 4 states the blue, as oklch(0.452 0.313 264.1).
  const known = { '#ffffff': [1, 0, 0], '#000000': [0, 0, 0], '#ff0000': [0.62796, 0.22486, 0.12585], '#00ff00': [0.86644, -0.23389, 0.17950], '#0000ff': [0.45201, -0.03246, -0.31153] };
  for (const [hex, lab] of Object.entries(known)) oklab(hex).forEach((v, i) => near(v, lab[i], 0.00002, `${hex}[${i}]`));
  near(hue('#ff0000'), 29.23, 0.01, 'the hue of red');
  // Each row of the matrices adds up to 1, so black, white and grey look the same with every vision.
  for (const vision of ['protanopia', 'deuteranopia']) {
    near(distance('#ffffff', '#000000', vision), 100, 0.01, `white and black, ${vision}`);
    near(distance('#ffffff', '#808080', vision), distance('#ffffff', '#808080'), 0.01, `white and grey, ${vision}`);
  }
  // The two kinds are told apart: each of these pairs is lost under one of them only.
  assert.ok(distance('#f47230', '#008a17', 'protanopia') < 8 && distance('#f47230', '#008a17', 'deuteranopia') > 15);
  assert.ok(distance('#00b894', '#ee7fac', 'deuteranopia') < 8 && distance('#00b894', '#ee7fac', 'protanopia') > 9);
  near(contrast('#ffffff', '#000000'), 21, 0.0001, 'white on black');
  near(contrast('#767676', '#ffffff'), 4.54, 0.005, 'the lightest grey that is text on white');
  // Hues on both sides of 0 degrees are near each other.
  assert.ok(hue('#e05680') < 10 && hue('#d9579a') > 350, `${hue('#e05680')}, ${hue('#d9579a')}`);
  assert.ok(hueSpread(['#e05680', '#d9579a']) < 20);
});

test('the surfaces of the rules are those of tokens.js', () => {
  for (const theme of ['light', 'dark']) {
    assert.equal(SURFACES[theme], CHART[theme].surface);
    assert.equal(SURFACES[theme], THEMES[theme].surface);
  }
});

for (const theme of ['light', 'dark']) {
  test(`the ${theme} number trend has at least 3:1 contrast on the surface`, () => {
    assert.ok(contrast(CHART[theme].spark, SURFACES[theme]) >= 3);
  });
  test(`every rule holds in the ${theme} theme`, () => assert.deepEqual(checkChart(CHART[theme], theme), []));
}

test('the measured distances are the ones the palette was chosen with, within 0.1', () => {
  const chosen = { // closest pair: neighbours colour-blind and normal, the first three likewise, then every pair with normal vision
    light: [11.8, 20.5, 12.6, 23.0, 9.4],
    dark: [10.1, 21.1, 12.8, 19.4, 6.5],
  };
  for (const [theme, want] of Object.entries(chosen)) {
    const next = neighbours(CHART[theme].series);
    const three = allPairs(CHART[theme].series.slice(0, 3));
    assert.equal(next.length, 7);
    assert.equal(three.length, 3);
    const every = allPairs(CHART[theme].series);
    assert.equal(every.length, 28);
    const got = [least(next, cvdDistance), least(next, distance), least(three, cvdDistance), least(three, distance), least(every, distance)];
    got.forEach((v, i) => near(v, want[i], 0.1, `${theme}, value ${i + 1}`));
  }
});

test('only these four light series colours are below 3:1 on the surface', () => {
  const below = (theme) => Object.fromEntries(CHART[theme].series
    .map((c) => [c, contrast(c, SURFACES[theme])]).filter(([, ratio]) => ratio < 3).map(([c, ratio]) => [c, ratio.toFixed(2)]));
  assert.deepEqual(below('light'), { '#f47230': '2.88', '#00b894': '2.54', '#f2a600': '2.05', '#ee7fac': '2.54' });
  assert.deepEqual(below('dark'), {});
  assert.deepEqual(BELOW_SURFACE_CONTRAST, { light: Object.keys(below('light')), dark: [] });
});

test('the low end of the ramp is the one nearest the surface; the dark ramp is the light one reversed', () => {
  for (const theme of ['light', 'dark']) {
    const { ramp } = CHART[theme];
    assert.ok(contrast(ramp[0], SURFACES[theme]) < contrast(ramp.at(-1), SURFACES[theme]), theme);
  }
  assert.deepEqual(CHART.dark.ramp, [...CHART.light.ramp].reverse());
});

// ---- Negative cases: one fault each, and exactly the rules it breaks ---------------------------------------------------

const L = CHART.light;
const D = CHART.dark;
const [NEXT_CVD, NEXT_NORMAL] = ['neighbours: colour-blind distance', 'neighbours: normal distance'];
const [THREE_CVD, THREE_NORMAL] = ['first three, in any order: colour-blind distance', 'first three, in any order: normal distance'];
const EVERY_PAIR = 'every pair: normal distance';
const [DIRECTION, MIDDLE] = ['diverging: direction', 'diverging: middle'];

/** [what is wrong, theme, the changed entries of CHART, the rules that must fail, a text the problems must hold]. */
const FAULTS = [
  // Third in the list, the red is beside the orange and also among the first three.
  ['the red moved beside the orange', 'light', { series: [L.series[0], L.series[1], L.series[7], ...L.series.slice(2, 7)] },
    [NEXT_CVD, NEXT_NORMAL, THREE_CVD, THREE_NORMAL], '#f47230 and #ec4647 are 9.4 apart, at least 15'],
  ['two almost equal blues', 'light', { series: put(put(L.series, 6, '#257de0'), 7, '#2a81e3') }, [NEXT_CVD, NEXT_NORMAL, EVERY_PAIR], '#257de0 and #2a81e3 are 1.2 apart'],
  ['neighbours only a colour-blind person confuses', 'light', { series: ['#257de0', '#00b894', '#f47230', '#008a17', '#ee7fac', '#f2a600', '#6a4ce2', '#ec4647'] },
    [NEXT_CVD], '#f47230 and #008a17 are 3.6 apart, at least 8'],
  ['neighbours only close with normal vision', 'light', { series: put(L.series, 5, '#8f79f0') }, [NEXT_NORMAL], '#8f79f0 and #6a4ce2 are 12.3 apart, at least 15'],
  ['a colour twice, not side by side', 'dark', { series: put(D.series, 6, D.series[0]) }, [EVERY_PAIR], '#338ced and #338ced are 0.0 apart, at least 6'],
  ['a colour twice, not side by side, light', 'light', { series: put(L.series, 6, L.series[0]) }, [EVERY_PAIR], '#257de0 and #257de0 are 0.0 apart, at least 9'],
  ['a red just too near the orange, not side by side', 'light', { series: put(L.series, 7, '#de503f') }, [EVERY_PAIR], '#f47230 and #de503f are 8.9 apart, at least 9'],
  ['a red just too near the orange, not side by side, dark', 'dark', { series: put(D.series, 7, '#dd5c55') }, [EVERY_PAIR], '#e76624 and #dd5c55 are 5.9 apart, at least 6'],
  ['a grey series', 'light', { series: put(L.series, 5, '#767676') }, ['series: chroma'], '#767676 has chroma 0.000'],
  ['a series too dark for the light theme', 'light', { series: put(L.series, 5, '#0e3d7e') }, ['series: lightness'], '#0e3d7e has lightness 0.370'],
  ['a series too light for the dark theme', 'dark', { series: put(D.series, 5, '#1fc136') }, ['series: lightness'], '#1fc136 has lightness 0.707'],
  ['a fifth light colour below 3:1', 'light', { series: put(L.series, 5, '#1fae33') }, ['series: contrast on the surface'], '#1fae33 is 2.93:1, at least 3:1'],
  ['a ramp with two steps exchanged', 'light', { ramp: swap(L.ramp, 5, 6) }, ['ramp: lightness in one direction'], '0.636, 0.681'],
  ['a ramp with two steps exchanged, dark', 'dark', { ramp: swap(D.ramp, 5, 6) }, ['ramp: lightness in one direction'], '0.636, 0.592'],
  ['a ramp with the same step twice', 'light', { ramp: put(L.ramp, 5, L.ramp[4]) }, ['ramp: lightness in one direction'], '0.727, 0.727'],
  ['a ramp with one step turned by 30 degrees', 'light', { ramp: put(L.ramp, 3, '#a9adf4') }, ['ramp: one hue'], 'degrees apart, at most 10'],
  ['a ramp with a grey step', 'light', { ramp: put(L.ramp, 3, '#b2b2b2') }, ['ramp: one hue'], '#b2b2b2 is a grey'],
  ['steps with two exchanged', 'light', { steps: swap(L.steps, 1, 2) }, ['steps: lightness in one direction'], '0.370, 0.550, 0.468'],
  ['two steps too near each other', 'light', { steps: put(L.steps, 1, '#0f4a96') }, ['steps: lightness apart'], '#0e3d7e and #0f4a96 are 0.049 apart'],
  ['steps with one turned by 30 degrees', 'light', { steps: put(L.steps, 2, '#6c5eca') }, ['steps: one hue'], 'degrees apart, at most 10'],
  ['a last step that fades into the surface', 'light', { steps: put(L.steps, 4, '#9dc8f7') }, ['steps: contrast on the surface'], '#9dc8f7 is 1.7'],
  ['a last step that fades into the dark surface', 'dark', { steps: put(D.steps, 4, '#0e3d7e') }, ['steps: contrast on the surface'], '#0e3d7e is 1.'],
  ['diverging arms of unequal lightness', 'light', { diverging: put(L.diverging, 1, '#e07e76') }, ['diverging: arms equal in lightness'], '#e07e76 and #6aabf1 are 0.0'],
  ['a low arm of two hues', 'light', { diverging: put(L.diverging, 1, '#ca9b53') }, ['diverging, low arm: one hue'], 'degrees apart, at most 10'],
  ['a high arm of two hues', 'light', { diverging: put(L.diverging, 5, '#9a9df2') }, ['diverging, high arm: one hue'], 'degrees apart, at most 10'],
  ['both arms out of order', 'light', { diverging: swap(swap(L.diverging, 0, 1), 5, 6) }, [DIRECTION], 'the low arm goes 0.728, 0.550, 0.907, not up'],
  ['both arms out of order, dark', 'dark', { diverging: swap(swap(D.diverging, 0, 1), 5, 6) }, [DIRECTION], 'the high arm goes 0.592, 0.771, 0.420, not down'],
  ['the high arm out of order', 'light', { diverging: swap(L.diverging, 5, 6) }, [DIRECTION, 'diverging: arms equal in lightness'], 'the high arm goes 0.727, 0.550, 0.907, not up'],
  ['arms with the same step twice', 'light', { diverging: put(put(L.diverging, 2, L.diverging[1]), 4, L.diverging[5]) }, [DIRECTION], 'the low arm goes 0.550, 0.728, 0.728, not up'],
  ['a middle between its two neighbours', 'light', { diverging: put(L.diverging, 3, '#dfdfdf') }, [MIDDLE], 'the middle #dfdfdf is 1.33:1 on the surface and #cce3fd is 1.31:1'],
  ['a middle that stands out', 'light', { diverging: put(L.diverging, 3, '#808080') }, [MIDDLE], 'the middle #808080 is 3.95:1 on the surface and #fcd6d2 is 1.34:1'],
  ['a middle that stands out, dark', 'dark', { diverging: put(D.diverging, 3, '#808080') }, [MIDDLE], 'the middle #808080 is 4.'],
  ['the diverging set of the other theme', 'light', { diverging: D.diverging }, [DIRECTION, MIDDLE], 'not up at every step'],
  ['the diverging set of the other theme, dark', 'dark', { diverging: L.diverging }, [DIRECTION, MIDDLE], 'not down at every step'],
  ['a coloured middle', 'light', { diverging: put(L.diverging, 3, '#e5f1fc') }, ['diverging: grey middle'], '#e5f1fc has chroma 0.0'],
  ['both arms the same blue', 'light', { diverging: ['#2370cd', '#6aabf1', '#cce3fd', '#efefef', '#cce3fd', '#6aabf1', '#2370cd'] },
    ['diverging ends: colour-blind distance', 'diverging ends: normal distance'], '#2370cd and #2370cd are 0.0 apart'],
  ['the red that was `down` until this package, as text', 'light', { down: '#dc3c3d' }, ['down: contrast as text'], '#dc3c3d is 4.41:1, at least 4.5:1'],
  ['the green of the dark theme as text in the light one', 'light', { up: '#53c556' }, ['up: contrast as text'], '#53c556 is 2.'],
];
for (const [what, theme, change, rules, text] of FAULTS) {
  test(`must fail: ${what}`, () => {
    const problems = checkChart({ ...CHART[theme], ...change }, theme);
    assert.deepEqual([...new Set(problems.map((p) => p.rule))].sort(), [...rules].sort(), JSON.stringify(problems));
    assert.ok(problems.some((p) => p.text.includes(text)), `no problem says "${text}": ${JSON.stringify(problems)}`);
  });
}

test('must fail: the first four series in any order, in both themes', () => {
  const rules = (theme) => checkAnyOrder(CHART[theme].series.slice(0, 4)).map((p) => p.rule);
  assert.deepEqual(rules('light'), ['in any order: normal distance']);
  assert.deepEqual(rules('dark'), ['in any order: colour-blind distance', 'in any order: normal distance']);
  assert.deepEqual(checkNeighbours(L.series.slice(0, 4)), []);
});

// ---- What cannot be read never passes ----------------------------------------------------------------------------------

test('a value that is not a hex colour stops with a message', () => {
  for (const bad of ['', 'red', '#12345', '#1234567', '#12g456', '257de0', ' #257de0', '#abc', 'rgb(1, 2, 3)', null, undefined, 7, {}, ['#257de0']]) {
    assert.throws(() => parseHex(bad), /^Error: not a hex colour \(#rrggbb\)/, JSON.stringify(bad));
    assert.throws(() => checkText(bad, 'light'), /not a hex colour/, JSON.stringify(bad));
    for (const key of ['series', 'ramp', 'steps', 'diverging']) {
      assert.throws(() => checkChart({ ...L, [key]: put(L[key], 1, bad) }, 'light'), /not a hex colour/, `${key}: ${JSON.stringify(bad)}`);
    }
  }
});

test('a set that is missing, empty or too short, and an unknown theme, stop with a message', () => {
  for (const key of ['series', 'ramp', 'steps', 'diverging']) {
    for (const bad of [undefined, null, [], ['#257de0'], '#257de0,#f47230']) {
      assert.throws(() => checkChart({ ...L, [key]: bad }, 'light'), /colours are needed, got/, `${key}: ${JSON.stringify(bad)}`);
    }
  }
  assert.throws(() => checkChart({ ...L, down: undefined }, 'light'), /not a hex colour/);
  assert.throws(() => checkChart({ ...L, diverging: L.diverging.slice(1) }, 'light'), /an odd number of colours is needed, got 6/);
  for (const theme of [undefined, 'Light', 'toString']) {
    assert.throws(() => checkSeriesColours(L.series, theme), /the theme is light or dark/);
    assert.throws(() => checkSteps(L.steps, theme), /the theme is light or dark/);
    assert.throws(() => checkEveryPair(L.series, theme), /the theme is light or dark/);
    assert.throws(() => checkDiverging(L.diverging, theme), /the theme is light or dark/);
    assert.throws(() => checkText(L.up, theme), /the theme is light or dark/);
  }
  assert.throws(() => checkRamp([]), /ramp: at least 3 colours are needed, got 0/);
  assert.throws(() => lightness('none'), /not a hex colour/);
});

test('the command line: 0 when every rule holds, 1 on a failure, 2 when it cannot judge', () => {
  const file = fileURLToPath(new URL('./palette-rules.mjs', import.meta.url));
  const cases = [
    [[L.series.join(), '--theme', 'light'], 0, /#f2a600 .* 2\.05:1 on #ffffff \(below 3:1, allowed by name\)[^]*Every rule holds\./],
    [[D.series.join(', '), '--theme', 'dark'], 0, /neighbours: closest 10\.1 colour-blind, 21\.1 normal\nevery pair: closest 6\.5 normal\nEvery rule holds\./],
    [[L.series.slice(0, 3).join(), '--theme', 'light', '--pairs', 'all'], 0, /in any order: closest 12\.6 colour-blind, 23\.0 normal/],
    [[L.steps.join(), '--steps', '--theme', 'light'], 0, /Every rule holds\./],
    [[L.series.join(), '--theme', 'light', '--pairs', 'all'], 1, /FAIL in any order: normal distance: #f47230 and #ec4647 are 9\.4 apart/],
    [[put(D.series, 6, D.series[0]).join(), '--theme', 'dark'], 1, /FAIL every pair: normal distance: #338ced and #338ced are 0\.0 apart, at least 6\n1 problem/],
    [[L.series.join(), '--theme', 'dark'], 1, /FAIL series: lightness: #f2a600/],
    [[swap(L.steps, 0, 1).join(), '--steps', '--theme', 'light'], 1, /FAIL steps: lightness in one direction/],
    [['#257de0,blue', '--theme', 'light'], 2, /not a hex colour \(#rrggbb\): "blue"/],
    [['', '--theme', 'light'], 2, /at least 2 colours are needed, got 1/],
    [['#257de0', '--theme', 'light'], 2, /at least 2 colours are needed, got 1/],
    [[L.series.join()], 2, /--theme is missing/],
    [[L.series.join(), '--theme', 'blue'], 2, /the theme is light or dark/],
    [['--theme', 'light'], 2, /no colours given/],
    [[L.series.join(), '--theme', 'light', '--pairs', 'some'], 2, /--pairs takes the word all/],
    [[L.steps.join(), '--theme', 'light', '--steps', '--pairs', 'all'], 2, /not for --steps/],
    [[L.series.join(), '--theme', 'light', '--step'], 2, /unknown option --step/],
    [['#257de0', '#f47230', '--theme', 'light'], 2, /separated by commas/],
    [[], 2, /usage: node tests\/web\/palette-rules\.mjs/],
  ];
  for (const [args, code, says] of cases) {
    const done = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8' });
    assert.equal(done.status, code, `${args.join(' ')}: ${done.stdout}${done.stderr}`);
    assert.match(code === 2 ? done.stderr : done.stdout, says);
  }
});

test('contrast and distance do not depend on the order of the two colours', () => {
  near(contrast('#000000', '#ffffff'), 21, 0.0001, 'black on white');
  near(contrast('#ffffff', '#767676'), contrast('#767676', '#ffffff'), 0.0001, 'grey contrast, either way');
  near(distance('#000000', '#ffffff', 'protanopia'), 100, 0.01, 'black and white, protanopia');
  near(distance('#f47230', '#008a17'), distance('#008a17', '#f47230'), 0.0001, 'distance, either way');
  near(distance('#257de0', '#257de0'), 0, 0.0001, 'a colour from itself');
});
