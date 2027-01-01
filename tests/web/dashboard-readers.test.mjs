import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readerForm, readerProblem, readerState,
} from '../../web/client/src/components/dashboardReaders.js';

const ada = { sub: 'a', username: 'ada' };
const ben = { sub: 'b', username: 'ben' };
const empty = { readersEnabled: true, delivery: null };
const saved = { readersEnabled: true, delivery: { readerId: 7, readers: [ada, ben] } };
const full = Array.from({ length: 19 }, (_, i) => ({ sub: String(i), username: 'reader' + i }));

function blocked(state) {
  assert.equal(state.put, null);
  assert.equal(state.now, null);
}

test('no additional recipients needs no approval, including when naming people is disabled', () => {
  for (const data of [empty, {}, { readersEnabled: false, delivery: { readerId: null, readers: [] } }]) {
    const state = readerState(data, readerForm(data));
    assert.deepEqual(state.put, {});
    assert.deepEqual(state.now, {});
    assert.equal(state.changed, false);
  }
});

test('new list is sent only on save, with just the confirmed identities', () => {
  const draft = { ...readerForm(empty), readers: [{ ...ada, extra: true }, ben] };
  const state = readerState(empty, draft);
  assert.deepEqual(state.put, { readers: [ada, ben] });
  assert.equal(state.changed, true);
  assert.equal(state.now, null);
  blocked(readerState({ readersEnabled: false }, draft));
  assert.deepEqual(readerState(empty, { ...draft, readers: [] }).now, {});
});

test('a saved list uses its approval for manual runs and edits require saving first', () => {
  const draft = readerForm(saved);
  const refreshed = { ...saved, delivery: { readerId: 7, readers: [{ ...ada }, { ...ben }] } };
  const state = readerState(refreshed, draft);
  assert.equal(state.changed, false);
  assert.deepEqual(state.put, { readerId: 7, readers: [ada, ben] });
  assert.deepEqual(state.now, { readerId: 7 });
  for (const readers of [[ben], [], [ada, { ...ben, sub: 'other' }]]) {
    const edit = readerState(refreshed, { ...draft, readers });
    assert.equal(edit.changed, true);
    assert.deepEqual(edit.put, { readerId: 7, readers });
    assert.equal(edit.now, null);
  }
});

test('refresh cannot transfer a new, replaced or removed approval, even to a clear action', () => {
  const replaced = { ...saved, delivery: { ...saved.delivery, readerId: 8 } };
  for (const [before, after] of [[empty, saved], [saved, replaced], [saved, empty]]) {
    const draft = readerForm(before);
    for (const readers of [draft.readers, [ada], []]) {
      const state = readerState(after, { ...draft, readers });
      assert.equal(state.stale, true);
      blocked(state);
    }
  }
});

test('a hidden or disabled list blocks delivery until explicitly cleared', () => {
  const original = readerForm(saved);
  for (const data of [
    { ...saved, readersEnabled: false },
    { ...saved, readersEnabled: 'true' },
    { delivery: { readerId: 7 } },
    ...[undefined, null, []].map(readers => ({ readersEnabled: true, delivery: { readerId: 7, readers } })),
  ]) {
    const initial = readerForm(data);
    blocked(readerState(data, initial));
    blocked(readerState(data, original));
    assert.equal(readerState(data, original).readers, null);
    blocked(readerState(data, { ...original, readers: [ada] }));
    const clear = readerState(data, { ...initial, readers: [] });
    assert.deepEqual(clear.put, { readerId: 7, readers: [] });
    assert.equal(clear.changed, true);
    assert.equal(clear.now, null);
  }
});

test('unknown accounts stay visible for removal but cannot be confirmed', () => {
  const readers = [ada, { sub: 'unknown', username: null }];
  const data = { readersEnabled: true, delivery: { readerId: 7, readers } };
  const draft = readerForm(data);
  assert.deepEqual(draft.readers, readers);
  blocked(readerState(data, draft));
  const previous = { readerId: 7, readers: [ada, { sub: 'unknown', username: 'old-name' }] };
  const refreshed = readerState(data, previous);
  blocked(refreshed);
  assert.deepEqual(refreshed.readers, readers);
  const edit = readerState(data, { ...draft, readers: [ada] });
  assert.deepEqual(edit.put, { readerId: 7, readers: [ada] });
  assert.equal(edit.now, null);
});

test('reject malformed approvals and a saved list without an approval', () => {
  for (const readerId of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '7', true, null, undefined]) {
    const data = { readersEnabled: true, delivery: { readerId, readers: [ada] } };
    const draft = readerForm(data);
    blocked(readerState(data, draft));
    blocked(readerState(data, { ...draft, readers: [] }));
  }
});

test('only complete, unique lists of at most 19 additional people can be saved', () => {
  const draft = readerForm(empty);
  assert.deepEqual(readerState(empty, { ...draft, readers: full }).put, { readers: full });
  for (const readers of [
    null, undefined, {}, [null], [{}], [{ ...ada, sub: 1 }], [{ ...ada, sub: '' }],
    [{ ...ada, username: ' ' }], [ada, { ...ben, sub: ada.sub }], [ada, { ...ben, username: ada.username }],
    [...full, ada],
  ]) blocked(readerState(empty, { ...draft, readers }));
});

test('lookup requires an exact match, a known owner and room for a new person', () => {
  assert.equal(readerProblem([ada], ben, 'ben', 'owner'), '');
  assert.ok(readerProblem([], null, 'ben', 'owner'));
  assert.ok(readerProblem([], ben, 'b', 'owner'));
  assert.ok(readerProblem([], ben, 'ben', undefined));
  assert.ok(readerProblem([], ben, 'ben', ben.sub));
  assert.ok(readerProblem([ben], { ...ben, username: 'renamed' }, 'renamed', 'owner'));
  assert.ok(readerProblem([ben], { ...ben, sub: 'other' }, 'ben', 'owner'));
  assert.ok(readerProblem(full, ben, 'ben', 'owner'));
});
