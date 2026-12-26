// Exercise real grants and revision checks on disposable dashboards. The
// browser holds a response only long enough to reproduce navigation races.
import { openNavigation } from '../shell.mjs';

const request = (page, method, path, body) => page.eval(async (method, path, data) => {
  const me = await (await fetch('/api/me')).json();
  const response = await fetch(path, {
    method, headers: { 'X-CSRF-Token': me.csrfToken, 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}, method, path, body || null);

async function withDashboard(t, check) {
  const owner = await t.page('demo-explorer');
  await owner.goto('#/home');
  const name = t.name('editor');
  const created = await request(owner, 'POST', '/api/dashboards', { name, everyone: 'edit' });
  t.equal(created.status, 201, 'created dashboard');
  const path = '/api/dashboards/' + created.body.id;
  const edit = async description => {
    const { revision } = (await request(owner, 'GET', path + '/draft')).body;
    const change = { method: 'PUT', path, body: { name, description, date_range: null } };
    t.equal((await request(owner, 'PUT', path + '/draft', { revision, change })).status, 200, 'saved draft');
  };
  try {
    await check({ owner, name, path, address: '#/dashboards/' + created.body.id, edit });
  } finally {
    await request(owner, 'DELETE', path);
  }
}

async function openEditor(page, address) {
  await page.goto('#/dashboards');
  await page.follow(address);
  await page.click('.page-actions button', 'Edit');
  await page.waitFor(() => document.querySelector('.draft-bar'), 'draft editor');
  await page.settled();
}

async function holdNextSave(page, path) {
  await page.eval(target => {
    const real = window.fetch;
    window.fetch = async (url, init) => {
      if (url !== target || init?.method !== 'PUT') return real(url, init);
      window.fetch = real;
      const response = await real(url, init);
      await new Promise(resolve => { window.releaseSave = resolve; });
      return response;
    };
  }, path + '/draft');
}

export default async function dashboardEditor(t) {
  await t.check('editor access changes clear the draft and cancel queued writes', () =>
    withDashboard(t, async ({ owner, path, address, edit }) => {
      const editor = await t.page('demo-developer');
      const demo = (await request(owner, 'GET', '/api/dashboards')).body.find(d => d.name === 'Sales overview');
      const { items } = (await request(owner, 'GET', '/api/dashboards/' + demo.id)).body;
      t.equal((await request(owner, 'POST', path + '/items', { report_id: items[0].report.id })).status, 201, 'added report');
      await edit('Editors only');
      await openEditor(editor, address);
      t.equal(await editor.eval(() => document.querySelector('.toolbar input').value), 'Editors only', 'draft opened');
      t.equal(await editor.count('.tile'), 1, 'report visible');
      const grant = { principal_type: 'everyone', principal: null, level: 'view' };
      t.equal((await request(owner, 'PUT', path + '/grants', grant)).status, 200, 'changed grant');
      editor.allowStatus(path + '/draft', 403);
      await holdNextSave(editor, path);
      await editor.fill('.title-input', t.name('rename'));
      await editor.press('Tab');
      await editor.waitFor(() => Boolean(window.releaseSave), 'first save returned');
      await editor.fill('.toolbar input', 'Queued description');
      await editor.press('Tab');
      await editor.eval(() => window.releaseSave());
      await editor.waitFor(() => document.querySelector('[data-content-refused]'), 'editor refusal');
      await editor.settled();
      t.equal(await editor.count('.tile, .draft-bar, .title-input, .toolbar, .save-errors'), 0, 'draft unmounted');
      t.equal(editor.requests.filter(r => r.path === path + '/draft' && r.method === 'PUT').map(r => r.status), [403], 'one refused save');
      await editor.click('button', 'Open dashboard again');
      await editor.waitFor(() => document.querySelector('.tile'), 'allowed published view');
      t.ok(!(await editor.text('main')).includes('Editors only'), 'published view omits draft text');
      t.ok(!(await editor.texts('.page-actions button')).includes('Edit'), 'no editing rights');
    }));

  await t.check('a late save conflict keeps the editor and its rejected text until discarded', () =>
    withDashboard(t, async ({ owner, path, address, edit }) => {
      const tab = await owner.tab();
      await openEditor(tab, address);
      await edit('Newer draft');
      tab.allowStatus(path + '/draft', 409);
      await holdNextSave(tab, path);
      await tab.fill('.toolbar input', 'Keep this text');
      await openNavigation(t, tab);
      await tab.click('.rail-items a', 'Dashboards');
      await tab.waitFor(() => window.releaseSave && location.hash === '#/dashboards', 'navigation during pending save');
      t.equal(await tab.count('.draft-bar'), 1, 'pending save keeps editor open');
      await tab.eval(() => window.releaseSave());
      await tab.waitFor(hash => location.hash === hash && document.querySelector('.save-errors'), 'conflict at dashboard', { args: [address] });
      t.ok((await tab.text('.save-errors')).includes('Keep this text'), 'rejected text is available');
      t.equal(await tab.eval(() => document.querySelector('.toolbar input').value), 'Newer draft', 'latest draft shown');
      await tab.click('.save-errors button', 'Discard edit');
      await tab.eval(() => history.back());
      await tab.waitFor(() => document.querySelector('h1')?.innerText === 'Dashboards', 'Back after discarding');
      t.equal((await request(owner, 'GET', path + '/draft')).body.description, 'Newer draft', 'no automatic replay');
    }));

  await t.check('a blocked Back preserves the list entry and the latest editor address', () =>
    withDashboard(t, async ({ owner, path, address, edit }) => {
      const tab = await owner.tab();
      await openEditor(tab, address);
      await edit('Another revision');
      tab.allowStatus(path + '/draft', 409);
      await tab.fill('.toolbar input', 'Keep after Back');
      await tab.eval(() => history.back());
      await tab.waitFor(hash => location.hash === hash && document.querySelector('.save-errors'),
        'return to the editor with the conflict', { args: [address] });
      t.ok((await tab.text('.save-errors')).includes('Keep after Back'), 'rejected edit stays available');
      await tab.click('.save-errors button', 'Discard edit');
      await tab.eval(() => history.back());
      await tab.waitFor(() => document.querySelector('h1')?.innerText === 'Dashboards', 'original list entry');
      t.equal((await request(owner, 'GET', path + '/draft')).body.description, 'Another revision', 'newer draft preserved');
    }));

  await t.check('Back saves a focused description before leaving', () =>
    withDashboard(t, async ({ owner, path, address }) => {
      const tab = await owner.tab();
      await openEditor(tab, address);
      await tab.fill('.toolbar input', 'Before Back');
      await tab.eval(() => history.back());
      await tab.waitFor(() => document.querySelector('h1')?.innerText === 'Dashboards', 'return to the list after save');
      t.equal((await request(owner, 'GET', path + '/draft')).body.description, 'Before Back', 'focused text saved');
    }));
}
