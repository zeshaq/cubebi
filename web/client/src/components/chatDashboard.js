import { walk } from './dashboard/layoutChanges.js';
import { hasReport } from './sharing/contentAccess.js';

function clean(value) {
  const chars = Array.from(String(value ?? '').replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim());
  return chars.length > 120 ? chars.slice(0, 119).join('') + '…' : chars.join('');
}

const display = value => value === null ? 'No value' : value === '' ? 'Empty text' : value;

// Project only the title of each readable report. Keep the current dashboard
// values separate from saved queries, draft inputs, raw rows and profile data.
export function chatDashboard(doc, view) {
  const readable = doc.items.filter(hasReport);
  const items = new Map(readable.map(item => ['tile-' + item.id, item.report.name]));
  const tiles = [];
  const titles = new Map();
  if (doc.layout) {
    for (const { widget } of walk(doc.layout.widgets)) {
      if (widget.type !== 'chart' || !items.has(widget.id)) continue;
      const title = clean(widget.title) || clean(items.get(widget.id));
      if (title && tiles.length < 40) {
        tiles.push(title);
        titles.set(widget.id, title);
      }
    }
  } else {
    for (const item of readable) tiles.push(clean(item.report.name));
  }

  const controls = [];
  function add(label, value) {
    if (controls.length < 20 && clean(label) && clean(value)) controls.push({ label: clean(label), value: clean(value) });
  }
  add('Date range', view.range === undefined ? view.savedRange : view.range);
  add('Time zone', view.timeZone);
  for (const control of view.controls) {
    const label = control.label || control.member;
    const values = view.values.get(control.id) ?? control.values ?? [];
    const unary = ['set', 'notSet', 'measureFilter'].includes(control.operator);
    if (unary && !view.values.has(control.id)) add(label, control.operator);
    else add(label, values.length ? (control.operator || 'equals') + ' ' + values.map(display).join(', ') : 'cleared');
  }
  for (const widget of view.switchers) {
    const selected = view.choices.has(widget.id) ? view.choices.get(widget.id) : widget.default;
    if (widget.type === 'time-grain') add(widget.label || 'Group by', selected || 'As saved');
    else if (!selected || view.visible.has(selected)) add(widget.label || 'Field', selected || 'As saved');
  }
  for (const [member, value] of view.passed) add(member, display(value));
  for (const [id, picks] of view.cross) {
    const title = doc.layout ? titles.get(id) : items.get(id);
    if (!title) continue;
    for (const pick of picks) add(title, (pick.not ? 'Exclude ' : '') +
      pick.parts.map(p => p.member + ' = ' + display(p.value)).join(', '));
  }
  return { title: clean(doc.name) || 'Dashboard', tiles: tiles.filter(Boolean).slice(0, 40), controls };
}
