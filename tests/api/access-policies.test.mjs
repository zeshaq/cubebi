// The access policies on the sample model (plan 1.4 package 2, task 1.4.2, ADR 0030): the unit tests of the shared
// parts of the access tests (tests/api/access-lib.mjs), the negative controls of the judge. Since plan 1.4 package 6
// (task 1.4.7) every data case that was here runs in the authorisation test matrix (tests/api/access-matrix.mjs), which
// scripts/test-api.sh runs after these tests: every identity, query kind and entry point, judged against the copy's
// database. What stays here needs no stack: the one list of refusal texts and its matcher, the parsing of Cube's
// answers, the hash of a row set and the judge, each shown to fail on a wrong answer, so that the matrix cannot pass
// vacuously.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  A, B, MASKED, PRE, REFUSALS, judgeNoValue, judgeRefusal, judgeRows, parseAnswer, refusalOf, refusalProblem, rowsHash, sameAnswer,
} from './access-lib.mjs';

test('the refusal matcher accepts only the named refusal texts (the negative control of every check that allows a refusal)', () => {
  for (const [k, text] of Object.entries(REFUSALS)) {
    assert.equal(refusalProblem({ error: `Internal Error: Error: ${text}` }, [k]), null, k);
    assert.equal(refusalOf(`Rewrite Error: ${text}. Please check logs`), k, k);
  }
  for (const error of ['Cube kept answering "Continue wait"', 'still waiting after 60 tries', 'Not signed in', 'Forbidden',
    'Internal Error: Error: something else', "Rewrite Error: Can't find rewrite", 'unreadable: TimeoutError', '']) {
    assert.notEqual(refusalProblem({ error }, Object.keys(REFUSALS)), null, error);
  }
  assert.notEqual(refusalProblem({ error: `Internal Error: Error: ${REFUSALS.masked}` }, ['memberless', 'join']), null, 'another refusal than the one allowed');
  assert.notEqual(refusalProblem({ rows: [] }, ['masked']), null, 'an answer is not a refusal');
  assert.notEqual(refusalProblem(undefined, ['masked']), null, 'no answer is not a refusal');
});

test('the refusal texts are those ADR 0030 records: one text per refusal, the FILTER text as cubesql answers it (carried note 4)', () => {
  assert.equal(REFUSALS.filter, 'This feature is not implemented: FILTER not supported');
  assert.ok(`Planning Error: Initial planning error: ${REFUSALS.filter} in SUM: channel IS NOT NULL`.includes(REFUSALS.filter));
  const texts = Object.values(REFUSALS);
  assert.equal(new Set(texts).size, texts.length, 'no text twice');
  for (const t of texts) for (const u of texts) if (t !== u) assert.ok(!t.includes(u), `${t} holds ${u}`);
});

test('parseAnswer reads load and cubesql answers, errors and "Continue wait"', () => {
  const l = parseAnswer('load', 200, JSON.stringify({ data: [{ 'sales.country': A, 'sales.revenue': '10.5' }], usedPreAggregations: { [PRE]: {} } }));
  assert.deepEqual(l, { status: 200, rows: [{ country: A, revenue: '10.5' }], preagg: [PRE] });
  assert.deepEqual(parseAnswer('load', 500, JSON.stringify({ error: 'Error: x' })), { status: 500, error: 'Error: x' });
  assert.equal(parseAnswer('load', 200, '{"error":"Continue wait"}'), null);
  const q = parseAnswer('cubesql', 200, `${JSON.stringify({ schema: [{ name: 'country' }, { name: 'r' }] })}\n${JSON.stringify({ data: [[A, '1'], [B, '2']] })}\n`);
  assert.deepEqual(q, { status: 200, rows: [{ country: A, r: '1' }, { country: B, r: '2' }], preagg: [] });
  assert.deepEqual(parseAnswer('cubesql', 200, `${JSON.stringify({ error: 'Planning Error: y' })}\n`), { status: 200, error: 'Planning Error: y' });
  assert.match(parseAnswer('cubesql', 502, '<html>').error, /^unreadable/);
  assert.match(parseAnswer('load', 200, '{}').error, /^unreadable/);
});

test('the hash of a row set covers the dimensions and the integer measure, not the row order', () => {
  const rows = [{ country: A, channel: 'Web', line_count: 3 }, { country: A, channel: 'Store', line_count: '4' }];
  const h = rowsHash(rows, ['country', 'channel'], 'line_count');
  assert.equal(rowsHash([...rows].reverse(), ['country', 'channel'], 'line_count'), h);
  assert.notEqual(rowsHash([rows[0], { ...rows[1], line_count: 5 }], ['country', 'channel'], 'line_count'), h, 'another count');
  assert.notEqual(rowsHash([rows[0], { ...rows[1], country: B }], ['country', 'channel'], 'line_count'), h, 'another country');
  assert.notEqual(rowsHash([rows[0]], ['country', 'channel'], 'line_count'), h, 'a row missing');
});

// The expected rows of a scope and answers that are right, and wrong in each way the matrix must catch.
const want = [
  { country: A, channel: 'Web', line_count: 3, revenue: 100, cost: 40, gross_profit: 60, gross_margin: 60 },
  { country: A, channel: 'Store', line_count: 2, revenue: 50, cost: 20, gross_profit: 30, gross_margin: 60 },
];
const spec = (masked) => ({
  rows: want, dims: ['country', 'channel'], int: 'line_count', exact: ['line_count'],
  decimals: { revenue: 0.05, cost: 0.05, gross_profit: 0.05, gross_margin: 0.01 }, masked, served: true,
});
const answer = (rows, preagg = [PRE]) => ({ status: 200, rows, preagg });
const asText = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, typeof x === 'number' ? String(x) : x])));
const masking = (rows) => rows.map((r) => ({ ...r, cost: null, gross_profit: null, gross_margin: null }));

