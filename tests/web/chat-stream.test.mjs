import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStream } from '../../web/client/src/components/chatStream.js';

const enc = new TextEncoder();
const stream = (...chunks) => new ReadableStream({
  start(c) {
    for (const chunk of chunks) c.enqueue(typeof chunk === 'string' ? enc.encode(chunk) : chunk);
    c.close();
  },
});
const collect = async body => {
  const events = [];
  await readStream(body, event => events.push(event));
  return events;
};

test('delivers multiple events in order, including lines split across chunks', async () => {
  const body = stream(
    '{"t":"delta","text":"Hel',
    'lo"}\n{"t":"delta","text":" world"}\n{"t":"end"}\n',
  );
  assert.deepEqual(await collect(body), [
    { t: 'delta', text: 'Hello' },
    { t: 'delta', text: ' world' },
    { t: 'end' },
  ]);
});

test('decodes a multi-byte UTF-8 character split across chunks', async () => {
  const bytes = enc.encode('{"t":"delta","text":"café ☕"}\n{"t":"end"}\n');
  const split = bytes.findIndex(byte => byte >= 0x80) + 1; // inside 'é'
  assert.deepEqual(await collect(stream(bytes.slice(0, split), bytes.slice(split))), [
    { t: 'delta', text: 'café ☕' },
    { t: 'end' },
  ]);
});

test('accepts a final end line without a trailing newline', async () => {
  assert.deepEqual(await collect(stream('{"t":"end"}')), [{ t: 'end' }]);
});

test('rejects on malformed lines', async () => {
  for (const bad of ['not-json', '{"t":']) {
    await assert.rejects(collect(stream(`${bad}\n{"t":"end"}\n`)));
  }
});

test('rejects on early EOF without an end event', async () => {
  await assert.rejects(collect(stream('{"t":"delta","text":"x"}\n')));
  await assert.rejects(collect(stream()));
});
