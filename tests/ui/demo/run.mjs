import { signOutChecks } from './signOut.mjs';
import { navigationChecks, startupChecks } from './startup.mjs';
import { releaseDashboard } from './releaseDashboard.mjs';
import { chartFit } from './chartFit.mjs';
import { dashboardOutput } from './dashboardOutput.mjs';
import { modelHistoryFixture, modelHistoryJourney } from './modelHistory.mjs';
import { readerFixture, readerSchedule } from './dashboardReaders.mjs';
import { attachmentFixture, attachmentSchedule } from './dashboardAttachments.mjs';
import { scheduledDashboard, summaryFixture } from './dashboardSummary.mjs';
import { questionFixture, scheduledQuestion } from './chatSchedule.mjs';
import { chatFixture, chatJourney, chatActionsJourney } from './chat.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import assert from 'node:assert/strict';
import { assertAccessible } from '../accessibility.mjs';
import { filteredTileCsv } from './tile-csv.mjs';
import { demoJourney } from './journey.mjs';
import { visual } from './visual.mjs';
import { checkContrast } from './contrast.mjs';
import { Browser } from '../driver.mjs';
import { retailJourney } from './retail.mjs';
import { cubes, dashboard, printCategories, regional, result, tabbed } from './fixture.mjs';

let alerts = [];
let draftPreviewResponse = null;
const aiChecks = [];
let checked = 0;
const loads = [];
const read = [];
let answerReads = 0;
const copies = [];
const me = { username: 'demo-viewer', displayName: 'Demo Viewer', role: 'viewer', sub: 'test',
  permissions: ['content.read', 'cube.meta', 'cube.query'], groups: [] };
const api = new Map([
  ['/api/chat/status', { enabled: false }],
  ['/api/inbox/unread', { count: 0, viewAs: false }], ['/api/inbox', { items: [], viewAs: false }],
  ['/api/folders', []], ['/api/me', me], ['/api/dashboards', [dashboard]], ['/api/dashboards/1', dashboard],
  ['/api/dashboards/2', regional], ['/api/dashboards/2/presets', []],
  ['/api/dashboard-links/category-detail', { id: dashboard.id, name: dashboard.name }],
  ['/api/dashboards/1/presets', []], ['/api/reports', dashboard.items.map(t => t.report)],
  ['/cubejs-api/v1/meta', { cubes }],
]);

for (const { report } of dashboard.items) api.set('/api/reports/' + report.id, report);
const record = {id:'9007199254740993',at:'2026-12-24T09:00:00Z',api_type:'rest',user_sub:'subject',username:'Ada',status:'success',event:'Load Request Success',request_id:'request-abcdef',db_type:'postgres',duration_ms:40,queue_wait_ms:0,cache_hit:false,used_pre_aggregations:true,query:{measures:['sales.revenue']},sql:'SELECT x FROM demo',error:null};
let queryId;
api.set('/api/query-log', [record]);
api.set('/api/admin/ai/usage', { limits: {userDailyUsd:2,globalMonthlyUsd:25}, retentionDays:30, rowLimit:7,
  items:[{day:'2026-12-23',user:'demo-user',calls:2,input:30,read:60,write:10,cost:0.000032,unknown:1}] });
api.set('/api/admin/jobs', { items: [{ id: 42, kind: 'report.run', owner: 'Sam', status: 'failed',
  reason: 'render', startedAt: record.at, endedAt: record.at, durationMs: 0, attempt: 1, childCount: 0, scheduleId: null }], next: null });
api.set('/api/admin/ai', { enabled: true, aiProvider: 'deepseek' });
api.set('/api/admin/usage', {});
api.set('/api/query-performance', { asOf: record.at, total: 3, successes: 2, errors: 1, accelerated: 2, p50Ms: 30, p95Ms: 39,
  slowest: [{ id: record.id, at: record.at, apiType: 'rest', durationMs: 40, status: 'success', accelerated: true }] });
