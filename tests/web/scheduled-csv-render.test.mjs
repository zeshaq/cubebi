import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capture } from '../../renderer/capture.mjs';
import { ticketSocket } from '../../renderer/job.mjs';

const dashboard = { kind: 'dashboard', id: 9, ticket: 'ab'.repeat(32), search: 'tab=2' };
const job = { ...dashboard, format: 'csv', caller: 'worker', tiles: [10, 2] };
const csv = '\uFEFF"City","Count"\r\n"ঢাকা","2"\r\n';

test('CSV requires an enabled worker dashboard and its isolated ticket socket', () => {
  for (const tiles of [[Number.MAX_SAFE_INTEGER], job.tiles, Array.from({ length: 40 }, (_, i) => i + 1)])
    assert.equal(ticketSocket({ ...job, tiles }, 'true'), '/run/cubebi-job-tickets/read.sock');
  for (const flag of [undefined, 'false', '1', 'TRUE', true]) assert.throws(() => ticketSocket(job, flag));
  for (const invalid of [
    { ...dashboard, format: 'csv', tiles: [1] },
    { ...dashboard, format: 'csv', caller: 'worker' },
    { ...job, caller: 'platform' },
    { ...job, kind: 'report' },
    { ...job, tile: 1 },
    { ...job, tile: undefined },
    { ...job, names: ['one', 'two'] },
  ])
    assert.throws(() => ticketSocket(invalid, 'true'), /Invalid render job/);
});

test('only CSV accepts tiles, with 1 to 40 distinct positive safe integer IDs', () => {
  for (const format of ['png', 'pdf']) {
    for (const tiles of [[1], undefined]) {
      assert.throws(() => ticketSocket({ ...dashboard, format, tiles }, 'true'));
      assert.throws(() => ticketSocket({ ...job, format, tiles }, 'true'));
    }
  }
  for (const tiles of [
    undefined, null, 1, '1', {}, [], [2, 2], [0], [-1], [1.5], ['1'], [null], [true],
    [Number.MAX_SAFE_INTEGER + 1], Array.from({ length: 41 }, (_, i) => i + 1),
  ])
    assert.throws(() => ticketSocket({ ...job, tiles }, 'true'), /Invalid render job/);
});

function tile(id, read = () => csv) {
  return {
    checkVisibility: () => true,
    getBoundingClientRect: () => ({ width: 200, height: 100 }),
    getAttribute(name) {
      assert.equal(name, 'data-tile');
      return String(id);
    },
    cubebiReadCsv: read,
  };
}

// Run the same evaluate callback as Chromium, without Playwright or a DOM dependency.
function collect(sections, tiles = job.tiles, failure = null, returned = () => {}) {
  const paper = {
    closest: () => paper,
    querySelector: (selector) => (failure && selector.split(', ').includes(failure) ? {} : null),
    querySelectorAll(selector) {
      assert.equal(selector, 'section[data-tile]');
      return sections;
    },
  };
  let visible = false;
  let ready = false;
  const page = {
    locator(selector) {
      assert.equal(selector, '.paper');
      return {
        waitFor({ state }) {
          visible = state === 'visible';
        },
        evaluate(fn, arg) {
          assert.ok(visible && ready);
          const value = fn(paper, arg);
          returned();
          return value;
        },
      };
    },
    waitForFunction() {
      ready = true;
    },
  };
  return capture(page, 'csv', '.paper', tiles);
}

test('collection returns only visible Cube answers, intact and in numeric item order', async () => {
  const headerOnly = '\uFEFF"Title, ""first""\r\nline"\r\n';
  const hidden = { ...tile(7, null), checkVisibility: () => false };
  const file = await collect([tile(10), hidden, tile(2, () => headerOnly)]);
  assert.deepEqual(file, Buffer.from(JSON.stringify([{ itemId: 2, csv: headerOnly }, { itemId: 10, csv }])));
});

test('numeric and masked cells at the end of a row need no closing quote', async () => {
  const number = '\uFEFF"Revenue"\r\n-15.9\r\n';
  const blank = '\uFEFF"Revenue","Margin"\r\n2,\r\n';
  const data = await collect([tile(2, () => number), tile(10, () => blank)]);
  assert.deepEqual(JSON.parse(data), [{ itemId: 2, csv: number }, { itemId: 10, csv: blank }]);
});

test('a broken dashboard or mismatched visible selection fails before any reads', async () => {
  let reads = 0;
  const first = tile(2, () => {
    reads++;
    return csv;
  });
  for (const failure of ['[role="alert"]', '[data-chart="failed"]', '[data-view-notice]'])
    await assert.rejects(collect([first, tile(10)], job.tiles, failure));
  for (const rest of [
    [], [tile(2)], [tile(9)], [tile(10), tile(11)], [tile(10), tile(10)],
    [tile('010')], [tile('10 ')], [tile('1e1')], [tile(10, null)],
    [{ ...tile(10), checkVisibility: () => false }],
    [{ ...tile(10), getBoundingClientRect: () => ({ width: 0, height: 100 }) }],
  ])
    await assert.rejects(collect([first, ...rest]));
  assert.equal(reads, 0);
});

test('any failed reader, async result or malformed CSV refuses the whole collection', async () => {
  for (const value of [
    null, {}, Promise.resolve(csv), '', csv.slice(1), 'x' + csv, '\uFEFF\r\n',
    '\uFEFF""\r\n"value"\r\n', '\uFEFF"",""\r\n', '\uFEFF"title"\n"value"\r\n',
    '\uFEFF"title",unquoted\r\n"value"\r\n', csv.trimEnd(), csv.replaceAll('\r\n', '\n'),
  ])
    await assert.rejects(collect([tile(2), tile(10, () => value)]));
  const broken = tile(10, () => {
    throw Error('unavailable');
  });
  await assert.rejects(collect([tile(2), broken]), /unavailable/);
});

test('the page enforces 10 MiB on the complete escaped UTF-8 JSON before returning it', async () => {
  const limit = 10 * 1024 * 1024;
  const overhead = Buffer.byteLength(JSON.stringify([{ itemId: 2, csv }, { itemId: 10, csv }]));
  const padding = 'a'.repeat(limit - overhead);
  const sections = (extra) => [tile(2), tile(10, () => csv.replace('Count', 'Count' + padding + extra))];
  assert.equal((await collect(sections(''))).length, limit);
  let returned = false;
  const onReturn = () => {
    returned = true;
  };
  await assert.rejects(collect(sections('a'), job.tiles, null, onReturn));
  assert.equal(returned, false);
});
