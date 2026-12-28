import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/status-page.py');
const generatedAt = '2030-01-02T03:04:05Z';

test('collects synthetic standalone service states without Docker or a network', () => {
  const suite = fileURLToPath(new URL('./test_collect_status.py', import.meta.url));
  const result = spawnSync('python3', ['-B', suite], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

const service = (name, state, checks = [{ label: `${name} ready`, ok: state === 'healthy' }]) => ({
  name, state, detail: `${name} detail`, checks,
});

function render(overrides = {}) {
  const input = {
    generatedAt,
    services: [
      service('Alpha API', 'healthy'),
      service('Beta DB', 'healthy'),
      service('Gamma Store', 'failed', [{ label: 'Gamma Store probe', ok: false }]),
      service('Delta Cache', 'unknown'),
      service('Epsilon Worker', 'off'),
      service('Zeta Ingest', 'starting'),
    ],
    queueDepth: 0,
    ...overrides,
  };
  const r = spawnSync('python3', [script], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(r.stdout.trim(), 'expected HTML on stdout');
  return r.stdout;
}

function assertCount(html, count, word) {
  assert.match(html, new RegExp(word + '</span> <strong>' + count + '</strong>', 'i'));
}

function afterQueue(html) {
  const i = html.toLowerCase().indexOf('queue');
  assert.notEqual(i, -1, 'queue depth is reported');
  return html.slice(i, i + 100);
}

test('renders names, states, checks, timestamp and counts', () => {
  const html = render();
  assert.match(html, /<!doctype html/i);
  assert.match(html, /<\/html>/i);
  assert.ok(html.includes(generatedAt), 'generatedAt is shown verbatim');
  for (const name of ['Alpha API', 'Beta DB', 'Gamma Store', 'Delta Cache', 'Epsilon Worker', 'Zeta Ingest']) {
    assert.ok(html.includes(name), name);
  }
  for (const state of ['healthy', 'failed', 'unknown', 'off', 'starting']) {
    assert.match(html, new RegExp(state, 'i'), state);
  }
  assert.ok(html.includes('Gamma Store probe'), 'check labels are shown');
  assertCount(html, 6, 'services');
  assertCount(html, 2, 'healthy');
  assertCount(html, 1, 'failed');
  assertCount(html, 1, 'unknown');
  assertCount(html, 1, 'off');
  assertCount(html, 1, 'starting');
});

test('failure and non-healthy states are visible, not hidden as healthy', () => {
  const html = render({
    services: [
      service('Down Service', 'failed', [{ label: 'Down Service probe', ok: false }]),
      service('Mystery Service', 'unknown'),
      service('Disabled Service', 'off'),
      service('Booting Service', 'starting'),
    ],
  });
  for (const state of ['failed', 'unknown', 'off', 'starting']) assert.match(html, new RegExp(state, 'i'), state);
  assert.ok(html.includes('Down Service probe'));
  assert.doesNotMatch(html, /all (?:services )?healthy/i);
});

test('escapes HTML in names, details and check labels', () => {
  const html = render({
    services: [{
      name: 'Evil <script>alert("x")</script> & Co',
      state: 'failed',
      detail: '"><img src=x onerror=alert(1)> <b>bold</b>',
      checks: [{ label: 'check <ok> & "quoted"', ok: false }],
    }],
  });
  assert.doesNotMatch(html, /<script\b|<img\b|<b>bold<\/b>/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
  assert.match(html, /&amp; Co/);
  assert.match(html, /&quot;|&#0?34;|&#x22;/i);
});

test('has no active web dependencies', () => {
  const html = render();
  assert.doesNotMatch(html, /<(?:script|link|iframe)\b/i);
  assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']\s*(?:https?:)?\/\//i);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /@import\b|url\(\s*["']?https?:|\bfetch\s*\(/i);
});

test('queue depth zero is distinct from unknown (null)', () => {
  const zero = afterQueue(render({ queueDepth: 0 }));
  assert.match(zero, /\b0\b/);
  assert.doesNotMatch(zero, /unknown|unavailable|n\/a|not available/i);

  const unknown = afterQueue(render({ queueDepth: null }));
  assert.match(unknown, /unknown|unavailable|n\/a|not available|not reported|—/i);
  assert.doesNotMatch(unknown, /\b0\b/);
});
