// The grid's rules (plan 2.1 package 2, task 2.2.1): web/client/src/components/gridLayout.js. Worked examples with the
// layout written out, a move by keys and by pointer step by step, thousands of generated changes held against a second,
// slow writing of the rule that marks every cell, and today's dashboards as grid layouts.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const grid = await import(new URL('web/client/src/components/gridLayout.js', root).href);
const {
  COLUMNS, ROW_HEIGHT, GAP, NARROW_WIDTH, MAX_ROWS, overlaps, readingOrder, bottomOf, settle, allowedCell, allowedSize,
  moveItem, resizeItem, addItem, removeItem, pixelsOf, cellAt, sizeAt, isNarrow, keyStep,
} = grid;

const SEED = 20261223;
const WIDTHS = [1180, 700, 350]; // the canvas in pixels: a page, the narrowest with a grid, a group half as wide

/** 'M 0,0 12x4; N 0,4 12x4' as a frozen layout: id, column, row, width, height. Every item also carries a key of its own. */
function layout(text) {
  return freeze(text.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [, id, ...cells] = part.match(/^(\S+) (\d+),(\d+) (\d+)x(\d+)$/);
    const [x, y, w, h] = cells.map(Number);
    return { id, x, y, w, h, report: `report of ${id}` };
  }));
}
const show = (items) => items.map(({ id, x, y, w, h }) => `${id} ${x},${y} ${w}x${h}`).join('; ');
const freeze = (items) => Object.freeze(items.map((item) => Object.freeze(item)));
const cellOf = ({ x, y }) => ({ x, y });
const sizeOf = ({ w, h }) => ({ w, h });
const byId = (items, id) => items.find((item) => item.id === id);

// ---- worked examples --------------------------------------------------------------------------------------------------

test('the constants of format version 1', () => {
  assert.deepEqual([COLUMNS, ROW_HEIGHT, GAP, NARROW_WIDTH, MAX_ROWS], [12, 40, 16, 700, 100]);
});

test('overlaps: a cell in common, not an edge', () => {
  const [a] = layout('A 2,2 4x4');
  for (const [text, expected] of [
    ['B 2,2 4x4', true], ['B 5,5 1x1', true], ['B 0,0 12x10', true], ['B 3,3 1x1', true], ['B 0,0 3x3', true],
    ['B 6,2 4x4', false], ['B 0,2 2x4', false], ['B 2,6 4x4', false], ['B 2,0 4x2', false], ['B 6,6 1x1', false],
  ]) {
    const [b] = layout(text);
    assert.equal(overlaps(a, b), expected, text);
    assert.equal(overlaps(b, a), expected, `${text}, the other way round`);
  }
});

test('readingOrder: top to bottom, left to right, then by id; bottomOf: the first row below', () => {
  const items = layout('D 6,4 6x2; C 0,4 6x9; b 0,0 1x1; a 0,0 1x1; B 6,0 6x4');
  assert.deepEqual(readingOrder(items).map((i) => i.id), ['a', 'b', 'B', 'C', 'D']);
  assert.deepEqual(items.map((i) => i.id), ['D', 'C', 'b', 'a', 'B'], 'the layout itself keeps its order');
  assert.equal(bottomOf(items), 13, 'the tallest, not the last');
  assert.equal(bottomOf([]), 0);
  assert.deepEqual(readingOrder([]), []);
});

test('settle: without an id, what overlaps moves down in reading order and empty rows close', () => {
  assert.equal(show(settle(layout('B 0,1 6x4; A 0,0 6x4; C 6,9 6x2'))), 'B 0,4 6x4; A 0,0 6x4; C 6,8 6x2');
  assert.equal(show(settle(layout('A 0,3 6x4; B 6,20 6x4'))), 'A 0,0 6x4; B 6,4 6x4');
  const good = layout('A 0,0 6x4; B 6,2 6x4');
  assert.equal(settle(good), good, 'nothing to do: the layout itself');
  assert.equal(settle(good, 'B'), good);
});

