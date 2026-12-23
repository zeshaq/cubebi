import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeMade } from '../ui/cleanup.mjs';

const visit = async (page, remove) => {
  const visible = page.items.filter((x) => !x.deleted);
  let removed = 0;
  if (remove && page.mayDelete) {
    for (const item of visible) {
      item.deleted = true;
      removed++;
    }
  }
  return { removed, left: visible.length - removed };
};

test('cleanup visits a second page even when the first sees no items', async () => {
  const item = {};
  assert.deepEqual(await removeMade([{ items: [], mayDelete: true }, { items: [item], mayDelete: true }], visit), { removed: 1, why: '' });
  assert.equal(item.deleted, true);
});

test('cleanup lets a second page delete an item the first could only view', async () => {
  const item = {};
  assert.deepEqual(await removeMade([{ items: [item] }, { items: [item], mayDelete: true }], visit), { removed: 1, why: '' });
});

test('cleanup is not clean if an item remains visible and nobody can delete it', async () => {
  const item = {};
  const result = await removeMade([{ items: [item] }, { items: [] }], visit);
  assert.equal(result.removed, 0);
  assert.match(result.why, /could not be removed/);
});
