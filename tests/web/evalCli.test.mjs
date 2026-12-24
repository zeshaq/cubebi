import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../operations/evals/offline.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: {} });

test('offline preview and report work without credentials and distinguish simulated from actual costs', () => {
  const result = run('--json', '--repetitions', '1');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /52 questions × 1 runs.*USD/);
  const { mode, usd, scores, nonpasses } = JSON.parse(result.stdout);
  assert.equal(mode, 'offline');
  assert.equal(usd, 0);
  assert.ok(scores.answered.pass > 0 && scores.refused.pass > 0);
  assert.deepEqual(nonpasses, []);
});

test('invalid caps, budget exhaustion and paid requests fail before reporting a score', () => {
  for (const [args, pattern] of [
    [['--max-usd', '0'], /remaining budget/],
    [['--max-usd', 'NaN'], /Invalid/],
    [['--pay'], /requires --max-usd/],
    [['--pay', '--max-usd', '1000'], /Paid runs disabled/],
    [['--repetitions', '0'], /repetitions/],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, pattern);
    assert.equal(result.stdout, '');
  }
});