test('each kind of change, with the layout written out', () => {
  const pairs = 'A 0,0 6x4; B 6,0 6x4';
  const cases = [
    ['a half tile onto its neighbour', pairs, (l) => moveItem(l, 'A', { x: 6, y: 0 }), 'A 6,0 6x4; B 6,4 6x4'],
    ['a wide tile between two rows', `${pairs}; C 0,4 6x4; D 6,4 6x4; W 0,8 12x5`, (l) => moveItem(l, 'W', { x: 0, y: 4 }),
      `${pairs}; C 0,9 6x4; D 6,9 6x4; W 0,4 12x5`],
    ['widening from 6 to 12 beside another', pairs, (l) => resizeItem(l, 'A', { w: 12, h: 4 }), 'A 0,0 12x4; B 6,4 6x4'],
    ['a removal that empties a row', 'A 0,0 6x4; W 0,4 12x5; C 0,9 6x4', (l) => removeItem(l, 'W'), 'A 0,0 6x4; C 0,4 6x4'],
    ['a removal that empties no row', `${pairs}; C 0,4 6x4`, (l) => removeItem(l, 'A'), 'B 6,0 6x4; C 0,4 6x4'],
    ['a chain of three pushed tiles', 'P 0,0 4x2; Q 0,2 4x2; R 0,4 4x2; X 4,0 4x3', (l) => moveItem(l, 'X', { x: 0, y: 0 }),
      'P 0,3 4x2; Q 0,5 4x2; R 0,7 4x2; X 0,0 4x3'],
    ['pushed just far enough, and what is not covered stays', 'A 0,0 6x4; B 6,0 6x4; S 0,4 3x2; T 3,4 3x2; U 6,4 6x2',
      (l) => resizeItem(l, 'A', { w: 6, h: 5 }), 'A 0,0 6x5; B 6,0 6x4; S 0,5 3x2; T 3,5 3x2; U 6,4 6x2'],
    ['a smaller height that empties a row', 'A 0,0 12x6; B 0,6 12x2', (l) => resizeItem(l, 'A', { w: 12, h: 3 }), 'A 0,0 12x3; B 0,3 12x2'],
    ['a smaller height beside a taller one', 'A 0,0 6x6; B 6,0 6x6; C 0,6 6x2', (l) => resizeItem(l, 'A', { w: 6, h: 3 }),
      'A 0,0 6x3; B 6,0 6x6; C 0,6 6x2'],
    ['a new tile in a row at the end', 'A 0,0 6x4', (l) => addItem(l, { id: 'N', w: 6, h: 4 }), 'A 0,0 6x4; N 0,4 6x4'],
    ['a new tile that brings a place along', 'A 0,0 6x4', (l) => addItem(l, { id: 'N', x: 6, y: 0, w: 6, h: 4 }), 'A 0,0 6x4; N 0,4 6x4'],
    ['an empty dashboard gets its first tile', '', (l) => addItem(l, { id: 'N', w: 12, h: 7 }), 'N 0,0 12x7'],
    ['one tile to the right', 'A 0,0 6x4', (l) => moveItem(l, 'A', { x: 3, y: 0 }), 'A 3,0 6x4'],
    ['one tile removed', 'A 0,0 6x4', (l) => removeItem(l, 'A'), ''],
    ['past the right edge: the nearest column', pairs, (l) => moveItem(l, 'A', { x: 40, y: 0 }), 'A 6,0 6x4; B 6,4 6x4'],
    ['wider than the canvas: as wide as fits', 'A 4,0 4x4', (l) => resizeItem(l, 'A', { w: 99, h: 4 }), 'A 4,0 8x4'],
  ];
  for (const [name, before, make, after] of cases) assert.equal(show(make(layout(before))), after, name);
});

test('a change that changes nothing returns the layout itself', () => {
  const one = layout('A 0,0 6x4');
  const empty = layout('');
  const gap = layout('A 0,0 6x4; B 0,9 6x4'); // as a document written by hand may hold it
  for (const [name, before, after] of [
    ['its own cell', one, moveItem(one, 'A', { x: 0, y: 0 })],
    ['one tile down', one, moveItem(one, 'A', { x: 0, y: 5 })],
    ['past the left edge', one, moveItem(one, 'A', { x: -3, y: -1 })],
    ['its own size', one, resizeItem(one, 'A', { w: 6, h: 4 })],
    ['under the smallest size, already there', one, resizeItem(one, 'A', { w: 1, h: 1 }, { minW: 6, minH: 4 })],
    ['an empty dashboard', empty, settle(empty)],
    ['its own cell below an empty row', gap, moveItem(gap, 'B', { x: 0, y: 9 })],
    ['its own size above an empty row', gap, resizeItem(gap, 'A', { w: 6, h: 4 })],
    ['past the left edge below an empty row', gap, moveItem(gap, 'B', { x: -1, y: 9 })],
    ['past the left edge above an empty row', gap, moveItem(gap, 'A', { x: -1, y: 0 })],
    ['further down below an empty row', gap, moveItem(gap, 'B', { x: 0, y: 30 })],
    ['under the smallest size above an empty row', gap, resizeItem(gap, 'A', { w: 5, h: 4 }, { minW: 6 })],
  ]) assert.equal(after, before, name);
  assert.equal(show(moveItem(gap, 'B', { x: 1, y: 9 })), 'A 0,0 6x4; B 1,4 6x4', 'any other change closes the empty row');
});

