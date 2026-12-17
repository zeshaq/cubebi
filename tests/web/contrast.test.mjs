// The design tokens and their contrast (plan 2.0 package 1, ADR 0033). Node's built-in test runner, no dependency:
//   node --test 'tests/web/*.test.mjs'
//
// 1. web/client/src/tokens.js holds every colour role the pattern guide names, in both themes.
// 2. styles.css holds the same values: its light `:root` block equals the light theme and the scale, and both dark blocks
//    (the media query and data-theme="dark") equal the dark theme, and each other. A missing, renamed or different
//    variable fails. Each of the three blocks exists exactly once (a second `:root` or dark block fails), and no other
//    rule declares a token variable (a later redefinition fails).
// 3. Every pair of the list below reaches its ratio in both themes (WCAG 2 contrast). Alpha colours (border, wash) are
//    composited over the fill below them before measuring.
// 4. No declaration of styles.css writes a colour other than through a token variable: a hex colour, a colour function,
//    a named colour or a system colour fails anywhere except in the token variables (`--…`) of the three blocks.
// 5. styles.css holds nothing these checks cannot read (`unreadable`): they read ordinary rules, entering only the group
//    at-rules @media, @supports, @container and @keyframes, and split declarations on `;`. So a nested rule, a `;` inside
//    a quoted string or a url(), any other at-rule (a statement such as @import, @layer a, b; or @charset, and one that
//    holds declarations directly, such as @font-face, @property or @page), a `;` in a rule's prelude (where a statement
//    at-rule ends up, before the next rule) and text after the last rule all fail.
// 6. Negative cases run the same checkers on broken input and expect them to fail: the committed fixture with a pale
//    muted-text value, the values from before fix round 1 on the wash, a missing token, a renamed variable, dark blocks
//    that differ, a second block, a later redefinition, a colour literal, a control outlined with `border`, and each kind
//    of input the checks cannot read.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const tokensUrl = new URL('web/client/src/tokens.js', root);
const cssPath = fileURLToPath(new URL('web/client/src/styles.css', root));
const fixturePath = fileURLToPath(new URL('fixtures/pale-muted.json', import.meta.url));

const { THEMES, SCALE, ROLE_VARS } = await import(tokensUrl.href);
const CSS = readFileSync(cssPath, 'utf8');

// ---- The pair list (the pattern guide's "Contrast" section says the same) ----------------------------------------------

/** The colour roles the test needs; tokens.js may hold more, never fewer. */
export const EXPECTED_ROLES = [
  'page', 'surface', 'raised', 'code', 'wash', 'border', 'control-border',
  'text', 'muted', 'accent', 'accent-ink', 'danger', 'danger-ink', 'warning', 'success', 'focus', 'backdrop',
];
const FILLS = ['page', 'surface', 'raised', 'code'];
const TEXT_ROLES = ['text', 'muted', 'accent', 'danger', 'warning', 'success'];
/** Text that sits on the wash: a badge and a selected item (`text`, `muted`), and a hovered button, whose hover fill is
 *  the wash (`button:hover`), with a link or danger label (`accent`, `danger`): the account menu's items among them. */
const WASH_TEXT_ROLES = ['text', 'muted', 'accent', 'danger'];
const INKS = [['accent-ink', 'accent'], ['danger-ink', 'danger']];
const NON_TEXT = ['focus', 'control-border'];
const TEXT_MIN = 4.5;
const NON_TEXT_MIN = 3;

// ---- Colour arithmetic -------------------------------------------------------------------------------------------------

