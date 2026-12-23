import { COLUMNS } from '../gridLayout.js';

function validPosition(position) {
  if (!position || typeof position !== 'object' || Array.isArray(position)) return false;
  const { x, y, w, h } = position;
  return Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(w) && Number.isInteger(h)
    && x >= 0 && y >= 0 && w >= 1 && h >= 1 && x + w <= COLUMNS;
}

export function duplicateWidget(widget, uid) {
  if (!widget || typeof widget !== 'object' || Array.isArray(widget)) return null;
  if (!['filter', 'text'].includes(widget.type)) return null;
  if (widget.id === undefined || widget.id === null || widget.id === '') return null;
  if (!validPosition(widget.position)) return null;
  if (Array.isArray(widget.widgets) && widget.widgets.length > 0) return null;
  if (Array.isArray(widget.tabs) && widget.tabs.length > 0) return null;
  if (typeof uid !== 'function') return null;
  let copy;
  try {
    copy = structuredClone(widget);
  } catch {
    return null;
  }
  const id = uid();
  if (id === undefined || id === null || id === '' || id === widget.id) return null;
  copy.id = id;
  copy.position = { ...widget.position, y: widget.position.y + widget.position.h };
  return copy;
}
