import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../operations/evals/offline.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: {} });
const preflight = fileURLToPath(new URL('../operations/evals/preflight.mjs', import.meta.url));
const runPreflight = (...args) => spawnSync(process.execPath, [preflight, ...args], { encoding: 'utf8', env: {} });

test('offline preview and report work without credentials and distinguish simulated from actual costs', () => {
  const result = run('--json', '--repetitions', '1');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /52 questions × 1 runs.*USD/);
  assert.match(result.stderr, /USD 104\. Provider: anthropic\. Planning estimate only\./);
  const { mode, usd, scores, nonpasses } = JSON.parse(result.stdout);
  assert.equal(mode, 'offline');
  assert.equal(usd, 0);
  assert.ok(scores.answered.pass > 0 && scores.refused.pass > 0);
  assert.deepEqual(nonpasses, []);
});

test('DeepSeek preview and simulated reservations use the same rates and leave JSON on stdout', () => {
  const result = run('--json', '--provider', 'deepseek', '--max-usd', '21.9024');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /52 questions × 3 runs, 2028 calls.*USD 21\.9024\. Provider: deepseek\. Planning estimate only\./);
  assert.match(result.stderr, /simulated USD 0\.1404 per repetition/);
  assert.equal(JSON.parse(result.stdout).usd, 0);
});

test('both previews reject invalid providers and refuse paid runs for either provider', () => {
  for (const preview of [run, runPreflight]) {
    for (const args of [
      ['--provider'], ['--provider='], ['--provider', 'unknown'],
      ['--provider', 'unknown', '--provider', 'deepseek'],
    ]) {
      const result = preview(...args);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /Invalid evaluation arguments|provider must be|--provider only once/);
      assert.equal(result.stdout, '');
    }
    for (const [provider, usd] of [['deepseek', '21.9024'], ['anthropic', '312']]) {
      const cap = preview === run ? ['--max-usd', '1000'] : [];
      const result = preview('--provider', provider, '--pay', ...cap);
      assert.equal(result.status, 2);
      assert.ok(result.stderr.includes(`USD ${usd}. Provider: ${provider}. Planning estimate only.`), result.stderr);
      assert.match(result.stderr, /Paid runs disabled/);
      assert.equal(result.stdout, '');
    }
  }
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
