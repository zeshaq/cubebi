import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../src/check.js';
import { requestModel, settings, type Usage } from '../src/model.js';
import { clientFor } from '../src/provider.js';
import { createTurn, validTurn, type Handler } from '../src/turn.js';
import { dataPolicy } from '../src/untrusted.js';

const env = {
  CUBEBI_AI_PROVIDER:'openai', OPENAI_API_KEY:'openai-fixture',
  ANTHROPIC_API_KEY:'anthropic-fixture', DEEPSEEK_API_KEY:'deepseek-fixture',
  OPENAI_BASE_URL:'https://example.invalid',
};
const endpoint = 'https://api.openai.com/v1/responses';
const model = 'gpt-5.4-mini-2026-03-17';
const usage = {
  input_tokens:23, input_tokens_details:{ cached_tokens:17 }, output_tokens:9,
  output_tokens_details:{ reasoning_tokens:4 }, total_tokens:32,
};
const attempt = { model, inputTokens:6, cacheReadTokens:17, outputTokens:9, cacheWriteTokens:0, hourWriteTokens:0 };
const message = {
  type:'message', role:'assistant', status:'completed',
  content:[{ type:'output_text', text:'Answer', annotations:[] }],
};
const call = {
  type:'function_call', status:'completed', id:'fc_private', call_id:'call_1',
  name:'list_views', arguments:'{}',
};
const completed = { object:'response', model, status:'completed', output:[message], usage };
const prompt: Parameters<typeof requestModel>[2] = {
  system:'Answer briefly.', guidance:'Use dates.',
  messages:[{ role:'user', content:'Question' }],
  tools:[{ name:'list_views', description:'List visible views', input_schema:{ type:'object', properties:{} } }],
};
const config = { state:'ready' as const, settings:{}, certified_queries:[], skills:[], rules:[] };
const turn: Parameters<Handler>[0] = {
  role:'viewer', groups:['private-group'], country:null, cubeToken:'private-token', messages:prompt.messages,
};
type Event = Parameters<Parameters<Handler>[2]>[0];

test('OpenAI selects only its own key and uses one fixed Responses request for every route', async () => {
  for (const key of [undefined, '', ' ', 'bad\nkey']) {
    assert.throws(() => clientFor({ ...env, OPENAI_API_KEY:key }), /invalid AI provider key/);
  }
  assert.throws(() => clientFor({ OPENAI_API_KEY:env.OPENAI_API_KEY }), /invalid AI provider key/);
  assert.throws(() => clientFor({ CUBEBI_AI_PROVIDER:'deepseek', OPENAI_API_KEY:env.OPENAI_API_KEY }), /invalid AI provider key/);
  for (const route of ['analysis', 'chat', 'check'] as const) {
    const sent: { url:string; init:RequestInit }[] = [];
    const client = clientFor(env, async (url, init) => {
      sent.push({ url:String(url), init:init ?? {} });
      return Response.json({ ...completed, output:[{ type:'reasoning', summary:['private'] }, message] });
    });
    const signal = AbortSignal.timeout(3000);
    const events: unknown[] = [];
    const content = await requestModel(client, route, prompt, signal,
      record => events.push(record.attempts, record.stopReason), event => events.push(event));
    assert.equal(client.provider, 'openai');
    assert.equal(settings(route, client.provider).model, model);
    assert.equal(sent.length, 1);
    const { url, init } = sent[0]!;
    assert.equal(url, endpoint);
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal && init.signal !== signal);
    assert.deepEqual(Object.fromEntries(new Headers(init.headers)), {
      authorization:'Bearer openai-fixture', 'content-type':'application/json',
    });
    assert.deepEqual(JSON.parse(String(init.body)), {
      model, store:false, service_tier:'default', reasoning:{ effort:route === 'check' ? 'none' : 'low' },
      max_output_tokens:route === 'check' ? 4096 : 16000,
      instructions:dataPolicy + ' Answer briefly.' + (route === 'chat' ? '\nUse dates.' : ''),
      input:[{ role:'user', content:'Question' }],
      ...(route === 'check' ? {} : { tools:[{
        type:'function', name:'list_views', description:'List visible views',
        parameters:{ type:'object', properties:{} }, strict:false,
      }] }),
    });
    assert.deepEqual(events, [[attempt], 'end_turn', ...(route === 'check' ? [] : [{ type:'text', text:'Answer' }])]);
    assert.deepEqual(content, [{ type:'text', text:'Answer', citations:null }]);
  }
});

