import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDates } from '../operations/evals/check-dates.mjs';
import { readRecord, validatedQuestions } from '../operations/evals/compare.mjs';
import { baselineCoverage } from '../operations/evals/acceptance.mjs';

const script = fileURLToPath(new URL('../../scripts/run-evals.sh', import.meta.url));
const name = '2027-01-01-calendar';
const cli = (...args) => spawnSync(script, ['--check-dates', ...args],
  { cwd: '/', encoding: 'utf8', env: { PATH: process.env.PATH } });

// No real capture is checked in. The public January record fixes all four reference windows.
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'private-eval-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const record = readRecord(name);
  const questions = validatedQuestions(record);
  const path = seq => join(directory, String(seq).padStart(3, '0') + '-stream.json');
  const save = stream => writeFileSync(path(stream.seq), JSON.stringify(stream));
  const ranges = {
    'last month': ['2026-12-01', '2027-01-01'],
    'last 12 months': ['2026-01-01', '2027-01-01'],
    'last 24 months': ['2025-01-01', '2027-01-01'],
    '2026-01-01,2026-06-30': ['2026-01-01', '2026-07-01'],
  };
  let first;
  for (const run of record.runs.filter(r => r.expect === 'answer')) {
    const { dimension, dateRange } = questions.find(q => q.id === run.id).truth.timeDimensions[0];
    const [view, field] = dimension.split('.');
    const [start, end] = ranges[dateRange];
    const sql = 'SELECT * FROM ' + view + ' WHERE ' + field + " >= '" + start + "' AND " + field + " < '" + end + "'";
    const capturedAt = Date.parse(record.started) + run.seq * 1000;
    const result = { rows: [{ value: 'private-row' }], truncated: false };
    const stream = {
      seq: run.seq, revision: record.revision, capturedAt, receivedAt: capturedAt + 500,
      events: [
        { t: 'tool', name: 'query', id: 'call' },
        { t: 'result', name: 'query', id: 'call', input: { sql }, isError: false, result },
        { t: 'end', outcome: 'done' },
      ],
      display: [{ kind: 'result', ...result, sql }],
    };
    save(stream);
    first ??= stream;
  }
  return { record, directory, path, first, save };
}

test('offline date verification reads only the numerical captures and keeps their contents private', t => {
  const { record, directory, first, save } = fixture(t);
  let result = cli(name, '--streams', directory);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { revision: record.revision, numericalTrials: 90,
    matched: 90, exceptions: [] });
  // Even unchanged rows do not justify credit for an extra day.
  const wrong = first.display[0].sql.replace('2027-01-01', '2027-01-02');
  first.display[0].sql = first.events[1].input.sql = wrong;
  save(first);
  result = cli(name, '--streams', directory);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).matched, 89);
  assert.deepEqual(JSON.parse(result.stdout).exceptions, [
    { id: record.runs[0].id, repetition: 0, window: 'different', recordedMatch: true },
  ]);
  assert.doesNotMatch(result.stdout + result.stderr, /private-|SELECT|2027-01-02/);
});

test('a recorded failure cannot be silently replaced by a matching query', t => {
  const { record, directory } = fixture(t);
  record.runs[0].strictDateMatch = false;
  record.coverage = baselineCoverage(record);
  assert.deepEqual(checkDates(record, directory).exceptions,
    [{ id: record.runs[0].id, repetition: 0, window: 'match', recordedMatch: false }]);
  record.runs[0].id = 'private-id';
  assert.throws(() => checkDates(record, directory));
});

test('each result must be complete, unambiguous and from the right trial within the run', t => {
  const { record, directory, first, save } = fixture(t);
  for (const change of [
    s => { s.revision = 'a'.repeat(40); },
    s => { s.seq++; },
    s => { s.capturedAt = 0; },
    s => { s.receivedAt = Date.parse(record.ended) + 1; },
    s => { s.receivedAt = s.capturedAt - 1; },
    s => { s.events[1].input.sql = 'private-query'; },
    s => { s.events[0].input = { sql: 'another' }; },
    s => { s.events[1].result.rows = []; },
    s => { s.events[1].isError = true; },
    s => { s.events[1].id = 'other'; },
    s => { s.events[1].result.truncated = true; },
    s => { s.events[2].outcome = 'error'; },
    s => { s.events.splice(1, 0, s.events[1]); },
    s => { s.display.push(s.display[0]); },
    s => { s.display = []; },
  ]) {
    const copy = JSON.parse(JSON.stringify(first));
    change(copy);
    writeFileSync(join(directory, '001-stream.json'), JSON.stringify(copy));
    const report = checkDates(record, directory);
    assert.equal(report.exceptions[0]?.window, 'invalid-evidence', String(change));
    assert.ok(report.matched < 90);
  }
  first.events[1].input.sql = first.display[0].sql += ' OR true';
  save(first);
  const result = cli(name, '--streams', directory);
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).exceptions[0].window, 'unsupported');
});

test('invalid, missing, oversized or linked evidence fails without exposing private paths or data', t => {
  const { directory, path } = fixture(t);
  rmSync(path(1));
  symlinkSync(path(2), path(1));
  writeFileSync(path(2), '{private-row');
  writeFileSync(path(3), ' '.repeat(1024 * 1024 + 1));
  rmSync(path(4));
  const result = cli(name, '--streams', directory);
  assert.equal(result.status, 2);
  const errors = JSON.parse(result.stdout).exceptions;
  assert.equal(errors.length, 4);
  assert.ok(errors.every(e => e.window === 'invalid-evidence'));
  assert.doesNotMatch(result.stdout + result.stderr, /private-|stream.json|ELOOP|ENOENT/);
  for (const args of [
    ['../private-id', '--streams', directory], [name, '--streams', 'relative'],
    [name, '--streams', directory, '--pay'], [name, '--streams', directory + '/private-missing'],
  ]) {
    const rejected = cli(...args);
    assert.equal(rejected.status, 2);
    assert.equal(rejected.stdout, '');
    assert.doesNotMatch(rejected.stderr, /private-|file:|ENOENT/);
  }
});
