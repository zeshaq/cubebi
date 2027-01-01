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

test('DeepSeek preview splits the two models and reserves only eligible fixture reviews', () => {
  const args = ['--json', '--provider', 'deepseek', '--max-usd'];
  // Three repetitions of six numerical fixtures and 18 other questions.
  const result = run(...args, '4.75497216');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /52 questions × 3 runs, 690 calls.*USD 8\.74923264\. Provider: deepseek\. Planning estimate only\./);
  assert.match(result.stderr, /624 deepseek-flash calls, USD 6\.7392\. Reviews: 66 deepseek-v4-pro calls, USD 2\.01003264/);
  assert.match(result.stderr, /24 fixture questions, simulated USD 4\.75497216 for all repetitions/);
  const { usd, nonpasses } = JSON.parse(result.stdout);
  assert.equal(usd, 0);
  assert.deepEqual(nonpasses, []);
  const short = run(...args, '4.754972159');
  assert.equal(short.status, 2);
  assert.match(short.stderr, /exceeds the remaining budget/);
  assert.equal(short.stdout, '');
  const preflight = runPreflight('--provider', 'deepseek');
  assert.equal(preflight.status, 2);
  assert.match(preflight.stderr, /CUBEBI_URL/);
  assert.deepEqual(preflight.stderr.split('\n').slice(0, 2), result.stderr.split('\n').slice(0, 2));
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
    for (const [provider, usd] of [['deepseek', '8.74923264'], ['anthropic', '312']]) {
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