test('check sends visible catalogue results without definitions and refuses a returned call', async t => {
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), turn.cubeToken);
    return Response.json({ cubes:[] });
  });
  const bodies: string[] = [];
  const records: Usage[] = [];
  const client = clientFor(env, async (_, init) => {
    bodies.push(String(init?.body));
    return Response.json(bodies.length === 1 ? completed : { ...completed, output:[call] });
  });
  const run = () => check(client, turn.cubeToken, AbortSignal.timeout(3000), record => records.push(record));
  assert.equal(await run(), 'Answer');
  await assert.rejects(run(), /Invalid model tool request/);
  assert.deepEqual(records.map(record => record.attempts), [[attempt], [attempt]]);
  for (const body of bodies) {
    assert.doesNotMatch(body, /private-token|"tools"|"parameters"/);
    assert.deepEqual(JSON.parse(body).input.slice(1), [
      { type:'function_call', call_id:'toolu_catalogue', name:'list_views', arguments:'{}' },
      { type:'function_call_output', call_id:'toolu_catalogue', output:'{"views":[]}' },
    ]);
  }
});

test('viewer calls run locally and replay by call_id without private provider fields', async t => {
  const bodies: string[] = [];
  let localCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url:unknown, init:RequestInit) => {
    localCalls++;
    assert.equal(String(url), 'http://cube:4000/cubejs-api/v1/meta');
    assert.equal(new Headers(init.headers).get('authorization'), turn.cubeToken);
    return Response.json({ cubes:[] });
  });
  const handler = createTurn(clientFor(env, async (_, init) => {
    bodies.push(String(init?.body));
    return Response.json(bodies.length === 1 ? { ...completed, output:[call] } : completed);
  }), config);
  const events: Event[] = [];
  const signal = AbortSignal.timeout(3000);
  await handler(turn, signal, event => events.push(event));
  const first = events.at(-1);
  assert.ok(first?.t === 'turn');
  assert.deepEqual(first.results, [{ type:'tool_result', tool_use_id:'call_1', content:'{"views":[]}' }]);
  const next = { ...turn, messages:[
    ...turn.messages,
    { role:'assistant', content:[
      { type:'thinking', thinking:'private-thought', signature:'private-signature' },
      { type:'redacted_thinking', data:'private-redacted' }, { type:'fallback', model:'private-model' },
      { type:'text', text:'Looking up views' }, ...first.content,
    ] },
    { role:'user', content:first.results },
  ] };
  assert.ok(validTurn(next));
  await handler(next, signal, event => events.push(event));
  assert.equal(localCalls, 1);
  assert.deepEqual(events.map(event => event.t), ['usage','tool','turn','usage','delta','turn']);
  assert.deepEqual(JSON.parse(bodies[0]!).tools.map((tool:{name:string}) => tool.name), ['list_views']);
  assert.deepEqual(JSON.parse(bodies[1]!).input, [
    { role:'user', content:'Question' }, { role:'assistant', content:'Looking up views' },
    { type:'function_call', call_id:'call_1', name:'list_views', arguments:'{}' },
    { type:'function_call_output', call_id:'call_1', output:'{"views":[]}' },
  ]);
  assert.doesNotMatch(JSON.stringify([bodies, events]), /private-|fc_private|fixture/);
});