test('other keys are carried along, and an item that did not change is the same object', () => {
  const before = layout('A 0,0 6x4; B 6,0 6x4; C 0,4 12x4');
  const after = resizeItem(before, 'A', { w: 12, h: 4 });
  assert.equal(show(after), 'A 0,0 12x4; B 6,4 6x4; C 0,8 12x4');
  assert.deepEqual(after.map((i) => i.report), ['report of A', 'report of B', 'report of C']);
  const moved = moveItem(before, 'C', { x: 0, y: 0 });
  assert.equal(show(moved), 'A 0,4 6x4; B 6,4 6x4; C 0,0 12x4');
  assert.equal(moveItem(before, 'B', { x: 5, y: 0 })[0].id, 'A', 'the order of the array stays');
  assert.equal(addItem(before, { id: 'N', w: 1, h: 1, report: 'r' })[0], before[0]);
  assert.equal(addItem(before, { id: 'N', w: 1, h: 1, report: 'r' })[3].report, 'r');
});

test('the nearest allowed cell and size', () => {
  const items = layout('A 0,0 6x4; B 6,0 6x4; C 2,4 4x3');
  for (const [id, asked, expected] of [
    ['A', { x: -1, y: -5 }, { x: 0, y: 0 }], ['A', { x: 7, y: 3 }, { x: 6, y: 3 }], ['A', { x: 0, y: 99 }, { x: 0, y: 7 }],
    ['C', { x: 9, y: 99 }, { x: 8, y: 4 }], ['C', { x: 8, y: 2 }, { x: 8, y: 2 }],
  ]) assert.deepEqual(allowedCell(items, id, asked), expected, `${id} to ${JSON.stringify(asked)}`);
  for (const [id, asked, limits, expected] of [
    ['A', { w: 0, h: 0 }, undefined, { w: 1, h: 1 }], ['A', { w: 13, h: 101 }, undefined, { w: 12, h: 100 }],
    ['C', { w: 12, h: 5 }, undefined, { w: 10, h: 5 }], ['C', { w: 1, h: 1 }, { minW: 3, minH: 3 }, { w: 3, h: 3 }],
    ['C', { w: 4, h: 999 }, { maxH: 9998 }, { w: 4, h: 999 }], ['B', { w: 1, h: 1 }, { minW: 8 }, { w: 6, h: 1 }],
    // Its own size is allowed, and nothing further outside the limits.
    ['C', { w: 1, h: 1 }, { minW: 6, minH: 5 }, { w: 4, h: 3 }], ['C', { w: 5, h: 4 }, { minW: 6, minH: 5 }, { w: 5, h: 4 }],
    ['A', { w: 6, h: 9 }, { maxH: 2 }, { w: 6, h: 4 }], ['A', { w: 6, h: 3 }, { maxH: 2 }, { w: 6, h: 3 }],
  ]) assert.deepEqual(allowedSize(items, id, asked, limits), expected, `${id} to ${JSON.stringify(asked)}`);
  const gap = layout('A 0,0 6x4; B 0,9 6x4');
  for (const [id, y, expected] of [['B', 9, 9], ['B', 10, 9], ['B', 8, 8], ['B', 5, 5], ['A', 99, 13]]) {
    assert.deepEqual(allowedCell(gap, id, { x: 0, y }), { x: 0, y: expected }, `${id} to row ${y}, with empty rows`);
  }
});

test('from the screen: pixels, the nearest cell and size, and narrow', () => {
  const item = { id: 'A', x: 6, y: 4, w: 6, h: 4 };
  assert.deepEqual(pixelsOf(item, 1184), { left: 600, top: 224, width: 584, height: 208 });
  assert.equal(pixelsOf({ x: 0, y: 0, w: 12, h: 100 }, 1184).height, 5584, 'the greatest height of the format');
  assert.equal(pixelsOf({ x: 0, y: 0, w: 12, h: 1 }, 1184).width, 1184, 'twelve columns fill the canvas');
  for (const width of WIDTHS) {
    for (let x = 0; x < COLUMNS; x += 1) {
      for (let w = 1; w <= COLUMNS - x; w += 1) {
        const at = { x, y: x * 3, w, h: w * 2 };
        const box = pixelsOf(at, width);
        assert.deepEqual(cellAt(box, width), cellOf(at));
        assert.deepEqual(sizeAt(box, width), sizeOf(at));
      }
    }
  }
  assert.deepEqual(cellAt({ left: 49, top: 27 }, 1184), { x: 0, y: 0 }, 'less than half a cell');
  assert.deepEqual(cellAt({ left: 51, top: 29 }, 1184), { x: 1, y: 1 }, 'more than half a cell');
  assert.deepEqual(sizeAt({ width: 584 + 49, height: 208 + 27 }, 1184), { w: 6, h: 4 });
  assert.deepEqual(sizeAt({ width: 584 + 51, height: 208 + 29 }, 1184), { w: 7, h: 5 });
  assert.deepEqual(cellAt({ left: -900, top: -20 }, 1184), { x: 0, y: 0 });
  assert.deepEqual(sizeAt({ width: -900, height: -20 }, 1184), { w: 0, h: 0 });
  assert.deepEqual([isNarrow(699), isNarrow(699.9), isNarrow(700), isNarrow(1184)], [true, true, false, false]);
});

