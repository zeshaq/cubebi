// Exercise model history in the disposable standalone API and PostgreSQL.
import assert from 'node:assert/strict';
import { reconcileDraft } from '../../web/client/src/pages/modelReconcile.js';

export async function modelHistory({pool,request,owner}) {
  const path='/admin/model-drafts/sales';
  const read=(query='',status=200,role='admin',extra)=>request('GET',undefined,status,path+query,role,extra);
  const write=(method,body,status=200)=>request(method,body,status,path,'admin');
  const current=await read();
  const earlier=await read('?revision=1');
  assert.deepEqual(Object.keys(earlier).sort(),['revision','yaml']);
  assert.equal(earlier.revision,1);
  assert.notEqual(earlier.yaml,current.yaml);
  const other=await request('GET',undefined,200,'/admin/model-drafts/orders_overview?revision=1','admin');
  assert.match(other.yaml,/name: orders_overview/);
  assert.notEqual(earlier.yaml,other.yaml);
  await read('?revision='+(current.revision+1),404);
  for (const query of ['?history=1','?revision=1']) {
    await read(query,403,'viewer');
    await read(query,403,'developer');
    await read(query,403,'admin',{simulate:'yes'});
    for (const method of ['PUT','POST']) await request(method,current,400,path+query,'admin');
  }
  for (const query of ['?history=1&revision=1','?revision=01','?history=all','?before=2','?history=1&before=0',
    '?history=1&before=2147483648','?revision=1&revision=2','?history=1&author=someone']) await read(query,400);
  const records=async()=> (await pool.query(
    "SELECT actor_sub,action,detail FROM audit_log WHERE action='model.draft.save' ORDER BY id DESC")).rows;
  const before=await records();
  assert.equal(before.length,3);
  // Invalid saves and validations carry only an actionable position and a safe error.
  const duplicate = 'views:\n  - name: sales\n    title: Sales\n    title: private_marker\n';
  for (const method of ['POST','PUT']) {
    const rejected = await write(method,{revision:current.revision,yaml:duplicate},400);
    assert.deepEqual(Object.keys(rejected),['error']);
    assert.equal(rejected.error,'Line 4, column 5. Duplicate key. Keep just one entry with this name.');
    assert.doesNotMatch(rejected.error,/private_marker|views:|title:|YAMLParseError|\n/);
  }
  const stale = await write('PUT',{revision:0,yaml:duplicate},409);
  assert.doesNotMatch(stale.error,/Line 4|private_marker/);
  assert.deepEqual(await read(),current);
  assert.deepEqual(await records(),before);
  assert.equal((await read('?history=1')).revisions[0].author,null);
  const signIn = (name)=>pool.query(
    "INSERT INTO audit_log(actor_sub,actor_name,action,outcome) VALUES ($1,$2,'sign-in','ok')",[owner,name]);
  await signIn('alex');
  const restore={revision:current.revision,yaml:earlier.yaml};
  const validation=await write('POST',restore);
  assert.equal(validation.revision,current.revision);
  assert.deepEqual(await records(),before);
  const saved=await write('PUT',restore);
  assert.equal(saved.revision,current.revision+1);
  assert.ok(!('original' in saved) && !('exportYaml' in saved));
  const ready=await write('POST',{revision:saved.revision,yaml:saved.yaml});
  assert.equal(ready.original,current.original);
  assert.match(ready.exportYaml,/name: sales/);
  const edited=await write('POST',{revision:saved.revision,yaml:'# comment\n'+saved.yaml});
  assert.ok(!('original' in edited) && !('exportYaml' in edited));
  await write('PUT',restore,409);
  await signIn('new-name');
  const history=await read('?history=1');
  assert.equal(history.nextBefore,null);
  assert.deepEqual(history.revisions.map(r=>r.revision),[3,2,1]);
  assert.deepEqual(history.revisions.map(r=>r.author),['alex',null,null]);
  for (const row of history.revisions) {
    assert.deepEqual(Object.keys(row).sort(),['author','createdAt','revision']);
    assert.ok(Number.isFinite(Date.parse(row.createdAt)));
  }
  assert.doesNotMatch(JSON.stringify(history),/actor_sub|author_sub|views:|private|new-name/);
  assert.deepEqual(await read('?revision=1'),earlier);
  assert.equal((await read()).yaml,saved.yaml);
  assert.equal(saved.yaml,earlier.yaml);
  assert.deepEqual(await records(),[
    {actor_sub:owner,action:'model.draft.save',detail:{view:'sales',revision:saved.revision}},...before,
  ]);

  // Losing the audit insert rolls back the draft and preserves the prior revision.
  await pool.query("ALTER TABLE audit_log ADD CONSTRAINT model_history_fixture CHECK (action<>'model.draft.save') NOT VALID");
  try { await write('PUT',{revision:saved.revision,yaml:current.yaml},500); }
  finally { await pool.query('ALTER TABLE audit_log DROP CONSTRAINT model_history_fixture'); }
  assert.equal((await read()).revision,saved.revision);
  assert.equal((await records()).length,before.length+1);
  await pool.query(`INSERT INTO model_drafts(name,revision,source,author_sub)
    SELECT 'sales',i,$1,'unresolved' FROM generate_series(4,41) i`,[saved.yaml]);
  const pages=[];
  let next=null;
  for (const expected of [22,2,null]) {
    const page=await read('?history=1'+(next?'&before='+next:''));
    assert.equal(page.nextBefore,expected);
    assert.equal(page.revisions.length,expected?20:1);
    pages.push(...page.revisions.map(r=>r.revision));
    next=page.nextBefore;
  }
  assert.deepEqual(pages,Array.from({length:41},(_,i)=>41-i));
  assert.equal((await read('?history=1&before=1')).revisions.length,0);
  // Two tabs worked from one revision. The losing tab must compare with a
  // fresh read and explicitly write against it, never retry the old PUT.
  const base = await read();
  const mine = { revision: base.revision, yaml: base.yaml.replace('title: Sales', 'title: Regional sales') };
  const theirs = base.yaml.replace(/description: .*/, 'description: Sales and discounts by product and region.');
  assert.notEqual(mine.yaml, base.yaml);
  assert.notEqual(theirs, base.yaml);
  await write('PUT', { revision: base.revision, yaml: theirs });
  await write('PUT', mine, 409);
  const latest = await read();
  assert.equal(latest.revision, base.revision + 1);
  assert.equal(latest.original, base.original);
  const reviewed = reconcileDraft(base.yaml, mine.yaml, latest.yaml);
  assert.equal(reviewed, theirs.replace('title: Sales', 'title: Regional sales'));
  const nextEdit = { revision: latest.revision, yaml: reviewed };
  assert.equal((await write('POST', nextEdit)).yaml, reviewed);
  assert.equal((await read()).yaml, latest.yaml);
  const combined = await write('PUT', nextEdit);
  assert.equal(combined.revision, latest.revision + 1);
  assert.equal(combined.yaml, reviewed);
  await write('PUT', nextEdit, 409);
  assert.equal((await records()).length, before.length + 3);
  console.log('Concurrent draft comparison retained both edits and audited only successful saves.');
  console.log('Standalone draft authors, view isolation, revision paging, audit rollback and restoration as a new revision passed.');
}
