import { applySwitchers } from './dashboard/switchQuery.js';
import { formatView, parseView, validCondition } from './dashboard/viewState.js';
import { chatTiles } from './chatDashboard.js';
import { DATE_RANGES } from '../format.js';

const safe = x => typeof x === 'string' && x.trim() && Array.from(x).length <= 120 && !/[\p{Cc}\p{Cs}]/u.test(x);

// Resolve labels against the current readable view. Never interpret model
// output as a state patch, member expression, URL or dashboard edit.
export function chatChange(doc, view, proposal) {
  if (!proposal || Object.keys(proposal).length !== 3) return null;
  const { action, target, value } = proposal;
  if (!safe(target) || !safe(value)) return null;
  const matches = [];
  if (action === 'filter') {
    if (target === 'Date range' && DATE_RANGES.includes(value)) matches.push({ range: value });
    for (const w of view.controls) {
      if ((w.label || w.member) !== target) continue;
      if (!validCondition(view.fields.get(w.member), w.operator, [value])) return null;
      matches.push({ values: new Map(view.values).set(w.id, [value]) });
    }
  } else if (action === 'time-grain') {
    for (const w of view.switchers) {
      if (w.type !== 'time-grain' || (w.label || 'Group by') !== target) continue;
      if (!w.grains.includes(value)) return null;
      matches.push({ choices: new Map(view.choices).set(w.id, value), cross: new Map() });
    }
  } else if (action === 'cross-filter') {
    for (const { id, title } of chatTiles(doc)) {
      const source = view.sources.get(id);
      if (!source) continue;
      const { query } = applySwitchers(source.query, id, view.switchers, view.choices, view.cubes, view.visible);
      for (const member of query.dimensions || []) {
        if (target !== title && target !== title + ' / ' + member) continue;
        if (!validCondition(view.fields.get(member), 'equals', [value])) return null;
        const pick = { not: false, parts: [{ member, grain: null, value }] };
        matches.push({ cross: new Map(view.cross).set(id, [pick]) });
      }
    }
  }
  if (matches.length !== 1) return null;
  const next = formatView({ ...view, ...matches[0] }, view);
  return next === null || next === formatView(view, view) || parseView(next, view).reasons.length ? null : next;
}
