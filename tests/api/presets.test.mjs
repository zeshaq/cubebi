// API fixtures belong to the isolated test stack. Removing their dashboard cascades to its presets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, useSession } from './lib.mjs';

useSession();

test('dashboard presets keep the encoded view, allow independent scopes and reject invalid writes', async (t) => {
  const { id } = await objects(t).dashboard();
  const path = `/api/dashboards/${id}/presets`;
  const input = { name: 'Range', view: 'range=last%207%20days', shared: false };
  const post = patch => api('POST', path, { ...input, ...patch });
  for (const patch of [{ name: '  ' }, { name: 'a'.repeat(101) }, { view: 'x'.repeat(8001) }, { view: 'a#b' }, { shared: 1 }]) {
    assert.equal((await post(patch)).status, 400);
  }
  const mine = await post({});
  assert.equal(mine.status, 201);
  assert.deepEqual(mine.body, { ...input, id: mine.body.id });
  assert.equal((await post({})).status, 409);
  const shared = await post({ shared: true });
  assert.equal(shared.status, 201);
  assert.equal((await post({ shared: true })).status, 409);
  assert.deepEqual((await api('GET', path)).body.sort((a, b) => a.id - b.id), [mine.body, shared.body]);
  const update = { name: 'Rename', view: '' };
  for (const { body } of [mine, shared]) {
    const at = `${path}/${body.id}`;
    assert.equal((await api('PUT', at, { ...update, shared: !body.shared })).status, 400);
    assert.deepEqual((await api('PUT', at, update)).body, { ...body, ...update });
    assert.equal((await api('DELETE', at)).status, 204);
    assert.equal((await api('DELETE', at)).status, 404);
  }
  assert.deepEqual((await api('GET', path)).body, []);
});
