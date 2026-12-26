import { requestModel, type Usage } from '../src/model.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientFor } from '../src/provider.js';

const sse = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

type Scenario = { input: number; output: number; write: number; read: number; text: string };

const body = (s: Scenario) => [
  sse('message_start', { type: 'message_start', message: {
    id: 'msg_synthetic', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: s.input, output_tokens: 1, cache_creation_input_tokens: s.write, cache_read_input_tokens: s.read },
  } }),
  sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: s.text } }),
  sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
  sse('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: s.output } }),
  sse('message_stop', { type: 'message_stop' }),
].join('');

test('repeated chat calls record each cache read and write count', async () => {
  const scenarios: Scenario[] = [
    { input: 20, output: 5, write: 18, read: 0, text: 'First.' },
    { input: 3, output: 4, write: 0, read: 17, text: 'Second.' },
    { input: 4, output: 3, write: 2, read: 15, text: 'Third.' },
  ];
  let calls = 0;
  let next = 0;
  const client = clientFor({ ANTHROPIC_API_KEY: 'fixture' }, async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://api.anthropic.com/v1/messages');
    assert.equal(init?.redirect, 'error');
    const request = JSON.parse(String(init?.body));
    assert.deepEqual(request.system[0].cache_control,{type:'ephemeral'});
    assert.ok(request.system[0].text.endsWith('Be brief.'));
    assert.ok(!request.system[0].text.includes('private'));
    assert.equal(request.system[1].text,'private-' + next);
    assert.equal(JSON.stringify(request).match(/cache_control/g)?.length,1);
    const scenario = scenarios[next++];
    assert.ok(scenario);
    return new Response(body(scenario), { headers: { 'content-type': 'text/event-stream' } });
  });
  const records: Usage[] = [];
  for (const scenario of scenarios) {
    const content = await requestModel(client, 'chat', {
      messages: [{ role: 'user', content: 'Say it again.' }], system: 'Be brief.', guidance:'private-' + next, tools: [],
    }, AbortSignal.timeout(5000), usage => records.push(usage));
    assert.deepEqual(content, [{ type: 'text', text: scenario.text }]);
  }
  assert.equal(calls, scenarios.length);
  assert.equal(records.length, scenarios.length);
  assert.deepEqual(records.map(r => r.attempts[0]), scenarios.map(s => ({
    model: 'claude-opus-5-5', inputTokens: s.input, outputTokens: s.output,
    cacheReadTokens: s.read, cacheWriteTokens: s.write, hourWriteTokens: 0,
  })));
});
