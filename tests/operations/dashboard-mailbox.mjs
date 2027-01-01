// Invoked only in the disposable loopback namespace by test-dashboard-files.sh.
// Use the shipped SQL, signed Cube requests, real queue, renderer and SMTP.
// Only identity lookup is synthetic. No real credentials or application data.
import { once } from 'node:events';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { networkInterfaces } from 'node:os';
import express from 'express';
import pg from 'pg';
import { defaultProviderSettings } from './dist/config.js';
import { MIGRATIONS_DIR, readMigrations, migrate } from './dist/migrate.js';
import { cubeTokenFor } from './dist/cubeProxy.js';
import { registerDeliveries } from './dist/routes/deliveries.js';
import { deliveryHandler } from './dist/jobs/delivery.js';
import { makeQueue, recover, tick, dispatch } from './dist/jobs/runner.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';

assert.deepEqual(Object.keys(networkInterfaces()),['lo']);
const origin='http://127.0.0.1:18450';
const keycloakUrl='http://keycloak:8080/auth';
const config={provider:defaultProviderSettings({publicUrl:origin,keycloakPublicUrl:origin+'/auth',keycloakUrl})};
const connectionString='postgres://bi_app:'+process.env.BI_APP_PASSWORD+'@127.0.0.1/bi_app';
const pool=new pg.Pool({connectionString});
const boss=makeQueue(connectionString);
const warehouse=new pg.Pool({host:'127.0.0.1',user:'cube_reader',database:'warehouse',password:process.env.CUBEJS_DB_PASS,max:1});
const original=globalThis.fetch;
const owner='10203040-1234-4321-8765-123456789abc';
const email='recipient@example.test';
const country='Qatar';
const mailbox='http://127.0.0.1:8025/api/v1/';
Object.assign(process.env,{
  CUBEBI_PUBLIC_URL:origin,KEYCLOAK_URL:keycloakUrl,KEYCLOAK_DIRECTORY_CLIENT_SECRET:'local-stand-in',
  CUBEBI_DELIVERIES:'true',CUBEBI_DELIVERY_FILES:'true',CUBEBI_MAIL_ENABLED:'true',CUBEBI_RENDERER:'1',
  CUBEBI_SMTP_HOST:'mailpit',CUBEBI_SMTP_PORT:'1025',CUBEBI_SMTP_FROM:'no-reply@example.test',
});
const app=express();
app.use(express.json());
app.use((_req,res,next)=>{
  res.locals.session={username:'sample',userSub:owner,email,viewAs:null,claims:{roles:['developer'],groups:[],country}};
  next();
});
app.use(requirePermission(ROUTE_TABLE,()=>{}));
registerDeliveries(app,pool,config,()=>{});
app.use(finalErrorHandler);

