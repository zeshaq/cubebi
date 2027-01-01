import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';

const path = '/api/chat/schedule';
const prompt = 'Which product categories grew the most last month?';
let delivery, enabled, provider, runs;

export function questionFixture(req, res, url) {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  return req.on('end', () => {
    const reply = data => res.writeHead(200, { 'content-type':'application/json' }).end(JSON.stringify(data));
    if (req.method === 'GET') {
      return reply({ enabled, ...(enabled && {aiProvider:provider, rowLimit:7}),
        delivery: !enabled && delivery ? {...delivery,prompt:null} : delivery });
    }
    if (req.method === 'DELETE') {
      assert.equal(url.searchParams.get('id'),String(delivery.id));
      assert.equal(raw,'');
      delivery=null;
      return reply({ok:true,cancelled:false});
    }
    assert.ok(enabled);
    assert.equal(req.headers['x-cubebi-ai-provider'],provider);
    const data=JSON.parse(raw);
    if (req.method === 'PUT') {
      assert.deepEqual(Object.keys(data).sort(),['form','id','prompt']);
      assert.equal(data.id,delivery?.id ?? null);
      assert.equal(data.prompt,prompt);
      assert.equal(data.form.every,'month');
      delivery={...data,id:(delivery?.id ?? 20)+1,aiProvider:provider,state:'active',current:true,
        busy:false,recent:false,manual:null,nextRunAt:'2027-02-01T09:00:00Z'};
      return reply({ok:true});
    }
    assert.equal(req.method,'POST');
    assert.equal(url.pathname,path+'/now');
    assert.deepEqual(data,{id:delivery.id});
    assert.equal(delivery.aiProvider,provider);
    runs++;
    delivery.manual={requestId:'run-question',status:'ok'};
    delivery.lastStatus='ok';
    return reply({ok:true,requestId:delivery.manual.requestId});
  });
}

export async function scheduledQuestion(page, api) {
  const me=api.get('/api/me'), inbox=api.get('/api/inbox'), status=api.get('/api/chat/status');
  delivery=null;
  enabled=true;
  provider='deepseek';
  runs=0;
  api.set('/api/me',{...me,role:'developer',permissions:[...me.permissions,'content.write']});
  api.set('/api/chat/status',{enabled:true,aiProvider:provider,rowLimit:7,canScheduleQuestion:true});
  const click=name=>page.click('dialog[open] button',name);
  const open=async () => {
    await page.click('button','Schedule question');
    await page.waitFor(()=>document.querySelector('dialog[open] textarea:not(:disabled)'), 'question editor');
  };
  try {
    await page.goto('#/chat');
    await page.fill('.chat textarea','A private unsent draft');
    const start=page.requests.length;
    await open();
    assert.equal(await page.eval(()=>document.querySelector('dialog[open] textarea').value),'');
    const text=await page.text('dialog[open]');
    for (const words of ['DeepSeek','7 rows per query','24 hours','No chat history']) assert.ok(text.includes(words),words);
    await page.choose('dialog[open] select[name=frequency]','Monthly');
    await page.fill('dialog[open] textarea',prompt);
    await page.noOverflow();
    await checkContrast(page,'Recurring Chat question');
    await click('Save schedule');
    await page.waitFor(()=>document.querySelector('dialog[open]')?.innerText.includes('Schedule saved.'),'question saved');
    assert.equal(delivery.id,21);
    assert.equal(runs,0);
    await click('Run now');
    await page.waitFor(()=>document.querySelector('dialog[open]')?.innerText.includes('finished successfully'),'manual question complete');
    assert.equal(runs,1);
    await click('Close');
    assert.equal(await page.eval(()=>document.querySelector('.chat textarea').value),'A private unsent draft');
    assert.ok(!page.requests.slice(start).some(r=>r.path.startsWith('/api/threads')));
    provider='anthropic';
    await open();
    assert.ok((await page.text('dialog[open]')).includes('This schedule was saved for DeepSeek'));
    assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Run now').disabled));
    await page.press('Escape');
    await page.waitFor(()=>!document.querySelector('dialog[open]'),'close schedule');
    assert.equal(await page.eval(()=>document.activeElement?.textContent),'Schedule question');
    const updatedAt='2027-01-01T09:00:01Z';
    api.set('/api/inbox',{viewAs:false,hasQuestion:true,items:[
      {kind:'chat_answer',id:82,available:true,object:null,updatedAt,readAt:updatedAt},
      {kind:'chat_answer',id:81,available:false,object:null,updatedAt,readAt:updatedAt},
    ]});
    api.set('/api/inbox/82/answer',{answer:'Travel accessories had the largest increase.',answeredAt:updatedAt});
    await page.goto('#/inbox');
    await page.waitFor(()=>document.body.innerText.includes('Scheduled question answered'),'question in Inbox');
    assert.equal(await page.count('.inbox-answer-row'),1);
    assert.ok(!await page.eval(()=>document.body.innerText.includes('Travel accessories')));
    await page.click('.inbox-answer-row button','Read answer');
    await page.waitFor(()=>document.body.innerText.includes('Travel accessories'),'private answer');
    await page.noOverflow();
    await page.click('.inbox-answer-row button','Hide answer');
    assert.equal(await page.count('.inbox-answer'),0);
    await page.click('.inbox-answer-row button','Read answer');
    await page.waitFor(()=>document.body.innerText.includes('Travel accessories'),'answer reopened');
    enabled=false;
    await page.click('button','Schedule question');
    await page.waitFor(()=>document.body.innerText.includes('You can still remove your schedule.'),'disabled question');
    assert.equal(await page.count('dialog[open] textarea'),0);
    assert.equal(await page.count('.inbox-answer'),0);
    await click('Remove schedule');
    await click('Remove schedule');
    await page.waitFor(()=>document.body.innerText.includes('Schedule removed.'),'question removed');
    assert.equal(delivery,null);
    api.set('/api/inbox',{viewAs:false,items:api.get('/api/inbox').items.map(item=>({...item,available:false}))});
    await click('Close');
    await page.waitFor(()=>!document.body.innerText.includes('Schedule question') &&
      !document.body.innerText.includes('Read answer'),'removed question unavailable');
    console.log('Recurring question, provider change, private Inbox read and disabled removal passed.');
  } finally {
    api.set('/api/me',me);
    api.set('/api/chat/status',status);
    api.set('/api/inbox',inbox);
    api.delete('/api/inbox/82/answer');
  }
}
