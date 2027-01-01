import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { baselineCoverage } from '../operations/evals/acceptance.mjs';
import { compareRecords } from '../operations/evals/compare.mjs';

const reference = '2027-01-01-repeat';
const candidate = '2027-01-01-calendar';
const root = new URL('../../', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL('docs/history/evals/' + name + '.json', root), 'utf8'));
const before = read(reference);
const after = read(candidate);
const check = record => compareRecords(before, record, after.revision);
const script = fileURLToPath(new URL('scripts/run-evals.sh', root));
const cli = (...args) => spawnSync(script, ['--compare', ...args], { encoding: 'utf8', cwd: '/', env: { PATH: process.env.PATH } });

test('the comparison command replays the two published reports offline from any directory', () => {
  const result = cli(reference, candidate, '--candidate-revision', after.revision);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report, check(after));
  assert.deepEqual(report.changes, [{id:'orders-first-half-2026', expect:'answer', before:2, after:3}]);
  assert.equal(report.reference.passed, 155);
  assert.equal(report.candidate.passed, 156);
  assert.equal(report.candidate.peakNanoUsd, 432206076);
  assert.equal(report.candidate.reviews, 66);
  assert.equal(report.regressed, false);
  assert.doesNotMatch(result.stdout, /judgeCallId|promptSources|referenceHash/);
});

test('a loss on a different question fails even when the total score stays the same', () => {
  for (const fail of [
    r => { r.runs[0].strictDateMatch = false; },
    r => { r.runs.at(-1).verdict = 'fail'; },
  ]) {
    const edited = structuredClone(after);
    fail(edited);
    edited.coverage = baselineCoverage(edited);
    const result = check(edited);
    assert.equal(result.regressed, true);
    assert.equal(result.reference.passed, result.candidate.passed);
    assert.equal(result.changes.length, 2);
    assert.equal(result.candidate.meetsProposedScores, false);
  }
});

test('an exact refusal failure is final and costs no review', () => {
  const edited = structuredClone(after);
  const row = edited.runs.at(-1);
  delete row.judgeCallId;
  delete row.judgeModel;
  row.exact = row.verdict = 'fail';
  edited.judgeUsage.calls--;
  edited.coverage = baselineCoverage(edited);
  const result = check(edited);
  assert.equal(result.regressed, true);
  assert.equal(result.candidate.reviews, 65);
});

test('invalid comparisons cannot get a successful score', () => {
  for (const [label, mutate] of Object.entries({
    'unknown source': r => { r.mode = 'fixture'; },
    'wrong answer model': r => { r.model = r.judge; },
    'wrong judge': r => { r.judge = 'other'; },
    'revision mismatch': r => { r.revision = before.revision; },
    'changed question set': r => { r.questionHash = '0'.repeat(64); },
    'different seed': r => { r.seed = '2026-11-01'; },
    'different truth': r => { r.referenceHash = 'f'.repeat(64); },
    'not a date': r => { r.seed = '2026-02-31'; },
    'overlapping runs': r => { r.started = before.ended; },
    'reversed timestamps': r => { r.ended = r.reviewEnded; },
    'missing trial': r => r.runs.pop(),
    'duplicate': r => { r.runs[0] = r.runs[1]; },
    'wrong question': r => { r.runs[0].id = r.runs[3].id; },
    'unexpected detail': r => { r.runs[0].text = 'private'; },
    'unconfirmed boundaries': r => { r.runs[0].strictDateMatch = 1; },
    'overridden exact': r => { r.runs[0].exact = 'fail'; },
    'missing judge': r => { delete r.runs.at(-1).judgeModel; },
    'wrong judge per trial': r => { r.runs.at(-1).judgeModel = r.model; },
    'unknown review': r => { r.runs.at(-1).judgeCallId = 'raw'; },
    'duplicate review': r => { r.runs.at(-1).judgeCallId = r.runs.at(-2).judgeCallId; },
    'reused review': r => { r.runs.at(-1).judgeCallId = before.runs.at(-1).judgeCallId; },
    'unresolved verdict': r => { r.runs.at(-1).verdict = 'error'; },
    'wrong coverage': r => { r.coverage.classes.answer.passed--; },
    'missing review cost': r => { r.judgeUsage.peakNanoUsd--; },
    'missing answers': r => { r.answerUsage.calls = 155; },
    'too many answers': r => { r.answerUsage.calls = 625; },
    'wrong count': r => { r.judgeUsage.calls--; },
    'bad price': r => { r.answerUsage.nanoUsd++; },
    'cache writes': r => { r.answerUsage.cacheWriteTokens++; },
    'fractional tokens': r => { r.answerUsage.inputTokens += 0.5; },
    'invalid latency': r => { r.p95Ms = -1; },
    'unsafe integer': r => { r.answerUsage.nanoUsd = Number.MAX_SAFE_INTEGER + 1; },
  })) {
    const edited = structuredClone(after);
    mutate(edited);
    assert.throws(() => check(edited), undefined, label);
  }
  assert.throws(() => compareRecords({...before, mode: 'offline'}, after, after.revision));
});

test('the command requires a full revision and reads only named repository records', () => {
  for (const args of [
    [], [reference, candidate], [reference, candidate, '--candidate-revision', '5471333'],
    [reference, candidate, '--candidate-revision', before.revision],
    [reference, candidate, '--candidate-revision', after.revision, '--pay'],
    ...['../private', '2027-01-01/../private', '2027-01-01.json', '2026-12-31', '2099-12-01'].map(name =>
      [reference, name, '--candidate-revision', after.revision]),
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /private|file:|at |\/docs\/|ENOENT/);
  }
});

test('a real comparison exits 1 for a regression and 2 for an unreadable record', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cubebi-record-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  for (const file of ['cube/model/views','tests/evals/lib','tests/evals/questions','tests/evals/personas.json',
    'tests/operations/evals/acceptance.mjs','tests/operations/evals/compare.mjs']) {
    cpSync(new URL(file, root), join(dir,file), {recursive:true});
  }
  const path = join(dir, 'docs/history/evals');
  mkdirSync(path,{recursive:true});
  const worse = structuredClone(after);
  worse.runs[0].strictDateMatch = false;
  worse.coverage = baselineCoverage(worse);
  writeFileSync(join(path, reference + '.json'), JSON.stringify(before));
  writeFileSync(join(path, candidate + '.json'), JSON.stringify(worse));
  symlinkSync(candidate + '.json', join(path,'2027-02-02.json'));
  writeFileSync(join(path,'2027-02-03.json'), '{private');
  writeFileSync(join(path,'2027-02-04.json'), ' '.repeat(512*1024+1));
  const compare = name => spawnSync(process.execPath, [join(dir, 'tests/operations/evals/compare.mjs'),
    reference, name, '--candidate-revision', after.revision], {env:{},encoding:'utf8'});
  const result = compare(candidate);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).regressed, true);
  for (const name of ['2027-02-02','2027-02-03','2027-02-04']) {
    const invalid = compare(name);
    assert.equal(invalid.status, 2);
    assert.equal(invalid.stdout, '');
    assert.doesNotMatch(invalid.stderr, /private|file:|at |ELOOP/);
  }
});
