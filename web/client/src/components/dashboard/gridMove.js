import { allowedCell, allowedSize, cellAt, keyStep, moveItem, pixelsOf, resizeItem, sizeAt } from '../gridLayout.js';
import { cells, limitsFor } from './layoutChanges.js';

export function begin(widgets, widget, mode) {
  const start = cells(widgets);
  return { start, result: start, id: widget.id, mode, limits: limitsFor(widget), asked: widget.position };
}

function preview(move, asked) {
  const { start, id, mode, limits } = move;
  const result = mode === 'size' ? resizeItem(start, id, asked, limits) : moveItem(start, id, asked);
  return { ...move, asked, result };
}

export function byKey(move, key) {
  const asked = keyStep(move.start, move.id, move.asked, key, move);
  return asked ? preview(move, asked) : move;
}

export function byPointer(move, width, dx, dy) {
  const { start, id, mode, limits } = move;
  const box = pixelsOf(start.find((item) => item.id === id), width);
  const asked = mode === 'size'
    ? allowedSize(start, id, sizeAt({ width: box.width + dx, height: box.height + dy }, width), limits)
    : allowedCell(start, id, cellAt({ left: box.left + dx, top: box.top + dy }, width));
  return preview(move, asked);
}

export function drop(move) {
  if (!move || move.start === move.result) return null;
  return { kind: 'layout', op: move.mode, widgetId: move.id, asked: move.asked };
}

export function announce({ asked, mode, id, result, start }) {
  const prompt = mode === 'size'
    ? 'Width ' + asked.w + ', height ' + asked.h + '.'
    : 'Row ' + (asked.y + 1) + ', column ' + (asked.x + 1) + '.';
  if (result === start) return prompt + ' The layout stays as it is.';
  const moved = result.filter((item, i) => item.id !== id && start[i].y !== item.y).length;
  const row = result.find((item) => item.id === id).y + 1;
  return prompt + ' Lands in row ' + row + '; ' + moved + (moved === 1 ? ' other widget moves.' : ' other widgets move.');
}