// ---- a move, step by step ---------------------------------------------------------------------------------------------

// What a page keeps during a move. `asked` is what the step before returned, never the widget's place in the result.
const begin = (start, id, mode = 'move', limits = undefined) => ({
  start, id, mode, limits, asked: (mode === 'move' ? cellOf : sizeOf)(byId(start, id)), result: start,
});
function press(state, key) {
  const { start, id, mode, limits } = state;
  const asked = keyStep(start, id, state.asked, key, { mode, limits });
  return { ...state, asked, result: mode === 'move' ? moveItem(start, id, asked) : resizeItem(start, id, asked, limits) };
}
/** The same step as a drag: the corner of the widget held a little beside the cell asked for. */
function dragTo(state, asked, canvasWidth) {
  const { left, top } = pixelsOf({ ...byId(state.start, state.id), ...asked }, canvasWidth);
  const cell = allowedCell(state.start, state.id, cellAt({ left: left + 9, top: top - 9 }, canvasWidth));
  return { ...state, asked: cell, result: moveItem(state.start, state.id, cell) };
}

const STACKED = 'M 0,0 12x4; N 0,4 12x4';
const SWAPPED = 'M 0,4 12x4; N 0,0 12x4';
const TALL = 'M 0,0 12x4; T 0,4 12x11';
const HALVES = 'A 0,0 6x4; B 6,0 6x4; N 0,4 12x4';
const EMPTY_ROWS = 'A 0,0 6x4; B 0,9 6x4'; // as a document written by hand may hold it
const [UP, DOWN, LEFT, RIGHT] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const times = (n, step) => Array.from({ length: n }, () => step);

// Each step: the key, the cell asked for after it, and the layout, or null for the start layout itself.
const MOVES = [
  ['down over a full-width one: nothing for 7 presses, the 8th swaps, a 9th changes nothing, one up is the start again', STACKED, 'M', [
    ...[1, 2, 3, 4, 5, 6, 7].map((y) => [DOWN, 0, y, null]),
    [DOWN, 0, 8, SWAPPED], [DOWN, 0, 8, SWAPPED], [UP, 0, 7, null],
  ]],
  ['up over a full-width one: once', STACKED, 'N', [[UP, 0, 3, SWAPPED]]],
  ['down over a taller one: nothing for 14 presses, the 15th swaps', TALL, 'M', [
    ...times(14, null).map((_, i) => [DOWN, 0, i + 1, null]), [DOWN, 0, 15, 'M 0,11 12x4; T 0,0 12x11'],
  ]],
  ['down beside a neighbour', HALVES, 'A', [
    [DOWN, 0, 1, 'A 0,1 6x4; B 6,0 6x4; N 0,5 12x4'],
    [DOWN, 0, 2, 'A 0,2 6x4; B 6,0 6x4; N 0,6 12x4'],
    [DOWN, 0, 3, 'A 0,3 6x4; B 6,0 6x4; N 0,7 12x4'],
    [DOWN, 0, 4, 'A 0,4 6x4; B 6,0 6x4; N 0,8 12x4'],
    ...[5, 6, 7].map((y) => [DOWN, 0, y, 'A 0,4 6x4; B 6,0 6x4; N 0,8 12x4']),
    [DOWN, 0, 8, 'A 0,8 6x4; B 6,0 6x4; N 0,4 12x4'],
  ]],
  ['into a neighbour and back', HALVES, 'A', [
    [RIGHT, 1, 0, 'A 1,0 6x4; B 6,4 6x4; N 0,8 12x4'], [LEFT, 0, 0, null],
  ]],
  ['below empty rows, sideways and back', EMPTY_ROWS, 'B', [[RIGHT, 1, 9, 'A 0,0 6x4; B 1,4 6x4'], [LEFT, 0, 9, null]]],
  ['below empty rows, down: nothing, and never up', EMPTY_ROWS, 'B', [
    [DOWN, 0, 9, null], [UP, 0, 8, 'A 0,0 6x4; B 0,4 6x4'], [DOWN, 0, 9, null],
  ]],
  ['below empty rows, up and back', EMPTY_ROWS, 'B', [[UP, 0, 8, 'A 0,0 6x4; B 0,4 6x4'], [DOWN, 0, 9, null]]],
];