let schedule = null;
let dashboardDelivery=null;
let dashboardDeliveryEnabled=true;
let reminderEnabled=true;
const deliveryView='range=last%2090%20days';
const dashboardStamp='2026-12-31T11:00:00.000Z';
const modelYaml = 'views:\n  - name: sales\n';
const editedModelYaml = modelYaml + '    title: Regional sales\n';
const modelCursor = { kind: 'report', id: 307 };
const modelRequests = [];
const exportYaml = '# Sales view\nviews:\n  - name: "sales"\n';
let modelRevision = 0;
let validatedYaml = modelYaml;
let bundledView = modelYaml;
let formattedView = exportYaml;
let review;
const fingerprint = 'a'.repeat(64);
let startupReply;
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  if (startupReply?.(url, res)) return;
  if (modelHistoryFixture(req,res,url)) return;
  if (path === '/api/admin/model-drafts/sales') {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    return req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      modelRequests.push({ method: req.method, body });
      if (req.method === 'PUT') modelRevision++;
      const paged = req.method === 'POST' && body.yaml === editedModelYaml;
      const last = paged && body.after;
      if (body.review) {
        const status = { submit: 'submitted', approve: 'approved', publish: 'published' }[body.review.action];
        review = { status, canReview: false, fingerprint };
      }
      if (review && req.method === 'POST') {
        return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({
          original: bundledView, yaml: validatedYaml, revision: modelRevision, exportYaml: formattedView,
          review, added: [], removed: [], affected: [], affectedDetails: {}, certified: { checked: 2, affected: [] },
        }));
      }
      return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({
        original: bundledView, yaml: modelYaml, revision: modelRevision, removed: ['sales.revenue', 'sales.city'], added: [],
        ...(req.method !== 'GET' && { previewMembers: [
          { draft:'sales.net_sales', live:'sales.revenue' },
          { draft:'sales.item', live:'sales.product' },
          { draft:'sales.purchased', live:'sales.ordered_at' },
          { draft:'sales.missing', live:'sales.no_longer_available' },
        ] }),
        certified: req.method === 'PUT' ? { checked: 7, affected: [], reviewRequired: false }
          : req.method === 'POST' && modelRevision === 0 ? {
            checked: 7, reviewRequired: true, affected: [
              { name: 'market-totals', members: ['sales.revenue', 'sales.city'] },
              { name: 'delivery-areas', members: ['sales.city'] },
            ],
          } : undefined,
        ...(req.method === 'POST' && { yaml: paged ? body.yaml : validatedYaml, exportYaml: formattedView }),
        affected: last ? [{ kind: 'report', id: 411 },{kind:'sql-review',id:9},{kind:'sql-review',id:12}]
          : [{kind:'alert',id:7},{kind:'dashboard',id:4},{kind:'dashboard',id:6},...Array.from({ length: 98 }, (_, i) =>
              paged && i === 97 ? modelCursor : {kind:'report',id:i+1})],
        affectedDetails: last ? { 'report:411': {members:['sales.city'],activeDeliveries:0}, 'sql-review:9': {members:[],activeDeliveries:0,possibleMembers:['sales.city','sales.revenue']},
          'sql-review:12': {members:[],activeDeliveries:0} } : {
          'alert:7': {reportId:8,members:['sales.city']},
          'dashboard:4': {members:['sales.city','sales.revenue'],activeDeliveries:2},
          'dashboard:6': {members:[],activeDeliveries:1,sqlReportIds:[9,12,15,16,21],sqlReportCount:7},
          'report:1': {members:['sales.revenue'],activeDeliveries:1},
          'report:3': {
            members:['sales.city','sales.revenue'], formulaMembers:['sales.revenue'],
            topNMembers:['sales.city','sales.revenue'], activeDeliveries:0,
          },
          'report:4': {members:[],possibleMembers:['sales.city'],activeDeliveries:0},
        },
        affectedTruncated: req.method === 'POST' && !last,
        ...(paged && { affectedNext: last ? null : modelCursor })
      }));
    });
  }
  if (readerFixture(req,res,url)) return;
  if (attachmentFixture(req,res,path)) return;
  if (summaryFixture(req,res,path)) return;
  if (path === '/api/dashboards/1/delivery' || path === '/api/dashboards/1/delivery/now') {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    return req.on('end', () => {
      assert.equal(req.headers['x-cubebi-ai-provider'],undefined);
      const answer = data => res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(data));
      if (req.method === 'PUT') {
        const body=JSON.parse(raw);
        const calendar=dashboardDelivery ? {every:'month',day:31} : {every:'week',days:[1,5]};
        assert.deepEqual(body,{form:{...calendar,time:'09:00',timeZone:'UTC'},view:reminderEnabled?deliveryView:'',
          email:!!dashboardDelivery && reminderEnabled,updatedAt:dashboardStamp});
        dashboardDelivery = {form:body.form, email:body.email, view:body.view, current:true, state:'active', nextRunAt:'2027-01-02T09:00:00Z'};
        return answer({ok:true});
      }
      if (req.method === 'POST') {
        assert.deepEqual(JSON.parse(raw),{});
        assert.equal(path,'/api/dashboards/1/delivery/now');
        dashboardDelivery.manual = {requestId:'manual-dashboard',status:'ok'};
        dashboardDelivery.lastStatus = 'ok';
        return answer({ok:true,requestId:'manual-dashboard'});
      }
      if (req.method === 'DELETE') {
        dashboardDelivery=null;
        return answer({ok:true,cancelled:false});
      }
      return answer({enabled:dashboardDeliveryEnabled,emailEnabled:reminderEnabled,delivery:dashboardDelivery});
    });
  }
  if (/^\/api\/reports\/\d+\/delivery(\/now)?$/.test(path)) {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    return req.on('end', () => {
      if (req.method === 'PUT') {
        const body = JSON.parse(raw);
        if (body.condition) {
          assert.equal(body.reportVersion,4);
          assert.equal(body.email,false);
          assert.deepEqual(body.condition,{measure:'sales.revenue',rule:{kind:'level',is:'above',line:-1.5}});
        } else assert.ok(!Object.hasOwn(body,'reportVersion'));
        if (schedule?.conditionId && !body.condition) assert.equal(body.removeConditionId,schedule.conditionId);
        else assert.ok(!Object.hasOwn(body,'removeConditionId'));
        schedule = { ...body, conditionId:body.condition ? 29 : null, conditionCurrent:body.condition ? true : null,
          aiProvider: req.headers['x-cubebi-ai-provider'], state:'active', nextRunAt:'2026-12-31T09:00:00Z' };
      }
      if (req.method === 'POST') {
        if (schedule.prompt) assert.equal(req.headers['x-cubebi-ai-provider'], 'deepseek');
        schedule.lastStatus = 'queued';
        schedule.manual = { requestId: 'manual-1', status: 'queued' };
        return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({ok:true,requestId:'manual-1'}));
      }
      if (req.method === 'DELETE') {
        assert.equal(schedule.manual.status, 'queued');
        schedule = null;
        return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({ok:true,cancelled:true}));
      }
      res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({emailEnabled:true, aiEnabled:true, aiProvider:'deepseek', rowLimit:7, reportVersion:4, conditionMeasures:['sales.revenue'], delivery:schedule}));
    });
  }
  if (path === '/api/chat/schedule' || path === '/api/chat/schedule/now') return questionFixture(req,res,url);
  if (path.startsWith('/api/threads')) return chatFixture(req, res, path, api.get('/api/chat/status').aiProvider);
  if (path === '/api/admin/ai/check' && req.method === 'POST') {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    return req.on('end', () => {
      assert.equal(req.headers['x-cubebi-ai-provider'], 'deepseek');
      aiChecks.push(JSON.parse(data || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ answer: 'Revenue by region' }));
    });
  }
  if (path === '/api/reports/7/alerts/15/check' && req.method === 'POST') {
    if (checked === 2) {
      return res.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Report changed' }));
    }
    const latest = { checkedAt: `2026-12-15T10:0${checked}:00.000Z`, answer: 'holds', fired: checked++ === 0 };
    const checks = [latest, ...(alerts[0].checks || [])];
    alerts[0].checks = checks;
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      ...latest, timeZone: 'UTC', checks,
      numbers: { period: '2026-12-14T00:00:00.000', value: 135 },
    }));
  }
  if ((req.method === 'POST' && ['/api/reports', '/api/workbooks/99/duplicate'].includes(path)) ||
      (req.method === 'PUT' && path === '/api/dashboards/80/draft')) {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    return req.on('end', () => {
      copies.push({ path, body: JSON.parse(data) });
      res.writeHead(req.method === 'PUT' ? 200 : 201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 101 }));
    });
  }
  if(path.startsWith('/api/reports/7/alerts')){
    if(req.method==='DELETE'){alerts=[];return res.writeHead(204).end()}
    if (req.method === 'PUT' && path === '/api/reports/7/alerts/15') {
      let body = '';
      req.on('data', chunk => body += chunk);
      return req.on('end', () => {
        const { schedule: form } = JSON.parse(body);
        const schedule = form && {
          form, state: 'active', reason: '', nextRunAt: '2026-12-16T09:00:00.000Z',
          checks: [{checkedAt:'2026-12-15T09:00:00.000Z',answer:'holds',fired:true}],
        };
        alerts[0].schedule = schedule;
        res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({schedule}));
      });
    }
    if(req.method==='POST'){
      let data='';
      req.on('data',d=>data+=d);
      return req.on('end',()=>{
        const item={id:15,...JSON.parse(data)};
        alerts.push(item);
        res.writeHead(201,{'content-type':'application/json'}).end(JSON.stringify(item));
      });
    }
    return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({items:alerts,measures:['sales.revenue'],reason:null,viewAs:false,schedulingEnabled:true}));
  }

  if (path === '/api/inbox/read' && req.method === 'POST') {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    return req.on('end', () => {
      read.push(JSON.parse(data));
      api.get('/api/inbox/unread').count = read.at(-1).ids ? Math.max(0,api.get('/api/inbox/unread').count - 1) : 0;
      res.writeHead(204).end();
    });
  }
  if (path === '/favicon.ico') return res.writeHead(204).end();
  if (api.has(path) || path === '/cubejs-api/v1/load') {
    if (path === '/api/inbox/8/answer') answerReads++;
    let body = api.get(path);
    if (path === '/api/reports' && url.searchParams.get('usage') === '1') body = body.map(r => ({ ...r, dashboards: [{ id: 1, name: dashboard.name }] }));
    if (path === '/api/query-log') queryId = url.searchParams.get('id');
    if (path === '/api/admin/usage') {
      const days = Number(url.searchParams.get('days'));
      body = { days, retentionDays: 14, asOf: record.at,
        series: Array.from({ length: days }, (_, i) => ({
          day: new Date(Date.parse(record.at) - (days - 1 - i) * 86400000).toISOString().slice(0, 10),
          queries: i, errors: i % 2, events: i + 2, denials: 1, calls: 2, tokens: 111, costUsd: 0.05, unpriced: 1,
        })) };
    }
    if (path === '/api/query-performance') {
      const hours = Number(url.searchParams.get('hours'));
      const length = hours === 168 ? 7 : 24;
      body = { ...body, hours, series: Array.from({ length }, (_, i) => ({
        at: new Date(Date.parse(record.at) - (length - i) * hours / length * 3600000),
        total: i === 3 ? 2 : i === 4 ? 1 : 0, errors: i === 4 ? 1 : 0,
      })) };
    }
    if (!body) {
      const query = JSON.parse(url.searchParams.get('query'));
      loads.push(query);
      if (draftPreviewResponse === 'deny') {
        return res.writeHead(403, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ error: 'Not allowed for your role' }));
      }
      body = result(query, api.get('/api/dashboards/3') === tabbed ? printCategories : undefined);
      if (draftPreviewResponse === 'empty') body.results[0].data = [];
      if (draftPreviewResponse === 'latest') {
        // Return only the qualified time key with more rows than the client should display.
        body.results[0].data.reverse();
        for (const row of body.results[0].data) delete row['sales.ordered_at'];
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  }
  const file = path === '/' ? '/index.html' : path;
  if (/^\/(assets\/)?[\w.-]+\.(html|js|css|ico|svg|woff2)$/.test(file)) {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
    return res.end(readFileSync('/client' + file));
  }
  throw new Error('Unexpected request to ' + path);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = new Browser({ base: 'http://127.0.0.1:' + server.address().port, home: '/tmp/ui' });
let page;
try {
  console.log(await browser.start());
  page = await browser.newPage({ theme: 'light', width: 'desktop' });
  if (process.argv.includes('--release')) {
    await startupChecks(page, loads, handler => { startupReply = handler; });
    await navigationChecks(page, handler => { startupReply = handler; }, me);
    await browser.closePage(page);
    startupReply = undefined;
    loads.length = 0;
    page = await browser.newPage({ theme: 'light', width: 'desktop' });
    for (const theme of ['light', 'dark']) for (const width of ['desktop', 'narrow']) {
      await page.setWidth(width);
      await page.setTheme(theme);
      await releaseDashboard(page, api, loads);
      console.log(theme, width, 'dashboard release checks passed');
    }
  } else {
    await signOutChecks(page, handler => { startupReply = handler; });
    await journey();
  }
  assert.deepEqual(page.problems, []);
} catch (e) {
  if (page) console.error(page.problems);
  throw e;
} finally {
  await browser.stop();
  server.close();
}

