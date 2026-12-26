import assert from 'node:assert/strict';

const thread = { id: 'sample', title: 'Regional sales' };
const input = { sql: 'SELECT category, MEASURE(revenue) FROM sales GROUP BY category' };
const query = { measures: ['sales.revenue'], dimensions: ['sales.category'] };
const events = [
  { t: 'delta', text: 'Discard this' }, { t: 'discard' },
  { t: 'tool', id: 'one', name: 'query' },
  { t: 'result', input, id: 'one', name: 'query', result: { rows: [{ region: 'East', sales: '56' }, { region: 'West', sales: '78' }], truncated: true } },
  { t: 'tool', id: 'two', name: 'to_chart' },
  { t: 'result', input, id: 'two', name: 'to_chart', result: { chartType: 'bar', query } },
  { t: 'delta', text: 'West leads.' }, { t: 'message', content: 'West leads.' }, { t: 'end', outcome: 'done', messageId:'9007199254740993', context: { usedBytes: 6254, maxBytes: 49152, omitted: 12 } },
];
let deleted = false;
export function chatFixture(req, res, path, aiProvider) {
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
    assert.equal(req.headers['x-cubebi-ai-provider'], aiProvider);
    if (JSON.parse(data).text === 'Follow up') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      return res.end(JSON.stringify({ t: 'end', outcome: 'limit', code: 'user_day' }) + '\n');
    }
    const payload = JSON.parse(data);
    if (payload.text === '/monthly-review') {
      assert.equal(payload.skill, 'monthly-review');
      assert.equal(payload.dashboard.title, 'Sales overview');
      assert.equal(payload.dashboard.tiles.length, 7);
      assert.equal(payload.dashboard.fields.length, 7);
      assert.ok(payload.dashboard.fields.flat().includes('sales.revenue'));
      assert.deepEqual(Object.keys(payload.dashboard).sort(), ['controls', 'fields', 'tiles', 'title']);
    } else assert.deepEqual(payload, { text: thread.title });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (payload.dashboard) {
      const proposal = { action: 'filter', target: 'Date range', value: 'last 90 days' };
      res.write(JSON.stringify({ t:'tool', name:'propose_dashboard_change', id:'change' }) + '\n');
      res.write(JSON.stringify({ t:'result', name:'propose_dashboard_change', id:'change', result:{proposal} }) + '\n');
    }
    for (const event of events) res.write(JSON.stringify(event) + '\n');
    res.end();
  });
}

