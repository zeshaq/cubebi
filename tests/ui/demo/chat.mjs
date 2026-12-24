import assert from 'node:assert/strict';

const thread = { id: 'sample', title: 'Regional sales' };
const events = [
  { t: 'delta', text: 'Discard this' }, { t: 'discard' },
  { t: 'tool', id: 'one', name: 'query' },
  { t: 'result', id: 'one', name: 'query', result: { rows: [{ region: 'East', sales: '56' }, { region: 'West', sales: '78' }], truncated: true } },
  { t: 'tool', id: 'two', name: 'to_chart' },
  { t: 'result', id: 'two', name: 'to_chart', result: { chartType: 'bar', query: {} } },
  { t: 'delta', text: 'West leads.' }, { t: 'end', outcome: 'done' },
];
let deleted = false;
export function chatFixture(req, res, path) {
  const json = body => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (req.method === 'GET') return json({ items: [], next: null });
  let data = '';
  req.on('data', chunk => { data += chunk; });
  req.on('end', () => {
    if (req.method === 'DELETE') {
      assert.deepEqual(JSON.parse(data), { confirm: true });
      deleted = true;
      return res.writeHead(204).end();
    }
    if (path === '/api/threads') return json(thread);
    assert.equal(path, '/api/threads/sample/run');
    if (JSON.parse(data).text === 'Follow up') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      return res.end(JSON.stringify({ t: 'end', outcome: 'limit', code: 'user_day' }) + '\n');
    }
    const payload = JSON.parse(data);
    if (payload.text === '/monthly-review') {
      assert.equal(payload.skill, 'monthly-review');
      assert.equal(payload.dashboard.title, 'Sales overview');
      assert.equal(payload.dashboard.tiles.length, 7);
      assert.deepEqual(Object.keys(payload.dashboard).sort(), ['controls', 'tiles', 'title']);
    } else assert.deepEqual(payload, { text: thread.title });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    for (const event of events) res.write(JSON.stringify(event) + '\n');
    res.end();
  });
}

export async function chatJourney(page, api) {
  deleted = false;
  api.set('/api/chat/menu', { skills: [{ name: 'monthly-review', title: 'Monthly review', description: 'Review a month' }], suggestions: [] });
  api.set('/api/chat/status', { enabled: true, retentionDays: 30 });
  await page.goto('#/chat');
  assert.equal(await page.count('a[href="#/chat"]') > 0, true);
  await page.fill('.chat textarea', thread.title);
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat-assistant')?.innerText.includes('West leads.'), 'chat answer');
  assert.equal(await page.count('.chat-result-bar'), 2);
  assert.equal(await page.count('.chat tbody tr'), 2);
  assert.ok(!await page.eval(() => document.body.innerText.includes('Discard this')));
  await page.fill('.chat textarea', 'Follow up');
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat [role=alert]')?.innerText.includes('Daily AI spending limit'), 'daily spending limit');
  await page.noOverflow();
  await page.click('.chat button', 'Delete all chats');
  await page.click('dialog button', 'Cancel');
  assert.equal(deleted, false);
  await page.click('.chat button', 'Delete all chats');
  await page.click('dialog button', 'Delete all');
  await page.waitFor(() => !document.querySelector('.chat-assistant'), 'deleted chats');
  assert.equal(deleted, true);
  await page.goto('#/dashboards/1');
  await page.click('button', 'Ask AI');
  await page.waitFor(() => document.querySelector('.chat textarea'), 'dashboard chat');
  await page.waitFor(() => document.querySelector('.chat option[value="monthly-review"]'), 'workflow discovery');
  assert.equal(await page.count('.chat input[type="checkbox"]:checked'), 0);
  await page.click('.chat input[type="checkbox"]');
  await page.fill('.chat textarea', '/monthly-review');
  await page.waitFor(() => document.querySelector('.chat select[id$="-skill"]')?.value === 'monthly-review', 'workflow selection');
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat-assistant')?.innerText.includes('West leads.'), 'workflow response');
  await page.noOverflow();
  const me = api.get('/api/me');
  api.set('/api/me', { ...me, realRole: 'admin', viewAs: { role: 'viewer', groups: [] } });
  const before = page.requests.length;
  await page.goto('#/chat');
  assert.equal(await page.count('.chat textarea, a[href="#/chat"]'), 0);
  assert.ok(!page.requests.slice(before).some(r => r.path === '/api/chat/status' || r.path === '/api/threads'));
  api.set('/api/me', me);
  api.set('/api/chat/status', { enabled: false });
  await page.goto('#/chat');
  assert.equal(await page.count('.chat textarea, a[href="#/chat"]'), 0);
}
