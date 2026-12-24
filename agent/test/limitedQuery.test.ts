import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';

// Node runs this file in its own process, loading the same modules as agent startup.
process.env.AI_ENABLED = 'true';
process.env.CUBEBI_AI_ROW_CAP = '2';
const { query, queryTool } = await import('../src/query.js');
const { createServer } = await import('../src/server.js');

test('configured cap applies across batches and extra tool arguments cannot raise it', async t => {
  const frames = [{schema:[{name:'city'}]},{data:[['first']]},{data:[['second'],['excluded']]}];
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response(frames.map(f=>JSON.stringify(f)).join('\n')));
  const run = (input:unknown) => query('http://cube:4000','synthetic',input,AbortSignal.timeout(2000));
  assert.match(queryTool.description,/at most 2 rows/);
  const sql='SELECT city FROM sales';
  assert.ok('error' in await run({sql, rowLimit:100}));
  assert.equal(mock.mock.callCount(),0);
  assert.deepEqual(await run({sql}), {rows:[{city:'first'},{city:'second'}],truncated:true});
});

test('an inconsistent platform row cap prevents the model request', async t => {
  let turns=0;
  const server=createServer('fake',async()=>'',async (_body,_signal,send)=>{
    turns++;
    send({t:'error',code:'test'});
  });
  server.listen(0,'127.0.0.1');
  t.after(()=>{server.closeAllConnections();server.close();});
  await once(server,'listening');
  const addr=server.address();
  assert.ok(addr && typeof addr==='object');
  const post = async (cap: string) => fetch('http://127.0.0.1:'+addr.port+'/turn',{
    method:'POST', headers:{authorization:'Bearer fake','content-type':'application/json','x-cubebi-ai-row-cap':cap},
    body: JSON.stringify({role:'viewer',groups:[],country:null,cubeToken:'synthetic',messages:[{role:'user',content:'question'}]}),
    signal: AbortSignal.timeout(3000),
  });
  assert.equal((await post('100')).status,503);
  assert.equal((await post('1')).status,503);
  assert.equal(turns,0);
  assert.equal((await post('2')).status,200);
  assert.equal(turns,1);
});
