import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatNumber, formatTime } from '../format.js';
import { markOfCell } from './interaction/marks.js';
import { pageRows, tableModel } from './table/model.js';
import { totalAt } from './table/aggregate.js';
import useTotals from './table/useTotals.js';
import useFrozen from './table/useFrozen.js';
import Pager from './table/Pager.jsx';
import { moveCell, rememberCell } from './table/navigation.js';
import Button from '../ui/Button.jsx';
import { cellLooks, appearance } from './table/look.js';
import { cellKind } from './table/cellLinks.js';
import { cellHref, useCellExtras } from './table/useCellExtras.js';
import CellValue from './table/CellValue.jsx';
import useWindowedRows from './table/useWindowedRows.js';
import './table/table.css';

function display(field, value) {
  if (field.type === 'time') return formatTime(value, field.grain);
  if (field.type === 'number') return formatNumber(value, field.meta);
  return value == null ? '∅' : value === '' ? '(empty)' : String(value);
}

function headingText(field, pivot) {
  const title = field.shortTitle || field.title || field.member;
  if (!field.heading) return title;
  const group = field.heading.total ? 'Total'
    : field.heading.values.map((v, i) => display(pivot[i], v)).join(' / ');
  return group + ' · ' + title;
}

export default function DataTable({ resultSet, query, onMark, options, detail, paper }) {
  const displayQuery = resultSet.analysis?.tableQuery || query;
  const other = resultSet.analysis?.other;
  const saved = options?.table;
  const model = useMemo(() => tableModel(resultSet, displayQuery, saved), [resultSet, displayQuery, saved]);
  const { rows, columns, pivot, rowFields, totalRow, freeze } = model;
  const { loading, error, answers, retry } = useTotals(model, query, resultSet);
  const frame = useRef(null);
  const offsets = useFrozen(frame, paper ? 0 : Math.min(freeze, columns.length), model);
  const [position, setPosition] = useState(null);
  const size = model.options.pageSize;
  const page = position?.model === model ? position.page : 0;
  const count = detail ? Math.min(500, rows.length) : rows.length;
  const start = paper ? 0 : page * size;
  const looks = useMemo(() => cellLooks(model), [model]);
  const extras = useCellExtras(model, looks, start, paper || detail || !!other || typeof query.sql === 'string');
  const lines = pageRows(model, start, paper ? count : Math.min(count - start, size));

  useLayoutEffect(() => {
    const box = frame.current;
    box.scrollTop = 0;
  }, [page, model]);
  const media = rowFields.some(field => cellKind(field, !!query.sql) === 'image');
  const windowed = useWindowedRows(frame, lines.length, !paper && !media);
  const spacer = height => height > 0 && (
    <tr aria-hidden="true">
      <td colSpan={columns.length} style={{ height, border: 0, padding: 0 }} />
    </tr>
  );
  useLayoutEffect(() => {
    const box = frame.current;
    const buttons = box.querySelectorAll('.table-action :is(button,a)');
    const active = [...buttons].includes(document.activeElement) ? document.activeElement : buttons[0];
    for (const button of buttons) button.tabIndex = button === active ? 0 : -1;
  }, [page, model, Boolean(onMark), extras, windowed.start, windowed.end]);

  const attributes = (field, i) => ({
    className: [field.type === 'number' && 'num', offsets[i] !== undefined && 'pinned',
      i === offsets.length - 1 && 'pin-edge', field.width && !paper && 'fixed-width'].filter(Boolean).join(' '),
    style: { left: offsets[i], maxWidth: paper ? undefined : field.width },
  });

  function bodyCell(line, field, i) {
    const { source, cells, level } = line;
    const attrs = attributes(field, i);
    const total = level !== undefined || field.heading?.total;
    if (total && !field.measure) {
      if (field !== rowFields[0]) return <td key={i} {...attrs} />;
      const label = level ? 'Total for ' + rowFields.slice(0, level).map(f => display(f, source[f.key])).join(' / ') : 'Grand total';
      return <th key={i} scope="row" {...attrs} title={label}>{label}</th>;
    }
    const row = field.heading ? cells?.get(field.heading.key) : source;
    const value = total
      ? totalAt(answers, level ?? rowFields.length, source, field)
      : row?.[field.key];
    const text = !total && !row ? '' : display(field, value);
    const look = looks.get(field.key);
    const style = row && !total ? appearance(look, value) : {};
    if (style.tone) attrs.className += ' cell-tone tone-' + style.tone;
    if (style.step) attrs.className += ' cell-scale step-' + style.step;
    if (style.bar) attrs.className += ' with-bar';
    const kind = !total && !detail && !field.measure && look.show !== 'text'
      ? cellKind(field, typeof query.sql === 'string') : 'text';
    const href = look.show === 'text' || field.measure || total ? null : cellHref(extras, field, value, kind);
    const label = typeof field.meta?.format?.label === 'string' ? field.meta.format.label : undefined;
    const first = rowFields[0];
    const alt = kind === 'image' ? [field.title, first && first !== field && row?.[first.key]].filter(Boolean).join(' · ') : '';
    const title = kind === 'image' ? text.slice(0, 60) : text;
    const content = <CellValue appearance={style} kind={kind} text={text} value={value} label={label} alt={alt} href={href} />;
    // Drill results allow only deeper measure selections. Never attach a mark to
    // a computed total, masked measure, SQL column or empty pivot cell.
    const synthetic = field.key.includes('~') || (other && (row?.[other.key] === other.value || field.heading?.match?.[other.key] === other.value));
    const mark = !synthetic && onMark && row && !total && !query.sql && (!detail || field.measure)
      && (!field.measure || (value != null && !Number.isNaN(value)))
      ? markOfCell(query, field.key, row) : null;
    if (!mark || mark.copyOnly || href) return <td key={i} {...attrs} title={title}
      className={attrs.className + (href ? ' table-action' : '')}
      onContextMenu={href && mark && !mark.copyOnly ? event => { event.preventDefault(); onMark(mark); } : undefined}>
      {content}
    </td>;
    return (
      <td key={i} {...attrs} className={attrs.className + ' table-action' + (field.measure ? ' drill-cell' : '')} title={title}>
        <button type="button" tabIndex={-1} onClick={() => onMark(mark)}
          onContextMenu={event => {
            event.preventDefault();
            event.currentTarget.focus();
            onMark(mark);
          }}>
          {content}
        </button>
      </td>
    );
  }

  const fixed = !paper && (windowed.active || columns.some(c => c.width));
  return (
    <div className="result-table">
      {model.error && <p role="status">{model.error} Showing the original rows.</p>}
      {loading && <p role="status">Loading totals…</p>}
      {error && <p role="status">{error} {retry && <Button onClick={retry}>Try again</Button>}</p>}
      {answers && <p className="muted small">Totals cover all matching rows, including rows outside the report limit.</p>}
      <div className="table-wrap" ref={frame}>
        <table aria-rowcount={1 + lines.length + Number(!!totalRow)} className={'data-table' + (fixed ? ' sized' : '')}>
          {fixed && <colgroup>{columns.map((field, i) => <col key={i} style={{ width: field.width ?? 160 }} />)}</colgroup>}
          <thead>
            <tr aria-rowindex={1}>{columns.map((field, i) => {
              const title = headingText(field, pivot);
              return <th key={i} scope="col" {...attributes(field, i)} title={title}>{title}</th>;
            })}</tr>
          </thead>
          <tbody {...windowed.focusEvents} onKeyDown={moveCell} onFocus={rememberCell}>
            {spacer(windowed.before)}
            {lines.slice(windowed.start, windowed.end).map((line, j) => (
              <tr data-line="" key={windowed.start + j} aria-rowindex={windowed.start + j + 2} className={line.level ? 'subtotal' : undefined}>
                {columns.map((field, i) => bodyCell(line, field, i))}
              </tr>
            ))}
            {spacer(windowed.after)}
          </tbody>
          {totalRow && (
            <tfoot>
              <tr aria-rowindex={lines.length + 2}>{columns.map((field, i) => bodyCell({ level: 0 }, field, i))}</tr>
            </tfoot>
          )}
        </table>
      </div>
      {detail && rows.length > count && <p className="muted small">Showing the first 500 rows. More rows match.</p>}
      {!paper && <Pager count={count} pageSize={size} page={page} onPage={next => setPosition({ model, page: next })} />}
    </div>
  );
}
