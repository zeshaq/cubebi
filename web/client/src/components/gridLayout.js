// The arithmetic of a dashboard's grid (plan 2.1 package 2, task 2.2.1). Plain JavaScript with no imports, so that Node's
// test runner loads it as it is (tests/web/grid-layout.test.mjs). No page uses it yet; the canvas will.
//
// An item is { id, x, y, w, h } in whole cells; its other keys are carried along. A layout is an array of items, and every
// result keeps the array's order. No function changes what it is given, and a change that changes nothing returns the
// layout it was given, the same object, so that the caller can see that there is nothing to send.
//
// The one rule for moving (settle): the changed widget goes where it was put; what it covers moves down just far enough;
// rows that are empty across the whole width close. Nothing else moves.
//
// Every move starts from the layout at its beginning, with a pointer and with keys alike. Three things are kept meanwhile:
//   start    the layout when the move began
//   asked    the cell (or size) asked for so far
//   result   always moveItem(start, id, asked), or resizeItem(start, id, asked, limits)
// A pointer gives a new asked cell at every step (cellAt, sizeAt, then allowedCell, allowedSize). An arrow key changes the
// asked cell by one: keyStep takes what the step before returned, never the widget's place in the result. So widgets
// pushed aside on the way come back, and a step that changes nothing yet still counts: a widget moved down over a
// full-width one below it stays where it is until it has passed all of it, and then the two swap.
//
// The place and size a widget has at the start are always allowed, also below an empty row or outside the limits for its
// size, as a stored layout may hold them. So a step and its way back are the layout at the beginning again.

/** Part of format version 1 of a dashboard, not settings: the columns, the height of a row and the gap, in pixels. */
export const COLUMNS = 12;
export const ROW_HEIGHT = 40;
export const GAP = 16;
/** Under this width, in pixels, a canvas shows one column. */
export const NARROW_WIDTH = 700;
/** The greatest height of a widget, in rows, unless its limits say otherwise. */
export const MAX_ROWS = 100;