async function ready(url) {
  for (let i=0; i<80;i++) {
    const response=await original(url,{redirect:'error',signal:AbortSignal.timeout(2000)}).catch(()=>null);
    await response?.body?.cancel();
    if (response?.ok) return;
    await delay(500);
  }
  throw Error('Local test service unavailable');
}
async function captured(path) {
  const r=await original(mailbox+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(r.status,200);
  return r;
}

let scoped=0,masked=0,charts=0,returnRate;
globalThis.fetch=async (url,options)=>{
  if (url.startsWith(keycloakUrl+'/')) {
    if (url.endsWith('/token')) return Response.json({access_token:'directory-test',expires_in:120});
    if (url.endsWith(owner)) return Response.json({id:owner,enabled:true,emailVerified:true,email,attributes:{country:[country]}});
    if (url.includes('/groups?')) return Response.json([]);
    if (url.endsWith('/composite')) return Response.json([{name:'developer'}]);
  }
  assert.ok(['http://cube:4000/cubejs-api/v1/load','http://cube:4000/cubejs-api/v1/meta'].includes(url));
  const res=await original(url,options);
  if (url.endsWith('/load') && res.ok) {
    const body=await res.clone().json();
    for (const {data,query} of body.results??[]) {
      charts++;
      for (const row of data) {
        if ('orders_overview.country' in row) {
          assert.equal(row['orders_overview.country'],country);
          const dates=query.timeDimensions.find(t=>t.dimension==='orders_overview.created_at').dateRange;
          const expected=await warehouse.query(
            "SELECT 100.0*count(*) FILTER(WHERE o.status='returned')/NULLIF(count(*),0) AS rate " +
            "FROM sales.orders o JOIN sales.customers c ON c.id=o.customer_id " +
            "WHERE c.country=$1 AND o.created_at BETWEEN $2 AND $3",[country,...dates]);
          assert.ok(expected.rows[0].rate!=null && row['orders_overview.return_rate']!=null);
          assert.ok(Math.abs(Number(row['orders_overview.return_rate'])-Number(expected.rows[0].rate))<1e-6);
          returnRate=Number(expected.rows[0].rate);
          scoped++;
        }
        if ('sales.gross_margin' in row) {
          assert.equal(row['sales.gross_margin'],null);
          masked++;
        }
      }
    }
  }
  return res;
};

const server=app.listen(0,'127.0.0.1');
try {
  await once(server,'listening');
  await Promise.all([ready('http://cube:4000/readyz'),ready(mailbox+'messages')]);
  // A fresh sample warehouse has no rollup until its refresh worker publishes it.
  // Exercise the same signed query the main verification script waits for.
  const subject={userSub:owner,claims:{roles:['developer'],groups:[],country},viewAs:null};
  const token=cubeTokenFor(subject,'developer',process.env.CUBEJS_API_SECRET,Math.floor(Date.now()/1000));
  for (let i=0;;i++) {
    const query=encodeURIComponent(JSON.stringify({measures:['sales.revenue']}));
    const r=await original('http://cube:4000/cubejs-api/v1/load?query='+query,{
      headers:{Authorization:token},redirect:'error',signal:AbortSignal.timeout(15000),
    });
    const body=await r.json();
    if (r.ok && Number(body?.data?.[0]?.['sales.revenue'])>0) break;
    if (i>=90 || !/Continue wait|No pre-aggregation partitions were built yet/.test(body.error))
      throw Error('The sample rollup was not ready');
    await delay(1000);
  }
  assert.ok(statSync('/run/cubebi-renderer/renderer.sock').isSocket());
  assert.equal((await (await captured('messages')).json()).total,0);
  const db=await pool.connect();
  try {
    await migrate(db,readMigrations(MIGRATIONS_DIR),()=>{});
    const seed = readFileSync('/check/seed-demo.sh','utf8').match(/^SEED_SQL=\$\(cat <<'SQL'\n([\s\S]+?)\nSQL$/m);
    assert.ok(seed);
    await db.query(seed[1]);
  } finally {db.release();}
  await boss.start();
  const handlers=new Map([['delivery',deliveryHandler(pool,process.env)]]);
  await recover(pool,boss,handlers);
  const board=(await pool.query('SELECT id,updated_at FROM dashboards')).rows[0];
  const sources=(await pool.query(
    'SELECT i.id AS "itemId",r.id AS "reportId",r.version FROM dashboard_items i JOIN reports r ON r.id=i.report_id WHERE i.dashboard_id=$1 ORDER BY i.id',[board.id])).rows;
  assert.equal(sources.length,7);
  const path='http://127.0.0.1:'+server.address().port+'/api/dashboards/'+board.id+'/delivery';
  async function schedule(body) {
    const r=await original(path,{method:body?'PUT':'GET',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(r.status,200);
    return r.json();
  }
  let prior;
  const tiles=sources.map(s=>s.itemId);
  const received=new Set();
  for (const format of ['pdf','png','csv']) {
    const old=charts;
    const before=masked;
    const countryRows=scoped;
    await schedule({form:{every:'day',time:'09:00',timeZone:'UTC'},updatedAt:board.updated_at,
      view:'range=last%2090%20days',email:true,file:{format,sources,...(format==='csv'&&{tiles})},...(prior?{fileId:prior}:{})});
    prior=(await schedule()).delivery.fileId;
    await pool.query("UPDATE schedules SET next_run_at=date_trunc('milliseconds',now()) WHERE owner_sub=$1",[owner]);
    await tick(pool,boss,handlers);
    await dispatch(pool,boss,handlers);
    const current=(await schedule()).delivery;
    assert.equal(current.lastStatus,'ok','Scheduled '+format+' failed after '+(charts-old)+' successful chart queries');
    assert.ok(charts-old>=7);
    assert.ok(masked>before);
    assert.equal(scoped-countryRows,1);
    const messages=await (await captured('messages')).json();
    assert.equal(messages.total,received.size+1);
    const fresh=messages.messages.filter(m=>!received.has(m.ID));
    assert.equal(fresh.length,1);
    received.add(fresh[0].ID);
    const message=await (await captured('message/'+fresh[0].ID)).json();
    assert.deepEqual(message.To.map(entry=>entry.Address),[email]);
    assert.doesNotMatch(message.Text,/Sales overview|Qatar|range=|revenue/);
    if (format==='csv') {
      assert.deepEqual(current.fileTiles,tiles);
      const names=new Set(tiles.map(id=>'tile-'+id+'.csv'));
      let total=0;
      for (const {FileName,PartID} of message.Attachments) {
        assert.ok(names.delete(FileName));
        const raw=await captured('message/'+message.ID+'/part/'+PartID);
        const bytes=Buffer.from(await raw.arrayBuffer());
        assert.equal(bytes.toString('hex',0,3),'efbbbf');
        assert.ok(bytes.toString().endsWith('\r\n'));
        total+=bytes.length;
        writeFileSync('/out/'+FileName,bytes,{flag:'wx',mode:0o600});
      }
      assert.equal(names.size,0);
      assert.ok(total>0 && total<=10*1024*1024);
      writeFileSync('/out/expected.json',JSON.stringify({returnRate,country}),{flag:'wx',mode:0o600});
      console.log('CSV delivered in one message with '+tiles.length+' charts and '+total+' bytes.');
      continue;
    }
    assert.equal(message.Attachments.length,1);
    const file=message.Attachments[0];
    assert.equal(file.FileName,'dashboard.'+format);
    const output=await captured('message/'+message.ID+'/part/'+file.PartID);
    const bytes=Buffer.from(await output.arrayBuffer());
    assert.equal(bytes.toString('hex',0,4),format==='pdf'?'25504446':'89504e47');
    assert.ok(bytes.length>10000 && bytes.length<=10*1024*1024);
    writeFileSync('/out/dashboard.'+format,bytes,{flag:'wx',mode:0o600});
    console.log(format.toUpperCase()+' delivered to the synthetic account, '+(charts-old)+' chart queries, '+(masked-before)+' masked margins, '+bytes.length+' bytes.');
  }
  const audit=await pool.query("SELECT * FROM audit_log WHERE actor_sub=$1 AND action='dashboard.download'",[owner]);
  assert.equal(audit.rowCount,3);
  console.log('Three private downloads audited. Each message contained exactly the requested files.');
} finally {
  server.close();
  await boss.stop();
  await pool.end();
  await warehouse.end();
}
