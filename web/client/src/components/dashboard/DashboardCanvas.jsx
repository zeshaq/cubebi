import { memo, useLayoutEffect, useRef, useState } from 'react';
import Button from '../../ui/Button.jsx';
import MoveHandle from '../MoveHandle.jsx';
import TextWidget from '../TextWidget.jsx';
import { COLUMNS, GAP, ROW_HEIGHT, isNarrow, pixelsOf, readingOrder } from '../gridLayout.js';
import { hasReport } from '../sharing/contentAccess.js';
import { cells } from './layoutChanges.js';
import { announce } from './gridMove.js';
import useGridMove from './useGridMove.js';

const placement = ({ x, y, w, h }) => ({ gridColumn: (x + 1) + ' / span ' + w, gridRow: (y + 1) + ' / span ' + h });
const labels = { text: 'Text', grid: 'Grid', tabs: 'Tabs', stack: 'Stack', 'field-switcher': 'Field switcher', 'time-grain': 'Time grain', filter: 'Filter' };

function nameFor(widget, items) {
  if (widget.type !== 'chart') return widget.label || widget.title || labels[widget.type];
  const item = items.get(widget.id);
  return item && hasReport(item) ? widget.title || item.report.name : 'a report not shared with you';
}

function Note({ widget, editing, save, focusedNote }) {
  const [draft, setDraft] = useState(null);
  const [pending, setPending] = useState(null);
  if (!editing) return <TextWidget markdown={widget.markdown} />;
  return (
    <textarea
      aria-label="Text in Markdown"
      placeholder="Write a heading or note in Markdown…"
      value={draft ?? pending ?? widget.markdown}
      onChange={({ target }) => {
        setDraft(target.value);
        if (focusedNote) focusedNote.current = { kind: 'layout', op: 'update', widgetId: widget.id, patch: { markdown: target.value } };
      }}
      onBlur={() => {
        if (draft === null) return;
        if (focusedNote?.current?.widgetId === widget.id) focusedNote.current = null;
        setDraft(null);
        setPending(draft);
        save({ kind: 'layout', op: 'update', widgetId: widget.id, patch: { markdown: draft } })
          .then(() => setPending((current) => current === draft ? null : current));
      }}
    />
  );
}

function Group({ widget, context }) {
  const [editorTab, setEditorTab] = useState(null);
  const tabId = context.editing ? editorTab : context.activeTabs?.get(widget.id);
  const select = id => context.editing ? setEditorTab(id) : context.onTabChange(widget.id, id);
  const tab = widget.tabs?.find((entry) => entry.id === tabId) || widget.tabs?.[0];
  const widgets = tab?.widgets || widget.widgets;
  const stack = widget.type === 'stack';
  return (
    <section className={'canvas-group' + (stack ? ' canvas-stack' : '')}>
      {tab && context.paper && <h3>{tab.title}</h3>}
      {tab && !context.paper && (
        <div className="canvas-tabs" role="group" aria-label="Dashboard tabs">
          {widget.tabs.map((entry) => (
            <Button key={entry.id} aria-pressed={tab.id === entry.id} onClick={() => select(entry.id)}>
              {entry.title}
            </Button>
          ))}
        </div>
      )}
      {widget.type === 'grid' && <h3>{widget.title || 'Group'}</h3>}
      {widgets.length === 0 ? (
        <p className="muted small">{context.editing ? 'Choose this group under Move to in a widget’s settings.' : 'This group is empty.'}</p>
      ) : stack ? (
        <div className={'stack-items stack-' + widget.direction}>
          {widgets.map((child) => (
            <div key={child.id} className="canvas-widget"><Content widget={child} context={context} /></div>
          ))}
        </div>
      ) : <Grid key={tab?.id} widgets={widgets} context={context} />}
    </section>
  );
}

const Content = memo(function Content({ widget, context }) {
  const { editing, items, save, onSettings, renderControl, renderChart } = context;
  if (widget.type === 'chart') {
    const item = items.get(widget.id);
    if (!item) return null;
    // Print flows vertically. Give compact charts room for labels that have no hover fallback.
    const height = widget.position && !context.narrow
      ? Math.max(context.paper ? 280 : 120, pixelsOf(widget.position, 0).height - (editing ? 122 : 106))
      : 280;
    return renderChart(widget, item, height);
  }
  const group = widget.tabs || widget.widgets;
  return (
    <>
      {editing && (
        <Button className="widget-settings" aria-label={'Settings: ' + nameFor(widget, items)} onClick={() => onSettings(widget.id)}>
          Settings
        </Button>
      )}
      {group ? <Group widget={widget} context={context} /> : (
        <div className={'card canvas-body canvas-' + widget.type}>
          {widget.type === 'text'
            ? <Note widget={widget} editing={editing} save={save} focusedNote={context.focusedNote} />
            : renderControl?.(widget)}
        </div>
      )}
    </>
  );
});

// Cache content while moving so only the frame and the landing preview change.
// The grid retains the starting DOM order and sizes until a drop is saved.
function Grid({ widgets, context }) {
  const { editing, narrow, save, items } = context;
  const grid = useRef(null);
  const canMove = editing && !narrow;
  const { preview, handles, message } = useGridMove(grid, widgets, canMove, save);
  const moving = canMove && preview && widgets.some((widget) => widget.id === preview.id) ? preview : null;
  const ordered = readingOrder(moving?.start || cells(widgets));
  const landing = moving?.result.find((item) => item.id === moving.id);
  return (
    <div className="canvas-grid" ref={grid}>
      {ordered.map((cell) => {
        const { id, widget } = cell;
        const name = nameFor(widget, items);
        const picked = id === moving?.id;
        const style = narrow ? {} : placement(cell);
        if (picked && moving.mode === 'move') {
          const width = grid.current.clientWidth;
          const from = pixelsOf(cell, width);
          const to = pixelsOf({ ...cell, ...moving.asked }, width);
          style.transform = 'translate(' + (to.left - from.left) + 'px, ' + (to.top - from.top) + 'px)';
        }
        return (
          <div className={'canvas-widget' + (picked ? ' is-moving' : '')} key={id} data-widget={id} style={style}>
            {canMove && <span className="canvas-handle move"><MoveHandle name={name} {...handles(widget, 'move')} /></span>}
            <Content widget={widget} context={context} />
            {canMove && <span className="canvas-handle size"><MoveHandle name={name} {...handles(widget, 'size')} /></span>}
          </div>
        );
      })}
      {landing && <div className="canvas-landing" aria-hidden="true" style={placement(landing)} />}
      <span role="status" className={'canvas-feedback' + (moving ? ' visible' : '')}>{moving ? announce(moving) : message}</span>
    </div>
  );
}

export default function DashboardCanvas({ layout, items, ...props }) {
  const canvas = useRef(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    // The shell keeps its outer width when the settings panel takes up space inside it.
    const el = canvas.current;
    const shell = el.closest('.shell-main') || el;
    const measure = () => {
      const page = getComputedStyle(el.closest('.page'));
      setNarrow(isNarrow(shell.clientWidth - parseFloat(page.paddingLeft) - parseFloat(page.paddingRight)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shell, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);
  const context = { ...props, narrow, items: new Map(items.map((item) => ['tile-' + item.id, item])) };
  return (
    <div ref={canvas} className={'dashboard-canvas' + (narrow ? ' is-narrow' : '') + (props.editing ? ' is-editing' : '')}
      style={{ '--columns': COLUMNS, '--row': ROW_HEIGHT + 'px', '--gap': GAP + 'px' }}>
      <Grid widgets={layout.widgets} context={context} />
    </div>
  );
}
