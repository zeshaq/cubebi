import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, changeOf } from '../../web/client/src/components/result/analyze.js';
import { normalize, saveBody, newBody, unsavedChanges } from '../../web/client/src/components/exploreQuery.js';

const measure = 'sales.count', by = 'sales.source', day = 'sales.when';
const query = {
  measures: [measure], dimensions: [by],
  timeDimensions: [{ dimension: day, dateRange: ['2024-01-02', '2024-01-03'] }],
  filters: [{ member: by, operator: 'set' }], limit: 500,
};
const topN = { n: 1, measure, by, other: true };
const result = { topN, compare: 'previous' };
const viz = { type: 'table', result };
const loadMeta = async () => [{
  name: 'sales', measures: [{ name: measure, type: 'number', aggType: 'count' }],
  dimensions: [{ name: by, type: 'string' }, { name: day, type: 'time' }],
}];
class Answer {
  constructor(response) { this.loadResponse = response; }
  rawData() { return this.loadResponse.data; }
  query() { return this.loadResponse.query; }
  annotation() { return this.loadResponse.annotation; }
}
const answer = (q, rows) => new Answer({
  query: { ...q, filters: [{ member: 'sales.protected', operator: 'set' }] },
  data: rows, annotation: { measures: { [measure]: { shortTitle: 'Orders' } } },
});

test('one ranking and four scoped queries preserve filters and use actual Other aggregates', async () => {
  const requests = [];
  const rows = [[{ [by]: 'Other', [measure]: 12 }], [{ [by]: 'Other', [measure]: 12 }],
    [{ [measure]: 9 }], [{ [by]: 'Other', [measure]: 6 }], [{ [measure]: 15 }]];
  const rs = await analyze(query, viz, async q => {
    requests.push(q);
    return answer(q, rows.shift());
  }, loadMeta);
  assert.equal(requests.length, 5);
  for (const q of requests) {
    assert.deepEqual(q.filters[0], query.filters[0]);
    assert.ok(!JSON.stringify(q).includes('protected'));
  }
  assert.equal(requests[0].limit, 1);
  assert.deepEqual(requests[4].timeDimensions[0].dateRange, ['2023-12-31', '2024-01-01']);
  assert.equal(rs.rawData()[0][by], 'Other');
  assert.equal(rs.rawData()[0][measure + '~previous'], 6);
  assert.equal(rs.rawData()[0][measure + '~change'], 100);
  assert.equal(rs.rawData()[1][measure], 9);
  assert.equal(rs.rawData()[1][measure + '~change'], -40);
  assert.notEqual(rs.analysis.other.value, 'Other');
  assert.equal(rs.rawData()[1][by], rs.analysis.other.value);
  assert.deepEqual(query.measures, [measure]);
});

test('masked ranking stops before any member selection, partial answers never display', async () => {
  let count = 0;
  await assert.rejects(analyze(query, viz, async q => {
    count++;
    return answer(q, [{ [by]: 'Private', [measure]: null }]);
  }, loadMeta), /rank/);
  assert.equal(count, 1);
  await assert.rejects(analyze(query, viz, async q => {
    if (count++ === 3) throw new Error('Other refused');
    return answer(q, [{ [by]: 'First', [measure]: 5 }]);
  }, loadMeta), /Other refused/);
});

test('no missing date is filled on a cut response or for a sent null', async () => {
  const request = { ...query, timeDimensions: [{ ...query.timeDimensions[0], granularity: 'day' }] };
  for (const [limit, value, fill] of [[500, 3, true], [1, 3, undefined], [500, null, undefined]]) {
    const rs = await analyze({ ...request, limit }, {}, async q => answer(q, [
      { [measure]: value, [by]: 'Shop', [day + '.day']: '2024-01-02T00:00:00.000' },
    ]), loadMeta);
    assert.equal(rs.annotation().measures[measure].adds, fill);
    assert.equal(rs.rawData()[0][measure], value);
  }
});

test('saved options round-trip without changing stored query or other visualization choices', () => {
  const q = normalize(query);
  const body = newBody('Test', q, 'table', { keep: 1 }, result);
  assert.deepEqual(body.viz, { type: 'table', options: { keep: 1 }, result });
  const screen = { name: body.name, q, type: 'table', result: {} };
  assert.ok(unsavedChanges(body, screen).type);
  const update = saveBody(body, screen);
  assert.deepEqual(update.viz, { type: 'table', options: { keep: 1 } });
  assert.deepEqual(update.query, body.query);
});

test('relative change rejects undefined baselines and handles percentages in points', () => {
  assert.equal(changeOf(1, 0), null);
  assert.equal(changeOf(null, 0), null);
  assert.equal(changeOf(25, 20, { format: 'percent' }), 5);
  assert.equal(changeOf(0.5, 0.25, { format: { value: '.1%' } }), 25);
});