for (const [name, text, id, steps] of MOVES) {
  test(`a move by keys and as a drag: ${name}`, () => {
    const start = layout(text);
    let keys = begin(start, id);
    for (const [i, [key, x, y, expected]] of steps.entries()) {
      const step = `step ${i + 1}, ${key}`;
      keys = press(keys, key);
      assert.deepEqual(keys.asked, { x, y }, `${step}: the cell asked for`);
      if (expected === null) assert.equal(keys.result, start, `${step}: the start layout itself`);
      else assert.equal(show(keys.result), expected, step);
      for (const width of WIDTHS) {
        const drag = dragTo(begin(start, id), { x, y }, width);
        assert.deepEqual(drag.asked, keys.asked, `${step}, dragged at ${width} px`);
        assert.deepEqual(drag.result, keys.result, `${step}, dragged at ${width} px`);
        assert.equal(drag.result === start, keys.result === start, `${step}, dragged at ${width} px: the start layout itself`);
      }
    }
  });
}

test('a drag half-way over a full-width one, dropped there, changes nothing', () => {
  const start = layout(STACKED);
  const asked = cellAt({ left: 0, top: 112 }, 1180);
  assert.deepEqual(asked, { x: 0, y: 2 });
  assert.equal(moveItem(start, 'M', asked), start);
});

test('a size by keys: a cell at a time, within the limits', () => {
  const start = layout('A 0,0 6x4; B 6,0 6x4');
  let state = begin(start, 'A', 'size', { minW: 3, minH: 3 });
  for (const [key, w, h, expected] of [
    [RIGHT, 7, 4, 'A 0,0 7x4; B 6,4 6x4'], [LEFT, 6, 4, null], [DOWN, 6, 5, 'A 0,0 6x5; B 6,0 6x4'],
    [UP, 6, 4, null], [UP, 6, 3, 'A 0,0 6x3; B 6,0 6x4'], [UP, 6, 3, 'A 0,0 6x3; B 6,0 6x4'],
  ]) {
    state = press(state, key);
    assert.deepEqual(state.asked, { w, h }, key);
    if (expected === null) assert.equal(state.result, start, key);
    else assert.equal(show(state.result), expected, key);
  }
});

test('a size by keys and back, for a widget outside its limits', () => {
  for (const [name, text, limits, steps] of [
    ['under the smallest size', 'A 0,0 2x2; B 2,0 6x4', { minW: 3, minH: 3 }, [
      [RIGHT, 3, 2, 'A 0,0 3x2; B 2,2 6x4'], [LEFT, 2, 2, null], [LEFT, 2, 2, null],
      [DOWN, 2, 3, 'A 0,0 2x3; B 2,0 6x4'], [UP, 2, 2, null], [UP, 2, 2, null],
    ]],
    ['over the greatest height', 'A 0,0 6x140', undefined, [
      [LEFT, 5, 140, 'A 0,0 5x140'], [RIGHT, 6, 140, null], [DOWN, 6, 140, null], [UP, 6, 139, 'A 0,0 6x139'], [DOWN, 6, 140, null],
    ]],
  ]) {
    const start = layout(text);
    let state = begin(start, 'A', 'size', limits);
    for (const [i, [key, w, h, expected]] of steps.entries()) {
      const step = `${name}, step ${i + 1}, ${key}`;
      state = press(state, key);
      assert.deepEqual(state.asked, { w, h }, step);
      if (expected === null) assert.equal(state.result, start, step);
      else assert.equal(show(state.result), expected, step);
    }
  }
});

// ---- refusals ---------------------------------------------------------------------------------------------------------

