import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';

let active, saved, provider, shared, runs;
const settingsPath = '/api/dashboards/1/delivery';

export function summaryFixture(req, res, path) {
  if (!active || (path !== settingsPath && path !== settingsPath + '/now')) return false;
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const reply = data => res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(data));
    if (req.method === 'GET') return reply({ enabled:true, emailEnabled:false, aiEnabled:true,
      aiProvider:provider, rowLimit:7, delivery:saved });
    const data = JSON.parse(raw);
    if (req.method === 'PUT') {
      if (data.summary) {
        assert.equal(req.headers['x-cubebi-ai-provider'],provider);
        assert.equal(saved,null);
        assert.deepEqual(Object.keys(data).sort(),['form','summary','updatedAt','view']);
        shared=data.summary;
      } else {
        assert.equal(data.summary,null);
        assert.equal(data.summaryId,saved.summaryId);
        assert.equal(req.headers['x-cubebi-ai-provider'],undefined);
      }
      saved={ form:data.form, view:data.view, email:false, current:true, state:'active',
        nextRunAt:'2027-01-03T09:00:00Z', ...(data.summary && {summaryId:71,aiProvider:provider}) };
      return reply({ok:true});
    }
    assert.equal(req.method,'POST');
    assert.equal(req.headers['x-cubebi-ai-provider'],provider);
    assert.deepEqual(data,{summaryId:71});
    runs++;
    saved.manual = { requestId:'private-summary',status:'ok' };
    return reply({ok:true,requestId:saved.manual.requestId});
  });
  return true;
}

export async function scheduledDashboard(page, api, dashboard, stamp, view) {
  const original = new Map(api);
  active=true;
  saved=null;
  shared=null;
  runs=0;
  provider='deepseek';
  const me=api.get('/api/me');
  const items=dashboard.items.map(item=>({...item,report:{...item.report,version:1}}));
  api.set('/api/me',{...me,role:'developer',downloads:true,permissions:[...me.permissions,'content.write','content.download']});
  api.set('/api/chat/status',{enabled:true,aiProvider:provider,rowLimit:7});
  api.set('/api/dashboards/1',{...dashboard,updated_at:stamp,items});
  const choice='dialog[open] label.inline input[type=checkbox][aria-describedby]';
  const click=name=>page.click('dialog[open] button',name);
  const open=async () => {
    await page.click('button[aria-label="Schedule Sales overview"]');
    await page.waitFor(()=>document.querySelector('dialog[open]')?.innerText.includes('Include a private AI summary'),
      'summary approval');
  };
  try {
    await page.goto('#/dashboards/1?'+view);
    await open();
    assert.equal(await page.eval(s=>document.querySelector(s).checked,choice),false);
    await page.click(choice);
    await page.click('dialog[open] details summary');
    const preview=await page.eval(()=>document.querySelector('dialog[open] details[open]').innerText);
    assert.match(preview,/DeepSeek/);
    assert.match(preview,/sales\.revenue/);
    assert.match(preview,/last 90 days/i);
    assert.doesNotMatch(preview,/reportId|itemId|ORD-1001|Comparison dates/);
    await page.noOverflow();
    await checkContrast(page,'Dashboard summary preview');
    await click('Save schedule');
    await page.waitFor(()=>document.body.innerText.includes('Run now'),'approved dashboard');
    assert.equal(runs,0);
    assert.equal(saved.view,view);
    assert.deepEqual(shared.sources,items.map(i=>({itemId:i.id,reportId:i.report.id,version:1})));
    assert.deepEqual(shared.dashboard.tiles,items.map(i=>i.report.name));
    assert.ok(shared.dashboard.fields.every(names=>names.length));
    assert.doesNotMatch(JSON.stringify(shared.dashboard),/reportId|itemId|measures|ORD-1001|Comparison dates/);
    await click('Run now');
    await page.waitFor(()=>document.body.innerText.includes('Manual run · '),'manual summary run');
    assert.equal(runs,1);
    await click('Close');
    provider='anthropic';
    await open();
    await page.waitFor(()=>document.body.innerText.includes('The AI provider changed'),'review provider change');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog[open] button')].filter(b=>
      ['Save schedule','Run now'].includes(b.textContent.trim())).every(b=>b.disabled)));
    await page.click(choice);
    await click('Save schedule');
    await page.waitFor(()=>document.body.innerText.includes('Schedule activated.'),'removed summary');
    assert.equal(saved.summaryId,undefined);
    await click('Close');
    const answerText='Web sales grew fastest over the last 90 days. Check the weekly trend for a slowdown in stores.';
    const item={id:88,kind:'dashboard_ready',object:{kind:'dashboard',id:1,name:dashboard.name},
      detail:{view},readAt:stamp,updatedAt:stamp,summaryAvailable:true,count:1};
    api.set('/api/inbox',{viewAs:false,items:[item,{...item,id:87,summaryAvailable:false}]});
    api.set('/api/inbox/88/answer',{answer:answerText,answeredAt:stamp});
    const start=page.requests.length;
    await page.goto('#/inbox');
    await page.waitFor(()=>document.body.innerText.includes('Read summary'),'summary in Inbox');
    assert.equal((await page.texts('.inbox-dashboard-row button')).filter(name=>name==='Read summary').length,1);
    assert.equal(await page.count('.inbox-answer'),0);
    assert.ok(!JSON.stringify(page.requests.slice(start)).includes('/inbox/88/answer'));
    await page.click('.inbox-dashboard-row button','Read summary');
    await page.waitFor(()=>document.querySelector('.inbox-answer')?.textContent.includes('Web sales grew'),'read summary');
    assert.ok(await page.eval(()=>!!document.querySelector('.inbox-dashboard-row .inbox-answer ~ [role=group]')));
    await page.noOverflow();
    await page.click('.inbox-dashboard-row button','Hide summary');
    assert.equal(await page.count('.inbox-answer'),0);
    console.log('Dashboard preview, explicit consent, provider change and private summary above downloads passed.');
  } finally {
    active=false;
    api.clear();
    for (const [key,value] of original) api.set(key,value);
  }
}