export function parseColor(value) {
  const v = String(value).trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{6})$/);
  if (m) {
    const n = parseInt(m[1], 16);
    return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  m = v.match(/^#([0-9a-f]{3})$/);
  if (m) {
    const [r, g, b] = [...m[1]].map((c) => parseInt(c + c, 16));
    return { r, g, b, a: 1 };
  }
  m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  throw new Error(`not a colour this test reads: ${value}`);
}

/** A colour over an opaque fill: alpha colours are composited, opaque ones returned as they are. */
export function over(color, fill) {
  const c = parseColor(color);
  const f = parseColor(fill);
  if (f.a !== 1) throw new Error(`a fill must be opaque: ${fill}`);
  const mix = (x, y) => x * c.a + y * (1 - c.a);
  return { r: mix(c.r, f.r), g: mix(c.g, f.g), b: mix(c.b, f.b), a: 1 };
}

function luminance({ r, g, b }) {
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2 contrast ratio of a foreground over an opaque background (the foreground composited first). */
export function contrast(fg, bg) {
  const back = parseColor(bg);
  if (back.a !== 1) throw new Error(`a background must be opaque: ${bg}`);
  const a = luminance(over(fg, bg));
  const b = luminance(back);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const hex = ({ r, g, b }) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

// ---- The checkers ------------------------------------------------------------------------------------------------------

/** Problems with the roles of a theme set: a role missing (or renamed) in a theme, or a value that is not a colour. */
export function checkRoles(themes) {
  const problems = [];
  for (const name of ['light', 'dark']) {
    const theme = themes?.[name];
    if (!theme) {
      problems.push(`theme ${name} is missing`);
      continue;
    }
    for (const role of EXPECTED_ROLES) {
      if (!(role in theme)) problems.push(`${name}: role ${role} is missing`);
      else {
        try { parseColor(theme[role]); } catch (e) { problems.push(`${name}: ${role}: ${e.message}`); }
      }
    }
  }
  return problems;
}

/** Whether a rule's selector list has a control as the subject of one of its selectors. */
const CONTROL_SUBJECT = /(^|[^\w-])(input|select|textarea|button)(?![\w-])|\.(button|segmented|title-input|icon-button)(?![\w-])|\[role="?(menuitem|tab|radio)"?\]/;
function boundsControl(selectorList) {
  return selectorList.split(',').some((sel) => {
    const compounds = sel.trim().split(/\s*[\s>+~]\s*/);
    return CONTROL_SUBJECT.test(compounds[compounds.length - 1]);
  });
}

/** The rules and at-rules of one level of a style sheet (comments already removed): each block's prelude and body, and
 *  the text after the last block. Braces are matched by depth, as the sheet holds no brace in a string. */
function blocks(src) {
  const found = [];
  let i = 0;
  for (;;) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    found.push({ prelude: src.slice(i, open).trim(), body: src.slice(open + 1, j - 1) });
    i = j;
  }
  return { found, rest: src.slice(i) };
}

/** The at-rules the checks enter: group rules that hold ordinary rules (and @keyframes, whose keyframe rules hold
 *  declarations). Every other at-rule is refused by `unreadable`. */
export const ENTERED_AT_RULES = ['@media', '@supports', '@container', '@keyframes'];

/** Every innermost rule of a style sheet: its selector list, its declarations and the at-rule it stands in (`at`, '' at
 *  the top level, white space collapsed; nested @media blocks are entered). */
export function cssRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const walk = (src, at) => {
    for (const { prelude, body } of blocks(src).found) {
      if (prelude.startsWith('@')) walk(body, prelude.replace(/\s+/g, ' '));
      else rules.push({ selector: prelude, body, at });
    }
  };
  walk(text, '');
  return rules;
}

/** Declarations that outline a control with `border` or `divider` (--border, --hairline): each such role must reach 3:1. */
export function controlOutlines(css) {
  const found = [];
  const outlineVars = { [ROLE_VARS.border]: 'border', [ROLE_VARS.divider]: 'divider' };
  for (const rule of cssRules(css)) {
    if (!boundsControl(rule.selector)) continue;
    for (const decl of rule.body.split(';')) {
      const [prop, ...rest] = decl.split(':');
      const value = rest.join(':');
      if (!/^\s*(border|outline)/.test(prop || '')) continue;
      for (const [cssVar, role] of Object.entries(outlineVars)) {
        if (value.includes(`var(${cssVar})`)) found.push({ selector: rule.selector, role });
      }
    }
  }
  return found;
}

/** Every pair of the list, measured. `outlined` names the roles that outline a control (from controlOutlines). */
export function contrastPairs(themes, outlined = []) {
  const pairs = [];
  for (const name of ['light', 'dark']) {
    const t = themes[name];
    for (const fill of FILLS) {
      for (const role of TEXT_ROLES) pairs.push({ theme: name, fg: role, bg: fill, min: TEXT_MIN, ratio: contrast(t[role], t[fill]) });
      // Text on the wash (a badge, a selected item, a hovered button), the wash itself composited over the fill.
      const washed = hex(over(t.wash, t[fill]));
      for (const role of WASH_TEXT_ROLES) {
        pairs.push({ theme: name, fg: role, bg: `wash over ${fill}`, min: TEXT_MIN, ratio: contrast(t[role], washed) });
      }
      for (const role of [...NON_TEXT, ...outlined]) {
        pairs.push({ theme: name, fg: role, bg: fill, min: NON_TEXT_MIN, ratio: contrast(t[role], t[fill]) });
      }
    }
    for (const [ink, fill] of INKS) pairs.push({ theme: name, fg: ink, bg: fill, min: TEXT_MIN, ratio: contrast(t[ink], t[fill]) });
  }
  return pairs;
}

export function failingPairs(themes, outlined = []) {
  return contrastPairs(themes, outlined).filter((p) => !(p.ratio >= p.min));
}

/** The custom properties a rule declares, in order (a property declared twice in one rule throws). */
export function ruleVars(rule) {
  const vars = new Map();
  for (const decl of rule.body.split(';')) {
    const m = decl.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/);
    if (m) {
      if (vars.has(m[1])) throw new Error(`${rule.selector}: ${m[1]} is declared twice`);
      vars.set(m[1], m[2]);
    }
  }
  return vars;
}

