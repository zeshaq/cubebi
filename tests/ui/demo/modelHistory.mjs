import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';
import { conflictJourney, conflictReply } from './modelConflict.mjs';
import { modelIssueJourney } from './modelLocations.mjs';

const current = 'views:\n  - name: sales\n    title: Sales by region\n    description: Orders, revenue and margin by region.\n';
const earlier = current.replace('Sales by region','Monthly sales').replace('by region.', 'by month.');
let active;
export function modelHistoryFixture(req,res,url) {
  if (!active || url.pathname !== '/api/admin/model-drafts/sales') return false;
  const reply = data=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
  const {revision, yaml, ahead}=active;
  if (active.conflict) {
    const send = (code, data) => res.writeHead(code, {'content-type':'application/json'}).end(JSON.stringify(data));
    let text = '';
    req.on('data', chunk => { text += chunk; });
    req.on('end', () => conflictReply(active, req.method, text && JSON.parse(text), send, current));
    return true;
  }
  if (req.method==='GET') {
    if (!url.search) {
      reply({revision,yaml,original:current});
    } else if (url.searchParams.has('history')) {
      active.lists++;
      const before = Number(url.searchParams.get('before')) || revision+1+Number(ahead);
      const revisions=Array.from({length:Math.min(20,before-1)},(_,i)=>{
        const n=before-i-1;
        return {revision:n,author:n===1?null:n%2?'alex':'morgan',createdAt:'2027-01-'+String(n).padStart(2,'0')+'T10:00:00Z'};
      });
      reply({revisions,nextBefore:before>21?before-20:null});
    } else {
      const number=Number(url.searchParams.get('revision'));
      active.reads.push(number);
      reply({revision:active.mismatch?number+1:number,yaml:number===revision?yaml:number===21?current:earlier});
    }
    return true;
  }
  let raw='';
  req.on('data',chunk=>{raw+=chunk;});
  req.on('end',()=>{
    if (active.issue) {
      active.issue.methods.push(req.method);
      assert.equal(JSON.parse(raw).revision,revision);
      res.writeHead(active.issue.status,{'content-type':'application/json'}).end(JSON.stringify({error:active.issue.error}));
      return;
    }
    assert.deepEqual(JSON.parse(raw),{revision:21,yaml:earlier});
    active.writes.push(req.method);
    if(req.method==='PUT') {
      active.yaml=earlier;
      active.revision++;
    }
    reply({revision:active.revision,yaml:earlier,removed:[],added:[],affected:[],affectedDetails:{},
      certified:{checked:2,affected:[],reviewRequired:false}});
  });
  return true;
}

export async function modelHistoryJourney(page,api) {
  const me=api.get('/api/me');
  active={revision:21,yaml:current,ahead:false,mismatch:false,lists:0,reads:[],writes:[]};
  api.set('/api/me',{...me,role:'admin',permissions:[...me.permissions,'admin']});
  const toggle=()=>page.click('.model-history > summary');
  const review=n=>page.click(`button[aria-label="Review revision ${n}"]`);
  const action=name=>page.click('.model-history button',name);
  const wait=text=>page.waitFor(t=>document.body.innerText.includes(t),text,{args:[text]});
  const value=()=>page.eval(()=>document.querySelector('#model-editor-yaml').value);
  const list=()=>page.waitFor(()=>document.querySelectorAll('.model-history li').length===20,'twenty revisions');
  try {
    await page.goto('#/model-editor');
    await wait('Revision 21 · Saved');
    assert.equal(active.lists,0);
    await toggle();
    await list();
    assert.deepEqual(active.reads,[]);
    await review(21);
    await wait('Identical to saved revision 21.');
    assert.equal(await page.count('.model-history-review button'),0);
    await action('Older');
    await wait('Unknown author');
    assert.equal(await page.count('.model-history li'),1);
    await action('Newer');
    await list();
    active.mismatch=true;
    await review(20);
    await wait('Revision data does not match');
    assert.equal(await page.count('.model-history-review'),0);
    active.mismatch=false;
    await action('Retry');
    await wait('+2 added · −2 removed');
    assert.ok(await page.eval(()=>document.querySelector('.model-history li[aria-current] strong')?.innerText==='Revision 20'));
    assert.ok(await page.eval(()=>{
      const diff=document.querySelector('[aria-label="YAML line changes"]');
      return diff.scrollWidth<=diff.clientWidth;
    }));
    const text=await page.eval(()=>document.querySelector('[aria-label="YAML line changes"]').innerText);
    assert.match(text,/− 3 +title: Sales by region/);
    assert.match(text,/\+ 3 +title: Monthly sales/);
    assert.equal(await value(),current);
    await page.noOverflow();
    await checkContrast(page,'Model draft comparison');
    await page.click('.model-history-review summary');
    assert.equal(await page.eval(()=>document.querySelector('.model-history-review details pre').textContent),earlier);
    await page.fill('#model-editor-yaml','unsaved');
    page.onDialog='dismiss';
    await action('Use this revision');
    assert.equal(await value(),'unsaved');
    assert.ok(page.dialogs.at(-1).includes('Discard unsaved edits'));
    page.onDialog='accept';
    await action('Use this revision');
    page.onDialog=null;
    await wait('Revision 20 loaded as unsaved text.');
    assert.equal(await value(),earlier);
    assert.equal(await page.count('.model-history[open]'),0);
    assert.deepEqual(active.writes,[]);
    assert.ok(await page.eval(()=>[...document.querySelectorAll('button')]
      .find(b=>b.innerText.trim()==='Download saved YAML').disabled));
    await page.click('button','Validate');
    await wait('Changes remain unsaved.');
    assert.deepEqual(active.writes,['POST']);
    await page.click('button','Save draft');
    await wait('Revision 22 · Saved');
    assert.deepEqual(active.writes,['POST','PUT']);
    active.ahead=true;
    await toggle();
    await wait('A newer draft is available.');
    await review(21);
    await wait('YAML lines compared with saved revision 22');
    assert.ok(await page.eval(()=>document.querySelector('.model-history-review button').disabled));
    await toggle();
    assert.deepEqual(active.writes,['POST','PUT']);
    await page.noOverflow();
    await modelIssueJourney(page, active);
    await conflictJourney(page, active);
    console.log('Model history paging, comparison, mismatched response, unsaved edit protection and explicit save passed.');
  } finally {
    page.onDialog=null;
    active=null;
    api.set('/api/me',me);
  }
}