test('a final turn omits definitions and rejects calls even when accompanied by text', async t => {
  const local = t.mock.method(globalThis, 'fetch', async () => Response.json({ cubes:[] }));
  const messages = [...turn.messages];
  for (const id of ['a','b','c']) {
    messages.push({ role:'assistant', content:[{ type:'tool_use', id, name:'list_views', input:{} }] },
      { role:'user', content:[{ type:'tool_result', tool_use_id:id, content:'{}' }] });
  }
  let body = '';
  const handler = createTurn(clientFor(env, async (_, init) => {
    body = String(init?.body);
    return Response.json({ ...completed, output:[message, call] });
  }), config);
  const events: Event[] = [];
  await handler({ ...turn, messages }, AbortSignal.timeout(3000), event => events.push(event));
  assert.match(JSON.parse(body).instructions, /Final turn/);
  assert.equal(Object.hasOwn(JSON.parse(body), 'tools'), false);
  assert.equal(local.mock.callCount(), 0);
  assert.deepEqual(events.map(event => event.t), ['usage','error']);
  assert.deepEqual(events.at(-1), { t:'error', code:'invalid_tool' });
});

test('a malformed or unauthorized batch cannot emit earlier text or execute any call', async t => {
  const local = t.mock.method(globalThis, 'fetch', async () => Response.json({ cubes:[] }));
  for (const calls of [
    [call, { ...call, name:'query', call_id:'other' }], [call, call], [{ ...call, call_id:'' }],
    ...['{private-input', '[]', 'null', '{}{}', {}].map(value => [{ ...call, arguments:value }]),
    Array.from({ length:5 }, (_, i) => ({ ...call, call_id:'call_' + i })),
  ]) {
    const handler = createTurn(clientFor(env, async () => Response.json({ ...completed, output:[message, ...calls] })), config);
    const events: Event[] = [];
    await handler(turn, AbortSignal.timeout(3000), event => events.push(event));
    assert.deepEqual(events.map(event => event.t), ['usage','error']);
    assert.deepEqual(events.at(-1), { t:'error', code:calls.length > 4 ? 'max_tools' : 'invalid_tool' });
  }
  assert.equal(local.mock.callCount(), 0);
});

test('chat rejects private tool syntax across output blocks', async () => {
  const content = ['<｜｜DS', 'ML｜｜private-input'].map(text => ({ type:'output_text', text }));
  const handler = createTurn(clientFor(env, async () => Response.json({
    ...completed, output:[{ ...message, content }],
  })), config);
  const events: Event[] = [];
  await handler(turn, AbortSignal.timeout(3000), event => events.push(event));
  assert.deepEqual(events.map(event => event.t), ['usage','discard','error']);
  assert.deepEqual(events.at(-1), { t:'error', code:'invalid_tool' });
});

test('incomplete, refused and unsupported output is billed once without leaking partial text', async () => {
  const cases: [object, string][] = [
    [{ status:'incomplete', incomplete_details:{ reason:'max_output_tokens' } }, 'max_tokens'],
    [{ status:'incomplete', incomplete_details:{ reason:'content_filter' } }, 'refusal'],
    [{ status:'failed', error:{ message:'private-error' } }, 'unknown'],
    [{ status:'in_progress' }, 'unknown'],
    [{ status:undefined }, 'unknown'],
    [{ stop_reason:'private-stop' }, 'unknown'],
    [{ incomplete_details:{ reason:'private-reason' } }, 'unknown'],
    [{ output:[message, { ...message, content:[{ type:'refusal', refusal:'private-refusal' }] }] }, 'refusal'],
    [{ output:[message, { type:'web_search_call' }] }, 'unknown'],
    [{ output:[{ ...message, role:'user' }] }, 'unknown'],
    [{ output:[{ ...message, status:'incomplete' }] }, 'unknown'],
    [{ output:[{ ...message, content:[{ type:'output_text', text:123 }] }] }, 'unknown'],
    [{ output:[{ ...message, content:[{ type:'other', text:'private-text' }] }] }, 'unknown'],
    [{ output:[{ type:'reasoning', summary:[] }] }, 'unknown'],
    [{ output:[] }, 'unknown'],
  ];
  for (const [fields, stop] of cases) {
    const client = clientFor(env, async () => Response.json({ ...completed, ...fields }));
    const records: Usage[] = [];
    const events: unknown[] = [];
    await assert.rejects(requestModel(client, 'chat', prompt, AbortSignal.timeout(3000),
      record => records.push(record), event => events.push(event)), (error:Error) => {
      assert.doesNotMatch(error.message, /private-|Answer|fixture/);
      return true;
    });
    assert.deepEqual(records.map(record => [record.stopReason, record.attempts]), [[stop, [attempt]]]);
    assert.deepEqual(events, []);
  }
});

