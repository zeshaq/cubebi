import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';

let active, saved, enabled, sources, runs;
const path = '/api/dashboards/1/delivery';

export function attachmentFixture(req,res,url) {
  if (!active || (url!==path && url!==path+'/now')) return false;
  let raw='';
  req.on('data',chunk=>{ raw+=chunk; });
  req.on('end',()=>{
    const reply = value=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
    if (req.method==='GET') return reply({enabled:true,filesEnabled:enabled,emailEnabled:true,aiEnabled:false,delivery:saved});
    const input=JSON.parse(raw);
    assert.equal(req.headers['x-cubebi-ai-provider'],undefined);
    if (req.method==='PUT') {
      assert.equal(input.email,true);
      if (saved) assert.equal(input.fileId,saved.fileId);
      else assert.equal(Object.hasOwn(input,'fileId'),false);
      if (input.file?.format==='csv') assert.deepEqual(input.file,{format:'csv',sources,tiles:sources.map(s=>s.itemId)});
      else if (input.file) assert.deepEqual(input.file,{format:saved?'png':'pdf',sources});
      else assert.equal(input.file,null);
      saved={form:input.form,view:input.view,current:true,state:'active',email:input.email,
        nextRunAt:'2027-02-01T09:00:00Z',fileFormat:input.file?.format??null,fileTiles:input.file?.tiles??null,fileId:input.file?(saved?.fileId??21)+1:null};
      return reply({ok:true});
    }
    assert.equal(req.method,'POST');
    assert.deepEqual(input,{fileId:saved.fileId});
    runs++;
    saved.manual={requestId:'file-1',status:'ok'};
    return reply({ok:true,requestId:saved.manual.requestId});
  });
  return true;
}

export async function attachmentSchedule(page,api,dashboard,stamp,view) {
  const original=new Map(api);
  saved=null;
  enabled=true;
  active=true;
  runs=0;
  const items=dashboard.items.map(item=>({...item,report:{...item.report,version:2}}));
  sources=items.map(item=>({itemId:item.id,reportId:item.report.id,version:2})).sort((a,b)=>a.itemId-b.itemId);
  const me=api.get('/api/me');
  api.set('/api/me',{...me,email:'alex@example.test',downloads:true,permissions:[...me.permissions,'content.download']});
  api.set('/api/dashboards/1',{...dashboard,updated_at:stamp,items});
  const choice='dialog[open] .dashboard-file select';
  const email='dialog[open] input[type=checkbox][aria-describedby]';
  const click=name=>page.click('dialog[open] button',name);
  const open=async()=>{
    await page.click('button[aria-label="Schedule Sales overview"]');
    await page.waitFor(()=>document.querySelector('dialog[open]')?.innerText.includes('Email me'),'Email option');
  };
  const invalid=()=>page.eval(()=>[...document.querySelectorAll('dialog[open] button')]
    .filter(b=>['Save schedule','Run now'].includes(b.textContent.trim())).every(b=>b.disabled));
  try {
    await page.goto('#/dashboards/1?'+view);
    await open();
    assert.equal(await page.count(choice),0);
    await page.click(email);
    assert.equal(await page.eval(s=>document.querySelector(s).value,choice),'');
    await page.choose(choice,'PDF');
    await page.waitFor(()=>document.body.innerText.includes('A sent copy cannot be recalled.'),'irreversible email warning');
    await page.noOverflow();
    assert.ok(await page.eval(()=>document.querySelector('.dashboard-file').innerText.includes('alex@example.test')));
    await checkContrast(page,'Scheduled PDF');
    await click('Save schedule');
    await page.waitFor(()=>document.body.innerText.includes('Run now'),'first file approval');
    assert.equal(saved.fileFormat,'pdf');
    assert.equal(runs,0);
    await click('Run now');
    await page.waitFor(()=>document.body.innerText.includes('Manual run · '),'manual file run');
    assert.equal(runs,1);
    await page.choose(choice,'PNG');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog[open] button')]
      .some(b=>b.textContent.trim()==='Run now' && b.disabled)));
    await click('Save schedule');
    await page.waitFor(()=>document.body.innerText.includes('Schedule activated.'),'change to PNG');
    assert.equal(saved.fileFormat,'png');
    await page.choose(choice,'CSV per visible tile');
    await page.waitFor(()=>document.body.innerText.includes('CSV files in one email'),'CSV attachment count');
    await page.click('dialog[open] .dashboard-csv-list summary');
    const captions=await page.eval(()=>Array.from(document.querySelectorAll('.dashboard-csv-list li'),li=>li.textContent));
    assert.equal(captions.length,sources.length);
    for (const source of sources) assert.ok(captions.some(s=>s.endsWith('tile-'+source.itemId+'.csv')));
    await page.noOverflow();
    await checkContrast(page,'Scheduled CSV');
    assert.ok(await page.eval(()=>{
      const save=document.querySelector('dialog[open] .dialog-actions button:last-child');
      const {top,bottom}=save.getBoundingClientRect();
      return top>=0 && bottom<=window.innerHeight;
    }), 'The open list must leave the Save button on screen');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog[open] button')]
      .some(b=>b.textContent.trim()==='Run now' && b.disabled)));
    await click('Save schedule');
    await page.waitFor(()=>document.body.innerText.includes('Schedule activated.') && document.querySelector('.dashboard-file select')?.value==='csv','save CSV');
    await click('Run now');
    await page.waitFor(()=>document.body.innerText.includes('Manual run · '),'manual CSV run');
    assert.equal(saved.fileFormat,'csv');
    assert.equal(runs,2);
    saved.fileId++;
    await click('Refresh');
    await page.waitFor(()=>document.body.innerText.includes('The saved attachment changed elsewhere'),'stale attachment');
    assert.ok(await invalid());
    await click('Close');
    enabled=false;
    await open();
    assert.ok(await invalid());
    await page.choose(choice,'Reminder only');
    await click('Save schedule');
    await page.waitFor(()=>document.body.innerText.includes('Schedule activated.'),'opt out while disabled');
    assert.equal(saved.fileId,null);
    assert.equal(saved.email,true);
    assert.equal(await page.count(choice),0);
    await click('Close');
    console.log('Dashboard PDF, PNG, CSV preview, send now, stale attachment and disabled removal passed.');
  } finally {
    active=false;
    api.clear();
    for (const [key,value] of original) api.set(key,value);
  }
}
