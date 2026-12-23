import { compatible } from './sqlBindings.js';
import SwitcherForm from './SwitcherForm.jsx';
import FilterAliases from './FilterAliases.jsx';
import FilterEditor from './FilterEditor.jsx';
import FilterTargets from './FilterTargets.jsx';
import { duplicateWidget } from './duplicateWidget.js';
import Button from '../../ui/Button.jsx';
import { autoHeight, destinations, limitsFor, walk } from './layoutChanges.js';

const uid = () => crypto.randomUUID();

export function WidgetTools({ save }) {
  function add(type) {
    const widget = { id: uid(), type, position: { x: 0, y: 0, w: 12, h: 3 } };
    if (type === 'text') widget.markdown = '## Section title';
    if (type === 'tabs') widget.tabs = ['Overview', 'Details'].map((title) => ({ title, id: uid(), widgets: [] }));
    if (type === 'stack' || type === 'grid') widget.widgets = [];
    if (type === 'grid') widget.title = 'Group';
    if (type === 'stack') {
      widget.direction = 'row';
      widget.position.h = 8;
    }
    save({ kind: 'layout', op: 'insert', widget });
  }
  return (
    <>
      <Button onClick={() => add('text')}>Add text</Button>
      <select aria-label="Add layout" value="" onChange={(event) => add(event.target.value)}>
        <option disabled value="">Add layout…</option>
        <option value="grid">Grid group</option>
        <option value="stack">Stack</option>
        <option value="tabs">Tabs</option>
      </select>
    </>
  );
}

function CellField({ label, value, min, max, onChange }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input key={value} type="number" min={min} max={max} defaultValue={value}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            event.stopPropagation();
            event.currentTarget.value = value;
            event.currentTarget.blur();
          }
        }}
        onBlur={({ target }) => {
          const number = target.valueAsNumber;
          if (Number.isInteger(number) && number !== value) onChange(number);
          target.value = value;
        }}
      />
    </label>
  );
}

export default function WidgetSettings({ entry, widgets, save, items, cubes }) {
  if (!entry) return null;
  const { widget, parent } = entry;
  const change = (op, options) => save({ kind: 'layout', widgetId: widget.id, op, ...options });
  const update = patch => change('update', { patch });
  const report = widget.type === 'chart' && items?.find(item => 'tile-' + item.id === widget.id)?.report;
  const params = report?.query_kind === 'sql' && report.query?.params;
  const filters = params && [...walk(widgets)].map(entry => entry.widget).filter(w => w.type === 'filter');
  const fields = new Map((cubes || []).flatMap(c => (c.dimensions || [])
    .filter(f => !f.synthetic && f.public !== false && f.isVisible !== false).map(f => [f.name, f.type])));
  const targets = destinations(widgets, widget);
  const at = widget.position;
  const limits = limitsFor(widget);
  const occupied = widget.widgets?.length || widget.tabs?.some((tab) => tab.widgets.length);
  return (
    <>
      {params?.length > 0 && <fieldset>
        <legend>SQL parameter controls</legend>
        {params.map(param => {
          const choices = filters.filter(c => compatible(param, c, fields.get(c.member), widget.id));
          const selected = Object.hasOwn(widget.parameters || {}, param.name) ? widget.parameters[param.name] : '';
          return <label key={param.name} className="field">
          <span>{param.label || param.name} ({param.type})</span>
          <select value={selected} onChange={event => {
            const parameters = { ...widget.parameters };
            if (event.target.value) parameters[param.name] = event.target.value;
            else delete parameters[param.name];
            update({ parameters });
          }}>
            <option value="">Report default</option>
            {selected && !choices.some(c => c.id === selected) && <option disabled value={selected}>Unavailable filter</option>}
            {choices.map(filter => <option key={filter.id} value={filter.id}>{filter.label || filter.member}</option>)}
          </select>
        </label>;
        })}
      </fieldset>}
      {['time-grain', 'field-switcher'].includes(widget.type) && <div className="control-settings">
        <SwitcherForm widget={widget} type={widget.type} cubes={cubes} onSave={update} />
        <FilterTargets widget={widget} widgets={widgets} items={items} cubes={cubes} onChange={update} />
      </div>}
      {widget.type === 'filter' && (
        <div className="control-settings">
          <FilterEditor widget={widget} cubes={cubes} onChange={update} />
          <FilterAliases widget={widget} cubes={cubes} onChange={update} />
          <FilterTargets widget={widget} widgets={widgets} items={items} cubes={cubes} onChange={update} />
        </div>
      )}
      {['filter', 'text'].includes(widget.type) && (
        <Button onClick={() => save({ kind: 'layout', op: 'insert', widget: duplicateWidget(widget.position ? widget : { ...widget, position: { x: 0, y: 0, w: 6, h: 3 } }, uid) })}>
          Duplicate to canvas
        </Button>
      )}
      {widget.type === 'chart' && (
        <label><input type="checkbox" checked={widget.crossFilter !== false}
          onChange={event => change('update', { patch: { crossFilter: event.target.checked ? undefined : false } })} />
          Participate in cross-filtering</label>
      )}
      {widget.type === 'grid' && (
        <label className="field">
          <span>Group title</span>
          <input key={widget.title} defaultValue={widget.title}
            onBlur={({ target }) => change('update', { patch: { title: target.value } })} />
        </label>
      )}
      {widget.type === 'stack' && (
        <label className="field">
          <span>Direction</span>
          <select value={widget.direction} onChange={({ target }) => change('update', { patch: { direction: target.value } })}>
            <option value="row">Horizontal</option>
            <option value="column">Vertical</option>
          </select>
        </label>
      )}
      {widget.tabs?.map((tab) => (
        <label className="field" key={tab.id}>
          <span>Tab title</span>
          <input key={tab.title} defaultValue={tab.title} onBlur={({ target }) => {
            target.value = target.value.trim() || tab.title;
            change('renameTab', { tabId: tab.id, title: target.value });
          }} />
        </label>
      ))}
      {targets.length > 1 && (
        <label className="field">
          <span>Move to</span>
          <select value={parent?.id || ''} onChange={({ target }) => change('transfer', { to: target.value })}>
            {targets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      )}
      {at && (
        <fieldset className="canvas-fields">
          <legend>Grid position</legend>
          <CellField label="Column" value={at.x + 1} min={1} max={13 - at.w}
            onChange={(v) => change('move', { asked: { x: v - 1 } })} />
          <CellField label="Row" value={at.y + 1} min={1} max={10001 - at.h}
            onChange={(v) => change('move', { asked: { y: v - 1 } })} />
          <CellField label="Width in columns" value={at.w} min={limits.minW} max={12 - at.x}
            onChange={(w) => change('size', { asked: { w } })} />
          {!autoHeight(widget) && (
            <CellField label="Height in rows" value={at.h} min={limits.minH} max={100}
              onChange={(h) => change('size', { asked: { h } })} />
          )}
        </fieldset>
      )}
      {widget.type !== 'chart' && (occupied
        ? <p className="muted small">Move the contents out before removing this group.</p>
        : <Button variant="danger" onClick={() => change('delete')}>Remove</Button>)}
    </>
  );
}
