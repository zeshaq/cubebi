import assert from 'node:assert/strict';

const thread = { id: 'sample', title: 'Regional sales' };
const events = [
  { t: 'delta', text: 'Discard this' }, { t: 'discard' },
  { t: 'tool', id: 'one', name: 'query' },
  { t: 'result', id: 'one', name: 'query', result: { rows: [{ region: 'East', sales: '56' }, { region: 'West', sales: '78' }], truncated: true } },
  { t: 'tool', id: 'two', name: 'to_chart' },
  { t: 'result', id: 'two', name: 'to_chart', result: { chartType: 'bar', query: {} } },
  { t: 'delta', text: 'West leads.' }, { t: 'message', content: 'West leads.' }, { t: 'end', outcome: 'done', messageId:'9007199254740993', context: { usedBytes: 6254, maxBytes: 49152, omitted: 12 } },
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
    if (path === '/api/threads/sample/messages/9007199254740993/feedback') {
      assert.equal(req.method,'PUT');
      assert.deepEqual(JSON.parse(data), { vote:'up', reason:'Clear comparison' });
      return res.writeHead(204).end();
    }
    if (path === '/api/threads') return json(thread);
    assert.equal(path, '/api/threads/sample/run');
    if (JSON.parse(data).text === 'Follow up') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      return res.end(JSON.stringify({ t: 'end', outcome: 'limit', code: 'user_day' }) + '\n');
    }
    assert.deepEqual(JSON.parse(data), { text: thread.title });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    for (const event of events) res.write(JSON.stringify(event) + '\n');
    res.end();
  });
}

export async function chatJourney(page, api) {
  deleted = false;
  api.set('/api/chat/menu', { skills: [], suggestions: [{ view:'sales', questions:[thread.title] }] });
  api.set('/api/chat/status', { enabled: true, retentionDays: 30 });
  await page.goto('#/chat');
  assert.equal(await page.count('a[href="#/chat"]') > 0, true);
  await page.waitFor(() => document.querySelector('.chat-suggestions button'), 'suggested sales question');
  await page.click('.chat-suggestions button', thread.title);
  assert.equal(await page.eval(() => document.querySelector('.chat textarea').value), thread.title);
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat-assistant')?.innerText.includes('West leads.'), 'chat answer');
  assert.equal(await page.count('.chat-result-bar'), 2);
  await page.waitFor(() => document.querySelector('.chat meter')?.value === 6254, 'history context meter');
  assert.equal(await page.count('.chat tbody tr'), 2);
  assert.ok(!await page.eval(() => document.body.innerText.includes('Discard this')));
  await page.click('.chat [aria-label="Thumbs up"]');
  assert.equal(await page.eval(() => document.querySelector('.answer-feedback button[type=submit]').disabled), true);
  await page.fill('.answer-feedback textarea', 'Clear comparison');
  await page.click('.answer-feedback button', 'Save feedback');
  await page.waitFor(() => document.querySelector('.answer-feedback [role=status]'), 'saved feedback');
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