export async function chatJourney(page, api) {
  deleted = false;
  api.set('/api/chat/menu', { skills: [{ name: 'monthly-review', title: 'Monthly review', description: 'Review a month' }], suggestions: [{ view:'sales', questions:[thread.title] }] });
  api.set('/api/chat/status', { enabled: true, retentionDays: 30, rowLimit: 7, aiProvider: 'deepseek' });
  await page.goto('#/chat');
  assert.equal(await page.count('a[href="#/chat"]') > 0, true);
  await page.waitFor(() => document.querySelector('.ai-banner')?.innerText.includes('7 rows per query'), 'AI banner row limit');
  assert.ok(await page.eval(() => document.querySelector('.ai-banner').innerText.includes('112 rows per question')));
  assert.ok(await page.eval(() => document.querySelector('.ai-banner').innerText.includes('DeepSeek')));
  assert.ok(await page.eval(() => document.querySelector('.chat').innerText.includes('7 rows per query')));
  assert.ok(await page.eval(() => document.querySelector('.chat').innerText.includes('DeepSeek receives')));
  await page.waitFor(() => document.querySelector('.chat-suggestions button'), 'suggested sales question');
  await page.click('.chat-suggestions button', thread.title);
  assert.equal(await page.eval(() => document.querySelector('.chat textarea').value), thread.title);
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat-assistant')?.innerText.includes('West leads.'), 'chat answer');
  assert.equal(await page.count('.chat-result-bar'), 2);
  await page.waitFor(() => document.querySelector('.chat meter')?.value === 6254, 'history context meter');
  assert.equal(await page.count('.chat-result-panel button, .chat-sql'), 0);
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
  const me = api.get('/api/me');
  api.set('/api/me', { ...me, downloads: true, permissions: [...me.permissions, 'content.download'] });
  await page.goto('#/dashboards/1');
  assert.ok(await page.count('.page-actions [aria-label="Download dashboard"], .tile [aria-label="Download tile"]') > 1);
  await page.click('button', 'Ask AI');
  await page.waitFor(() => document.querySelector('.chat textarea'), 'dashboard chat');
  await page.waitFor(() => document.querySelector('.chat option[value="monthly-review"]'), 'workflow discovery');
  assert.equal(await page.count('.chat input[type="checkbox"]:checked'), 0);
  assert.ok(await page.eval(() => document.querySelector('.chat').innerText.includes('current controls with DeepSeek')));
  await page.click('.chat input[type="checkbox"]');
  await page.click('.chat button', 'Summarize dashboard');
  assert.match(await page.eval(() => document.querySelector('.chat textarea').value), /Summarize this dashboard/);
  await page.eval(() => {
    const tile = document.querySelector('.chat-insights select');
    tile.value = '1';
    tile.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.click('.chat button', 'Explain tile');
  assert.match(await page.eval(() => document.querySelector('.chat textarea').value), /Explain tile 1/);
  await page.click('.chat button', 'Why did this change?');
  assert.match(await page.eval(() => document.querySelector('.chat textarea').value), /previous period/);
  await page.fill('.chat textarea', '/monthly-review');
  await page.waitFor(() => document.querySelector('.chat select[id$="-skill"]')?.value === 'monthly-review', 'workflow selection');
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat-assistant')?.innerText.includes('West leads.'), 'workflow response');
  await page.waitFor(() => document.querySelector('[aria-label="Proposed dashboard change"]'), 'pending proposal');
  const original = await page.eval(() => [location.hash,document.querySelector('.page-actions select').value]);
  assert.notEqual(original[1], 'last 90 days');
  await page.click('.chat button', 'Apply to this view');
  await page.waitFor(() => document.querySelector('.page-actions select').value === 'last 90 days', 'temporary date range');
  assert.equal(await page.eval(() => location.hash), original[0]);
  assert.equal(await page.count('a[href^="#/print/"], [aria-label^="Download "]'), 0);
  assert.ok((await page.text('.view-tools')).includes('Reset to print or download'));
  await page.noOverflow();
  // Exercise both ways out. A reload must drop a preview even without explicit reset.
  if (page.width === 'desktop') {
    await page.press('Escape');
    await page.click('.view-tools button', 'Reset chat view');
    await page.settled();
  } else await page.goto('#/dashboards/1');
  assert.equal(await page.count('a[href^="#/print/"]'), 1);
  assert.ok(await page.count('.tile [aria-label="Download tile"]') > 0);
  api.set('/api/me', me);
  assert.deepEqual(await page.eval(() => [location.hash,document.querySelector('.page-actions select').value]), original);
  api.set('/api/me', { ...me, realRole: 'admin', viewAs: { role: 'viewer', groups: [] } });
  const before = page.requests.length;
  await page.goto('#/chat');
  assert.equal(await page.count('.chat textarea, a[href="#/chat"], .ai-banner'), 0);
  assert.ok(!page.requests.slice(before).some(r => r.path === '/api/chat/status' || r.path === '/api/threads'));
  api.set('/api/me', me);
  api.set('/api/chat/status', { enabled: false });
  await page.goto('#/chat');
  assert.equal(await page.count('.chat textarea, a[href="#/chat"], .ai-banner'), 0);
}

export async function chatActionsJourney(page, api, copies) {
  const me = api.get('/api/me');
  const dashboards = api.get('/api/dashboards');
  api.set('/api/me', { ...me, role: 'developer',
    permissions: [...me.permissions, 'cube.semantic-sql', 'cube.sql', 'content.write'] });
  api.set('/api/chat/status', { enabled: true, retentionDays: null, aiProvider: 'anthropic' });
  api.set('/api/dashboards', [...dashboards, { id: 80, name: 'Sales draft', access: 'edit' }]);
  api.set('/api/dashboards/80/draft', { revision: 6 });
  api.set('/cubejs-api/v1/sql', { sql: { sql: ['SELECT generated_plan', []] } });
  await page.goto('#/chat');
  await page.fill('.chat textarea', thread.title);
  await page.click('.chat button', 'Send');
  await page.waitFor(() => !!document.querySelector('.chat-result-panel .chat-sql'), 'SQL disclosure');
  assert.equal(await page.count('.chat-certify'), 0);
  await page.click('.chat-sql summary', 'Show SQL');
  await page.waitFor(() => document.querySelector('.chat-sql')?.innerText.includes('SELECT generated_plan'), 'current generated SQL');
  assert.equal(await page.eval(() => document.querySelector('.chat-sql pre').innerText), input.sql);
  await page.noOverflow();
  const before = copies.length;
  await page.click('.chat-result-panel button', 'Save as report');
  await page.click('dialog[open] button', 'Cancel');
  assert.equal(copies.length, before);
  await page.click('.chat-result-panel button', 'Add to dashboard');
  await page.fill('dialog[open] input', 'Chat chart');
  await page.choose('dialog[open] select', 'Sales draft (#80)');
  await page.click('dialog[open] button', 'Save and add to draft');
  await page.waitFor(() => !!document.querySelector('.chat-result-panel a[href="#/dashboards/80"]'), 'draft updated');
  assert.deepEqual(copies.splice(before), [
    { path: '/api/reports', body: { name: 'Chat chart', description: '', query_kind: 'json', query, viz: { type: 'bar' } } },
    { path: '/api/dashboards/80/draft', body: { revision: 6,
      change: { method: 'POST', path: '/api/dashboards/80/items', body: { report_id: 101, width: 1 } } } },
  ]);
  await page.click('.chat-result-panel button', 'Open in Explore');
  await page.waitFor(() => !!document.querySelector('.explore'), 'chat draft in Explore');
  assert.ok(await page.eval(() => /^#\/explore\?draft=[a-f0-9-]+$/.test(location.hash)));
  assert.equal(copies.length, before);
  api.set('/api/me', { ...me, role: 'admin', permissions: [...me.permissions, 'cube.semantic-sql', 'cube.sql', 'content.write', 'admin'] });
  api.set('/cubejs-api/v1/dry-run', { normalizedQueries: [query] });
  await page.goto('#/chat');
  await page.fill('.chat textarea', thread.title);
  await page.click('.chat button', 'Send');
  await page.waitFor(() => document.querySelector('.chat-certify'), 'administrator certification');
  await page.click('.chat-certify button', 'Certify this answer');
  await page.fill('dialog[open] input[placeholder="sales-by-region"]', 'revenue-per-category');
  await page.fill('dialog[open] input[maxlength="500"]', 'Revenue per category?');
  await page.eval(() => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) return click.call(this);
      document.body.dataset.candidate = this.download;
      HTMLAnchorElement.prototype.click = click;
    };
  });
  await page.click('dialog[open] button', 'Check and download');
  await page.waitFor(() => document.body.dataset.candidate === 'revenue-per-category.md', 'checked example downloaded');
  assert.equal(copies.length, before);
  api.delete('/cubejs-api/v1/dry-run');
  api.set('/api/me', me);
  api.set('/api/dashboards', dashboards);
  api.set('/api/chat/status', { enabled: false });
  api.delete('/cubejs-api/v1/sql');
}
