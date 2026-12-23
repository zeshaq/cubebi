import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notice } from '../../web/client/src/components/inbox/notices.js';

test('inbox links use only known object kinds with positive numeric IDs', () => {
  const item = { kind: 'shared', count: 3 };
  for (const [kind, route] of [['report','reports'], ['dashboard','dashboards'], ['folder','home']]) {
    const result = notice({ ...item, object: { kind, id: 7, name: 'Q3' } });
    assert.equal(result.href, '#/' + route + '/7');
    assert.match(result.caption, /3 times/);
  }
  for (const object of [null, { kind: 'folder', id: 0 }, { kind: 'report', id: '1/2' }, { kind: 'constructor', id: 1 }]) {
    assert.equal(notice({ ...item, object }).href, undefined);
  }
  assert.equal(notice({ kind: 'future', object: { kind: 'report', id: 2 } }).href, undefined);
});