test('refused: an unknown id, a place or size that is not a whole number, a key that is no arrow', () => {
  const items = layout('A 0,0 6x4; B 6,0 6x4');
  for (const [name, call] of [
    ['settle', () => settle(items, 'gone')],
    ['allowedCell', () => allowedCell(items, 'gone', { x: 0, y: 0 })],
    ['allowedSize', () => allowedSize(items, 'gone', { w: 1, h: 1 })],
    ['moveItem', () => moveItem(items, 'gone', { x: 0, y: 0 })],
    ['resizeItem', () => resizeItem(items, 'gone', { w: 1, h: 1 })],
    ['removeItem', () => removeItem(items, 'gone')],
    ['keyStep', () => keyStep(items, 'gone', { x: 0, y: 0 }, UP)],
    ['an empty dashboard', () => moveItem([], 'A', { x: 0, y: 0 })],
  ]) assert.throws(call, { name: 'RangeError', message: /^No such widget in the layout: / }, name);

  for (const bad of [0.5, NaN, Infinity, -Infinity, '1', null, undefined]) {
    for (const [name, call] of [
      ['moveItem, x', () => moveItem(items, 'A', { x: bad, y: 0 })],
      ['moveItem, y', () => moveItem(items, 'A', { x: 0, y: bad })],
      ['resizeItem, w', () => resizeItem(items, 'A', { w: bad, h: 4 })],
      ['resizeItem, h', () => resizeItem(items, 'A', { w: 6, h: bad })],
      ['allowedCell', () => allowedCell(items, 'A', { x: bad, y: 0 })],
      ['allowedSize', () => allowedSize(items, 'A', { w: 6, h: bad })],
      ['addItem, w', () => addItem(items, { id: 'N', w: bad, h: 4 })],
      ['addItem, h', () => addItem(items, { id: 'N', w: 6, h: bad })],
      ['keyStep, x', () => keyStep(items, 'A', { x: bad, y: 0 }, RIGHT)],
      ['keyStep, h', () => keyStep(items, 'A', { w: 6, h: bad }, DOWN, { mode: 'size' })],
    ]) assert.throws(call, { name: 'TypeError', message: /^Not a whole number: / }, `${name} = ${bad}`);
  }
  assert.throws(() => allowedSize(items, 'A', { w: 6, h: 4 }, { minW: 1.5 }), /^TypeError: Not a whole number: minW/);

  assert.throws(() => addItem(items, { id: 'A', w: 6, h: 4 }), /^RangeError: Already in the layout: A/);
  for (const [w, h] of [[0, 4], [13, 4], [6, 0], [-1, 4]]) {
    assert.throws(() => addItem(items, { id: 'N', w, h }), /^RangeError: Not a size for the grid/, `${w} x ${h}`);
  }

  for (const key of ['Enter', 'Escape', ' ', 'Tab', 'Home', 'arrowup', 'Up', 'constructor', '', undefined]) {
    assert.equal(keyStep(items, 'A', { x: 0, y: 0 }, key), null, `the key ${key}`);
    assert.equal(keyStep(items, 'A', { w: 6, h: 4 }, key, { mode: 'size' }), null, `the key ${key}, size`);
  }
  assert.throws(() => keyStep(items, 'A', { x: 0, y: 0 }, UP, { mode: 'turn' }), /^TypeError: Unknown mode: turn/);
});

// ---- generated layouts ------------------------------------------------------------------------------------------------

/** Numbers from a fixed seed (mulberry32): whole numbers from `least` to `most`. */
function numbers(seed) {
  let a = seed;
  return (least, most) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return least + (((t ^ (t >>> 14)) >>> 0) % (most - least + 1));
  };
}

/** Every cell of the items as 'x,y', each once per item that covers it. */
function cells(items) {
  const all = [];
  for (const { x, y, w, h } of items) {
    for (let row = y; row < y + h; row += 1) for (let column = x; column < x + w; column += 1) all.push(`${column},${row}`);
  }
  return all;
}

/**
 * The rule a second time, slowly and with nothing of the module: `first` stands where it is, the others follow from top to
 * bottom, left to right, by id, each one row lower at a time until all its cells are free; then the rows without a cell go.
 */
function byTheRule(items, first) {
  const order = [...items].sort((a, b) => (a === first ? -1 : b === first ? 1 : a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1)));
  const taken = new Set();
  const placed = new Map();
  for (const item of order) {
    let y = item.y;
    while (cells([{ ...item, y }]).some((cell) => taken.has(cell))) y += 1;
    placed.set(item.id, y);
    cells([{ ...item, y }]).forEach((cell) => taken.add(cell));
  }
  const rows = new Set([...taken].map((cell) => Number(cell.split(',')[1])));
  const closedAbove = (y) => Array.from({ length: y }, (_, row) => row).filter((row) => !rows.has(row)).length;
  return {
    layout: items.map((item) => ({ ...item, y: placed.get(item.id) - closedAbove(placed.get(item.id)) })),
    closedAbove: first ? closedAbove(first.y) : 0,
  };
}

/** What holds for every layout a change leaves behind. */
function assertSettled(items, where) {
  const covered = cells(items);
  assert.equal(new Set(covered).size, covered.length, `${where}: two items on one cell`);
  assert.ok(items.every((i) => i.x >= 0 && i.y >= 0 && i.x + i.w <= COLUMNS), `${where}: outside the grid`);
  const rows = new Set(covered.map((cell) => cell.split(',')[1]));
  assert.equal(rows.size, items.reduce((most, i) => Math.max(most, i.y + i.h), 0), `${where}: an empty row`);
  assert.equal(settle(items), items, `${where}: settled again, it changes`);
}