export const LIGHT_SELECTOR = ':root';
export const DARK_MEDIA = '@media (prefers-color-scheme: dark)';
export const DARK_MEDIA_SELECTOR = ':root:where(:not([data-theme="light"]))';
export const DARK_ATTR_SELECTOR = ':root[data-theme="dark"]';

/** The three token blocks: where each must stand (its at-rule, '' at the top level) and its selector. */
const BLOCKS = [
  { label: 'light', at: '', selector: LIGHT_SELECTOR },
  { label: 'dark (media query)', at: DARK_MEDIA, selector: DARK_MEDIA_SELECTOR },
  { label: 'dark (data-theme)', at: '', selector: DARK_ATTR_SELECTOR },
];
const isBlock = (rule) => BLOCKS.some((b) => b.at === rule.at && b.selector === rule.selector);

/** The variables each block must hold, from the tokens: role variables per theme, the scale in the light block. */
export function expectedBlocks(themes, scale) {
  const roleVars = (theme) => new Map(Object.entries(ROLE_VARS).map(([role, cssVar]) => [cssVar, themes[theme][role]]));
  const light = roleVars('light');
  for (const [k, v] of Object.entries(scale)) light.set(k, v);
  return { light, dark: roleVars('dark') };
}

/** Problems between the tokens and the style sheet's three blocks. Every rule of the sheet is read, not only the first
 *  match: each block must exist exactly once, nothing else may use a block's selector, and no other rule may declare a
 *  token variable. */
export function checkBlocks(css, themes, scale) {
  const problems = [];
  const want = expectedBlocks(themes, scale);
  const rules = cssRules(css);
  const got = {};
  for (const block of BLOCKS) {
    const found = rules.filter((r) => r.at === block.at && r.selector === block.selector);
    if (found.length > 1) problems.push(`${block.label}: ${found.length} blocks, one expected`);
    got[block.label] = found.length ? ruleVars(found[0]) : null;
  }
  const blockSelectors = new Set(BLOCKS.map((b) => b.selector));
  const tokenVars = new Set([...want.light.keys(), ...want.dark.keys()]);
  for (const rule of rules) {
    if (isBlock(rule)) continue;
    const where = `${rule.at ? `${rule.at} ` : ''}${rule.selector}`;
    if (blockSelectors.has(rule.selector)) problems.push(`${where}: a token block's selector outside its place`);
    for (const k of ruleVars(rule).keys()) if (tokenVars.has(k)) problems.push(`${where}: redefines ${k}`);
  }
  const compare = (label, expected, actual) => {
    if (!actual) {
      problems.push(`${label}: block not found`);
      return;
    }
    for (const [k, v] of expected) {
      if (!actual.has(k)) problems.push(`${label}: ${k} is missing`);
      else if (actual.get(k).toLowerCase() !== String(v).toLowerCase()) problems.push(`${label}: ${k} is ${actual.get(k)}, tokens.js says ${v}`);
    }
    for (const k of actual.keys()) if (!expected.has(k)) problems.push(`${label}: ${k} is not in tokens.js`);
  };
  compare('light', want.light, got.light);
  compare('dark (media query)', want.dark, got['dark (media query)']);
  compare('dark (data-theme)', want.dark, got['dark (data-theme)']);
  const a = got['dark (media query)'];
  const b = got['dark (data-theme)'];
  if (a && b) {
    const keys = new Set([...a.keys(), ...b.keys()]);
    for (const k of keys) if (a.get(k) !== b.get(k)) problems.push(`the two dark blocks differ at ${k}`);
  }
  return problems;
}