test('judgeRows: the right rows pass, with true values or with the masked measures null', () => {
  assert.deepEqual(judgeRows(answer(asText(want)), spec([])), []);
  assert.deepEqual(judgeRows(answer(asText(masking(want))), spec(MASKED)), []);
  assert.deepEqual(judgeRows(answer(asText([{ ...want[0], revenue: 100.04 }, want[1]])), spec([])), [], 'within the tolerance');
});

test('judgeRows fails on every wrong answer: another scope, a masked value, a wrong value, a missing row, an empty answer, an error, the wrong source', () => {
  const bad = {
    'a row of another country': answer(asText([...want, { ...want[0], country: B }])),
    'a true value where masked': answer(asText([masking(want)[0], want[1]])),
    'a wrong revenue': answer(asText([{ ...want[0], revenue: 101 }, want[1]])),
    'a wrong count': answer(asText([{ ...want[0], line_count: 4 }, want[1]])),
    'a row missing': answer(asText([want[0]])),
    'an empty answer': answer([]),
    'an error': { status: 200, error: `Internal Error: Error: ${REFUSALS.masked}` },
    'not served by the pre-aggregation': answer(asText(want), []),
  };
  for (const [what, r] of Object.entries(bad)) {
    const masked = what === 'a true value where masked' ? MASKED : [];
    assert.notDeepEqual(judgeRows(r, spec(masked)), [], what);
  }
  assert.notDeepEqual(judgeRows(answer(asText(want)), spec(MASKED)), [], 'true values where masked');
  assert.notDeepEqual(judgeRows(undefined, spec([])), [], 'no answer');
});

test('judgeNoValue: no rows passes; rows with values, an error or no answer fail; null rows and zero counts only where allowed', () => {
  assert.deepEqual(judgeNoValue(answer([])), []);
  assert.deepEqual(judgeNoValue(answer([{ r: null }]), { allowNullRows: true }), []);
  assert.notDeepEqual(judgeNoValue(answer([{ r: null }])), [], 'a null row where none is allowed');
  assert.notDeepEqual(judgeNoValue(answer([{ r: '5' }]), { allowNullRows: true }), [], 'a value');
  assert.deepEqual(judgeNoValue(answer([{ n: '0', r: null }]), { allowNullRows: true, allowZero: true }), [], 'a zero count');
  assert.notDeepEqual(judgeNoValue(answer([{ n: '0', r: null }]), { allowNullRows: true }), [], 'a zero where none is allowed');
  assert.notDeepEqual(judgeNoValue(answer([{ n: '0.5' }]), { allowNullRows: true, allowZero: true }), [], 'a value beside zeros');
  assert.notDeepEqual(judgeNoValue({ status: 200, error: 'Planning Error: x' }), [], 'an error');
  assert.notDeepEqual(judgeNoValue(undefined), [], 'no answer');
});

test('judgeRefusal: only the pinned text and status pass', () => {
  assert.deepEqual(judgeRefusal({ status: 500, error: `Error: ${REFUSALS.hidden}: 'line_items.revenue'` }, 'hidden', 500), []);
  assert.notDeepEqual(judgeRefusal({ status: 200, error: `Error: ${REFUSALS.hidden}` }, 'hidden', 500), [], 'another status');
  assert.notDeepEqual(judgeRefusal({ status: 200, error: `Internal Error: Error: ${REFUSALS.masked}` }, 'join', 200), [], 'another refusal');
  assert.notDeepEqual(judgeRefusal(answer([]), 'masked', 200), [], 'no rows instead of a refusal');
  assert.deepEqual(judgeRefusal(answer([{ channel: 'Web', v: '4505.24' }, { channel: 'Store', v: null }]), 'masked', 200),
    ['answered 2 row(s) with 3 value(s) instead of the refusal (masked)'], 'rows instead of a refusal, counted');
  assert.notDeepEqual(judgeRefusal({ status: 401, error: 'Not signed in' }, 'masked'), [], 'a 401');
});

test('sameAnswer: the two entry points must agree on rows, values, sources, refusals and statuses', () => {
  const a = answer(asText(want));
  assert.deepEqual(sameAnswer(a, answer(asText([...want].reverse()))), []);
  assert.notDeepEqual(sameAnswer(a, answer(asText([want[0]]))), [], 'a row less');
  assert.notDeepEqual(sameAnswer(a, answer(asText([{ ...want[0], revenue: 99 }, want[1]]))), [], 'a value');
  assert.notDeepEqual(sameAnswer(a, answer(asText(masking(want)))), [], 'masked on one side');
  assert.notDeepEqual(sameAnswer(a, answer(asText(want), [])), [], 'another source');
  const r1 = { status: 200, error: `Internal Error: Error: ${REFUSALS.join}` };
  assert.deepEqual(sameAnswer(r1, { ...r1 }), []);
  assert.notDeepEqual(sameAnswer(r1, { status: 200, error: `Internal Error: Error: ${REFUSALS.masked}` }), [], 'another refusal');
  assert.notDeepEqual(sameAnswer(r1, { status: 500, error: r1.error }), [], 'another status');
  assert.notDeepEqual(sameAnswer(r1, a), [], 'a refusal and rows');
  assert.notDeepEqual(sameAnswer(a, undefined), [], 'an answer missing');
});
