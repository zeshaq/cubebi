// The address contains only explicit choices. Saved values, user attributes, SQL
// and queries never feed the encoder. A pick must name a grouping on its own tile.
import { DATE_RANGES } from '../../format.js';
import { isSqlReport } from '../reportQuery.js';
import { partProblem } from '../interaction/filters.js';
import { isKnownGrain } from '../interaction/timeBuckets.js';
import { MAX_SEARCH } from '../returnRoute.js';
import { applySwitchers, switchFields } from './switchQuery.js';
import { walk } from './layoutChanges.js';

const MEMBER = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;
const KEY = /^([fxgst])\.([A-Za-z0-9_-]{1,64})$/;
const UNARY = new Set(['set', 'notSet']);
const DATE_PAIR = new Set(['inDateRange', 'notInDateRange']);
const DATE_ONE = new Set(['beforeDate', 'afterDate', 'beforeOrOnDate', 'afterOrOnDate']);
const TEXT = new Set(['contains', 'notContains', 'startsWith', 'notStartsWith', 'endsWith', 'notEndsWith']);
const NUMBER = new Set(['gt', 'gte', 'lt', 'lte']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const defaults = () => ({ activeTabs: new Map(), choices: new Map(), values: new Map(), cross: new Map(), passed: new Map(), range: undefined });

export function viewModel(dashboard, cubes, country = null) {
  const widgets = [...walk(dashboard?.layout?.widgets || [])].map(({ widget }) => widget);
  // Resolve a profile default on a copy. The stored layout and explicit URL values stay separate.
  const controls = widgets.filter(w => w.type === 'filter').map(w =>
    w.defaultFrom === 'country' ? { ...w, values: country ? [country] : [] } : w);
  const tabGroups = new Map(widgets.filter(w => w.type === 'tabs').map(w => [w.id, w.tabs]));
  const switchers = widgets.filter(w => w.type === 'time-grain' || w.type === 'field-switcher');
  const visible = switchers.length ? switchFields(cubes || []) : new Map();
  const aggregates = new Map();
  const sources = new Map();
  if (dashboard?.layout?.crossFilter) {
    const reports = new Map(dashboard.items.map(({ id, report }) => ['tile-' + id, report]));
    for (const widget of widgets) {
      const report = reports.get(widget.id);
      if (widget.type === 'chart' && widget.crossFilter !== false && report?.query && !isSqlReport(report) &&
          !report.query.sql) sources.set(widget.id, report);
    }
  }
  const fields = new Map();
  for (const cube of cubes || []) {
    for (const m of cube.measures || []) aggregates.set(m.name, m.aggType);
    for (const field of cube.dimensions || []) {
      if (!field.synthetic && field.public !== false && field.isVisible !== false) fields.set(field.name, field.type);
    }
  }
  return { tabGroups, switchers, cubes: cubes || [], visible, controls, sources, fields, aggregates, savedRange: dashboard?.date_range || null };
}

function validText(value) {
  return typeof value === 'string' && value.length <= 200 && !/[\p{Cc}\p{Cs}]/u.test(value);
}

function validDate(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

function validScalar(type, value) {
  if (type === 'number') return /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
  if (type === 'boolean') return ['true', 'false', '0', '1'].includes(value);
  return type === 'string';
}

export function validCondition(type, operator, values) {
  if (!type || values.length > 100 || !values.every(validText)) return false;
  if (UNARY.has(operator)) return values.length === 0;
  if (DATE_PAIR.has(operator) && values.length === 1) return type === 'time' && DATE_RANGES.includes(values[0]);
  if (DATE_PAIR.has(operator)) return type === 'time' && values.length === 2 && values.every(validDate) && values[0] <= values[1];
  if (DATE_ONE.has(operator)) return type === 'time' && values.length === 1 && validDate(values[0]);
  if (TEXT.has(operator)) return type === 'string' && values.length === 1;
  if (NUMBER.has(operator)) return type === 'number' && values.length === 1 && validScalar(type, values[0]);
  return ['equals', 'notEquals'].includes(operator) && values.length > 0 && values.every(v => validScalar(type, v));
}

function readPick(tokens, source, fields) {
  if (!source || !['is', 'not'].includes(tokens[0]) || tokens.length < 4 || tokens.length > 19 || tokens.length % 3 !== 1) return null;
  const parts = [];
  for (let i = 1; i < tokens.length; i += 3) {
    const [member, grain, value] = tokens.slice(i, i + 3);
    const type = fields.get(member);
    if (!type || !MEMBER.test(member) || member.length > 128 || grain === null ||
      (value !== null && !validText(value))) return null;
    const { dimensions, timeDimensions } = source.query;
    if (grain) {
      if (type !== 'time' || !isKnownGrain(grain) || !Array.isArray(timeDimensions) ||
        !timeDimensions.some(td => td?.dimension === member && td.granularity === grain)) return null;
    } else if (!Array.isArray(dimensions) || !dimensions.includes(member) ||
      (value !== null && !validScalar(type, value))) return null;
    const part = { member, grain: grain || null, value };
    if (partProblem(part, type === 'time')) return null;
    parts.push(part);
  }
  return { not: tokens[0] === 'not', parts };
}

function unpack(value) {
  return value.split('~').map(token => {
    if (token === '!n') return null;
    if (/!(?![01])/.test(token)) throw new Error('Invalid escape');
    return token.replace(/!([01])/g, (_, digit) => digit === '0' ? '!' : '~');
  });
}

function pack(list) {
  return list.map(token => token === null ? '!n' : token.replaceAll('!', '!0').replaceAll('~', '!1')).join('~');
}

// Malformed singleton duplicates invalidate the entire key, including a valid
// first value. The notice never reflects a raw parameter or inaccessible field.
export function parseView(search, model) {
  const state = defaults();
  const reasons = new Set();
  const reject = () => reasons.add('A setting is invalid or unavailable.');
  const refused = () => ({ ...defaults(), reasons: ['The link is too long or uses an unsupported format.'] });
  if (typeof search !== 'string' || search.length > MAX_SEARCH) return refused();
  const pairs = search ? search.split('&') : [];
  if (pairs.length > 100) return refused();
  const entries = new Map();
  for (const pair of pairs) {
    try {
      const split = pair.indexOf('=');
      const key = decodeURIComponent(split < 0 ? pair : pair.slice(0, split));
      if (!entries.has(key)) entries.set(key, []);
      entries.get(key).push(split < 0 ? null : pair.slice(split + 1));
    } catch { reject(); }
  }
  const tooMany = [...entries.keys()].filter(k => k.startsWith('m.')).length > 10;
  // A cross-filter must refer to the grouping the tile displays after switches.
  // Parse the switchers first even when they follow a mark in the incoming URL.
  const ordered = [...entries].sort(([a], [b]) => Number(a.startsWith('x.')) - Number(b.startsWith('x.')));
  const switched = new Map();
  for (const [key, raw] of ordered) {
    const [, kind, id] = KEY.exec(key) || [];
    if (key === 'v') {
      try { if (raw.length !== 1 || decodeURIComponent(raw[0]) !== '1') return refused(); }
      catch { return refused(); }
      continue;
    }
    if (raw.length > (kind === 'x' ? 20 : 1)) { reject(); continue; }
    for (const item of raw) {
      try {
        if (item === null) { reject(); continue; }
        const value = decodeURIComponent(item);
        if (key === 'range') {
          if (value && !DATE_RANGES.includes(value)) { reject(); continue; }
          if ((value || null) !== model.savedRange) state.range = value || null;
        } else if (key.startsWith('m.')) {
          const member = key.slice(2);
          if (tooMany || member.length > 128 || !MEMBER.test(member) ||
              !validCondition(model.fields.get(member), 'equals', [value])) { reject(); continue; }
          state.passed.set(member, value);
        } else if (kind === 't') {
          const tabs = model.tabGroups.get(id);
          if (!tabs?.some(tab => tab.id === value)) { reject(); continue; }
          if (value !== tabs[0].id) state.activeTabs.set(id, value);
        } else if (kind === 'f') {
          const control = model.controls.find(c => c.id === id);
          if (!control || !model.fields.has(control.member)) { reject(); continue; }
          const [operator, ...values] = unpack(value);
          if (value && (operator !== control.operator || !validCondition(model.fields.get(control.member), operator, values))) {
            reasons.add('Check the values for ' + (control.label || control.member) + '.');
            continue;
          }
          if (UNARY.has(control.operator) ? !value : control.defaultFrom || !same(values, control.values)) state.values.set(id, values);
        } else if (kind === 's' || kind === 'g') {
          const widget = model.switchers.find(w => w.id === id);
          const allowed = kind === 'g'
            ? widget?.type === 'time-grain' && (!value || widget.grains.includes(value))
            : widget?.type === 'field-switcher' && (!value || (widget.members.includes(value) && model.visible.has(value)));
          if (!allowed) { reject(); continue; }
          if ((value || null) !== widget.default) state.choices.set(id, value || null);
        } else if (kind === 'x') {
          const source = model.sources.get(id);
          if (!source) { reject(); continue; }
          if (!switched.has(id)) switched.set(id, applySwitchers(source.query, id, model.switchers, state.choices, model.cubes, model.visible, source.viz));
          const pick = readPick(unpack(value), switched.get(id), model.fields);
          if (!pick) { reject(); continue; }
          if (!state.cross.has(id)) state.cross.set(id, []);
          state.cross.get(id).push(pick);
        } else reject();
      } catch { reject(); }
    }
  }
  // Transfer a drill-through selection to one unambiguous control. If there
  // isn't one, keep a removable standalone condition. An explicit control wins.
  for (const [member, value] of state.passed) {
    const matches = model.controls.filter(c => c.member === member && c.operator === 'equals');
    if (matches.length !== 1) continue;
    const control = matches[0];
    state.passed.delete(member);
    if (entries.has('f.' + control.id)) { reject(); continue; }
    if (control.defaultFrom || !same([value], control.values)) state.values.set(control.id, [value]);
  }
  return { ...state, reasons: [...reasons] };
}

export function formatView({ range, values, cross, passed = new Map(), choices = new Map(), activeTabs = new Map() }, model) {
  const pairs = [];
  const add = (key, value) => pairs.push(key + '=' + encodeURIComponent(value));
  try {
    if (range !== undefined && range !== model.savedRange) add('range', range || '');
    for (const id of [...activeTabs.keys()].sort()) {
      const tabs = model.tabGroups.get(id);
      const selected = activeTabs.get(id);
      if (!tabs?.some(tab => tab.id === selected)) return null;
      if (selected !== tabs[0].id) add('t.' + id, selected);
    }
    for (const id of [...values.keys()].sort()) {
      const control = model.controls.find(c => c.id === id);
      if (!control) return null;
      const chosen = values.get(id);
      if (UNARY.has(control.operator) ? chosen.length > 0 : !control.defaultFrom && same(chosen, control.values)) continue;
      add('f.' + id, chosen.length ? pack([control.operator, ...chosen]) : '');
    }
    for (const id of [...choices.keys()].sort()) {
      const widget = model.switchers.find(w => w.id === id);
      if (!widget) return null;
      const selected = choices.get(id);
      if (selected === widget.default) continue;
      const grain = widget.type === 'time-grain';
      if (selected !== null && !(grain ? widget.grains.includes(selected)
        : widget.members.includes(selected) && model.visible.has(selected))) return null;
      add((grain ? 'g.' : 's.') + id, selected ?? '');
    }
    if (passed.size > 10) return null;
    for (const member of [...passed.keys()].sort()) {
      const value = passed.get(member);
      if (member.length > 128 || !MEMBER.test(member) || !validCondition(model.fields.get(member), 'equals', [value])) return null;
      add('m.' + member, value);
    }
    for (const id of [...cross.keys()].sort()) {
      for (const pick of cross.get(id)) {
        add('x.' + id, pack([pick.not ? 'not' : 'is', ...pick.parts.flatMap(p => [p.member, p.grain || '', p.value])]));
      }
    }
  } catch { return null; }
  const search = pairs.join('&');
  if (search.length > MAX_SEARCH || pairs.length > 100) return null;
  return search;
}
