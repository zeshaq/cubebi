import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparisonDates, insightPrompt } from '../../web/client/src/components/chatInsights.js';
import { chatChange } from '../../web/client/src/components/chatChange.js';
import { chatDashboard } from '../../web/client/src/components/chatDashboard.js';
import { defaults, parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';

const cubes = [{ name:'sales', measures:[{name:'sales.amount'}, {name:'sales.hidden',isVisible:false}],
  dimensions:[{name:'sales.city',type:'string'}, {name:'sales.time',type:'time'}] }];
const doc = {
  name:'Sales',
  items:[{id:1,report:{name:'Cities',query:{measures:['sales.amount','sales.hidden'],dimensions:['sales.city'],
    filters:[{member:'sales.city',operator:'equals',values:['private']}],timeDimensions:[{dimension:'sales.time',granularity:'day'}]}}},
    {id:2,report:{name:'Restricted',query:{sql:'private'}}}],
  layout:{crossFilter:true,widgets:[
    {id:'tile-1',type:'chart',title:'Cities'},
    {id:'tile-2',type:'chart',title:'SQL'},
    {id:'city',type:'filter',member:'sales.city',operator:'equals',label:'City',values:[]},
    {id:'time',type:'time-grain',grains:['month','week'],default:'week'},
  ]},
};
const view = {...viewModel(doc,cubes),...defaults()};
const change = (action,target,value) => chatChange(doc,view,{action,target,value});

test('dashboard questions ground answers, address a tile by position and compare previous windows', () => {
  assert.match(insightPrompt('summary'), /Summarize.*Query/);
  assert.match(insightPrompt('explain',2), /Explain tile 2/);
  assert.match(insightPrompt('change',2), /longer range.*previous period.*hypotheses/);
  assert.equal(insightPrompt('change','private'), '');
  assert.equal(insightPrompt('explain',41), '');
});

test('field preview uses effective metadata and excludes hidden members and report predicates', () => {
  const snapshot=chatDashboard(doc,view);
  assert.deepEqual(snapshot.fields,[['sales.amount','sales.time','sales.city'],[]]);
  assert.doesNotMatch(JSON.stringify(snapshot),/private|sales.hidden/);
});

test('proposals produce validated in-memory choices without mutating the source', () => {
  assert.deepEqual(parseView(change('filter','City','Dhaka'),view).values.get('city'),['Dhaka']);
  assert.equal(parseView(change('time-grain','Group by','month'),view).choices.get('time'),'month');
  assert.equal(parseView(change('cross-filter','Cities / sales.city','A~B'),view).cross.get('tile-1')[0].parts[0].value,'A~B');
  assert.equal(parseView(change('filter','Date range','last 90 days'),view).range,'last 90 days');
  assert.equal(view.values.size+view.choices.size+view.cross.size,0);
});

test('invalid, stale, ambiguous and SQL proposal sources fail closed', () => {
  assert.equal(change('filter','Hidden','x'),null);
  assert.equal(change('time-grain','Group by','year'),null);
  assert.equal(change('cross-filter','SQL','x'),null);
  assert.equal(change('cross-filter','Cities / sales.hidden','x'),null);
  assert.equal(change('filter','City','bad\nvalue'),null);
  assert.equal(change('write','City','x'),null);
  assert.equal(chatChange(doc,{...view,controls:view.controls.concat(view.controls)},
    {action:'filter',target:'City',value:'x'}),null);
});

test('comparison windows include the earlier period and respect local day boundaries', () => {
  const now = new Date('2026-04-02T22:00:00Z');
  assert.equal(comparisonDates('last 7 days','Asia/Dhaka',now),'2026-03-27 to 2026-04-02 vs 2026-03-20 to 2026-03-26');
  assert.equal(comparisonDates('this month','UTC',now),'2026-04-01 to 2026-04-02 vs 2026-03-01 to 2026-03-02');
  assert.equal(comparisonDates('unknown','UTC',now),null);
});
