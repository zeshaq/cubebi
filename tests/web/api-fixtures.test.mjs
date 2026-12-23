import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Core files share an isolated Docker invocation, unlike the named test programs.
test('the core test container receives both variables for every explicit test identity', () => {
  const api = new URL('../api/', import.meta.url);
  const runner = readFileSync(new URL('../../scripts/test-api.sh', import.meta.url), 'utf8');
  const start = runner.lastIndexOf("if selected '*.test.mjs'; then");
  const end = runner.indexOf('"$NODE_IMAGE" node --test', start);
  assert.ok(start >= 0 && end > start);
  const names = new Set(Array.from(runner.slice(start, end).matchAll(/-e (APITEST_\w+)/g), m => m[1]));
  for (const file of readdirSync(api).filter(f => f.endsWith('.test.mjs'))) {
    const source = readFileSync(new URL(file, api), 'utf8');
    for (const [, id] of source.matchAll(/\b(?:testUser|useSession)\((\d+)\)/g)) {
      for (const key of ['USER', 'PASSWORD']) {
        assert.ok(names.has('APITEST_' + key + '_' + id), file + ' needs ' + key + ' for user ' + id);
      }
    }
  }
});