/** A colour written as a value rather than a token variable: a hex colour or a colour function. The keywords
 *  `transparent` and `currentColor` are not colours of the palette and stay allowed. */
const COLOUR_LITERAL = /#[0-9a-f]{3,8}(?![\w-])|(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;

/** The CSS named colours (CSS Color 4, 148 names) and the system colours, current and deprecated (CSS Color 4,
 *  section 6.2 and appendix A). Matched as whole words in a declaration's value, never in its property. */
export const NAMED_COLOURS = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue
  blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
  darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred
  darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue
  dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green
  greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue
  lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon
  mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen
  mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab
  orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
  powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver
  skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen`.split(/\s+/);
export const SYSTEM_COLOURS = `AccentColor AccentColorText ActiveText ButtonBorder ButtonFace ButtonText Canvas
  CanvasText Field FieldText GrayText Highlight HighlightText LinkText Mark MarkText SelectedItem SelectedItemText
  VisitedText ActiveBorder ActiveCaption AppWorkspace Background ButtonHighlight ButtonShadow CaptionText InactiveBorder
  InactiveCaption InactiveCaptionText InfoBackground InfoText Menu MenuText Scrollbar ThreeDDarkShadow ThreeDFace
  ThreeDHighlight ThreeDLightShadow ThreeDShadow Window WindowFrame WindowText`.split(/\s+/);
const NAMED_COLOUR = new RegExp(`(?<![\\w-])(${[...NAMED_COLOURS, ...SYSTEM_COLOURS].join('|')})(?![\\w-])`, 'i');

/** A rule's declarations as property and value. The sheet's values hold no `;` inside a string or url() (none has
 *  either), which the test of the sheet itself checks, so a plain split is exact. */
export function declarations(body) {
  return body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
    const at = d.indexOf(':');
    return at < 0 ? { property: d, value: '' } : { property: d.slice(0, at).trim(), value: d.slice(at + 1).trim() };
  });
}

/** What the checks here cannot read, so the sheet may hold none of it: a rule whose body holds a further rule (CSS
 *  nesting: the checks read one level of rules, and a nested rule would hide its declarations from them); an at-rule the
 *  walker does not enter as a group of ordinary rules (ENTERED_AT_RULES): a statement at-rule (`@import …;`, `@layer a,
 *  b;`, `@charset`, `@namespace`) and one that holds declarations directly (`@font-face`, `@property`, `@page`); a `;`
 *  in a rule's prelude, which is where a statement at-rule lands when a rule follows it (`@layer a, b; .tile {` reads as
 *  one prelude); text after the last rule (a statement at-rule at the end); and a `;` inside a quoted string or an
 *  unquoted url() (declarations are split on `;`). */
export function unreadable(css) {
  const problems = [];
  const walk = (src, at) => {
    const { found, rest } = blocks(src);
    for (const { prelude, body } of found) {
      const where = `${at ? `${at} ` : ''}${prelude.replace(/\s+/g, ' ')}`;
      if (prelude.includes(';')) {
        problems.push(`${where}: a ; in a rule's prelude (a statement at-rule before the rule?)`);
      } else if (prelude.startsWith('@')) {
        const name = (prelude.match(/^@[\w-]+/) || [prelude])[0].toLowerCase();
        if (ENTERED_AT_RULES.includes(name)) walk(body, prelude.replace(/\s+/g, ' '));
        else problems.push(`${where}: an at-rule the checks do not read`);
      } else if (body.includes('{')) {
        problems.push(`${where}: a nested rule`);
      }
    }
    if (rest.trim()) problems.push(`${at ? `${at}: ` : ''}text after the last rule (a statement at-rule?): ${rest.trim().slice(0, 40)}`);
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), '');
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let quote = null;
  let url = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      else if (ch === ';') return [...problems, 'a ; inside a quoted string'];
    } else if (url) {
      if (ch === ')') url = false;
      else if (ch === ';') return [...problems, 'a ; inside url()'];
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (/url\($/i.test(text.slice(Math.max(0, i - 3), i + 1)) && !/["']/.test(text.slice(i + 1).trimStart()[0] || '')) url = true;
  }
  if (quote) problems.push('a quoted string that does not end');
  return problems;
}

/** Rules whose declarations write a colour other than through a token variable: a hex colour, a colour function, a
 *  named colour or a system colour in the value of any declaration, except the token variables (`--…`) of the three
 *  token blocks. So a literal in an ordinary declaration inside a token block (`:root { background: #fff; }`) fails
 *  too. A value's quoted strings are not read for names (`content: "Red"` is text, not a colour). */
export function colourLiterals(css) {
  return cssRules(css)
    .filter((rule) => declarations(rule.body).some(({ property, value }) => {
      if (isBlock(rule) && property.startsWith('--')) return false;
      const unquoted = value.replace(/"[^"]*"|'[^']*'/g, '""');
      return COLOUR_LITERAL.test(value) || NAMED_COLOUR.test(unquoted);
    }))
    .map((rule) => `${rule.at ? `${rule.at} ` : ''}${rule.selector}`);
}

const describePair = (p) => `${p.theme}: ${p.fg} on ${p.bg} is ${p.ratio.toFixed(2)}:1, needs ${p.min}:1`;

// ---- The tests ---------------------------------------------------------------------------------------------------------

test('tokens.js holds every colour role in both themes', () => {
  assert.deepEqual(checkRoles(THEMES), []);
  for (const role of EXPECTED_ROLES) assert.ok(ROLE_VARS[role], `role ${role} has no CSS variable`);
});

test('styles.css: the light block and both dark blocks equal tokens.js, and the dark blocks equal each other', () => {
  assert.deepEqual(checkBlocks(CSS, THEMES, SCALE), []);
});

test('the base control rule outlines inputs, selects and buttons with control-border', () => {
  const base = cssRules(CSS).find((r) => /(^|,)\s*input\s*,\s*select\s*,\s*button\b/.test(r.selector));
  assert.ok(base, 'the rule for input, select and button was not found');
  assert.match(base.body, /border:\s*1px solid var\(--control-border\)/);
});

test('every pair of the list reaches its contrast ratio in light and dark', () => {
  const outlined = [...new Set(controlOutlines(CSS).map((f) => f.role))];
  const pairs = contrastPairs(THEMES, outlined);
  // 2 themes x (4 fills x (6 text roles + 4 on the wash + 2 non-text) + 2 inks), plus border or divider where one outlines
  // a control.
  assert.equal(pairs.length, 2 * (4 * (6 + 4 + 2 + outlined.length) + 2));
  assert.deepEqual(failingPairs(THEMES, outlined).map(describePair), []);
});

test('styles.css writes no colour except through a token variable (hex, colour function, named or system colour)', () => {
  assert.equal(NAMED_COLOURS.length, 148);
  assert.deepEqual(colourLiterals(CSS), []);
  assert.match(CSS, /\.dialog::backdrop\s*\{\s*background:\s*var\(--backdrop\)/);
});

test('no control is outlined with border or divider (they would need 3:1)', () => {
  assert.deepEqual(controlOutlines(CSS), []);
});

// ---- Negative cases: the same checkers on broken input -----------------------------------------------------------------

const withOverrides = (overrides) => ({
  light: { ...THEMES.light, ...(overrides.light || {}) },
  dark: { ...THEMES.dark, ...(overrides.dark || {}) },
});

test('negative: the committed fixture with a pale muted text fails, on muted text only, in both themes', () => {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  // Only what the fixture adds to the failures of the real tokens (none, when they pass), so that this case says the
  // same thing whether or not another pair fails.
  const key = (p) => `${p.theme}|${p.fg}|${p.bg}`;
  const base = new Set(failingPairs(THEMES).map(key));
  const failing = failingPairs(withOverrides(fixture.overrides)).filter((p) => !base.has(key(p)));
  assert.ok(failing.length > 0, 'the checker passed a pale muted text');
  assert.deepEqual([...new Set(failing.map((p) => p.fg))], ['muted']);
  assert.deepEqual([...new Set(failing.map((p) => p.theme))].sort(), ['dark', 'light']);
  // Muted text on each fill and on the wash over each fill, in both themes.
  assert.equal(failing.length, 2 * FILLS.length * 2, failing.map(describePair).join('\n'));
});

test('negative: the accent and danger from before fix round 1 fail on the wash only (a hovered button)', () => {
  // G1 pass 1 of package 1, S2: danger text on the hovered menu items measured 4.08:1 in dark. These values pass on
  // every plain fill, so only the wash pairs can catch them.
  const before = withOverrides({ light: { accent: '#226cc6' }, dark: { accent: '#338ced', danger: '#eb6263' } });
  const failing = failingPairs(before).map(describePair);
  assert.ok(failing.length > 0, 'the old values passed on the wash');
  assert.ok(failing.every((line) => / on wash over /.test(line)), failing.join('\n'));
  assert.ok(failing.includes('dark: danger on wash over raised is 4.08:1, needs 4.5:1'), failing.join('\n'));
  assert.ok(failing.some((line) => line.startsWith('dark: accent on wash over raised')), failing.join('\n'));
  assert.ok(failing.some((line) => line.startsWith('light: accent on wash over code')), failing.join('\n'));
});

test('negative: a missing or renamed token fails', () => {
  const missing = withOverrides({});
  delete missing.dark.accent;
  assert.deepEqual(checkRoles(missing), ['dark: role accent is missing']);
  const renamed = withOverrides({});
  renamed.light['control-outline'] = renamed.light['control-border'];
  delete renamed.light['control-border'];
  assert.deepEqual(checkRoles(renamed), ['light: role control-border is missing']);
});

test('negative: a variable missing or renamed in styles.css, or dark blocks that differ, fails', () => {
  const dropped = CSS.replace(/(:root \{[\s\S]*?)\s*--ink-2: [^;]+;/, '$1');
  assert.notEqual(dropped, CSS);
  assert.ok(checkBlocks(dropped, THEMES, SCALE).includes('light: --ink-2 is missing'));

  const renamed = CSS.replace('--control-border: #8a8a8a;', '--control-outline: #8a8a8a;');
  assert.notEqual(renamed, CSS);
  const renamedProblems = checkBlocks(renamed, THEMES, SCALE);
  assert.ok(renamedProblems.includes('light: --control-border is missing'));
  assert.ok(renamedProblems.includes('light: --control-outline is not in tokens.js'));

  const attr = CSS.indexOf(DARK_ATTR_SELECTOR);
  const changed = CSS.slice(0, attr) + CSS.slice(attr).replace('--ink-2: #9c9c9c;', '--ink-2: #9d9d9d;');
  assert.notEqual(changed, CSS);
  const darkProblems = checkBlocks(changed, THEMES, SCALE);
  assert.ok(darkProblems.includes('the two dark blocks differ at --ink-2'));
  assert.ok(darkProblems.includes('dark (data-theme): --ink-2 is #9d9d9d, tokens.js says #9c9c9c'));
});

test('negative: a second block, a block selector elsewhere, or a later redefinition of a token fails', () => {
  const darkAccent = THEMES.dark.accent;
  const secondRoot = `${CSS}\n:root { --accent: ${darkAccent}; }\n`;
  assert.ok(checkBlocks(secondRoot, THEMES, SCALE).includes('light: 2 blocks, one expected'));

  const secondAttr = `${CSS}\n:root[data-theme="dark"] { --accent: #ffffff; }\n`;
  assert.ok(checkBlocks(secondAttr, THEMES, SCALE).includes('dark (data-theme): 2 blocks, one expected'));

  const secondMedia = `${CSS}\n@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) { --danger: #ffffff; } }\n`;
  assert.ok(checkBlocks(secondMedia, THEMES, SCALE).includes('dark (media query): 2 blocks, one expected'));

  const elsewhere = `${CSS}\n@media (max-width: 600px) { :root { --space-4: 12px; } }\n`;
  const elsewhereProblems = checkBlocks(elsewhere, THEMES, SCALE);
  assert.ok(elsewhereProblems.includes('@media (max-width: 600px) :root: a token block\'s selector outside its place'));
  assert.ok(elsewhereProblems.includes('@media (max-width: 600px) :root: redefines --space-4'));

  const redefined = `${CSS}\n.menu-popover { --danger: #ff0000; }\n`;
  assert.deepEqual(checkBlocks(redefined, THEMES, SCALE), ['.menu-popover: redefines --danger']);

  // A custom property that is not a token is not a redefinition.
  assert.deepEqual(checkBlocks(`${CSS}\n.tile { --tile-gap: 8px; }\n`, THEMES, SCALE), []);
});

test('styles.css holds nothing the checks cannot read (a nested rule, an at-rule they do not enter, a ; in a prelude, a string or url(), text after the last rule)', () => {
  assert.deepEqual(unreadable(CSS), []);
});

test('negative: a colour literal outside the token blocks fails, inside them it does not', () => {
  assert.deepEqual(colourLiterals(`${CSS}\n.dialog::backdrop { background: rgba(0, 0, 0, 0.35); }\n`), ['.dialog::backdrop']);
  assert.deepEqual(colourLiterals(`${CSS}\n@media (max-width: 600px) { .tile { color: #f00; } }\n`), ['@media (max-width: 600px) .tile']);
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { border-color: hsl(0 0% 50%); }\n`), ['.tile']);
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { border-color: transparent; color: currentColor; }\n`), []);
});

test('negative: a named or system colour, and a literal in an ordinary declaration of a token block, fail', () => {
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { color: white; }\n`), ['.tile']);
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { border: 1px solid DarkSlateGray; }\n`), ['.tile']);
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { outline-color: Highlight; }\n`), ['.tile']);
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { background: ButtonFace; }\n`), ['.tile']);
  // The light block with an ordinary declaration: the sheet's :root block, with one declaration added.
  const lightBlock = CSS.replace(/(^|\n):root\s*\{/, '$1:root { background: #f9f9f9;');
  assert.notEqual(lightBlock, CSS, 'the light block was not found to plant the declaration in');
  assert.deepEqual(colourLiterals(lightBlock), [':root']);
  const darkBlock = CSS.replace(':root[data-theme="dark"] {', ':root[data-theme="dark"] { color: black;');
  assert.notEqual(darkBlock, CSS, 'the dark block was not found to plant the declaration in');
  assert.deepEqual(colourLiterals(darkBlock), [':root[data-theme="dark"]']);
  // Not colours: a name in a property, inside a longer word, or in a quoted string; and a token variable in a block.
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { white-space: nowrap; transition: background-color .1s; content: "Red"; }\n`), []);
  assert.deepEqual(colourLiterals(`${CSS}\n.tile { animation: tan-fade 1s; font-family: redaction, sans-serif; }\n`), []);
});

test('negative: a nested rule, or a ; inside a string or url(), is refused (a check could not read it)', () => {
  assert.deepEqual(unreadable(`${CSS}\n.tile { color: var(--ink); .x { --danger: #ff0000; } }\n`), ['.tile: a nested rule']);
  assert.deepEqual(unreadable(`${CSS}\n.tile::after { content: "a;b"; }\n`), ['a ; inside a quoted string']);
  assert.deepEqual(unreadable(`${CSS}\n.tile::after { content: 'a;b'; }\n`), ['a ; inside a quoted string']);
  assert.deepEqual(unreadable(`${CSS}\n.tile { background: url(data:image/png;base64,AAAA); }\n`), ['a ; inside url()']);
  assert.deepEqual(unreadable(`${CSS}\n.tile::after { content: "abc }\n`).at(-1), 'a quoted string that does not end');
  // Not refused: quotes and url() without a ; in them.
  assert.deepEqual(unreadable(`${CSS}\n.tile::after { content: "a"; background: url(x.png); }\n`), []);
  assert.deepEqual(declarations('color: var(--ink); --a: 1'), [{ property: 'color', value: 'var(--ink)' }, { property: '--a', value: '1' }]);
});

test('negative: a statement at-rule, an at-rule holding declarations, and text after the last rule are refused', () => {
  // A statement at-rule followed by a rule: its text lands in the rule's prelude, and the rule's colour would go unread.
  const layered = `${CSS}\n@layer base, parts;\n.tile { color: white; }\n`;
  assert.deepEqual(colourLiterals(layered), [], 'the colour checker cannot see the rule behind a statement at-rule');
  assert.deepEqual(unreadable(layered), ['@layer base, parts; .tile: a ; in a rule\'s prelude (a statement at-rule before the rule?)']);
  assert.deepEqual(unreadable(`@charset "utf-8";\n${CSS}`).length, 1);
  assert.match(unreadable(`@charset "utf-8";\n${CSS}`)[0], /^@charset "utf-8"; :root: a ; in a rule's prelude/);
  assert.deepEqual(unreadable(`${CSS}\n@media (max-width: 600px) { @import url(x.css); .tile { color: var(--ink); } }\n`),
    ['@media (max-width: 600px) @import url(x.css); .tile: a ; in a rule\'s prelude (a statement at-rule before the rule?)']);
  // At-rules that hold declarations directly, not rules: not read, so refused.
  assert.deepEqual(unreadable(`${CSS}\n@property --tile-ink { syntax: '<color>'; inherits: false; initial-value: red; }\n`),
    ['@property --tile-ink: an at-rule the checks do not read']);
  assert.deepEqual(unreadable(`${CSS}\n@font-face { font-family: x; src: local(x); }\n`), ['@font-face: an at-rule the checks do not read']);
  assert.deepEqual(unreadable(`${CSS}\n@page { color: red; }\n`), ['@page: an at-rule the checks do not read']);
  assert.deepEqual(unreadable(`${CSS}\n@layer parts { .tile { color: red; } }\n`), ['@layer parts: an at-rule the checks do not read']);
  // A statement at-rule at the very end has no rule after it: text after the last rule.
  assert.deepEqual(unreadable(`${CSS}\n@import url(x.css);\n`), ['text after the last rule (a statement at-rule?): @import url(x.css);']);
  // Not refused: the group at-rules the checks enter, and a nested group.
  assert.deepEqual(ENTERED_AT_RULES, ['@media', '@supports', '@container', '@keyframes']);
  assert.deepEqual(unreadable(`${CSS}\n@supports (display: grid) { @media (min-width: 1px) { .tile { color: var(--ink); } } }\n`), []);
  assert.deepEqual(unreadable(`${CSS}\n@keyframes r2 { from { opacity: 0; } to { opacity: 1; } }\n`), []);
});

test('negative: a control outlined with border makes border a 3:1 pair, which fails', () => {
  const css = `${CSS}\n.segmented button.extra { border: 1px solid var(--border); }\n`;
  const outlined = [...new Set(controlOutlines(css).map((f) => f.role))];
  assert.deepEqual(outlined, ['border']);
  assert.ok(contrastPairs(THEMES, outlined).some((p) => p.fg === 'border'), 'border was not added to the pairs');
  assert.ok(failingPairs(THEMES, outlined).some((p) => p.fg === 'border'), 'border passed 3:1 as a control outline');
  assert.ok(!failingPairs(THEMES).some((p) => p.fg === 'border'), 'border is measured although no control uses it');
});

test('the colour arithmetic: known ratios, and alpha composited over the fill', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(2), '21.00');
  assert.equal(contrast('#ffffff', '#ffffff').toFixed(2), '1.00');
  assert.equal(hex(over('rgba(0, 0, 0, 0.5)', '#ffffff')), '#808080');
  // The same alpha colour measures differently over different fills: it is composited, not read as opaque.
  assert.notEqual(contrast(THEMES.light.border, '#ffffff').toFixed(3), contrast(THEMES.light.border, '#000000').toFixed(3));
  assert.throws(() => parseColor('blue'));
});