test('generated changes: 12,000 steps keep every rule', (t) => {
  t.diagnostic(`seed ${SEED}`);
  const pick = numbers(SEED);
  const done = { move: 0, resize: 0, add: 0, remove: 0, nothing: 0 };
  let steps = 0;
  for (let round = 0; steps < 12000; round += 1) {
    let items = freeze([]);
    let made = 0;
    for (let i = 0; i < 40; i += 1, steps += 1) {
      const kind = items.length < 2 ? 'add' : ['move', 'move', 'move', 'resize', 'resize', 'remove', 'add'][pick(0, items.length > 9 ? 5 : 6)];
      const where = `seed ${SEED}, round ${round}, step ${i}, ${kind}, from ${show(items)}`;
      const before = JSON.stringify(items);
      const item = items[pick(0, Math.max(0, items.length - 1))];
      let after;
      let wanted; // the items as asked, before anything makes room
      if (kind === 'add') {
        made += 1;
        const added = { id: `w${made}`, w: pick(1, COLUMNS), h: pick(1, 6), report: made };
        after = addItem(items, added);
        wanted = [...items, { ...added, x: 0, y: Math.max(0, ...items.map((o) => o.y + o.h)) }];
      } else if (kind === 'remove') {
        after = removeItem(items, item.id);
        wanted = items.filter((o) => o !== item);
      } else if (kind === 'move') {
        const asked = { x: pick(-2, 13), y: pick(-2, 30) };
        after = moveItem(items, item.id, asked);
        const lowest = Math.max(0, ...items.filter((o) => o !== item).map((o) => o.y + o.h));
        const cell = { x: Math.max(0, Math.min(asked.x, 12 - item.w)), y: Math.max(0, Math.min(asked.y, lowest)) };
        wanted = items.map((o) => (o === item ? { ...o, ...cell } : o));
      } else {
        const asked = { w: pick(-1, 14), h: pick(-1, 9) };
        after = resizeItem(items, item.id, asked, { minW: 2, minH: 2, maxH: 7 });
        const [minW, minH] = [Math.min(2, item.w), Math.min(2, item.h)]; // its own size is allowed, also under the smallest
        const size = { w: Math.min(Math.max(asked.w, minW), 12 - item.x), h: Math.max(minH, Math.min(asked.h, 7)) };
        wanted = items.map((o) => (o === item ? { ...o, ...size } : o));
      }

      assert.equal(JSON.stringify(items), before, `${where}: the layout given was changed`);
      assertSettled(after, where);
      assert.deepEqual(after.map((o) => o.id), wanted.map((o) => o.id), `${where}: other ids`);
      assert.deepEqual(after.map(sizeOf), wanted.map(sizeOf), `${where}: a size that was not asked`);
      assert.deepEqual(after.map((o) => o.x), wanted.map((o) => o.x), `${where}: a column that was not asked`);
      const first = kind === 'remove' ? undefined : byId(wanted, kind === 'add' ? `w${made}` : item.id);
      const rule = byTheRule(wanted, first);
      if (first) assert.equal(byId(after, first.id).y, first.y - rule.closedAbove, `${where}: not in the row asked`);
      assert.deepEqual(after.map((o) => ({ ...o })), rule.layout, `${where}: not what the rule gives`);
      if (JSON.stringify(after) === before) {
        assert.equal(after, items, `${where}: nothing changed, so the layout itself`);
        done.nothing += 1;
      }
      done[kind] += 1;
      items = freeze(after);
    }
  }
  t.diagnostic(`${steps} steps: ${JSON.stringify(done)}`);
  assert.ok(steps >= 10000);
  for (const [kind, count] of Object.entries(done)) assert.ok(count > 500, `${kind}: only ${count} times`);
});

/** A settled layout with empty rows put in where no item is cut: above it, or between two of its rows. */
function withEmptyRows(items, pick) {
  const cuts = items.map((i) => i.y).filter((y) => !items.some((i) => i.y < y && y < i.y + i.h));
  const [cut, rows] = [cuts[pick(0, cuts.length - 1)], pick(1, 6)];
  return items.map((i) => (i.y < cut ? i : { ...i, y: i.y + rows }));
}

