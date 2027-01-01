import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionRedirects } from '../../web/client/src/sessionRedirects.js';

function setup() {
  let redirects = 0;
  return { session: sessionRedirects(() => redirects++), calls: () => redirects };
}

test('only the current session may start sign-in after an expired request', () => {
  const { session, calls } = setup();
  const original = session.marker();
  session.expired(original);
  assert.equal(calls(), 1);
  session.start();
  session.expired(original);
  assert.equal(calls(), 1);
  const next = session.marker();
  session.expired(next);
  assert.equal(calls(), 2);
  session.clear();
  session.expired(next);
  session.expired(session.marker());
  assert.equal(calls(), 2);
});

test('sign-out keeps expired background reads from redirecting before or after its response', async () => {
  const { session, calls } = setup();
  const start = session.marker();
  const result = await session.duringSignOut(async () => {
    session.expired(start);
    assert.equal(calls(), 0);
    session.clear();
    return true;
  });
  assert.equal(result, true);
  session.expired(start);
  assert.equal(calls(), 0);
});

test('a failed sign-out preserves errors and a current session expiry redirects once', async () => {
  const { session, calls } = setup();
  const failure = new Error('unavailable');
  await assert.rejects(session.duringSignOut(() => { throw failure; }), e => e === failure);
  assert.equal(calls(), 0);
  await assert.rejects(session.duringSignOut(async () => {
    session.expired(session.marker());
    session.expired(session.marker());
    assert.equal(calls(), 0);
    throw failure;
  }), e => e === failure);
  assert.equal(calls(), 1);
});

test('a new session during a sign-out retry invalidates the earlier expiry', async () => {
  const { session, calls } = setup();
  const old = session.marker();
  await assert.rejects(session.duringSignOut(async () => {
    session.expired(old);
    session.start();
    throw new DOMException('cancelled', 'AbortError');
  }), { name: 'AbortError' });
  assert.equal(calls(), 0);
  session.expired(old);
  assert.equal(calls(), 0);
  session.expired(session.marker());
  assert.equal(calls(), 1);
});

test('one failed action cannot redirect while another sign-out is pending', async () => {
  const { session, calls } = setup();
  const pending = Promise.withResolvers();
  const first = session.duringSignOut(async () => {
    await pending.promise;
    session.clear();
  });
  await assert.rejects(session.duringSignOut(async () => {
    session.expired(session.marker());
    throw new Error('unavailable');
  }), /unavailable/);
  assert.equal(calls(), 0);
  pending.resolve();
  await first;
  assert.equal(calls(), 0);
});
