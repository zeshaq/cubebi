import { requestModel, settings, stopDisposition, type Usage } from '../src/model.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientFor } from '../src/provider.js';

const sse = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

test('messages.stream assembles text, end_turn and final usage from synthetic SSE', async () => {
  let calls = 0;
  const body = [
    sse('message_start', { type: 'message_start', message: {
      id: 'msg_synthetic', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
      content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: 11, output_tokens: 1 },
    } }),
    sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello, ' } }),
    sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'world.' } }),
    sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
    sse('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }),
    sse('message_stop', { type: 'message_stop' }),
  ].join('');
  const client = clientFor({ ANTHROPIC_API_KEY: 'fixture' }, async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://api.anthropic.com/v1/messages');
    assert.equal(init?.redirect, 'error');
    const request = JSON.parse(String(init?.body));
    assert.equal(request.stream, true);
    assert.equal(request.model, 'claude-opus-5-5');
    assert.equal(request.max_tokens, 16000);
    assert.deepEqual(request.messages, [{ role: 'user', content: 'Say hello.' }]);
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  });
  const deltas: unknown[] = [];
  const records: Usage[] = [];
  const content = await requestModel(client, 'chat', {
    messages: [{ role: 'user', content: 'Say hello.' }], system: 'Be brief.', tools: [],
  }, AbortSignal.timeout(5000), usage => records.push(usage), delta => deltas.push(delta));
  assert.equal(calls, 1);
  assert.deepEqual(content, [{ type: 'text', text: 'Hello, world.' }]);
  assert.deepEqual(deltas, [{type:'text',text:'Hello, '},{type:'text',text:'world.'}]);
  assert.equal(records[0]?.attempts[0]?.inputTokens, 11);
  assert.equal(records[0]?.attempts[0]?.outputTokens, 9);
});

test('central model policy covers route effort, fallback and terminal states', () => {
  for (const route of ['chat','analysis','check'] as const) {
    const config = settings(route);
    assert.equal(config.thinking?.type, 'adaptive');
    assert.equal(config.output_config?.effort, route === 'analysis' ? 'high' : 'medium');
    assert.equal(config.fallbacks, 'default');
  }
  assert.equal(stopDisposition('end_turn'), 'complete');
  assert.equal(stopDisposition('tool_use'), 'tools');
  for (const reason of ['refusal','pause_turn','server_timeout','max_tokens','stop_sequence','compaction',
    'model_context_window_exceeded','schema_enforcement_failed',null] as const) {
    assert.ok(!['complete','tools'].includes(stopDisposition(reason)));
  }
});

test('a fallback discards abandoned text and counts both attempts once', async () => {
  const usage = {input_tokens: 25, output_tokens: 8, cache_creation_input_tokens: 7, cache_read_input_tokens: 3};
  const client = clientFor({ ANTHROPIC_API_KEY: 'fixture' }, async (_url, init) => {
    assert.match(new Headers(init?.headers).get('anthropic-beta') ?? '', /server-side-fallback-2026-07-01/);
    return Response.json({stop_reason:'end_turn',content:[
      {type:'text',text:'discard'}, {type:'fallback'}, {type:'text',text:'final'},
    ], usage: {...usage, iterations:[
      {type:'message',model:null,...usage},
      {type:'fallback_message',model:'claude-sonnet-5-6',...usage},
    ]}});
  });
  const records: Usage[]=[];
  const content=await requestModel(client,'check',{system:'Be brief.',tools:[],messages:[{role:'user',content:'Hello'}]},
    AbortSignal.timeout(3000),u=>records.push(u));
  assert.deepEqual(content,[{type:'text',text:'final'}]);
  assert.deepEqual(records[0]?.attempts.map(a=>a.model),['claude-opus-5-5','claude-sonnet-5-6']);
});
