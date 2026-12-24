import test from 'node:test';
import assert from 'node:assert/strict';
import { stageChatDraft, takeChatDraft } from '../../web/client/src/components/chatExplore.js';
test('stage returns hash without SQL or query data', () => {
  const session = {}; const draft = { text: 'sales by region' };
  const hash = stageChatDraft(session, draft);
  assert.equal(typeof hash, 'string'); assert.ok(hash.length > 0);
  assert.notEqual(hash, draft); assert.ok(!/select|sql|query/i.test(hash));
  assert.ok(!hash.includes(draft.text));
});
test('take returns same draft only for same session and hash, then clears', () => {
  const session = {}; const draft = { text: 'draft' };
  const hash = stageChatDraft(session, draft);
  assert.strictEqual(takeChatDraft(session, hash), draft);
  assert.equal(takeChatDraft(session, hash), null);
});
test('take with wrong session clears the draft', () => {
  const session = {}; const draft = { text: 'draft' };
  const hash = stageChatDraft(session, draft);
  assert.equal(takeChatDraft({}, hash), null);
  assert.equal(takeChatDraft(session, hash), null);
});
test('take with wrong hash clears the draft', () => {
  const session = {}; const draft = { text: 'draft' };
  const hash = stageChatDraft(session, draft);
  assert.equal(takeChatDraft(session, 'wrong'), null);
  assert.equal(takeChatDraft(session, hash), null);
});
