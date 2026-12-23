// virtualWindow (web/client/src/components/table/virtualWindow.js): the
// half-open row range to render and the spacer heights around it.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { virtualWindow } from '../../web/client/src/components/table/virtualWindow.js';

const BASE = { count: 100, scrollTop: 0, viewportHeight: 100, rowHeight: 20, overscan: 0 };

test('renders exactly the visible rows at the top, end exclusive', () => {
  assert.deepEqual(virtualWindow(BASE), { start: 0, end: 5, before: 0, after: 1900 });
  assert.deepEqual(virtualWindow({ ...BASE, viewportHeight: 10 }), { start: 0, end: 1, before: 0, after: 1980 },
    'a viewport smaller than one row still renders the partial row');
  assert.deepEqual(virtualWindow({ ...BASE, viewportHeight: 20 }), { start: 0, end: 1, before: 0, after: 1980 });
  assert.deepEqual(virtualWindow({ ...BASE, viewportHeight: 21 }), { start: 0, end: 2, before: 0, after: 1960 });
});

test('overscan widens the range on both sides and clamps at the top', () => {
  assert.deepEqual(virtualWindow({ ...BASE, overscan: 5 }), { start: 0, end: 10, before: 0, after: 1800 });
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 200, overscan: 2 }),
    { start: 8, end: 17, before: 160, after: 1660 });
});

test('a mid-row scroll includes the partial rows at both edges', () => {
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 10, viewportHeight: 20 }),
    { start: 0, end: 2, before: 0, after: 1960 });
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 45, viewportHeight: 100, overscan: 2 }),
    { start: 0, end: 10, before: 0, after: 1800 });
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 40, viewportHeight: 100 }),
    { start: 2, end: 7, before: 40, after: 1860 }, 'scrolling on a row boundary starts at that row');
});

test('the range clamps at the bottom and when scrolled past the end', () => {
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 1900, overscan: 5 }),
    { start: 90, end: 100, before: 1800, after: 0 });
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 1999, viewportHeight: 100 }),
    { start: 95, end: 100, before: 1900, after: 0 });
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: 10000, overscan: 5 }),
    { start: 90, end: 100, before: 1800, after: 0 }, 'stale scroll after shrinking the list still shows the last page');
  assert.deepEqual(virtualWindow({ count: 3, scrollTop: 0, viewportHeight: 1000, rowHeight: 20, overscan: 5 }),
    { start: 0, end: 3, before: 0, after: 0 }, 'a viewport taller than the list renders all rows');
});

test('empty and missing input give an empty window', () => {
  for (const input of [undefined, null, {}, [], 'rows', 42, { count: 0 }, { count: -5 }, { count: NaN }]) {
    assert.deepEqual(virtualWindow(input), { start: 0, end: 0, before: 0, after: 0 }, String(input));
  }
});

test('negative and non-finite values are clamped to their valid ranges', () => {
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: -50, viewportHeight: -10, overscan: -3 }),
    { start: 0, end: 0, before: 0, after: 2000 });
  assert.deepEqual(virtualWindow({ ...BASE, scrollTop: Infinity, viewportHeight: NaN, overscan: Infinity }),
    { start: 0, end: 5, before: 0, after: 1900 }, 'non-finite scroll and viewport fall back to 0, overscan to its default');
  assert.deepEqual(virtualWindow({ count: 10.9, scrollTop: 0, viewportHeight: 100, rowHeight: 20, overscan: 2.9 }),
    { start: 0, end: 7, before: 0, after: 60 }, 'fractional counts and overscan are floored');
});

test('defaults apply independently: 32px rows and 5 rows of overscan', () => {
  assert.deepEqual(virtualWindow({ count: 10 }), { start: 0, end: 5, before: 0, after: 160 },
    'no viewport, so only the default overscan renders');
  assert.deepEqual(virtualWindow({ count: 10, scrollTop: 64, viewportHeight: 64 }),
    { start: 0, end: 9, before: 0, after: 32 });
  for (const rowHeight of [0, -20, NaN, Infinity, '20', null, undefined]) {
    assert.deepEqual(virtualWindow({ count: 10, scrollTop: 0, viewportHeight: 32, rowHeight }),
      { start: 0, end: 6, before: 0, after: 128 }, `rowHeight ${String(rowHeight)} falls back to 32`);
  }
  for (const overscan of [NaN, Infinity, '2', null]) {
    assert.deepEqual(virtualWindow({ count: 10, scrollTop: 0, viewportHeight: 0, rowHeight: 20, overscan }),
      { start: 0, end: 5, before: 0, after: 100 }, `overscan ${String(overscan)} falls back to 5`);
  }
});

test('fractional heights still give integer ranges and exact spacers', () => {
  assert.deepEqual(virtualWindow({ count: 10, scrollTop: 12.5, viewportHeight: 25, rowHeight: 12.5, overscan: 1 }),
    { start: 0, end: 4, before: 0, after: 75 });
  assert.deepEqual(virtualWindow({ count: 10, scrollTop: 25, viewportHeight: 25, rowHeight: 12.5, overscan: 0 }),
    { start: 2, end: 4, before: 25, after: 75 });
});

test('the spacers and the rendered range always add up to the full height', () => {
  const rows = Array.from({ length: 37 }, (_, i) => i);
  for (const rowHeight of [1, 12.5, 20, 32]) {
    for (const overscan of [0, 1, 5, 100]) {
      for (const scrollTop of [0, 1, 19, 20, 21, 100, 735, 736, 737, 100000]) {
        for (const viewportHeight of [0, 1, 20, 100, 736, 1000]) {
          const window = virtualWindow({ count: rows.length, scrollTop, viewportHeight, rowHeight, overscan });
          assert.ok(Number.isInteger(window.start) && Number.isInteger(window.end), JSON.stringify(window));
          assert.ok(0 <= window.start && window.start <= window.end && window.end <= rows.length, JSON.stringify(window));
          assert.equal(window.before, window.start * rowHeight, JSON.stringify(window));
          assert.equal(window.after, (rows.length - window.end) * rowHeight, JSON.stringify(window));
          assert.equal(window.before + (window.end - window.start) * rowHeight + window.after, rows.length * rowHeight,
            JSON.stringify(window));
          assert.equal(rows.slice(window.start, window.end).length, window.end - window.start);
        }
      }
    }
  }
});

test('the input is left as it is', () => {
  const input = Object.freeze({ ...BASE, scrollTop: 200, overscan: 2 });
  assert.deepEqual(virtualWindow(input), { start: 8, end: 17, before: 160, after: 1660 });
  assert.deepEqual(input, { ...BASE, scrollTop: 200, overscan: 2 });
});