async function journey() {
  const heading = name => ['heading', name];
  for (const [theme, width] of [['light', 'desktop'], ['dark', 'narrow']]) {
    const journeyStart = page.requests.length;
    await page.setWidth(width);
    await page.setTheme(theme);
    await page.goto('#/dashboards/1');
    await checkContrast(page, 'Dashboard');
    await assertAccessible(page, [heading('Sales overview'), ['combobox', 'Date range'], ['button', 'Present'],
      ['checkbox', 'Highlight matches'], ['link', 'Top products']]);
    assert.deepEqual(await page.texts('.tile-title'), dashboard.items.map(t => t.report.name));
    assert.equal(await page.count('.tile .error-state, .tile .empty-state, .tile .no-access'), 0);
    assert.equal(await page.eval(() => [...document.querySelectorAll('.tile [role="img"]')].filter(el => el.querySelector('svg path')).length), 5);
    if (width === 'desktop') await visual(page);
    const before = loads.length;
    await demoJourney(page, { crossFilter: true, since: journeyStart });
    const selected = loads.slice(before).filter(q => q.filters?.some(f => f.member === 'sales.product' && f.values[0] === 'Travel case'));
    assert.ok(selected.some(q => q.dimensions?.includes('sales.category') && q.timeDimensions?.[0].dateRange === 'last 90 days'));
    assert.ok(selected.some(q => q.dimensions?.includes('sales.order_id') &&
      q.filters.some(f => f.member === 'sales.revenue' && f.operator === 'measureFilter')));
    if (width === 'narrow') await chartFit(page);
    // The same keyboard path must still drill when a legacy layout has no
    // cross-filter actions. Keep the enabled fixture and its query checks above.
    api.set('/api/dashboards/1', { ...dashboard, layout: { ...dashboard.layout, crossFilter: false } });
    try {
      const since = page.requests.length;
      await page.goto('#/dashboards/1');
      await demoJourney(page, { crossFilter: false, since });
    } finally {
      api.set('/api/dashboards/1', dashboard);
    }
    await filteredTileCsv(page, { dashboard, dashboardStamp, deliveryView, api, me, loads });
    await retailJourney(page, loads);
    for (const [route, title] of [['home', 'Home'], ['dashboards', 'Dashboards'], ['reports', 'Saved reports'], ['reports/7', 'Top products']]) {
      if (width === 'desktop' && !route.includes('/')) {
        await page.focus('.rail a[href="#/' + route + '"]');
        await page.press('Enter');
        await page.waitFor(() => document.activeElement.matches('main'), 'focus moves to main');
        await page.settled();
      } else {
        await page.goto('#/' + route);
      }
      await assertAccessible(page, [heading(title)]);
      assert.ok(!await page.eval(() => document.body.innerText.includes('Invalid Date')), 'valid timestamps');
      await checkContrast(page, title);
      assert.ok((await page.tabOrder()).length > 0);
    }
    await page.click('details summary','Alerts');
    await page.waitFor(()=>document.querySelector('form[aria-label="New alert"]'),'condition');
    await checkContrast(page,'Alert editor');
    assert.ok(await page.eval(()=>document.body.scrollWidth<=window.innerWidth));
    await page.fill('form input[type=number]', '120');
    await page.click('form button[type=submit]');
    await page.waitFor(()=>document.body.innerText.includes('Above 120'),'condition saved');
    assert.deepEqual(alerts, [{id:15,measure:'sales.revenue',rule:{kind:'level',is:'above',line:120}}]);
    checked = 0;
    for (const title of ['New match', 'Still matching']) {
      await page.click('details button', 'Check now for sales.revenue, alert 15');
      await page.waitFor(expected => document.querySelector('.alert-check strong')?.textContent === expected,
        'alert verdict', { args: [title] });
      assert.ok((await page.text('.alert-check')).includes('Value 135'));
      assert.ok((await page.text('.alert-check')).includes('15 above the threshold'));
    }
    await checkContrast(page, 'Manual check');
    await page.click('details summary', 'Alerts');
    await page.waitFor(() => !document.querySelector('.alert-check'), 'private check result closed');
    await page.click('details summary', 'Alerts');
    const history = 'details details';
    await page.click(history + ' summary', 'Check history (2) · Still matching for sales.revenue · Above 120');
    await page.waitFor(() => document.querySelector('details details[open] ol'), 'check history opened');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('details details li')].map(item =>
      [item.querySelector('time').dateTime, item.textContent.split(' · ').at(-1)])), [
      ['2026-12-15T10:01:00.000Z', 'Still matching'], ['2026-12-15T10:00:00.000Z', 'New match'],
    ]);
    assert.equal(await page.eval(() => !!document.querySelector('.alert-check')), false);
    assert.ok(!(await page.text(history)).includes('Value 135'));
    assert.equal(checked, 2);
    await checkContrast(page, 'Alert history');
    await page.noOverflow();
    page.allowStatus('/api/reports/7/alerts/15/check', 409);
    await page.click('details button', 'Check now for sales.revenue, alert 15');
    await page.waitFor(() => document.querySelector('details [role=alert]') && !document.querySelector('details details'),
      'stale history hidden on conflict');
    await page.click('details button', 'Try again');
    await page.click('details summary', 'Daily check for sales.revenue, alert 15');
    await page.click('form[aria-label^="Daily schedule"] button', 'Save schedule');
    await page.waitFor(() => document.body.innerText.includes('Next check'), 'scheduled time');
    assert.deepEqual(alerts[0].schedule.form, { every: 'day', time: '09:00', timeZone: 'UTC' });
    await page.click('details summary', 'Daily check history (1) · New match for sales.revenue, alert 15');
    await page.waitFor(() => document.querySelector('details details details[open] time'), 'daily result');
    assert.ok((await page.text('details details details')).includes('New match'));
    assert.equal(alerts[0].checks.length, 2);
    await checkContrast(page, 'Daily alert editor');
    await page.noOverflow();
    await page.click('details button', 'Remove schedule for sales.revenue, alert 15');
    await page.waitFor(() => document.body.innerText.includes('No daily check scheduled.'), 'manual only');
    assert.equal(alerts[0].schedule,null);
    await page.click('details button','Remove alert 15 for sales.revenue');
    await page.waitFor(()=>document.body.innerText.includes('0 saved on this report'),'condition deleted');
    assert.deepEqual(alerts,[]);
    // A Viewer gets only the public timestamp, never editor revision fields.
    api.set('/api/dashboards/1',{...dashboard,updated_at:dashboardStamp});
    dashboardDeliveryEnabled=true;
    reminderEnabled=true;
    dashboardDelivery=null;
    const openSchedule=async () => {
      await page.click('button[aria-label="Schedule Sales overview"]');
      await page.waitFor(()=>document.querySelector('dialog[open] input[type="time"]')?.value==='09:00','dashboard delivery time');
      assert.equal(await page.count('dialog[open] textarea'),0);
      assert.ok(await page.eval(()=>!document.querySelector('dialog[open]').innerText.includes('Email report link')));
    };
    try {
      await page.goto('#/dashboards/1?'+deliveryView);
      await openSchedule();
      const repeat='dialog[open] select[name=frequency]';
      const weekday='.report-delivery-days input';
      const reminder='dialog[open] input[type=checkbox][aria-describedby]';
      assert.equal(await page.eval(s=>document.querySelector(s).checked,reminder),false);
      assert.ok(await page.eval(()=>document.querySelector('dialog[open]').innerText.includes('verified address')));
      assert.equal(await page.count('dialog[open] input[type=email]'),0);
      assert.equal(await page.eval(s=>document.querySelector(s).value,repeat),'day');
      await page.choose(repeat,'Weekly');
      await page.waitFor(()=>document.querySelectorAll('.report-delivery-days input:checked').length===5,'default weekdays');
      await page.eval(s=>{ for (const day of document.querySelectorAll(s+':checked')) day.click(); },weekday);
      await page.waitFor(()=>document.body.innerText.includes('Select at least one day.') &&
        [...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent.trim()==='Save schedule' && b.disabled),'no empty weekly schedule');
      for (const i of [4,0]) await page.eval((s,n)=>document.querySelectorAll(s)[n].click(),weekday,i);
      await page.waitFor(()=>document.body.innerText.includes('Every Monday and Friday at 09:00'),'weekday order');
      await checkContrast(page,'Dashboard delivery');
      await page.noOverflow();
      await page.click('dialog[open] button','Save schedule');
      await page.waitFor(()=>document.body.innerText.includes('Run now'),'dashboard schedule saved');
      assert.equal(dashboardDelivery.view,deliveryView);
      assert.deepEqual(dashboardDelivery.form.days,[1,5]);
      await page.click('dialog[open] button','Close');
      await openSchedule();
      await page.waitFor(()=>document.querySelectorAll('.report-delivery-days input:checked').length===2,'stored weekdays');
      assert.equal(dashboardDelivery.email,false);
      await page.click(reminder);
      await page.waitFor(()=>[...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent.trim()==='Run now' && b.disabled),
        'a reminder change requires saving');
      await page.choose(repeat,'Monthly');
      await page.choose('dialog[open] select[name=month-day]','31');
      await page.waitFor(()=>document.body.innerText.includes('31st of every month (last day of shorter months)') &&
        [...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent.trim()==='Run now' && b.disabled),'review a short month before saving');
      await page.click('dialog[open] button','Save schedule');
      await page.waitFor(()=>document.body.innerText.includes('Schedule activated.') && document.body.innerText.includes('Run now'),'month saved');
      assert.equal(dashboardDelivery.form.day,31);
      assert.equal(dashboardDelivery.email,true);
      await page.click('dialog[open] button','Close');
      await page.goto('#/dashboards/1');
      await openSchedule();
      await page.waitFor(()=>document.body.innerText.includes('Run now uses the saved view'),'saved dashboard controls retained');
      await page.click('dialog[open] button','Run now');
      await page.waitFor(()=>document.body.innerText.includes('Manual run · The run finished successfully.'),'dashboard run');
      assert.equal(dashboardDelivery.view,deliveryView);
      assert.equal(await page.eval(s=>document.querySelector(s).checked,reminder),true);
      reminderEnabled=false;
      await page.click('dialog[open] button','Refresh');
      await page.waitFor(()=>document.body.innerText.includes('Turn off the reminder'), 'mail unavailable');
      assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog button')]
        .filter(b=>['Save schedule','Run now'].includes(b.textContent.trim())).every(b=>b.disabled)));
      await page.click(reminder);
      await page.click('dialog[open] button','Save schedule');
      await page.waitFor(()=>document.body.innerText.includes('Schedule activated.') &&
        !document.body.innerText.includes('Email an Inbox reminder'),'Inbox without a reminder');
      assert.equal(dashboardDelivery.email,false);
      dashboardDelivery.form={every:'week',days:[]};
      dashboardDelivery.current=false;
      dashboardDelivery.view=null;
      dashboardDeliveryEnabled=false;
      await page.click('dialog[open] button','Refresh');
      await page.waitFor(()=>document.body.innerText.includes('The dashboard or your access changed.') &&
        document.body.innerText.includes('Delivery is disabled.'),'disabled or stale dashboard schedule');
      assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog button')].filter(b=>['Save schedule','Run now'].includes(b.textContent.trim())).every(b=>b.disabled)));
      assert.ok(await page.eval(()=>document.body.innerText.includes('The saved schedule is invalid.')));
      await page.click('dialog[open] button','Remove schedule');
      await page.waitFor(()=>document.body.innerText.includes('cancel any queued run?'),'confirm dashboard removal');
      await page.click('dialog[open] button','Remove schedule');
      await page.waitFor(()=>document.body.innerText.includes('Schedule removed.'),'removed dashboard schedule');
      assert.equal(dashboardDelivery,null);
      await page.click('dialog[open] button','Close');
    } finally {
      api.set('/api/dashboards/1',dashboard);
    }
    const shared = { id: 2, kind: 'shared', count: 1, updatedAt: '2025-01-01T12:00:00Z', readAt: null };
    me.role = 'explorer';
    answerReads = 0;
    const answerText = 'Private result\n<a href="https://example.test/">Plain text</a> ' + 'x'.repeat(350);
    api.set('/api/inbox/8/answer', { answer: answerText, answeredAt: shared.updatedAt });
    api.get('/api/inbox').items = [
      { ...shared, id: 8, kind:'report_answer',object:{kind:'report',id:7,name:'Sales report'} },
      { ...shared, id: 7, readAt: shared.updatedAt, kind:'report_answer',object:null },
      { ...shared, id: 6, readAt: shared.updatedAt, kind:'dashboard_ready',object:{kind:'dashboard',id:1,name:dashboard.name},detail:{view:deliveryView} },
      { ...shared, id: 5, readAt: shared.updatedAt, kind:'dashboard_ready',object:null },
      { ...shared, id: 4, readAt: shared.updatedAt, kind: 'alert_fired', object: { kind:'report', id:7, name:'Sales report' },
        detail: { measure: 'sales.revenue', rule:{kind:'level', is:'above', line:120}, numbers:{ value:135 } } },
      { ...shared, id: 3, readAt: shared.updatedAt, kind: 'alert_fired', object: null },
      { ...shared, object: { kind: 'dashboard', name: dashboard.name, id: 1 } },
      { ...shared, id: 1, object: null },
    ];
    api.get('/api/inbox/unread').count = 3;
    await page.goto('#/inbox');
    await assertAccessible(page, [heading('Inbox'), ['button', 'Mark all as read'], ['link', 'Inbox, 3 unread items']]);
    await checkContrast(page, 'Inbox');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('main .list a')].map(a => a.hash)),
      ['#/reports/7', '#/dashboards/1?'+deliveryView, '#/reports/7', '#/dashboards/1']);
    assert.ok((await page.text('main .list')).includes('This dashboard is no longer available.'));
    assert.ok((await page.text('main .list')).includes('sales.revenue · 15 above the threshold'));
    assert.ok((await page.text('main .list')).includes('This alert is no longer available.'));
    await page.noOverflow();
    assert.equal(answerReads,0);
    assert.equal(await page.count('.inbox-answer-row'),1);
    assert.ok((await page.text('main .list')).includes('This answer is no longer available.'));
    await page.click('main button','Read answer');
    await page.waitFor(()=>document.querySelector('.inbox-answer')?.textContent.includes('Private result') &&
      !document.querySelector('.inbox-answer-row .list-main').innerText.includes('Unread'),'answer loaded and marked read');
    assert.deepEqual(read.at(-1),{ids:[8]});
    assert.equal(await page.count('.inbox-answer a'),0);
    assert.equal(await page.eval(()=>document.querySelector('.inbox-answer').textContent),answerText);
    await page.noOverflow();
    await checkContrast(page,'Private report answer');
    await page.click('main button','Hide answer');
    await page.waitFor(()=>!document.querySelector('.inbox-answer'),'answer closed');
    api.set('/api/inbox/8/answer',{});
    await page.click('main button','Read answer');
    await page.waitFor(()=>document.querySelector('.inbox-answer')?.textContent.includes('no longer available'),'access changed');
    assert.ok(!(await page.text('main')).includes('Private result'));
    assert.equal(answerReads,2);
    await page.click('main button','Hide answer');
    await page.click('main button', 'Mark all as read');
    await page.waitFor(() => !document.querySelector('.inbox-count'), 'inbox count cleared');
    assert.deepEqual(read.at(-1), { through: 8 });
    // Delivery links use current data and the saved view from this notice.
    // A shared dashboard or an expired entry cannot offer a delivery download.
    const group = 'main [role=group][aria-label="Download dashboard Sales overview"]';
    assert.equal(await page.count(group),0);
    const ready = api.get('/api/inbox').items.find(item => item.id === 6);
    const priorRead = ready.readAt;
    const writes = read.length;
    me.permissions.push('content.download');
    me.downloads = true;
    ready.readAt = null;
    api.get('/api/inbox/unread').count = 1;
    try {
      await page.goto('#/inbox');
      await page.waitFor(() => document.body.innerText.includes('Saved view with current data'), 'Inbox download controls');
      assert.equal(await page.count('main [role=group][aria-label^="Download"]'),1);
      await checkContrast(page,'Inbox download controls');
      await page.noOverflow();
      await page.eval(() => {
        const original = window.fetch;
        window.files = [];
        window.transfers = [];
        HTMLAnchorElement.prototype.click = function () { window.files.push(this.download); };
        window.fetch = async (url, init) => {
          if (!String(url).endsWith('/download')) return original(url,init);
          window.transfers.push([new URL(url,location.href).pathname, JSON.parse(init.body)]);
          if (window.transfers.length === 1)
            return new Response('{"error":"Not found"}',{status:404,headers:{'Content-Type':'application/json'}});
          return new Response('fixture');
        };
      });
      await page.click(group + ' button','PDF');
      await page.waitFor(() => document.body.innerText.includes('Please refresh the Inbox.'),'unavailable download');
      assert.equal(read.length,writes);
      assert.deepEqual(await page.eval(() => window.files),[]);
      await page.click(group + ' button','PNG');
      await page.waitFor(() => window.files.length === 1 && !document.querySelector('.inbox-dashboard-row .list-main')
        .innerText.includes('Unread'), 'download marked read');
      assert.deepEqual(read.at(-1),{ids:[6]});
      await page.click(group + ' button','PDF');
      await page.waitFor(() => window.files.length === 2, 'second download');
      assert.deepEqual(await page.eval(() => window.files),['dashboard-1.png','dashboard-1.pdf']);
      assert.deepEqual(await page.eval(() => window.transfers), ['pdf','png','pdf']
        .map(format => ['/api/dashboards/1/download',{format,noticeId:6}]));
      assert.equal(read.length,writes+1);
    } finally {
      me.permissions.pop();
      delete me.downloads;
      ready.readAt = priorRead;
      api.get('/api/inbox/unread').count = 0;
    }
    me.permissions.push('content.write');
    me.role = 'explorer';
    await page.goto('#/explore');
    await assertAccessible(page, [['tab', 'Style']]);
    await checkContrast(page, 'Explore');
    if (width === 'narrow') {
      await page.click('.explore-jump button', 'Fields');
      await page.waitFor(() => document.activeElement.matches('.field-search'), 'search after jump');
      await page.click('.explore-fields button', 'Hide fields');
      assert.equal(await page.count('.field-search'), 0);
      await page.click('.explore-jump button', 'Preview');
      await page.waitFor(() => document.activeElement.matches('.explore-result [role=tab]'), 'preview after jump');
      await page.click('.explore-jump button', 'Design');
      await page.waitFor(() => document.activeElement.matches('.explore-design [role=tab]'), 'design after jump');
    }
    assert.ok((await page.tabOrder()).includes('Fields'));
    await page.focus('.explore-design [role=tab][aria-selected=true]');
    await page.press('ArrowRight');
    assert.equal(await page.active(), 'Style');
    me.permissions.pop();
    me.role = 'viewer';
    await page.goto('#/performance');
    assert.equal(await page.count('.performance-page'), 0);
    me.permissions.push('query-log.read');
    me.role = 'developer';
    me.permissions.push('cube.sql');
    const beforeModel = page.requests.length;
    const salesView = cubes.find(v => v.name === 'sales');
    salesView.description = 'Revenue by region at order-line grain';
    await page.goto('#/model');
    await page.waitFor(() => document.querySelector('.model-view summary'), 'catalogue uses');
    await checkContrast(page,"Full data model");
    await page.fill('.model-filters input[type=search]', 'revenue');
    await page.waitFor(() => document.querySelector('.model-related') && document.body.innerText.includes('2 matching members'), 'direct matches');
    assert.equal(await page.count('.model-view > table tbody tr'), 2);
    assert.equal(await page.count('.model-related[open]'), 0);
    await page.click('.model-related summary');
    await page.waitFor(() => document.querySelector('.model-related[open] tbody tr'), 'other members');
    await page.fill('.model-filters input[type=search]', 'order-line');
    await page.waitFor(() => document.body.innerText.includes('0 matching members') && document.querySelector('.model-related:not([open])'), 'view only');
    await page.fill('.model-filters input[type=search]', 'sales.revenue');
    delete salesView.description;
    await page.waitFor(() => document.querySelectorAll('.model-view tbody tr').length === 1, 'member search');
    await page.click('.model-view summary');
    assert.ok(await page.count('.model-view details[open] a[href="#/dashboards/1"]'));
    assert.ok(await page.count('.model-view details[open] a[href^="#/reports/"]'));
    await checkContrast(page, 'Data model');
    assert.ok(!page.requests.slice(beforeModel).some(r => r.path === '/api/admin/ai'));
    await page.noOverflow();
    me.permissions.pop();
    await page.goto('#/performance');
    await page.waitFor(() => document.querySelector('.trend-bars'), 'performance');
    await checkContrast(page, 'Performance');
    assert.ok(await page.eval(() => document.body.scrollWidth <= window.innerWidth));
    await page.focus('.trend-bars button[tabindex="0"]');
    await page.press('Home');
    assert.ok(await page.eval(() => document.activeElement.matches('.trend-bars button:first-child')));
    await page.click('[role=radio]', 'Last 7 days');
    await page.waitFor(() => document.querySelectorAll('.trend-bars button').length === 7, 'weekly intervals');
    await page.click('.performance-page table a');
    await page.waitFor(() => document.querySelector('.side-panel')?.innerText.includes('SELECT x FROM demo'), 'exact query');
    assert.equal(queryId, record.id);
    await checkContrast(page, 'Query history');
    await page.goto('#/queries');
    if (width === 'narrow') {
      await page.waitFor(() => document.querySelector('.query-list li'), 'compact query list');
      assert.ok((await page.text('.query-list')).includes('40 ms'));
      assert.ok((await page.text('.query-list')).includes('success'));
      assert.ok(await page.eval(() => document.querySelector('#query-filters').hidden &&
        document.querySelector('.query-list button').getBoundingClientRect().bottom < innerHeight));
      await page.noOverflow();
      await page.click('.query-list button');
      await page.waitFor(() => document.querySelector('dialog.side-panel[open]')?.innerText.includes('SELECT x FROM demo'), 'query details on phone');
      await page.press('Escape');
      await page.click('.query-filter-summary button');
      await page.fill('#query-filters input[type=number]', '10');
      await page.fill('#query-filters label:nth-of-type(5) input', '5');
      await page.click('#query-filters button', 'Apply');
      await page.waitFor(() => document.querySelector('#query-filters [role=alert]'), 'invalid bounds');
      assert.equal(await page.text('.query-filter-summary'), 'Filters');
      await page.click('#query-filters button', 'Reset');
      await page.click('.query-filter-summary button');
      await page.choose('#query-filters select', 'success');
      await page.click('#query-filters button', 'Apply');
      await page.waitFor(() => document.querySelector('#query-filters').hidden && document.querySelector('.query-filter-summary').innerText.includes('Status success'), 'applied status');
      await page.click('.query-filter-summary button');
      await page.click('#query-filters button', 'Reset');
      await page.waitFor(() => document.querySelector('.query-filter-summary').innerText.trim() === 'Filters', 'reset filters');
    } else {
      assert.ok(await page.count('table.data-table tbody tr'));
      assert.ok(await page.eval(() => !document.querySelector('#query-filters').hidden));
    }
    me.permissions.push('admin');
    api.set('/api/admin/ai', { enabled: false });
    me.role = 'admin';
    await page.goto('#/jobs');
    await page.waitFor(() => document.body.innerText.includes('Report run #42'), 'job history');
    await checkContrast(page, 'Jobs');
    await page.goto('#/usage');
    await page.waitFor(() => document.querySelectorAll('.usage-page tbody tr').length === 7, 'usage week');
    await checkContrast(page, 'Usage');
    await page.click('[role=radio]', 'Last 30 days');
    await page.waitFor(() => document.querySelectorAll('.usage-page tbody tr').length === 30, 'usage month');
    assert.ok(await page.eval(() => document.body.scrollWidth <= window.innerWidth));
    assert.ok((await page.text('.usage-metrics')).includes('3,330'));
    await page.goto('#/ai-usage');
    await page.waitFor(() => document.body.innerText.includes('demo-user') && document.body.innerText.includes('60%'), 'AI usage');
    assert.ok(await page.eval(() => document.body.innerText.includes('Rows per AI query')));
    await page.waitFor(() => document.body.innerText.includes('AI is disabled.'), 'AI off with historical usage');
    await checkContrast(page, 'AI usage');
    const previousUsage = api.get('/api/admin/ai/usage');
    const checks = aiChecks.length;
    api.set('/api/admin/ai/usage', { ...previousUsage, items: [] });
    api.set('/api/admin/ai', {});
    await page.goto('#/jobs');
    await page.goto('#/ai-usage');
    await page.waitFor(() => document.body.innerText.includes('AI status unavailable.') && document.body.innerText.includes('No AI usage recorded.'), 'unknown AI status');
    api.set('/api/admin/ai', { enabled: true, aiProvider: 'openai' });
    await page.click('main button', 'Retry status');
    await page.waitFor(() => document.body.innerText.includes('AI is enabled.') && document.body.innerText.includes('configured to use OpenAI'), 'enabled without calls');
    assert.equal(aiChecks.length, checks);
    api.set('/api/admin/ai/usage', previousUsage);
    api.set('/api/admin/ai', { enabled: false });
    me.permissions.push('cube.sql');
    await page.goto('#/model');
    await page.waitFor(() => document.querySelector('.model-view summary'), 'AI off catalogue');
    assert.equal(await page.count('[aria-label="AI connection"]'), 0);
    api.set('/api/admin/ai', { enabled: true, aiProvider: 'deepseek' });
    await page.goto('#/jobs');
    const aiGets = page.requests.filter(r => r.method === 'GET' && r.path === '/api/admin/ai').length;
    const aiPosts = page.requests.filter(r => r.method === 'POST' && r.path === '/api/admin/ai/check').length;
    const aiChecksBefore = aiChecks.length;
    await page.goto('#/model');
    await page.waitFor(() => [...document.querySelectorAll('button')].some(b => b.innerText.trim() === 'Check AI'), 'AI check');
    assert.ok(page.requests.filter(r => r.method === 'GET' && r.path === '/api/admin/ai' && r.status === 200).length > aiGets, 'AI status loaded');
    assert.equal(page.requests.filter(r => r.method === 'POST' && r.path === '/api/admin/ai/check').length, aiPosts, 'no automatic AI check');
    assert.equal(aiChecks.length, aiChecksBefore);
    assert.ok(await page.eval(() => document.querySelector('#ai-disclosure').innerText.includes('Ask DeepSeek')));
    await page.click('button', 'Check AI');
    await page.waitFor(() => document.body.innerText.includes('Revenue by region'), 'AI answer');
    assert.deepEqual(aiChecks.slice(aiChecksBefore), [{}]);
    assert.equal(page.requests.filter(r => r.method === 'POST' && r.path === '/api/admin/ai/check').length, aiPosts + 1);
    assert.ok(await page.eval(() => [...document.querySelectorAll('body *')].some(e => e.childElementCount === 0 && e.textContent.trim() === 'Revenue by region')), 'plain text AI answer');
    modelRevision = 0;
    validatedYaml = modelYaml;
    await page.click('a', 'Edit view YAML');
    await page.waitFor(() => document.querySelector('#model-editor-yaml')?.value.includes('sales'), 'model draft');
    await page.click('button', 'Validate');
    await page.waitFor(() => document.body.innerText.includes('YAML is valid.'), 'preview model impact');
    assert.ok(await page.eval(() => document.querySelector('.model-editor-impact').textContent.includes('Affected content (101+)')));
    assert.ok(await page.eval(() => document.body.innerText.includes('Only the first 101 matches')));
    const certifiedText = () => page.eval(() => document.querySelector('.model-editor-certified').textContent);
    const preview = await certifiedText();
    assert.ok(preview.includes('Certified queries'));
    assert.ok(preview.includes('Checked 7 public examples across both shipped views.'));
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.model-editor-certified li')].map(li => li.textContent)), [
      'market-totals would lose sales.revenue, sales.city.',
      'delivery-areas would lose sales.city.',
    ]);
    assert.ok(preview.includes('Other shipped examples need offline review.'));
    const reminder = 'Check local examples offline and review external uses separately.';
    assert.ok(preview.includes(reminder));
    assert.equal(await page.count('.model-editor-pages'), 0);
    const toggleModelEdit = () => page.eval(() => {
      const editor = document.querySelector('#model-editor-yaml');
      const original = document.querySelector('.model-editor-workspace pre').textContent;
      const text = editor.value === original ? original + '    title: Regional sales\n' : original;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, text);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const checkModelEdit = async () => {
      assert.equal(await page.eval(() => document.querySelector('#model-editor-yaml').value), editedModelYaml);
      assert.ok(await page.eval(() => document.body.innerText.includes('Revision 0 · Unsaved changes')));
      assert.equal(await certifiedText(), preview);
    };
    const box = '.model-editor-preview';
    const queriesBefore = loads.length;
    const validations = modelRequests.length;
    await page.click(box + ' button', 'Try a query');
    await page.waitFor(() => document.querySelectorAll('.model-editor-preview select').length === 2, 'draft query choices');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.model-editor-preview select')]
      .map(s => [...s.options].map(o => o.value))), [['sales.net_sales'], ['', 'sales.item', 'sales.purchased']]);
    await page.choose(box + ' label:nth-child(2) select','sales.item (from sales.product)');
    assert.equal(loads.length, queriesBefore);
    await page.click(box + ' button', 'Run preview');
    await page.waitFor(() => document.querySelector('.model-editor-preview tbody'), 'preview data');
    assert.equal(loads.length, queriesBefore + 1);
    const previewQuery = loads.at(-1);
    assert.deepEqual(previewQuery.measures, ['sales.revenue']);
    assert.deepEqual(previewQuery.dimensions, ['sales.product']);
    assert.equal(previewQuery.limit, 10);
    assert.equal(previewQuery.timezone, 'UTC');
    assert.deepEqual(await page.texts(box + ' th'), ['sales.item','sales.net_sales']);
    assert.deepEqual(await page.texts(box + ' tbody tr:first-child td'), ['Travel case','120']);
    await page.noOverflow();
    await checkContrast(page, 'Draft query preview');
    await page.choose(box + ' label:nth-child(2) select','sales.purchased (from sales.ordered_at)');
    const interval = box + ' label:nth-child(3) select';
    assert.equal(await page.count(box + ' table'), 0);
    assert.equal(loads.length, queriesBefore + 1);
    assert.equal(await page.eval(s => document.querySelector(s).value, interval), 'month');
    try {
      draftPreviewResponse = 'latest';
      await page.click(box + ' button', 'Run preview');
      await page.waitFor(() => document.querySelector('.model-editor-preview tbody'), 'monthly preview');
      const byMonth = loads.at(-1);
      assert.deepEqual(byMonth.timeDimensions, [{ dimension: 'sales.ordered_at', granularity: 'month' }]);
      assert.deepEqual(byMonth.order, { 'sales.ordered_at': 'desc' });
      assert.deepEqual(byMonth.measures, ['sales.revenue']);
      assert.deepEqual(byMonth.dimensions, []);
      assert.equal(byMonth.limit, 10);
      assert.equal(byMonth.timezone, 'UTC');
      assert.deepEqual(await page.texts(box + ' caption'), ['Newest periods first · UTC']);
      assert.deepEqual(await page.texts(box + ' th'), ['sales.purchased (month)', 'sales.net_sales']);
      assert.deepEqual(await page.texts(box + ' tbody tr:first-child td'), ['Dec 2025', '320']);
      assert.equal(await page.count(box + ' tbody tr'), 10);
      await page.noOverflow();
      await page.choose(interval, 'quarter');
      assert.equal(await page.count(box + ' table'), 0);
      assert.equal(loads.length, queriesBefore + 2);
      await page.click(box + ' button', 'Run preview');
      await page.waitFor(() => document.querySelector('.model-editor-preview tbody'), 'quarterly preview');
      assert.equal(loads.at(-1).timeDimensions[0].granularity, 'quarter');
      assert.deepEqual(await page.texts(box + ' tbody tr:first-child td'), ['Q4 2025', '210']);
      await page.choose(box + ' label:nth-child(2) select','No grouping');
      assert.equal(await page.count(interval), 0);
      assert.equal(await page.count(box + ' table'), 0);
      assert.equal(loads.length, queriesBefore + 3);
      draftPreviewResponse = 'deny';
      page.allowStatus('/cubejs-api/v1/load',403);
      await page.click(box + ' button', 'Run preview');
      await page.waitFor(() => document.querySelector('.model-editor-preview [role=alert]')?.innerText
        .includes('You do not have access'), 'preview access refusal');
      assert.equal(await page.count(box + ' table'), 0);
      draftPreviewResponse = 'empty';
      await page.click(box + ' button', 'Retry');
      await page.waitFor(() => document.querySelector('.model-editor-preview')?.innerText.includes('No rows returned.'), 'empty preview');
    } finally {
      draftPreviewResponse = null;
    }
    assert.equal(modelRequests.length, validations);
    const startPaging = modelRequests.length;
    await toggleModelEdit();
    assert.equal(await page.count(box), 0);
    await page.click('button', 'Validate');
    await page.waitFor(() => document.querySelector('.model-editor-pages [role="status"]')?.textContent === 'Page 1', 'first affected page');
    assert.equal(await page.count('.model-editor-affected li'), 101);
    assert.ok(await page.eval(() => document.body.innerText.includes('Check formulas manually, even when no matches are listed.')));
    const impactCategories = await page.eval(() => [...document.querySelectorAll('.model-editor-affected li')]
      .slice(5,7).map(li => [...li.querySelectorAll(':scope > div > div')].map(row => row.textContent)));
    assert.deepEqual(impactCategories, [
      ['Matched sales.city, sales.revenue','Used in formulas sales.revenue','Used in Top N sales.city, sales.revenue'],
      ['Unconfirmed fields sales.city'],
    ]);
    const impactItems = () => page.eval(() => [...document.querySelectorAll('.model-editor-affected li')].slice(0,5)
       .map(item=>[[...item.children].map(part=>part.textContent).join(' · '),item.querySelector('a')?.getAttribute('href')??null]));
    assert.deepEqual(await impactItems(), [
      ['alert #7 · report #8 · Matched sales.city','#/reports/8'],
      ['dashboard #4 · Matched sales.city, sales.revenue · 2 active deliveries','#/dashboards/4'],
      ['dashboard #6 · Review SQL · report #9 · report #12 · report #15 · report #16 · report #21 · +2 more · 1 active delivery','#/dashboards/6'],
      ['report #1 · Matched sales.revenue · 1 active delivery','#/reports/1'],
      ['report #2',null],
    ]);
    assert.ok(await page.eval(()=>[...document.querySelectorAll('.model-editor-affected a')].every(a=>
      a.target==='_blank' && a.relList.contains('noopener') && a.relList.contains('noreferrer') &&
      a.getAttribute('aria-label')?.includes('new tab'))));
    assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('.model-editor-affected li:nth-child(3) a')]
      .map(a=>a.getAttribute('href'))),['#/dashboards/6',...['9','12','15','16','21'].map(id=>'#/reports/'+id)]);
    await page.focus('.model-editor-affected a');
    await checkModelEdit();
    await page.noOverflow();
    assert.equal(await page.eval(() => document.querySelector('#affected-heading').textContent), 'Affected content (101+)');
    await page.click('.model-editor-pages button', 'Next');
    await page.waitFor(() => document.querySelector('.model-editor-pages [role="status"]')?.textContent === 'Page 2', 'last affected page');
    assert.deepEqual(await impactItems(), [
      ['report #411 · Matched sales.city','#/reports/411'],
      ['SQL report #9 · Review SQL · Possible fields sales.city, sales.revenue','#/reports/9'],
      ['SQL report #12 · Review SQL','#/reports/12'],
    ]);
    assert.equal(await page.count('.model-editor-pages button'), 1);
    await checkModelEdit();
    await page.click('.model-editor-pages button', 'Previous');
    await page.waitFor(() => document.querySelector('.model-editor-pages [role="status"]')?.textContent === 'Page 1', 'previous affected page');
    assert.equal(await page.count('.model-editor-affected li'), 101);
    assert.equal(await page.eval(() => document.querySelector('.model-editor-affected li:last-child').textContent), 'report #307');
    await checkModelEdit();
    const validationBody = { yaml: editedModelYaml, revision: 0 };
    assert.deepEqual(modelRequests.slice(startPaging), [
      { method: 'POST', body: validationBody },
      { method: 'POST', body: { ...validationBody, after: modelCursor } },
      { method: 'POST', body: validationBody },
    ]);
    await toggleModelEdit();
    assert.equal(await page.count('.model-editor-pages'), 0);
    await page.click('button', 'Save draft');
    await page.waitFor(() => document.body.innerText.includes('Shared draft saved'), 'model revision');
    assert.ok(await page.eval(() => document.querySelector('.model-editor-impact').textContent.includes('Affected content (101)')));
    assert.ok(await page.eval(() => !document.body.innerText.includes('Only the first 101 matches')));
    const savedImpact = await certifiedText();
    assert.ok(savedImpact.includes('None of the checked examples would lose members.'));
    assert.ok(savedImpact.includes(reminder));
    assert.ok(!savedImpact.includes('offline review'));
    assert.equal(await page.count('.model-editor-certified li'), 0);
    const modelPosts = () => page.requests.filter(r => r.method === 'POST' && r.path === '/api/admin/model-drafts/sales').length;
    assert.ok(await page.eval(() => document.body.innerText.includes('Possible fields are hints and may be incomplete or missing.')));
    const beforeDownload = modelPosts();
    const beforePatch = modelRequests.length;
    const verification = '.model-editor-verify';
    assert.equal(await page.count(verification), 0);
    await page.eval(() => {
      const create = URL.createObjectURL;
      const click = Object.getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'click');
      const blobs = new Map();
      const downloads = [];
      const files = [];
      URL.createObjectURL = blob => {
        const url = create.call(URL, blob);
        blobs.set(url, blob);
        return url;
      };
      HTMLAnchorElement.prototype.click = function () {
        files.push([this.download, blobs.get(this.href).type]);
        downloads.push(blobs.get(this.href).text());
      };
      window.modelDownloads = {
        read: () => Promise.all(downloads),
        files,
        restore() {
          URL.createObjectURL = create;
          if (click) Object.defineProperty(HTMLAnchorElement.prototype, 'click', click);
          else delete HTMLAnchorElement.prototype.click;
          delete window.modelDownloads;
        },
      };
    });
    try {
      await page.click('button', 'Download saved YAML');
      await page.waitFor(() => document.body.innerText.includes('Saved draft validated. Download started.'), 'saved YAML download');
      const legacyImpact = await certifiedText();
      assert.ok(legacyImpact.includes('Results are unavailable.'));
      assert.ok(!legacyImpact.includes('None of the checked examples'));
      assert.equal(modelPosts(), beforeDownload + 1);
      assert.deepEqual(await page.eval(() => window.modelDownloads.read()), [exportYaml]);
      await page.waitFor(() => document.querySelector('.model-editor-verify code'), 'draft verification command');
      assert.equal(await page.eval(() => document.querySelector('.model-editor-verify code').textContent),
        'scripts/check-model-draft.sh sales "$HOME/Downloads/sales.yml"');
      await page.click('.model-editor-verify summary');
      assert.equal(await page.eval(() => document.querySelector('.model-editor-verify details code').textContent),
        'node scripts/check-draft-examples.mjs sales "$HOME/Downloads/sales.yml" "./agents"');
      const instructions = await page.eval(() => document.querySelector('.model-editor-verify').innerText);
      assert.ok(instructions.includes('restricted examples') && instructions.includes('without running queries'));
      assert.ok(instructions.includes('checkout root') && instructions.includes('Docker'));
      assert.ok(instructions.includes('shipped certified queries') && instructions.includes('synthetic data'));
      assert.ok(!instructions.includes(exportYaml.trim()));
      await page.noOverflow();
      assert.ok(await page.eval(() => {
        const section = document.querySelector('.model-editor-verify');
        const fits = () => [section, ...section.querySelectorAll('code')].every(el => el.scrollWidth <= el.clientWidth);
        const fullWidthFits = fits();
        const previous = section.style.maxWidth;
        try {
          section.style.maxWidth = '18rem';
          return fullWidthFits && fits();
        } finally {
          section.style.maxWidth = previous;
        }
      }), 'verification command wraps at full and narrow widths');

      await page.click('button', 'Validate');
      await page.waitFor(() => document.body.innerText.includes('YAML is valid.'), 'saved draft revalidated');
      assert.equal(await page.count(verification), 0);
      await page.click('button', 'Download saved YAML');
      await page.waitFor(() => document.querySelector('.model-editor-verify code'), 'fresh download instructions');
      assert.equal(modelPosts(), beforeDownload + 3);

      validatedYaml = 'views:\n  - name: changed\n';
      await page.click('button', 'Download saved YAML');
      await page.waitFor(() => document.body.innerText.includes('Validated YAML differs from the saved file.'), 'changed YAML refused');
      assert.equal(await page.count(verification), 0);
      assert.equal(modelPosts(), beforeDownload + 4);
      assert.deepEqual(await page.eval(() => window.modelDownloads.read()), [exportYaml, exportYaml]);

      const patch = () => page.click('button', 'Download review patch');
      await patch();
      await page.waitFor(() => document.body.innerText.includes('Validated YAML differs from the saved file.'), 'changed patch refused');
      validatedYaml = modelYaml;
      bundledView = '# Updated image\n' + modelYaml;
      await patch();
      await page.waitFor(() => document.body.innerText.includes('The original view could not be confirmed.'), 'changed base refused');
      bundledView = modelYaml;
      formattedView = modelYaml;
      await patch();
      await page.waitFor(() => document.body.innerText.includes('There is no patch to download.'), 'unchanged view');
      assert.deepEqual(await page.eval(() => window.modelDownloads.read()), [exportYaml, exportYaml]);
      formattedView = exportYaml;
      await patch();
      await page.waitFor(() => document.querySelector('#patch-heading'), 'review patch instructions');
      const file = 'sales-r' + modelRevision + '.patch';
      const files = await page.eval(() => window.modelDownloads.files);
      assert.deepEqual(files.at(-1), [file, 'text/x-diff;charset=utf-8']);
      const downloaded = await page.eval(() => window.modelDownloads.read());
      assert.equal(downloaded.length, 3);
      assert.ok(downloaded[2].startsWith('diff --git a/cube/model/views/sales.yml b/cube/model/views/sales.yml\n'));
      assert.ok(downloaded[2].includes('\n+# Sales view\n'));
      assert.ok(await page.eval(name => document.querySelector('.model-editor-verify').innerText
        .includes('git apply --check "$HOME/Downloads/' + name + '"'), file));
      assert.equal(modelPosts(), beforeDownload + 8);
      assert.deepEqual(modelRequests.slice(beforePatch).map(r => r.method), Array(8).fill('POST'));
      await page.noOverflow();
      await toggleModelEdit();
      assert.equal(await page.count(verification), 0);
      assert.ok(await page.eval(() => [...document.querySelectorAll('button')]
        .find(b => b.textContent === 'Download review patch').disabled));
      await toggleModelEdit();
      review = { status: 'draft', canReview: false, fingerprint };
      const checkReview = async (button, expected) => {
        await page.click('button', button);
        await page.waitFor(text => document.querySelector('.model-review')?.innerText.includes(text),
          'review shows ' + expected, { args: [expected] });
      };
      await checkReview('Validate', 'Ready to submit');
      await checkReview('Submit for review', 'The author and submitter cannot decide');
      assert.equal(await page.count('.model-review button'), 0);
      review.canReview = true;
      await checkReview('Validate', 'Approve revision');
      assert.equal(await page.eval(() => [...document.querySelectorAll('.model-review button')].at(-1).disabled), true);
      await page.click('.model-review input[type=checkbox]');
      await checkReview('Approve revision', 'Publish candidate');
      assert.deepEqual(modelRequests.at(-1).body.review, { action: 'approve', expected: fingerprint, checked: true });
      await checkReview('Publish candidate', 'Published for Git review');
      assert.ok((await page.eval(() => document.querySelector('.model-review code').textContent))
        .endsWith('--branch ' + fingerprint));
      await page.noOverflow();
      await toggleModelEdit();
      assert.equal(await page.count('.model-review'), 0);
      await toggleModelEdit();
    } finally {
      review = undefined;
      validatedYaml = bundledView = modelYaml;
      formattedView = exportYaml;
      await page.eval(() => window.modelDownloads.restore());
    }
    schedule = null;
    await page.goto('#/reports');
    await page.waitFor(() => document.querySelector('button[aria-label^="Schedule "]'), 'report scheduling');
    await page.eval(() => document.querySelector('button[aria-label^="Schedule "]').click());
    await page.waitFor(() => document.querySelector('dialog[open] input[type="checkbox"]')?.checked, 'email option');
    await page.click('dialog[open] button', 'Save schedule');
    await page.waitFor(() => document.body.innerText.includes('Run now'), 'saved schedule');
    assert.equal(schedule.form.every, 'day');
    assert.equal(schedule.email, true);
    await page.click('dialog[open] button', 'Run now');
    await page.waitFor(() => document.body.innerText.includes('Manual run · The run is queued'), 'queued report');
    assert.equal(schedule.lastStatus, 'queued');
    schedule.manual.status = 'ok';
    schedule.lastStatus = 'missed';
    await page.waitFor(() => document.body.innerText.includes('Manual run · The run finished successfully.') &&
      document.body.innerText.includes('A separate scheduled run was missed.'), 'manual success and skipped schedule');
    schedule.prompt = 'Explain the trend';
    schedule.aiProvider = 'anthropic';
    await page.click('dialog[open] button', 'Refresh');
    await page.waitFor(() => document.querySelector('.report-delivery [role="alert"]')?.innerText.includes('saved for Anthropic'), 'changed provider notice');
    assert.ok(await page.eval(() => document.querySelector('.report-delivery').innerText.includes('7 report rows to DeepSeek')));
    assert.ok(await page.eval(() => [...document.querySelectorAll('dialog button')].find(b => b.innerText === 'Run now').disabled));
    await page.click('dialog[open] button', 'Save schedule');
    await page.waitFor(() => !document.querySelector('.report-delivery [role="alert"]') && document.body.innerText.includes('Run now'), 'new provider saved');
    assert.equal(schedule.aiProvider, 'deepseek');
    // A matching prompt is private. Email, incomplete thresholds and stale
    // conditions cannot turn it into an unconditional request by accident.
    const toggle = '.prompt-condition input[type=checkbox]';
    const threshold = '.prompt-condition input[type=number]';
    const disabled = async label => page.eval(name =>
      [...document.querySelectorAll('dialog[open] button')].find(b=>b.innerText===name)?.disabled, label);
    await page.eval(s=>document.querySelector(s).click(),toggle);
    await page.waitFor(()=>document.querySelector('.prompt-condition input[type=number]'),'prompt condition editor');
    assert.ok(await disabled('Save schedule'));
    await page.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
    assert.ok(await disabled('Save schedule'));
    await page.fill(threshold,'-1.5');
    await page.waitFor(()=>document.body.innerText.includes('Only matching checks send'),'review conditional data disclosure');
    assert.ok(await disabled('Run now'));
    await checkContrast(page,'Conditional report prompt');
    await page.noOverflow();
    await page.click('dialog[open] button','Save schedule');
    await page.waitFor(()=>document.querySelector('.prompt-condition input[type=number]')?.value==='-1.5' &&
      [...document.querySelectorAll('dialog[open] button')].some(b=>b.innerText==='Run now' && !b.disabled),'saved conditional prompt');
    assert.equal(schedule.conditionCurrent,true);
    schedule.conditionResult={answer:'holds-not',checkedAt:'2027-01-01T12:00:00Z'};
    await page.click('dialog[open] button','Refresh');
    await page.waitFor(()=>document.body.innerText.includes('Condition did not hold. Analysis skipped.'),'explain skipped prompt');
    Object.assign(schedule,{conditionCurrent:false,condition:null,conditionResult:null});
    await page.click('dialog[open] button','Refresh');
    await page.waitFor(()=>document.body.innerText.includes('The saved condition is out of date.'),'stale prompt');
    assert.ok(await disabled('Save schedule'));
    assert.ok(await disabled('Run now'));
    assert.ok(await page.eval(s=>document.querySelector(s).checked,toggle));
    await page.eval(s=>document.querySelector(s).click(),toggle);
    await page.click('dialog[open] button','Save schedule');
    await page.waitFor(()=>!document.body.innerText.includes('The saved condition is out of date.') &&
      [...document.querySelectorAll('dialog[open] button')].some(b=>b.innerText==='Run now' && !b.disabled),'explicit condition removal');
    assert.equal(schedule.conditionCurrent,null);
    await page.click('dialog[open] button', 'Run now');
    await page.waitFor(() => document.body.innerText.includes('Manual run · The run is queued'), 'queued summary');
    await page.click('dialog[open] button', 'Remove schedule');
    await page.waitFor(() => document.body.innerText.includes('cancel any queued run?'), 'cancel confirmation during polling');
    await page.click('dialog[open] button', 'Remove schedule');
    await page.waitFor(() => document.body.innerText.includes('The queued run was cancelled.'), 'cancelled summary');
    assert.equal(schedule, null);
    me.permissions.pop();
    me.permissions.splice(-2);
    me.role = 'viewer';
    const reports = api.get('/api/reports');
    const pair = reports.slice(0, 2);
    api.set('/api/folders', [{ id: 99, name: 'Sales workbook', children: [], parent_id: null,
      workbook: true, tabs: pair.map(r => r.id), access: 'view' }]);
    api.set('/api/reports', pair.map(r => ({ ...r, folder_id: 99 })));
    await page.goto('#/home/99');
    await page.waitFor(() => document.querySelector('.workbook h2'), 'first workbook report');
    assert.equal(await page.text('.workbook h2'), pair[0].name);
    await page.focus('.workbook-tabs button');
    await page.press('ArrowRight');
    await page.waitFor(() => document.querySelector('.workbook-tabs button:last-child[aria-pressed=true]') &&
      document.querySelector('.workbook h2')?.innerText === document.querySelector('.workbook-tabs button:last-child').innerText, 'keyboard tab');
    assert.equal(await page.text('.workbook h2'), pair[1].name);
    await page.settled();
    await checkContrast(page, 'Workbook');
    assert.equal(await page.count('.workbook > .row button'), 0);
    me.permissions.push('content.write');
    me.role = 'explorer';
    api.set('/api/dashboards', [dashboard, { id: 80, access: 'edit', name: 'Sales draft' }]);
    api.set('/api/dashboards/80/draft', { revision: 6 });
    await page.goto('#/home/99');
    await page.click('.workbook button', 'Duplicate workbook');
    await page.fill('dialog[open] input', '   ');
    await page.click('dialog[open] button', 'Duplicate');
    await page.waitFor(() => document.querySelector('dialog[open] [role=alert]'), 'blank name refused');
    assert.deepEqual(copies, []);
    await page.fill('dialog[open] input', 'New sales workbook');
    await page.click('dialog[open] button', 'Duplicate');
    await page.waitFor(() => document.querySelector('.workbook a[href="#/home/101"]'), 'workbook copy');
    assert.deepEqual(copies.pop(), { path: '/api/workbooks/99/duplicate', body: { name: 'New sales workbook' } });
    await page.click('.workbook button', 'Duplicate report');
    await page.click('dialog[open] button', 'Duplicate');
    await page.waitFor(() => document.querySelector('.workbook a[href="#/reports/101"]'), 'report copy');
    const { name, query_kind, query, viz } = pair[0];
    assert.deepEqual(copies.pop(), { path: '/api/reports', body: { name: 'Copy of ' + name, description: '', query_kind, query, viz } });
    await page.click('.workbook button', 'Add to dashboard');
    await page.choose('dialog[open] select', 'Sales draft (#80)');
    await checkContrast(page, 'Add report to dashboard');
    await page.noOverflow();
    assert.equal(await page.count('dialog[open] option'), 2);
    assert.deepEqual(copies, []);
    await page.click('dialog[open] button', 'Add to draft');
    await page.waitFor(() => document.querySelector('.workbook a[href="#/dashboards/80"]'), 'draft link');
    assert.deepEqual(copies.pop(), { path: '/api/dashboards/80/draft', body: { revision: 6,
      change: { method: 'POST', path: '/api/dashboards/80/items', body: { report_id: pair[0].id, width: ['kpi', 'table'].includes(viz.type) ? 2 : 1 } } } });
    await page.noOverflow();
    api.set('/api/reports', [pair[0], { ...pair[1], query_kind: 'sql', query: null }]);
    await page.goto('#/reports');
    assert.equal(await page.count('.saved-report-row:nth-child(2) button'), 0);
    await page.noOverflow();
    api.set('/api/dashboards', [dashboard]);
    me.permissions.pop();
    me.role = 'viewer';
    api.set('/api/folders', []);
    api.set('/api/reports', reports);
    if (width === 'desktop') await dashboardOutput(page, api);
    await chatJourney(page, api);
    await scheduledQuestion(page,api);
    await scheduledDashboard(page,api,dashboard,dashboardStamp,deliveryView);
    await attachmentSchedule(page,api,dashboard,dashboardStamp,deliveryView);
    await readerSchedule(page,api,dashboard,dashboardStamp,deliveryView);
    await modelHistoryJourney(page,api);
    await chatActionsJourney(page, api, copies);
    console.log(theme, width, 'passed');
  }
}
