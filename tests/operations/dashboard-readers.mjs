// A separate test directory, with no contact with the installation's accounts.
import assert from 'node:assert/strict';

const people = ['morgan', 'lina', 'devin', 'dani', 'jo', 'chen'].map((username,i) => ({
  sub:'a1234567-1111-4444-bbbb-00000000000'+i,username,
}));
const [direct,team,denied,disabled,missing,wrong] = people;
const fetched = [];
let whenResolving;
let teamMember = true;
export async function readerDirectory(url) {
  const person = people.find(({sub}) => url.includes('/users/'+sub));
  if (!person) return;
  if (url.endsWith(person.sub)) {
    fetched.push(person.sub);
    if (person === direct && whenResolving) {
      const action = whenResolving;
      whenResolving = null;
      await action();
    }
    if (person === missing) return new Response(null,{status:404});
    return Response.json({
      id:person === wrong ? direct.sub : person.sub,
      enabled:person !== disabled,emailVerified:true,email:person.username+'@example.test',
    });
  }
  if (url.includes('/groups?')) return Response.json(person===team && teamMember ? [{path:'/editors'}] : []);
  if (url.endsWith('/composite')) return Response.json([{name:'viewer'}]);
  throw Error('Unknown directory call');
}

export async function dashboardReaders({pool,owner,request,due,run,mail,summaries,loads,issuer,changeRole}) {
  const one = async (sql, values=[]) => (await pool.query(sql,values)).rows[0];
  const board = await one("INSERT INTO dashboards(name,owner_sub) VALUES('Quarterly pipeline',$1) RETURNING id,name,updated_at",[owner]);
  const report = await one(`INSERT INTO reports(name,query,owner_sub)
    VALUES ('Sales detail','{"measures":["sales.revenue"]}',$1) RETURNING id,version`,[owner]);
  const tile = await one('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2) RETURNING id',[board.id,report.id]);
  const grant = (principal,type='user') => pool.query(
    "INSERT INTO content_grants(dashboard_id,principal_type,principal,level) VALUES ($1,$2,$3,'view')",
    [board.id,type,principal]);
  for (const person of people) await pool.query(
    "INSERT INTO audit_log(actor_sub,actor_name,action,outcome) VALUES ($1,$2,'sign-in','ok')",[person.sub,person.username]);
  for (const person of [direct,disabled,missing,wrong]) await grant(person.sub);
  await grant('editors','group');

  const path='/dashboards/'+board.id+'/delivery';
  const get=(role,extra)=>request('GET',undefined,200,path,role,extra);
  const save=(body,status=200,role,extra)=>request('PUT',body,status,path,role,extra);
  const now=(body,status=200,role,extra)=>request('POST',body,status,path+'/now',role,extra);
  const remove=()=>request('DELETE',undefined,200,path);
  const inbox=async (person=direct,extra={})=>(await request('GET',undefined,200,'/inbox','viewer',
    {person:person.sub,...extra})).items;
  const leave=(id,status,person=direct,body={},extra={},query='')=>
    request('POST',body,status,'/inbox/'+id+'/leave'+query,'viewer',{person:person.sub,...extra});
  const count=async (person=direct)=>(await one(
    "SELECT count(*)::int AS n FROM notices WHERE person_sub=$1 AND kind='dashboard_ready'",[person.sub])).n;
  const plain = {form:{every:'day',time:'08:30',timeZone:'UTC'},view:'range=last%2090%20days',
    updatedAt:board.updated_at.toISOString()};
  const shared = {...plain,readers:people};
  const summary = {
    dashboard:{title:board.name,tiles:['Revenue'],fields:[['sales.revenue']],controls:[{label:'Window',value:'private'}]},
    sources:[{itemId:tile.id,reportId:report.id,version:report.version}],
  };
  assert.equal((await get('explorer')).readersEnabled,true);
  assert.equal((await get('viewer')).readersEnabled,false);
  await save(shared,403,'viewer');
  await save(shared,409,'admin',{simulate:'yes'});
  for (const readers of [
    null,[owner],[{sub:owner,username:'fixture'}],[{...direct,username:team.username}],
    [{...direct,email:'extra@example.test'}],[direct,direct],Array(20).fill(team),[{group:'editors'}],
  ]) await save({...plain,readers},400);
  await save({...shared,readerId:1},409);
  assert.equal((await get()).delivery,null);
  const before=[mail.length,summaries.length,loads.length];
  await save({...shared,email:true,summary});
  const saved=(await get()).delivery;
  const {readerId,summaryId}=saved;
  assert.ok(Number.isInteger(readerId));
  assert.deepEqual(saved.readers,people);
  assert.ok(!('selectedIds' in saved));
  assert.deepEqual((await get('viewer')).delivery.readers,[]);
  assert.equal((await get('viewer',{person:direct.sub})).delivery,null);
  await now({summaryId},409);
  await now({readerId:readerId+1,summaryId},409);
  await now({readerId,summaryId,readers:people},400);
  await now({readerId,summaryId},403,'viewer');
  await save({...plain,readerId,summaryId,summary:null,email:false},409);
  await save({...shared,summaryId,summary:null,email:false},409);
  await now({readerId,summaryId});
  await run();
  assert.equal((await get()).delivery.manual.status,'ok');
  assert.deepEqual([mail.length,summaries.length,loads.length],[before[0]+1,before[1]+1,before[2]]);
  assert.equal(mail.at(-1).to,'subscriber@example.test');
  assert.doesNotMatch(JSON.stringify(mail.at(-1)),/pipeline|private|lina|morgan|90%20days/);
  assert.doesNotMatch(JSON.stringify(summaries.at(-1)),/lina|morgan|example.test/);
  const [own]=(await request('GET',undefined,200,'/inbox')).items;
  assert.equal(own.summaryAvailable,true);
  assert.deepEqual(own.detail,{view:plain.view});
  const [link]=await inbox();
  assert.deepEqual(link.object,{kind:'dashboard',id:board.id,name:board.name});
  assert.equal(link.sharedSchedule,true);
  assert.deepEqual(Object.keys(link).sort(),['count','id','kind','object','readAt','sharedSchedule','updatedAt']);
  const record=await one('SELECT detail FROM notices WHERE id=$1',[link.id]);
  assert.deepEqual(Object.keys(record.detail).sort(),['deliveryId','runId']);
  await assert.rejects(pool.query("INSERT INTO notices(person_sub,kind,detail) VALUES ($1,'dashboard_ready',$2)",
    [direct.sub,record.detail]),{code:'23505'});
  assert.deepEqual((await inbox(team,{group:'editors'}))[0].object,link.object);
  assert.equal((await inbox(team))[0].object,null);
  for (const person of [denied,disabled,missing,wrong]) assert.equal(await count(person),0);
  assert.deepEqual((await get()).delivery.readers,people);
  assert.equal((await inbox(direct,{governed:'yes'}))[0].object,null);
  assert.deepEqual(await inbox(direct,{role:'admin',simulate:'yes'}),[]);
  for (const id of [link.id,own.id]) await request('GET',undefined,404,'/inbox/'+id+'/answer','developer',{person:direct.sub});
  const previous=process.env.CUBEBI_RENDERER;
  process.env.CUBEBI_RENDERER='1';
  try {
    for (const noticeId of [link.id,own.id]) await request('POST',{noticeId,format:'pdf'},404,
      '/dashboards/'+board.id+'/download','developer',{person:direct.sub,cookie:'fixture=local'});
  } finally {
    if (previous===undefined) delete process.env.CUBEBI_RENDERER;
    else process.env.CUBEBI_RENDERER=previous;
  }
  await leave(own.id,404,{sub:owner});
  await leave(link.id,404,team);
  await leave(link.id,404,direct,{},{governed:'yes'});
  await leave(link.id,409,direct,{},{role:'admin',simulate:'yes'});
  await leave(link.id,400,direct,{person:team.sub});
  await leave(link.id,400,direct,{}, {},'?person=other');

  await save({...shared,email:false,summary:null,summaryId,readerId});
  const revision=(await get()).delivery.readerId;
  assert.notEqual(revision,readerId);
  await now({readerId},409);
  assert.equal((await inbox())[0].object,null);
  await leave(link.id,404);
  await due();
  const [fresh]=await inbox();
  assert.ok(fresh.sharedSchedule);
  teamMember=false;
  // Leave while the next run is resolving accounts. The final publication
  // must observe that committed change and deliver neither recipient a link.
  const teamCount=await count(team);
  const directCount=await count();
  whenResolving=()=>leave(fresh.id,204);
  await due();
  assert.equal(await count(),directCount);
  assert.equal(await count(team),teamCount);
  const left=await one('SELECT * FROM dashboard_reader_leaves WHERE person_sub=$1',[direct.sub]);
  assert.equal(left.owner_sub,owner);
  assert.equal(left.dashboard_id,board.id);
  assert.equal(left.issuer,issuer);
  assert.equal((await inbox())[0].object,null);
  assert.ok((await inbox())[0].readAt);
  await leave(fresh.id,404);
  const audit=await one("SELECT actor_sub,object_id,detail FROM audit_log WHERE action='dashboard.delivery.leave' ORDER BY id DESC LIMIT 1");
  assert.deepEqual(audit,{actor_sub:direct.sub,object_id:String(board.id),detail:{}});
  assert.deepEqual((await get()).delivery.readers,people);

  teamMember=true;
  await pool.query('DELETE FROM content_grants WHERE dashboard_id=$1 AND principal=$2',[board.id,'editors']);
  const [lost]=await inbox(team,{group:'editors'});
  assert.deepEqual([lost.sharedSchedule,lost.object],[true,null]);
  await leave(lost.id,204,team);
  await grant('editors','group');
  await remove();
  await save(shared);
  fetched.length=0;
  await due();
  assert.deepEqual([await count(),await count(team)],[directCount,teamCount]);
  assert.ok(!fetched.includes(direct.sub) && !fetched.includes(team.sub));
  assert.equal((await get()).delivery.lastStatus,'ok');
  assert.deepEqual([mail.length,summaries.length,loads.length],[before[0]+1,before[1]+1,before[2]]);
  changeRole(true);
  try {
    await due();
    assert.equal((await get()).delivery.state,'stopped');
    const changed=(await get('viewer')).delivery;
    await save({...plain,readerId:changed.readerId,readers:[]},200,'viewer');
    assert.equal((await get('viewer')).delivery.readerId,null);
  } finally { changeRole(false); }
  await remove();
  await pool.query('DELETE FROM dashboards WHERE id=$1',[board.id]);
  assert.equal((await pool.query('SELECT 1 FROM dashboard_reader_leaves WHERE dashboard_id=$1',[board.id])).rowCount,0);
  // A recent manual request must still count after the schedule is recreated.
  const other=await one("INSERT INTO dashboards(name,owner_sub) VALUES('Second schedule',$1) RETURNING id,updated_at",[owner]);
  const second='/dashboards/'+other.id+'/delivery';
  await pool.query(`INSERT INTO audit_log(actor_sub,actor_name,action,outcome,object_type,object_id,at)
    VALUES ($1,'fixture','dashboard.delivery.now','ok','dashboard',$2,now()-interval '3 minutes')`,[owner,String(other.id)]);
  const next={...plain,updatedAt:other.updated_at.toISOString()};
  await request('PUT',next,200,second);
  assert.equal((await request('GET',undefined,200,second)).delivery.recent,false);
  await request('PUT',{...next,readers:[direct]},200,second);
  const delivery=(await request('GET',undefined,200,second)).delivery;
  assert.equal(delivery.recent,true);
  await request('POST',{readerId:delivery.readerId},409,second+'/now');
  await request('DELETE',undefined,200,second);
  await pool.query('DELETE FROM dashboards WHERE id=$1',[other.id]);
  console.log('Named dashboard links, current access, private controls and answers, concurrent leave and durable opt-out passed.');
}
