import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../src/check.js';
import { requestModel, type Usage } from '../src/model.js';
import { clientFor } from '../src/provider.js';

const keys = { ANTHROPIC_API_KEY: 'anthropic-fixture', DEEPSEEK_API_KEY: 'deepseek-fixture' };
const deepseek = { ...keys, CUBEBI_AI_PROVIDER: 'deepseek' };
const endpoint = 'https://api.deepseek.com/anthropic/v1/messages';
const prompt = { system: 'Respond briefly.', tools: [], messages: [{ role: 'user' as const, content: 'Hi' }] };

test('only the configured provider key is eligible and unknown names fail closed', () => {
  assert.equal(clientFor(keys).provider, 'anthropic');
  assert.equal(clientFor({ ...keys, CUBEBI_AI_PROVIDER: 'anthropic' }).provider, 'anthropic');
  assert.equal(clientFor(deepseek).provider, 'deepseek');
  for (const name of ['', 'DeepSeek', 'other', 'deepseek ', 'api.deepseek.com']) {
    assert.throws(() => clientFor({ ...keys, CUBEBI_AI_PROVIDER: name }), /Invalid CUBEBI_AI_PROVIDER/);
  }
  for (const key of [undefined, '', '  ', 'invalid\nkey']) {
    assert.throws(() => clientFor({ ...deepseek, DEEPSEEK_API_KEY: key }), /invalid AI provider key/);
    assert.throws(() => clientFor({ ...keys, ANTHROPIC_API_KEY: key }), /invalid AI provider key/);
  }
});

test('SDK environment settings cannot substitute a destination, key or custom headers', async t => {
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = {
    ...keys,
    ANTHROPIC_BASE_URL: 'https://example.invalid',
    ANTHROPIC_AUTH_TOKEN: 'unselected-token',
    ANTHROPIC_PROFILE: 'unselected-profile',
  };
  for (const provider of ['deepseek', 'anthropic']) {
    const client = clientFor({ ...keys, CUBEBI_AI_PROVIDER: provider }, async (url, init) => {
      assert.equal(String(url), provider === 'deepseek' ? endpoint : 'https://api.anthropic.com/v1/messages');
      assert.equal(init?.redirect, 'error');
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('authorization'), 'Bearer ' + provider + '-fixture');
      assert.equal(headers.has('x-api-key'), false);
      assert.equal(headers.has('anthropic-beta'), provider === 'anthropic');
      return Response.json({ stop_reason:'end_turn', content:[], usage:{ input_tokens:2, output_tokens:1 } });
    });
    await requestModel(client, 'check', prompt, AbortSignal.timeout(3000), () => {});
  }
  process.env.ANTHROPIC_CUSTOM_HEADERS = 'Authorization: Bearer override\nx-api-key: wrong';
  assert.throws(() => clientFor(deepseek), /Custom provider headers/);
  assert.throws(() => clientFor(keys), /Custom provider headers/);
});

test('DeepSeek check sends the visible catalogue once with tools disabled and bills refusals', async t => {
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(String(url), 'http://cube:4000/cubejs-api/v1/meta');
    assert.equal(new Headers(init.headers).get('authorization'), 'cube-fixture');
    const visible = { isVisible:true, public:true };
    return Response.json({ cubes:[{ ...visible, type:'view', name:'sales', measures:[
      { ...visible, name:'sales.total', sql:'private-expression' }, { ...visible, name:'sales.hidden', public:false },
    ] }] });
  });
  let calls = 0;
  const records: Usage[] = [];
  const client = clientFor(deepseek, async (url, init) => {
    assert.equal(String(url), endpoint);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.max_tokens, 4096);
    assert.deepEqual(body.thinking, { type:'disabled' });
    assert.deepEqual(body.tool_choice, { type:'none' });
    assert.deepEqual(Object.keys(body.tools[0]).sort(), ['description', 'input_schema', 'name']);
    assert.equal(body.tools[0].name, 'list_views');
    assert.match(String(init?.body), /sales.total/);
    assert.doesNotMatch(String(init?.body), /sales.hidden|private-expression|cube-fixture|fixture|fallbacks|output_config/);
    return Response.json({
      stop_reason: ++calls === 1 ? 'end_turn' : 'refusal',
      content: [{ type:'text', text:'What were total sales?' }],
      usage: { input_tokens:7, output_tokens:4, cache_read_input_tokens:3 },
    });
  });
  const run = () => check(client, 'cube-fixture', AbortSignal.timeout(3000), usage => records.push(usage));
  assert.equal(await run(), 'What were total sales?');
  await assert.rejects(run(), /Incomplete model response: refused/);
  assert.equal(calls, 2);
  assert.deepEqual(records.map(record => record.stopReason), ['end_turn', 'refusal']);
  for (const record of records) assert.deepEqual(record.attempts, [{
    model:'deepseek-flash', inputTokens:7, outputTokens:4, cacheReadTokens:3, cacheWriteTokens:0, hourWriteTokens:0,
  }]);
});

test('DeepSeek analysis streams text and records the final cumulative usage once', async () => {
  const client = clientFor(deepseek, async (url, init) => {
    assert.equal(String(url), endpoint);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.stream, true);
    assert.equal(body.max_tokens, 16000);
    assert.deepEqual(body.thinking, { type:'disabled' });
    assert.doesNotMatch(String(init?.body), /output_config|fallbacks|cache_control|tool_choice/);
    const events = [
      { type:'message_start', message:{ role:'assistant', model:'deepseek-flash', content:[],
        usage:{ input_tokens:0, cache_read_input_tokens:0, output_tokens:0 } } },
      { type:'content_block_start', index:0, content_block:{ type:'text', text:'' } },
      { type:'content_block_delta', index:0, delta:{ type:'text_delta', text:'Analysis' } },
      { type:'content_block_stop', index:0 },
      { type:'message_delta', delta:{ stop_reason:'end_turn' },
        usage:{ input_tokens:17, cache_read_input_tokens:256, output_tokens:5 } },
      { type:'message_stop' },
    ];
    return new Response(events.map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''),
      { headers:{ 'content-type':'text/event-stream' } });
  });
  const records: Usage[] = [];
  const events: unknown[] = [];
  const content = await requestModel(client, 'analysis', prompt, AbortSignal.timeout(3000),
    usage => records.push(usage), event => events.push(event));
  assert.deepEqual(events, [{ type:'text', text:'Analysis' }]);
  assert.deepEqual(content, events);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]?.attempts, [{
    model:'deepseek-flash', inputTokens:17, outputTokens:5, cacheReadTokens:256, cacheWriteTokens:0, hourWriteTokens:0,
  }]);
});

test('DeepSeek redirects, authentication errors and outages never retry or fall back', async () => {
  for (const status of [307, 401, 503]) {
    const calls: unknown[] = [];
    const client = clientFor(deepseek, async (url, init) => {
      calls.push([String(url), init?.redirect]);
      return new Response(null, { status, headers:{ location:'https://api.anthropic.com/v1/messages' } });
    });
    await assert.rejects(requestModel(client, 'check', prompt, AbortSignal.timeout(3000), () => {}));
    assert.deepEqual(calls, [[endpoint, 'error']]);
  }
});
