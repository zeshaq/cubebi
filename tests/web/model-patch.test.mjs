import assert from 'node:assert/strict';
import test from 'node:test';
import { modelPatch } from '../../web/client/src/pages/modelPatch.js';

const missing = '\\ No newline at end of file\n';

test('one hunk retains all context around disjoint Unicode edits', () => {
  const before = 'views:\n  - name: sales\n    title: 旧\n\n    note: old\n# end\n';
  const after = before.replace('旧', 'নতুন 🌏').replace('old', 'new');
  assert.equal(modelPatch('sales', before, after),
    'diff --git a/cube/model/views/sales.yml b/cube/model/views/sales.yml\n'
    + '--- a/cube/model/views/sales.yml\n+++ b/cube/model/views/sales.yml\n'
    + '@@ -1,6 +1,6 @@\n views:\n   - name: sales\n'
    + '-    title: 旧\n+    title: নতুন 🌏\n \n-    note: old\n+    note: new\n # end\n');
  assert.equal(modelPatch('sales', before, before), null);
});

test('header-like content stays inside the fixed orders_overview hunk', () => {
  const source = '--- a/other\n+++ b/other\n@@ -1 +1 @@\ndiff --git a/x b/x\n';
  assert.equal(modelPatch('orders_overview', source, source + 'title: ../other\n'),
    'diff --git a/cube/model/views/orders_overview.yml b/cube/model/views/orders_overview.yml\n'
    + '--- a/cube/model/views/orders_overview.yml\n+++ b/cube/model/views/orders_overview.yml\n'
    + '@@ -1,4 +1,5 @@\n --- a/other\n +++ b/other\n @@ -1 +1 @@\n'
    + ' diff --git a/x b/x\n+title: ../other\n');
});

test('line endings and missing final newlines are significant on either side', () => {
  for (const [before, after, expected] of [
    ['\n', '\r\n', '@@ -1,1 +1,1 @@\n-\n+\r\n'],
    ['a', 'a\n', '@@ -1,1 +1,1 @@\n-a\n' + missing + '+a\n'],
    ['a\r\n', 'a', '@@ -1,1 +1,1 @@\n-a\r\n+a\n' + missing],
    ['x\r\nL', 'x\r\nN', '@@ -1,2 +1,2 @@\n x\r\n-L\n' + missing + '+N\n' + missing],
    ['a\n\nx', 'a\nx', '@@ -1,3 +1,2 @@\n a\n-\n x\n' + missing],
  ]) {
    assert.equal(modelPatch('sales', before, after).split('\n').slice(3).join('\n'), expected);
  }
});

test('rejects untrusted paths and invalid sources before equality without leaking input', () => {
  const reject = (...args) => assert.throws(() => modelPatch(...args), {
    name: 'Error', message: 'Invalid model patch input',
  });
  for (const view of ['../sales', 'sales.yml', 'sales\n+++ b/private', 'sales\0',
    'Sales', 'constructor', '__proto__', ['sales'], null, Symbol('private')]) {
    reject(view, 'private', 'private');
  }
  const limit = '🌏'.repeat(16384);
  assert.equal(modelPatch('sales', limit, limit), null);
  for (const bad of ['', null, undefined, false, 1, {}, ['private'], 'private\0',
    'private\uD800', '\uDC00private', limit + 'x', 'x'.repeat(65537)]) {
    reject('sales', bad, 'private');
    reject('sales', 'private', bad);
    reject('sales', bad, bad);
  }
});

test('near-limit change replaces the oversized middle and keeps common ends', () => {
  const count = 32760;
  const middle = 'x\n'.repeat(count);
  const patch = modelPatch('sales', 'top\na\n' + middle + 'b\nend\n',
    'top\nc\n' + middle + 'd\nend\n');
  assert.equal(patch.slice(patch.indexOf('@@')), '@@ -1,32764 +1,32764 @@\n top\n'
    + '-a\n' + '-x\n'.repeat(count) + '-b\n+c\n' + '+x\n'.repeat(count) + '+d\n end\n');
});