const ARROWS = new Map([['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]]);

const bottom = (item) => item.y + item.h;
const clamp = (value, least, most) => Math.max(least, Math.min(value, most));

function find(items, id) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new RangeError(`No such widget in the layout: ${id}`);
  return item;
}

function whole(values) {
  for (const [name, value] of Object.entries(values)) {
    if (!Number.isInteger(value)) throw new TypeError(`Not a whole number: ${name} = ${value}`);
  }
}

/** Whether two items cover a cell in common. Items that only touch do not. */
export function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < bottom(b) && b.y < bottom(a);
}

/** The items from top to bottom, then left to right, then by id: a new array. */
export function readingOrder(items) {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The first row below all the items; 0 when there are none. */
export function bottomOf(items) {
  return items.reduce((most, item) => Math.max(most, bottom(item)), 0);
}

/**
 * The rule for moving. The item `id` keeps its place; the others are placed in reading order, each in its own row if that is
 * free, else in the next row below where it covers nothing already placed. Then the empty rows close. Columns and sizes
 * never change. Without an id every item is placed in reading order.
 */
export function settle(items, id) {
  const kept = id === undefined ? [] : [find(items, id)];
  const placed = [...kept];
  for (const item of readingOrder(items)) {
    if (kept.includes(item)) continue;
    let next = item;
    for (;;) {
      const hit = placed.filter((other) => overlaps(next, other));
      if (hit.length === 0) break;
      next = { ...item, y: bottomOf(hit) }; // in any row between, it would still cover one of them
    }
    placed.push(next);
  }

  const rowOf = new Map();
  let covered = 0; // the first row below everything seen so far, before the rows close
  let closed = 0;
  for (const item of readingOrder(placed)) {
    closed += Math.max(0, item.y - covered);
    covered = Math.max(covered, bottom(item));
    rowOf.set(item.id, item.y - closed);
  }
  if (items.every((item) => rowOf.get(item.id) === item.y)) return items;
  return items.map((item) => (rowOf.get(item.id) === item.y ? item : { ...item, y: rowOf.get(item.id) }));
}

/**
 * The nearest cell the item may be put in: inside the columns, and no lower than the first row below the others, or than
 * its own row where that is lower still (below an empty row).
 */
export function allowedCell(items, id, { x, y }) {
  const item = find(items, id);
  whole({ x, y });
  return {
    x: clamp(x, 0, COLUMNS - item.w),
    y: clamp(y, 0, Math.max(item.y, bottomOf(items.filter((other) => other !== item)))),
  };
}

/**
 * The nearest size the item may have where it stands. The edge of the canvas counts for more than the smallest width. An
 * item already smaller or higher than its limits may keep that size, but not go further.
 */
export function allowedSize(items, id, { w, h }, limits = {}) {
  const item = find(items, id);
  const { minW = 1, minH = 1, maxH = MAX_ROWS } = limits;
  whole({ w, h, minW, minH, maxH });
  return {
    w: Math.min(Math.max(w, Math.min(minW, item.w)), COLUMNS - item.x),
    h: clamp(h, Math.min(minH, item.h), Math.max(maxH, item.h)),
  };
}

const alike = (a, b, keys) => keys.every((key) => a[key] === b[key]);

/** The layout settled around the item with its new cell or size; the layout itself when that comes to nothing. */
function change(items, id, allowed) {
  const item = find(items, id);
  if (alike(allowed, item, Object.keys(allowed))) return items;
  const settled = settle(items.map((other) => (other === item ? { ...item, ...allowed } : other)), id);
  return settled.every((after, i) => alike(after, items[i], ['x', 'y', 'w', 'h'])) ? items : settled;
}

/**
 * The item put in the cell asked for, or the nearest allowed one. Its own cell is always allowed: a widget put back where
 * it was changes nothing, even in a stored layout with an empty row, which any other change closes.
 */
export function moveItem(items, id, asked) {
  return change(items, id, allowedCell(items, id, asked));
}

/** The item given the size asked for, or the nearest allowed one. Its own size is always allowed, as its own cell is. */
export function resizeItem(items, id, asked, limits) {
  return change(items, id, allowedSize(items, id, asked, limits));
}

/** A new item in a row of its own at the end, at the left edge. It needs a size; a place it brings along is not used. */
export function addItem(items, item) {
  if (items.some((other) => other.id === item.id)) throw new RangeError(`Already in the layout: ${item.id}`);
  whole({ w: item.w, h: item.h });
  if (item.w < 1 || item.w > COLUMNS || item.h < 1) throw new RangeError(`Not a size for the grid: ${item.w} x ${item.h}`);
  return settle([...items, { ...item, x: 0, y: bottomOf(items) }]);
}

/** The layout without the item. */
export function removeItem(items, id) {
  const item = find(items, id);
  return settle(items.filter((other) => other !== item));
}

/** The width of a column and the gap beside it, in pixels, on a canvas this wide. */
const columnStep = (canvasWidth) => (canvasWidth + GAP) / COLUMNS;
const ROW_STEP = ROW_HEIGHT + GAP;

/** Where an item is drawn, in pixels from the canvas's top left corner. */
export function pixelsOf(item, canvasWidth) {
  const step = columnStep(canvasWidth);
  return {
    left: item.x * step,
    top: item.y * ROW_STEP,
    width: item.w * step - GAP,
    height: item.h * ROW_STEP - GAP,
  };
}

/** The cell nearest to the top left corner of a dragged widget. It may lie outside what allowedCell allows. */
export function cellAt({ left, top }, canvasWidth) {
  return { x: Math.max(0, Math.round(left / columnStep(canvasWidth))), y: Math.max(0, Math.round(top / ROW_STEP)) };
}

/** The size in cells nearest to a box in pixels. It may lie outside what allowedSize allows. */
export function sizeAt({ width, height }, canvasWidth) {
  return {
    w: Math.max(0, Math.round((width + GAP) / columnStep(canvasWidth))),
    h: Math.max(0, Math.round((height + GAP) / ROW_STEP)),
  };
}

/** Whether a canvas this wide shows one column. Which width to give it is the caller's matter. */
export function isNarrow(canvasWidth) {
  return canvasWidth < NARROW_WIDTH;
}

/**
 * What an arrow key asks for next: a cell ({ x, y }, mode 'move') or a size ({ w, h }, mode 'size'), brought to the nearest
 * allowed one; null for any other key. `start` is the layout at the beginning of the move and `asked` what the step before
 * returned; for the first step it is the widget's own place or size in `start`.
 */
export function keyStep(start, id, asked, key, { mode = 'move', limits } = {}) {
  const arrow = ARROWS.get(key);
  if (!arrow) return null;
  const [dx, dy] = arrow;
  if (mode === 'move') {
    whole({ x: asked.x, y: asked.y }); // before adding: null + 1 is a whole number
    return allowedCell(start, id, { x: asked.x + dx, y: asked.y + dy });
  }
  if (mode === 'size') {
    whole({ w: asked.w, h: asked.h });
    return allowedSize(start, id, { w: asked.w + dx, h: asked.h + dy }, limits);
  }
  throw new TypeError(`Unknown mode: ${mode}`);
}
