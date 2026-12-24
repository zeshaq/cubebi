import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadAgentConfig } from '../src/config.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cubebi-guidance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['rules', 'skills', 'certified_queries']) mkdirSync(join(root, folder));
  writeFileSync(join(root, 'config.yml'), '{}');
  return root;
}

function faults(root: string) {
  const result = loadAgentConfig(root);
  assert.equal(result.state, 'faulty');
  return result.faults;
}

const rule = (name: string, body = 'State the range.') => '---\nname: ' + name + '\ntype: always\n---\n' + body;

test('the packaged configuration validates in stable order and is deeply frozen', () => {
  const result = loadAgentConfig(fileURLToPath(new URL('../../../agents/', import.meta.url)));
  assert.equal(result.state, 'ready');
  assert.deepEqual(result.rules.map(r => r.name), ['percentages', 'report-scope', 'visible-values']);
  assert.ok(Object.isFrozen(result.settings.suggestions));
  assert.ok(Object.isFrozen(result.skills[0]?.header));
  assert.equal(result.certified_queries.length, 2);
});

test('configuration faults identify files without logging the YAML source', t => {
  const root = fixture(t);
  const file = join(root, 'config.yml');
  for (const bad of [
    'suggestions: [private', 'accessible_views: []\naccessible_views: [private]',
    'accessible_views: [!!js/function private]', 'accessible_views: [&a private, *a]',
    'accessible_views: [12]', '__proto__: private', 'suggestions: {sales: [private, a, b, c, d]}',
    'accessible_views: ["private\\u0000"]', 'llm: private', 'x'.repeat(16385), Buffer.from([255]),
  ]) {
    writeFileSync(file, bad);
    const messages = faults(root);
    assert.equal(messages.length, 1);
    assert.match(messages[0]!, /^agents\/config.yml:/);
    assert.doesNotMatch(messages[0]!, /private/);
  }
});

test('all faulty files reported in stable order, including a precise condition key', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'rules/a.md'), rule('a').replace('type:', 'conditions: [{grup: team}]\ntype:'));
  writeFileSync(join(root, 'rules/b.md'), rule('b').replace('always', 'agent_requested'));
  writeFileSync(join(root, 'certified_queries/c.md'), '---\nname: c\nuser_request: Sales?\n---\n```json\n{}\n```');
  assert.deepEqual(faults(root), [
    'agents/rules/a.md: conditions[0].grup: unknown key',
    'agents/rules/b.md: description: expected text',
    'agents/certified_queries/c.md: expected a Cube query with measures or dimensions',
  ]);
});

test('rejects symlinks, missing roots, duplicate names and unknown folders', t => {
  const root = fixture(t);
  assert.equal(faults(join(root, 'absent')).length, 1);
  writeFileSync(join(root, 'rules/a.md'), rule('a'));
  writeFileSync(join(root, 'rules/b.md'), rule('a'));
  symlinkSync('a.md', join(root, 'rules/c.md'));
  mkdirSync(join(root, 'other'));
  assert.deepEqual(faults(root), [
    'agents/other: unknown entry',
    'agents/rules/b.md: name: duplicate',
    'agents/rules/c.md: expected a regular file',
  ]);
});

test('bounds total always text and the number of files', t => {
  const root = fixture(t);
  for (let i = 0; i < 3; i++) writeFileSync(join(root, 'rules', i + '.md'), rule('rule-' + i, 'a'.repeat(15000)));
  assert.match(faults(root)[0]!, /40 KiB/);
  for (let i = 0; i < 100; i++) writeFileSync(join(root, 'rules', i + '.md'), rule('rule-' + i));
  assert.match(faults(root)[0]!, /100 files/);
});

test('neither a root settings symlink nor a collection symlink is followed', t => {
  const outside = fixture(t);
  const root = fixture(t);
  rmSync(join(root, 'config.yml'));
  rmSync(join(root, 'skills'), { recursive: true });
  symlinkSync(join(outside, 'config.yml'), join(root, 'config.yml'));
  symlinkSync(join(outside, 'skills'), join(root, 'skills'));
  assert.deepEqual(faults(root), [
    'agents/config.yml: expected a regular file',
    'agents/skills: expected a directory',
  ]);
});

test('accepts the group and country condition shapes but rejects ambiguous combinations', t => {
  const root = fixture(t);
  const file = join(root, 'rules/report.md');
  const withConditions = (conditions: string) =>
    writeFileSync(file, rule('report').replace('type:', 'conditions: [' + conditions + ']\ntype:'));
  withConditions('{group: finance}, {groups: [finance, sales]}, {user_attribute: country, values: [Germany]}');
  assert.equal(loadAgentConfig(root).state, 'ready');
  withConditions('{group: finance, groups: [sales]}');
  assert.deepEqual(faults(root), ['agents/rules/report.md: conditions[0]: invalid condition']);
});
