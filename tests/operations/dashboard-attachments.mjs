// Exercise private delivery through both Unix sockets and the real database-backed
// queue. Only the browser, directory, Cube and SMTP are stand-ins.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as http } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function read(socketPath, ticket, path) {
  return new Promise((resolve,reject) => {
    const call = http({ socketPath, method:'POST', path:'/read', headers:{
      'Content-Type':'application/json', 'X-Cubebi-Render':ticket,
    }},res => {
      let body='';
      res.on('data',part=>{body+=part;});
      res.on('end',()=>resolve({status:res.statusCode,body}));
    });
    call.on('error',reject);
    call.end(JSON.stringify({path, method:'GET', body:null}));
  });
}

export async function dashboardAttachments({pool,owner,request,due,mail,loads,renderer,address,changeRole,verified,active,run}) {
  const board=(await pool.query(
    "INSERT INTO dashboards(name,owner_sub) VALUES ('Attachment test','creator') RETURNING id,updated_at"
  )).rows[0];
  const report=(await pool.query(
    `INSERT INTO reports(name,query,owner_sub) VALUES ('By area','{"measures":["sales.revenue"]}','creator') RETURNING id,version`
  )).rows[0];
  const item=(await pool.query(
    'INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2) RETURNING id',[board.id,report.id]
  )).rows[0];
  await pool.query("INSERT INTO content_grants(dashboard_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[board.id]);
  const grant = () => pool.query("INSERT INTO content_grants(report_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[report.id]);
  const revoke = () => pool.query('DELETE FROM content_grants WHERE report_id=$1',[report.id]);
  const path = '/dashboards/'+board.id+'/delivery';
  const save = (body,status=200,role,extra) => request('PUT',body,status,path,role,extra);
  const get = (role,extra) => request('GET',undefined,200,path,role,extra);
  const now = (body,status=200) => request('POST',body,status,path+'/now');
  const source={itemId:item.id,reportId:report.id,version:report.version};
  const file={format:'pdf', sources:[source]};
  const plain={form:{every:'day',time:'10:00',timeZone:'UTC'},view:'range=last%2030%20days',
    updatedAt:board.updated_at.toISOString(),email:true};
  const form={...plain,file};
  const marker='subscriber@example.test';
  const folder=mkdtempSync(join(tmpdir(),'file-'));
  const paths={read:join(folder,'read.sock'),render:join(folder,'render.sock')};
  let calls=0, previous, during, lastError, wrongTile=false;
  const fixture=createServer(async(req,res)=>{
    try {
      let body='';
      for await(const chunk of req) body+=chunk;
      const job=JSON.parse(body);
      assert.equal(req.url,'/render');
      assert.equal(req.method,'POST');
      const csv=job.format==='csv';
      assert.deepEqual(Object.keys(job).sort(),['caller','format','id','kind','search','ticket',...(csv?['tiles']:[])]);
      if (csv) assert.deepEqual(job.tiles,[item.id]);
      assert.equal(job.caller,'worker');
      assert.equal(job.id,board.id);
      assert.equal(job.kind,'dashboard');
      assert.equal(job.search,plain.view);
      assert.equal(typeof job.ticket,'string');
      const allowed='/api/dashboards/'+board.id;
      const check=(path,ticket=job.ticket)=>read(paths.read,ticket,path);
      if (previous) assert.equal((await check(allowed,previous)).status,403);
      previous=job.ticket;
      calls++;
      const me=await check('/api/me');
      assert.equal(me.status,200);
      assert.equal(JSON.parse(me.body).role,'developer');
      assert.equal(JSON.parse(me.body).country,null);
      assert.equal(JSON.parse(me.body).scheduledCsv,csv?true:undefined);
      assert.doesNotMatch(me.body,/subscriber|csrf|token|session|issuer|password/i);
      const view=await check(allowed);
      assert.equal(view.status,200);
      assert.equal(JSON.parse(view.body).items[0].report.id,report.id);
      assert.doesNotMatch(view.body,/subscriber|dashboard_file|recipient|ticket|draft"/);
      const query=new URLSearchParams({queryType:'multi',query:JSON.stringify({measures:['sales.revenue']})});
      const load=()=>check('/cubejs-api/v1/load?'+query);
      if (during) await during({check,load});
      else assert.equal((await load()).status,200);
      if (csv) {
        res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify([{itemId:wrongTile?item.id+1:item.id,csv:'\uFEFF"Revenue","Margin"\r\n-5,\r\n'}]));
        return;
      }
      const pdf=job.format==='pdf';
      res.writeHead(200,{'content-type':pdf?'application/pdf':'image/png'});
      res.end(pdf?'%PDF-test':Buffer.from('89504e470d0a1a0a05','hex'));
    } catch (error) {
      lastError=error;
      res.writeHead(503).end();
    }
  });
  fixture.listen(paths.render);
  await once(fixture,'listening');
  renderer(paths);
  const before=mail.length;
  const expected=async(count)=>{
    if (lastError) throw lastError;
    assert.equal(mail.length,before+count);
  };
  const env=process.env;
  const flag='CUBEBI_DELIVERY_FILES';
  const reset={ [flag]:env[flag],CUBEBI_RENDERER:env.CUBEBI_RENDERER };
  try {
    env[flag]='false';
    assert.equal((await get()).filesEnabled,false);
    await save(form,409);
    env[flag]='true';
    env.CUBEBI_RENDERER='1';
    assert.equal((await get()).filesEnabled,true);
    assert.equal((await get('viewer')).filesEnabled,false);
    await save(form,409);
    await grant();
    await save(form,409,'viewer');
    await save(form,409,'admin',{simulate:'yes'});
    await save({...form,email:false},409);
    await save({...form,file:{...file,sources:[{...source,version:source.version+1}]}},409);
    await save({...form,file:{...file,recipient:marker}},400);
    await save({...form,file:{...file,format:'html'}},400);
    await save({...form,recipient:marker},400);
    await save(form);
    const saved=(await get()).delivery;
    let {fileId}=saved;
    assert.ok(Number.isSafeInteger(fileId));
    assert.equal(saved.fileFormat,'pdf');
    assert.equal((await get('developer',{person:'another'})).delivery,null);
    assert.doesNotMatch(JSON.stringify(saved),/recipient|sources|subscriber|reportId/);
    await assert.rejects(pool.query("UPDATE report_deliveries SET inbox_reminder=false WHERE id=$1",[fileId]),{code:'23514'});
    await assert.rejects(pool.query("UPDATE report_deliveries SET dashboard_file=dashboard_file-'format' WHERE id=$1",[fileId]),{code:'23514'});
    await save(form,409);
    await save({...plain,fileId},409);
    await now({},409);
    await now({fileId:fileId+1},409);
    await now({fileId,to:marker},400);
    await now({fileId});
    await run();
    await expected(1);
    assert.equal((await get()).delivery.manual.status,'ok');
    const message=mail.at(-1);
    assert.equal(message.to,marker);
    assert.equal(message.attachments.length,1);
    assert.equal(message.attachments[0].filename,'dashboard.pdf');
    assert.equal(message.attachments[0].content.toString(),'%PDF-test');
    assert.doesNotMatch(JSON.stringify(message),/Attachment test|sales\.|By area|range=|recipient/);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action='dashboard.download' AND actor_sub=$1 AND object_id=$2",[owner,String(board.id)])).rows[0].n,1);
    await save({...form,fileId,file:{...file,format:'png'}});
    const png=(await get()).delivery;
    assert.notEqual(fileId,png.fileId);
    await now({fileId},409);
    fileId=png.fileId;
    await due();
    await expected(2);
    assert.equal(mail.at(-1).attachments[0].filename,'dashboard.png');
    assert.equal(mail.at(-1).attachments[0].content.toString('hex'),'89504e470d0a1a0a05');
    assert.equal(calls,2);
    assert.equal((await get()).delivery.lastStatus,'ok');
    const csv={...file,format:'csv',tiles:[item.id]};
    await save({...form,fileId,file:{...file,tiles:[item.id]}},400);
    for (const tiles of [[],[item.id+1],[item.id,item.id]]) await save({...form,fileId,file:{...csv,tiles}},400);
    await save({...form,fileId,file:csv});
    const tiles=(await get()).delivery;
    assert.deepEqual(tiles.fileTiles,[item.id]);
    assert.equal(tiles.fileFormat,'csv');
    await now({fileId},409);
    fileId=tiles.fileId;
    await assert.rejects(pool.query("UPDATE report_deliveries SET dashboard_file=dashboard_file-'tiles' WHERE id=$1",[fileId]),{code:'23514'});
    await assert.rejects(pool.query("UPDATE report_deliveries SET dashboard_file=jsonb_set(dashboard_file,'{format}','\"pdf\"') WHERE id=$1",[fileId]),{code:'23514'});
    await now({fileId,tiles:[item.id]},400);
    // Switching formats must not reset the manual-run cooldown.
    await now({fileId},409);
    await due();
    await expected(3);
    assert.equal(mail.at(-1).to,marker);
    assert.equal(mail.at(-1).attachments.length,1);
    assert.equal(mail.at(-1).attachments[0].filename,'tile-'+item.id+'.csv');
    assert.equal(mail.at(-1).attachments[0].content.toString(),'\uFEFF"Revenue","Margin"\r\n-5,\r\n');
    const audits=async()=>Number((await pool.query("SELECT count(*) FROM audit_log WHERE action='dashboard.download' AND actor_sub=$1 AND object_id=$2",[owner,String(board.id)])).rows[0].count);
    assert.equal(await audits(),3);
    wrongTile=true;
    await due();
    assert.equal((await get()).delivery.lastStatus,'failed');
    await expected(3);
    assert.equal(await audits(),3);
    wrongTile=false;
    // A change during a valid CSV read must also prevent the entire submission.
    during=async({load})=>{assert.equal((await load()).status,200);address('new@example.test');};
    await due();
    address(marker);
    await expected(3);
    assert.equal(await audits(),3);
    during=undefined;
    const resetSchedule=async()=>{
      await save({...form,fileId});
      fileId=(await get()).delivery.fileId;
    };
    await resetSchedule();
    // A malformed read must discard even a well-formed renderer reply.
    during=async ({check})=>assert.equal((await check('/api/reports/'+report.id)).status,403);
    await due();
    await expected(3);
    assert.equal((await get()).delivery.lastStatus,'failed');
    await resetSchedule();
    const lastLoad=loads.length;
    during=async ({load})=>{
      await revoke();
      assert.equal((await load()).status,403);
    };
    await due();
    await expected(3);
    assert.equal(loads.length,lastLoad);
    assert.equal((await get()).delivery.state,'stopped');
    await grant();
    await resetSchedule();
    // Each check changes the account or access after a genuine read, before mail.
    for(const [change,restore] of [
      [()=>address('changed@example.test'),()=>address(marker)],
      [()=>verified(false),()=>verified(true)],
      [()=>changeRole(true),()=>changeRole(false)],
      [()=>active(false),()=>active(true)],
      [revoke,grant],
      [()=>{env[flag]='false';},()=>{env[flag]='true';}],
    ]) {
      during=async({load})=>{assert.equal((await load()).status,200);await change();};
      const previousCalls=calls;
      await due();
      await restore();
      await expected(3);
      assert.equal(calls,previousCalls+1);
      assert.equal((await get()).delivery.lastStatus,'failed');
      await resetSchedule();
    }
    during=()=>pool.query('UPDATE reports SET version=version+1 WHERE id=$1',[report.id]);
    await due();
    await expected(3);
    assert.equal((await get()).delivery.state,'stopped');
    env[flag]='false';
    await now({fileId},409);
    await save({...plain,fileId,file:null,email:false});
    await due();
    await expected(3);
    assert.equal((await get()).delivery.lastStatus,'ok');
    await request('DELETE',undefined,200,path);
    console.log('Dashboard PDF, PNG and CSV, attachment consent, stale tabs, ticket scope, audit and access changes passed.');
  } finally {
    for (const [key,value] of Object.entries(reset)) {
      if (value===undefined) delete env[key]; else env[key]=value;
    }
    fixture.close();
    rmSync(folder,{recursive:true,force:true});
  }
}
