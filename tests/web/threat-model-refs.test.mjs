// Threat-model citation checks (task 6.1.1, part 3 of 3): each threat-model page exists, has
// headings and substance, and every `path:line` citation names a non-empty line that still exists.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const pages = ['docs/design/threat-model.md', 'docs/design/threat-model-tokens.md'];

function readPage(name) {
  const url = new URL(name, root);
  assert.ok(existsSync(url), `${name} does not exist`);
  return readFileSync(url, 'utf8');
}

/** Backtick tokens of the form path:line, with a positive line number and a file-like path. */
function citations(text) {
  const found = new Set();
  for (const [, token] of text.matchAll(/`([^`\n]+)`/g)) {
    const m = /^([^\s:]+):(\d+)$/.exec(token);
    if (!m || Number(m[2]) < 1) continue;
    // A host and port, such as api.anthropic.com:443, is not a source citation.
    if (!m[1].includes('/') && !/\.(?:mjs|cjs|js|jsx|ts|tsx|yml|yaml|md|sh|json)$/.test(m[1])) continue;
    found.add(token);
  }
  return [...found].sort();
}

test('each threat-model page exists, is substantive and has headings', () => {
  for (const name of pages) {
    const text = readPage(name);
    assert.ok(text.length > 400, `${name} is only ${text.length} characters`);
    const lines = text.split('\n');
    assert.ok(lines.some((line) => line.startsWith('# ')), `${name} has no '# ' heading`);
    assert.ok(lines.filter((line) => line.startsWith('## ')).length >= 3, `${name} has fewer than three '## ' headings`);
  }
});

test('every path:line citation in each threat-model page names a non-empty line', () => {
  const cache = new Map();
  const linesOf = (path) => {
    if (!cache.has(path)) cache.set(path, readFileSync(new URL(path, root), 'utf8').split('\n'));
    return cache.get(path);
  };
  for (const name of pages) {
    const refs = citations(readPage(name));
    assert.ok(refs.length > 0, `${name} has no path:line citation`);
    for (const ref of refs) {
      const at = ref.lastIndexOf(':');
      const path = ref.slice(0, at);
      const number = Number(ref.slice(at + 1));
      assert.ok(!path.split('/').includes('..'), `${name}: ${ref} escapes the repository`);
      assert.ok(!path.startsWith('/'), `${name}: ${ref} is not repository-relative`);
      assert.ok(new URL(path, root).href.startsWith(root.href), `${name}: ${ref} escapes the repository`);
      assert.ok(existsSync(new URL(path, root)), `${name}: ${ref} names a missing file`);
      const line = linesOf(path)[number - 1];
      assert.ok(typeof line === 'string' && line.trim().length > 0, `${name}: ${ref} names a missing or empty line`);
    }
  }
});

test('threat-model.md names the network, the model endpoint and roadmap task 3.1.2', () => {
  const text = readPage('docs/design/threat-model.md');
  for (const needle of ['cubebi-net', 'api.anthropic.com', '3.1.2']) {
    assert.ok(text.includes(needle), `docs/design/threat-model.md does not contain ${needle}`);
  }
});

test('threat-model-tokens.md names the secret key names', () => {
  const text = readPage('docs/design/threat-model-tokens.md');
  for (const needle of ['CUBEJS_API_SECRET', 'CUBEBI_INTERNAL_TOKEN', 'CUBEBI_SESSION_KEY', 'ANTHROPIC_API_KEY']) {
    assert.ok(text.includes(needle), `docs/design/threat-model-tokens.md does not contain ${needle}`);
  }
});