test('generated moves: a walk of arrow keys is one move to where it ends, and a walk back is the start', (t) => {
  t.diagnostic(`seed ${SEED + 1}`);
  const pick = numbers(SEED + 1);
  const opposite = { [UP]: DOWN, [DOWN]: UP, [LEFT]: RIGHT, [RIGHT]: LEFT };
  const limits = { minW: 3, minH: 3, maxH: 5 }; // some widgets are smaller, some higher
  let walks = 0;
  let changed = 0;
  const lower = { move: 0, size: 0 }; // walks of a widget with an empty row above it
  for (; walks < 1000; walks += 1) {
    let start = [];
    for (let i = pick(1, 8); i > 0; i -= 1) {
      start = addItem(start, { id: `w${i}`, w: pick(2, COLUMNS), h: pick(2, 6) });
      start = moveItem(start, `w${i}`, { x: pick(0, 11), y: pick(0, 20) });
    }
    if (walks % 2 === 1) start = withEmptyRows(start, pick);
    freeze(start);
    const item = start[pick(0, start.length - 1)];
    const mode = walks % 3 === 0 ? 'size' : 'move';
    if (byId(settle(start, item.id), item.id).y !== item.y) lower[mode] += 1;
    const lowest = Math.max(item.y, ...start.filter((o) => o !== item).map((o) => o.y + o.h));
    // The walk's own arithmetic: least and most of the two numbers an arrow changes.
    const [least, most] = mode === 'move' ? [[0, 0], [12 - item.w, lowest]]
      : [[Math.min(3, item.w), Math.min(3, item.h)], [12 - item.x, Math.max(5, item.h)]];
    let at = mode === 'move' ? [item.x, item.y] : [item.w, item.h];
    const where = `seed ${SEED + 1}, walk ${walks}, ${mode} ${item.id} of ${show(start)}`;
    const back = [];
    let state = begin(start, item.id, mode, limits);
    for (let i = pick(1, 30); i > 0; i -= 1) {
      const key = [UP, DOWN, DOWN, LEFT, RIGHT][pick(0, 4)];
      const by = { [UP]: [0, -1], [DOWN]: [0, 1], [LEFT]: [-1, 0], [RIGHT]: [1, 0] }[key];
      const next = at.map((value, axis) => Math.max(least[axis], Math.min(value + by[axis], most[axis])));
      if (next.join() !== at.join()) back.unshift(opposite[key]);
      at = next;
      state = press(state, key);
      assert.deepEqual(Object.values(state.asked), at, `${where}: asked after ${key}`);
    }
    const once = mode === 'move'
      ? moveItem(start, item.id, { x: at[0], y: at[1] }) : resizeItem(start, item.id, { w: at[0], h: at[1] }, limits);
    assert.deepEqual(state.result, once, `${where}: one change to where the walk ends`);
    if (once !== start) changed += 1;
    for (const key of back) state = press(state, key);
    assert.equal(state.result, start, `${where}: back at the start`);
  }
  t.diagnostic(`${walks} walks, ${changed} of them ended in another layout; with an empty row above the widget: ${JSON.stringify(lower)}`);
  assert.ok(changed > walks / 2);
  assert.ok(lower.move > 100 && lower.size > 50, JSON.stringify(lower));
});

// ---- today's dashboards -----------------------------------------------------------------------------------------------

/** The cells today's page gives its tiles: a wide one takes a row, half ones pair up, a row is as high as its highest tile. */
function converted(tiles) {
  const layout = [];
  let y = 0;
  for (let i = 0; i < tiles.length; i += 1) {
    const pair = tiles[i].width === 1 && tiles[i + 1]?.width === 1;
    const h = pair ? Math.max(tiles[i].height, tiles[i + 1].height) : tiles[i].height;
    layout.push({ x: 0, y, w: tiles[i].width * 6, h });
    if (pair) {
      i += 1;
      layout.push({ x: 6, y, w: 6, h });
    }
    y += h;
  }
  return layout;
}

test("today's dashboards: every sequence of up to six tiles, as in the table, and left alone", async () => {
  const { cases } = JSON.parse(await readFile(new URL('fixtures/converted-layouts.json', import.meta.url), 'utf8'));
  const expected = [''];
  for (let from = 0, n = 1; n <= 6; n += 1) {
    const shorter = expected.slice(from);
    from = expected.length;
    for (const sequence of shorter) expected.push(`${sequence}1`, `${sequence}2`);
  }
  assert.deepEqual(cases.map(({ tiles }) => tiles.map((tile) => tile.width).join('')), expected, 'every sequence, once');
  assert.equal(cases.length, 127);

  const pairs = { left: 0, right: 0, neither: 0 }; // which tile of a pair is the higher one
  for (const { tiles, layout: cellsOfTiles } of cases) {
    const name = JSON.stringify(tiles);
    assert.deepEqual(cellsOfTiles, converted(tiles), name);
    cellsOfTiles.forEach((cell, i) => {
      if (cell.x !== 6) return;
      const [a, b] = [tiles[i - 1].height, tiles[i].height];
      pairs[a > b ? 'left' : a < b ? 'right' : 'neither'] += 1;
    });
    const items = freeze(cellsOfTiles.map((cell, i) => ({ id: `tile-${i + 1}`, ...cell })));
    assert.equal(settle(items), items, `${name}: settle leaves it alone`);
    for (const { id } of items) assert.equal(settle(items, id), items, `${name}: around ${id}`);
    assert.deepEqual(readingOrder(items), [...items], `${name}: the tiles' order is the reading order`);
  }
  assert.ok(Object.values(pairs).every((count) => count > 10), JSON.stringify(pairs));
});

test('addItem: full width fits a tall item, one column more is refused', () => {
  assert.equal(show(addItem(layout(''), { id: 'N', w: 12, h: 100 })), 'N 0,0 12x100');
  assert.throws(() => addItem(layout(''), { id: 'N', w: 13, h: 100 }), /^RangeError: Not a size for the grid/);
});
