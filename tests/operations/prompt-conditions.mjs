import assert from 'node:assert/strict';

// Imported by the isolated worker fixture. The synthetic Cube and model share
// its loopback-only application. No external mail or model endpoint is used.
export async function promptConditions({ pool, owner, request, due, manual, observe, calls, facts, loads, mail }) {
  const { id } = (await pool.query(`INSERT INTO reports(name,query,owner_sub)
    VALUES ('Conditional','{"measures":["sales.revenue"]}','creator') RETURNING id`)).rows[0];
  await pool.query("INSERT INTO content_grants(report_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[id]);
  const path = '/reports/'+id+'/delivery';
  const read = async (role,extra) => request('GET',undefined,200,path,role,extra);
  const write = (body,code=200,role,extra) => request('PUT',body,code,path,role,extra);
  const {reportVersion,conditionMeasures} = await read();
  assert.deepEqual(conditionMeasures,['sales.revenue']);
  const measure = conditionMeasures[0];
  const rule = {kind:'level',is:'above',line:20};
  const condition = {measure,rule};
  const form = {every:'week',days:[2,4],time:'07:00',timeZone:'UTC'};
  const body = {form,prompt:'Why did the total change?',email:false,reportVersion,condition};
  const counts = async () => [
    calls(), mail.length,
    Number((await pool.query('SELECT count(*) FROM model_calls WHERE user_sub=$1',[owner])).rows[0].count),
    Number((await pool.query("SELECT count(*) FROM notices WHERE person_sub=$1 AND kind='report_answer'",[owner])).rows[0].count),
  ];
  const start = await counts();
  const noCondition = {...body};
  delete noCondition.condition;
  await write(noCondition,400);
  for(const change of [
    {email:true},{prompt:' '},{condition:null},{reportVersion:null},
    {condition:{measure:'orders.count',rule}}, {condition:{measure,rule:{kind:'change',direction:'rise',percent:0}}},
    {condition:{measure,rule:{...rule,line:'20'}}}, {condition:{...condition,earlier:[4]}},
    {condition:{...condition,rule:{...rule,secret:'unexpected'}}},
  ]) await write({...body,...change},400);
  await write({...body,reportVersion:reportVersion+1},409);
  await write(body,409,'viewer');
  await write(body,409,'admin',{simulate:'yes'});
  assert.equal((await read()).delivery,null);
  await write(body);
  const first = (await read()).delivery;
  assert.equal(first.conditionCurrent,true);
  const unfiltered = {form,email:false,prompt:body.prompt};
  assert.ok(Number.isInteger(first.conditionId));
  await write(unfiltered,409);
  await write({...unfiltered,removeConditionId:first.conditionId+1},409);
  await write({...body,removeConditionId:first.conditionId},409);
  assert.equal((await read()).delivery.conditionId,first.conditionId);
  assert.deepEqual(first.condition,condition);
  assert.equal(first.conditionResult,null);
  assert.equal((await read('developer',{person:'other'})).delivery,null);
  const hidden = (await read('developer',{country:'BD'})).delivery;
  assert.deepEqual([hidden.conditionCurrent,hidden.condition,hidden.conditionResult],[false,null,null]);
  await request('POST',{},409,path+'/now','developer',{country:'FR'});
  await request('POST',{},200,path+'/now');
  const check = async (value,expected,dispatch=due) => {
    const before = await counts();
    const n = loads.length;
    observe(value);
    await dispatch();
    const saved = (await read()).delivery;
    assert.equal(saved.lastStatus,'ok');
    assert.deepEqual(Object.keys(saved.conditionResult).sort(),['answer','checkedAt']);
    assert.equal(saved.conditionResult.answer,expected);
    assert.ok(Number.isFinite(Date.parse(saved.conditionResult.checkedAt)));
    const ran = Number(expected==='holds');
    assert.equal(loads.length-n,1+ran);
    assert.deepEqual(await counts(),before.map((x,i)=>i===1?x:x+ran));
    assert.equal(saved.answer,ran?'Private result':null);
    if (ran) {
      assert.equal(facts.at(-1).measure,measure);
      assert.equal(facts.at(-1).numbers.value,value);
      assert.equal(facts.at(-1).checkedAt,saved.conditionResult.checkedAt);
    }
  };
  await check(20,'holds-not',manual);
  assert.equal((await read()).delivery.manual.status,'ok');
  await check(null,'no-data');
  assert.deepEqual(await counts(),start);
  await check(21,'holds');
  assert.deepEqual(facts.at(-1).rule,rule);
  await check(22,'holds');
  await check(-1,'holds-not');
  const inbox = (await request('GET',undefined,200,'/inbox')).items.filter(n=>n.kind==='report_answer');
  assert.ok(inbox.every(n=>!n.object));
  // Replacement resets the comparison baseline. A gap does not count as zero.
  const change = {kind:'change',direction:'rise',percent:10};
  await write({...body,condition:{measure,rule:change}});
  await check(10,'no-data');
  await check(null,'no-data');
  await check(11,'holds');
  assert.equal(facts.at(-1).numbers.previous,10);
  await write({...body,condition:{measure,rule:{kind:'unusual'}}});
  await check(10,'no-data');
  const before = await counts();
  await write({...unfiltered,removeConditionId:first.conditionId},409);
  const currentId = (await read()).delivery.conditionId;
  await write({...unfiltered,removeConditionId:currentId});
  assert.equal((await read()).delivery.conditionCurrent,null);
  await write(body);
  const loadCount = loads.length;
  await pool.query('UPDATE reports SET version=version+1 WHERE id=$1',[id]);
  assert.equal((await read()).delivery.conditionCurrent,false);
  await request('POST',{},409,path+'/now');
  await due();
  assert.equal((await read()).delivery.state,'stopped');
  assert.equal(loads.length,loadCount);
  await write({...body,reportVersion:(await read()).reportVersion});
  // Changing report access while the check is running must stop before the model.
  observe(55,async()=>pool.query('DELETE FROM content_grants WHERE report_id=$1',[id]));
  await due();
  assert.equal(loads.length,loadCount+1);
  assert.deepEqual(await counts(),before);
  assert.deepEqual((await pool.query('SELECT state,reason FROM schedules s JOIN report_deliveries d ON d.id=s.target_id WHERE s.kind=$1 AND d.report_id=$2',
    ['delivery',id])).rows,[{state:'stopped',reason:'no_access'}]);
  await pool.query('DELETE FROM reports WHERE id=$1',[id]);
  observe(12);
  console.log('Conditional report prompts passed for false, missing and matching values, independent history, revocation, and zero skipped reservations.');
}
