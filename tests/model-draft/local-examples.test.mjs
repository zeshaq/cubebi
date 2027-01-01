import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');

function run(status, ...args) {
  const result = spawnSync(process.execPath, ['scripts/check-draft-examples.mjs', ...args],
    { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.doesNotMatch(output, /privatename|privaterequest|privategroup|privatevalue|privatefield|privatekey/i);
  assert.equal(result.status, status, output);
  return output;
}

function fixture(view, check) {
  const dir = mkdtempSync(join(tmpdir(), 'draft-examples-'));
  try {
    const agents = join(dir, 'agents');
    const queries = join(agents, 'certified_queries');
    const file = join(dir, view + '.yml');
    cpSync(join(root, 'agents'), agents, { recursive: true });
    cpSync(join(root, 'cube/model/views', view + '.yml'), file);
    const files = readdirSync(queries);
    function replaceExamples() {
      for (const name of files) rmSync(join(queries, name));
      return (dimension, filter = dimension) => {
        const query = {
          measures: ['sales.revenue'],
          dimensions: [dimension],
          filters: [{ member: filter, operator: 'equals', values: ['privatevalue'] }],
        };
        writeFileSync(join(queries, 'privatename.md'), [
          '---', 'name: privatename', 'user_request: privaterequest',
          'conditions:', '  - group: privategroup', '---', '```json', JSON.stringify(query), '```', '',
        ].join('\n'));
      };
    }
    check({ file, agents, count: files.length, replaceExamples, checkDraft: status => run(status, view, file, agents) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('help and invalid invocation', () => {
  run(0, '--help');
  run(2);
  run(2, 'privatefield', 'file.yml', 'agents');
});

for (const view of ['sales', 'orders_overview']) {
  test(`checks all shipped examples against the ${view} draft and the other original view`, () => {
    fixture(view, ({ count, checkDraft }) => {
      assert.ok(count > 0);
      assert.ok(checkDraft(0).includes(`Checked ${count} of ${count} certified queries.`));
    });
  });
}

test('a restricted example still requires the original public name after aliasing', () => {
  fixture('sales', ({ replaceExamples, file, checkDraft }) => {
    const example = replaceExamples();
    example('sales.city');
    assert.ok(checkDraft(0).includes('Checked 1 of 1 certified queries.'));
    const original = readFileSync(file, 'utf8');
    const draft = original.replace('country, city, segment', 'country, {name: city, alias: renamed_city}, segment');
    assert.notEqual(draft, original);
    writeFileSync(file, draft);
    assert.match(checkDraft(1), /Missing sales\.city\b/);
    example('sales.renamed_city');
    checkDraft(0);
  });
});

test('unknown local members fail without disclosing identifiers', () => {
  fixture('sales', ({ replaceExamples, checkDraft }) => {
    const example = replaceExamples();
    example('sales.privatefield');
    assert.match(checkDraft(1), /unknown fields/i);
  });
});

test('empty sets and examples with filters outside the projection fail', () => {
  fixture('sales', ({ replaceExamples, checkDraft }) => {
    const example = replaceExamples();
    checkDraft(1);
    example('sales.city', 'sales.privatefield');
    assert.match(checkDraft(1), /manual review/i);
  });
});

test('invalid agent configuration does not expose diagnostics', () => {
  fixture('sales', ({ agents, checkDraft }) => {
    writeFileSync(join(agents, 'config.yml'), 'privatekey: privatevalue\n');
    checkDraft(1);
  });
});

test('rejects a link to a valid draft and unsupported draft content', () => {
  fixture('orders_overview', ({ agents, file, checkDraft }) => {
    const link = file + '.link';
    symlinkSync(file, link);
    run(1, 'orders_overview', link, agents);
    writeFileSync(file, 'views: [{name: privatefield}]\n');
    checkDraft(1);
  });
});
