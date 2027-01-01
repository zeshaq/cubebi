import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';

const target = '/api/dashboards/1/delivery';
const morgan = { username: 'morgan', sub: 'd14901ac-2700-4c29-a924-94fa6122eb37' };
let active;

export function readerFixture(req, res, url) {
  if (!active) return false;
  const path = url.pathname;
  const reply = body => res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(body));
  if (path === '/api/people') {
    assert.equal(req.method, 'GET');
    const name = url.searchParams.get('username');
    reply(name === 'morgan' ? [morgan] : name === 'alex' ? [{username:'alex',sub:'test'}] : []);
    return true;
  }
  if (![target, target+'/now', '/api/inbox/94/leave'].includes(path)) return false;
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const {saved} = active;
    if (req.method === 'GET') return reply({
      enabled:true, readersEnabled:true, emailEnabled:false, filesEnabled:false, aiEnabled:false, delivery:saved,
    });
    const body=JSON.parse(raw);
    if (req.method === 'PUT') {
      if (saved) {
        assert.deepEqual(body.readers, []);
        assert.equal(body.readerId, saved.readerId);
      } else {
        assert.deepEqual(body.readers, [morgan]);
        assert.equal(body.readerId,undefined);
      }
      assert.equal(body.view,active.view);
      assert.equal(body.email,undefined);
      active.saved={form:body.form,view:body.view,current:true,state:'active',email:false,
        nextRunAt:'2027-02-01T09:00:00Z',readerId:saved?null:34,readers:body.readers};
      return reply({ok:true});
    }
    assert.equal(req.method,'POST');
    if (path===target+'/now') {
      assert.deepEqual(body,{readerId:saved.readerId});
      saved.manual={requestId:'shared-1',status:'ok'};
      return reply({requestId:saved.manual.requestId,ok:true});
    }
    assert.equal(path,'/api/inbox/94/leave');
    assert.deepEqual(body,{});
    active.left++;
    active.api.set('/api/inbox',{viewAs:false,items:[]});
    res.writeHead(204).end();
  });
  return true;
}

export async function readerSchedule(page,api,dashboard,stamp,view) {
  const original = new Map(api);
  active={api,view,saved:null,left:0};
  const me=api.get('/api/me');
  api.set('/api/me',{...me,role:'developer',username:'alex',sub:'test',downloads:true,
    permissions:[...me.permissions,'content.write','content.download']});
  api.set('/api/dashboards/1',{...dashboard,updated_at:stamp});
  const click=name=>page.click('dialog[open] button',name);
  const wait=message=>page.waitFor(text=>document.body.innerText.includes(text),message,{args:[message]});
  const open=async()=>{
    await page.click('button[aria-label="Schedule Sales overview"]');
    await wait('Other Inbox recipients');
  };
  const find=async name=>{
    await page.fill('.dashboard-readers input',name);
    await click('Find');
  };
  try {
    await page.goto('#/dashboards/1?'+view);
    await open();
    await page.click('.dashboard-reader-options summary');
    await find('alex');
    await wait('You already receive this delivery.');
    await find('unknown');
    await wait('No matching username found.');
    await find('morgan');
    await click('Add');
    await wait('1 of 19');
    assert.equal(await page.count('.dashboard-readers li'),1);
    assert.equal(active.saved,null);
    await page.noOverflow();
    await checkContrast(page,'Dashboard Inbox recipients');
    await find('morgan');
    await wait('This person is already on the list.');
    await click('Save schedule');
    await wait('Run now');
    assert.deepEqual(active.saved.readers,[morgan]);
    await click('Run now');
    await wait('Manual run · ');
    active.saved.readerId++;
    await click('Refresh');
    await wait('The recipient list changed.');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog[open] button')]
      .filter(b=>['Save schedule','Run now'].includes(b.textContent.trim())).every(b=>b.disabled)));
    await click('Close');
    await open();
    await page.click('.dashboard-readers li button');
    await wait('Save changes before running.');
    await click('Save schedule');
    await wait('Schedule activated.');
    assert.deepEqual(active.saved.readers,[]);
    await click('Close');

    api.set('/api/inbox',{viewAs:false,items:[{
      id:94,kind:'dashboard_ready',sharedSchedule:true,count:1,updatedAt:stamp,readAt:stamp,
      object:{kind:'dashboard',id:1,name:dashboard.name},summaryAvailable:true,detail:{view},
    }]});
    await page.goto('#/inbox');
    await wait('Leave schedule');
    const row='.inbox-dashboard-row';
    assert.deepEqual(await page.eval(s=>[...document.querySelectorAll(s+' button')].map(b=>b.textContent),row),['Leave schedule']);
    assert.equal(await page.eval(s=>document.querySelector(s+' a').getAttribute('href'),row),'#/dashboards/1');
    await page.noOverflow();
    await page.click(row+' button','Leave schedule');
    await wait('even if they recreate the schedule');
    await click('Cancel');
    assert.equal(active.left,0);
    await page.click(row+' button','Leave schedule');
    await click('Leave schedule');
    await page.waitFor(()=>!document.querySelector('dialog[open], .inbox-dashboard-row'),'leave confirmation');
    assert.equal(active.left,1);
    console.log('Dashboard recipient lookup, stale list, removal, clean Inbox links and leaving passed.');
  } finally {
    active=null;
    api.clear();
    for (const [key,value] of original) api.set(key,value);
  }
}