test('unexpected identity and invalid accounting produce neither usage nor text', async () => {
  for (const fields of [
    { model:'gpt-5.4-mini' }, { model:undefined }, { object:'chat.completion' }, { service_tier:'priority' },
    { usage:undefined }, { usage:{ ...usage, input_tokens:-1 } }, { usage:{ ...usage, output_tokens:1.5 } },
    { usage:{ ...usage, total_tokens:33 } }, { usage:{ ...usage, input_tokens_details:{ cached_tokens:24 } } },
    { usage:{ ...usage, input_tokens_details:{ cached_tokens:'17' } } },
    { usage:{ ...usage, output_tokens_details:{ reasoning_tokens:10 } } },
  ]) {
    const client = clientFor(env, async () => Response.json({ ...completed, ...fields }));
    const events: unknown[] = [];
    await assert.rejects(requestModel(client, 'analysis', prompt, AbortSignal.timeout(3000),
      record => events.push(record), event => events.push(event)));
    assert.deepEqual(events, []);
  }
});

test('redirects, HTTP failures, bad JSON and transport errors stay private and never retry', async () => {
  for (const status of [307, 401, 429, 503, 200, 0]) {
    const requests: unknown[] = [];
    const client = clientFor(env, async (url, init) => {
      requests.push([String(url), init?.redirect]);
      if (!status) throw new Error('private-error ' + env.OPENAI_API_KEY);
      return new Response('private-body', { status, headers:{ location:'https://example.invalid/' } });
    });
    const events: unknown[] = [];
    await assert.rejects(requestModel(client, 'chat', prompt, AbortSignal.timeout(3000),
      record => events.push(record), event => events.push(event)), { message:'Model request failed' });
    assert.deepEqual(requests, [[endpoint, 'error']]);
    assert.deepEqual(events, []);
  }
});

test('caller abort applies before dispatch and to the in-flight fetch', async () => {
  const controller = new AbortController();
  let calls = 0;
  let cancelled = false;
  const client = clientFor(env, async (_, init) => {
    calls++;
    controller.abort(new Error('private-reason'));
    cancelled = init?.signal?.aborted === true;
    return Response.json(completed);
  });
  const run = () => requestModel(client, 'chat', prompt, controller.signal, () => assert.fail('unexpected usage'));
  await assert.rejects(run(), { message:'Model request aborted' });
  await assert.rejects(run(), { message:'Model request aborted' });
  assert.ok(cancelled);
  assert.equal(calls, 1);
});

test('the provider deadline cancels a request independently of the caller', async t => {
  const caller = new AbortController();
  const timer = new AbortController();
  let timeout = 0;
  t.mock.method(AbortSignal, 'timeout', (ms:number) => {
    timeout = ms;
    return timer.signal;
  });
  let cancelled = false;
  const client = clientFor(env, async (_, init) => {
    timer.abort();
    cancelled = init?.signal?.aborted === true;
    throw new Error('private-transport-error');
  });
  await assert.rejects(requestModel(client, 'chat', prompt, caller.signal, () => assert.fail('unexpected usage')),
    { message:'Model request aborted' });
  assert.equal(timeout, 40_000);
  assert.ok(cancelled);
  assert.equal(caller.signal.aborted, false);
});
