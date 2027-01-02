// Two real sessions on an isolated copy. Opening the dashboard must never grant access to its reports.
import { fits, showsTheme } from '../shell.mjs';

const ask = (page, method, path, body) => page.eval(async (m, p, b) => {
  const me = await (await fetch('/api/me')).json();
  const response = await fetch(p, {
    method: m, headers: { 'X-CSRF-Token': me.csrfToken, 'Content-Type': 'application/json' },
    body: b ? JSON.stringify(b) : undefined,
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}, method, path, body || null);

async function fixtures(t, run) {
  const owner = await t.page('demo-explorer');
  const reader = await t.page('demo-viewer');
  await owner.goto('#/home');
  await reader.goto('#/home');
  const made = [];
  const make = async (path, body) => {
    const answer = await ask(owner, 'POST', path, body);
    t.equal(answer.status, 201, 'create ' + path);
    if (!path.endsWith('/items')) made.unshift(path + '/' + answer.body.id);
    return answer.body;
  };
  try {
    await run(owner, reader, make);
  } finally {
    for (const path of made) await ask(owner, 'DELETE', path);
  }
}

const contains = (page, text) => page.waitFor((s) => document.body.innerText.includes(s), text, { args: [text] });
const panelButton = (page, name) => page.click('.side-panel button', name);

async function share(page) {
  await page.click('.page-actions button', 'Share');
  await contains(page, 'Sharing gives access to this content, not to more data.');
  await page.settled();
}

export default async function sharing(t) {
  await t.check('dashboard access, tile access, and removing access are three separate operations', async () => {
    await fixtures(t, async (owner, reader, make) => {
      const names = [t.name('first'), t.name('second')];
      const reports = [];
      for (const name of names) reports.push(await make('/api/reports', { name, query: { measures: ['sales.revenue'] } }));
      const board = await make('/api/dashboards', { name: t.name('private') });
      const path = '/api/dashboards/' + board.id;
      const address = '#/dashboards/' + board.id;
      for (const report of reports) await make(path + '/items', { report_id: report.id });
      reader.allowStatus(path, 403);
      t.equal((await ask(reader, 'GET', path)).status, 403, 'the private dashboard');
      await owner.goto(address);
      await share(owner);
      if (t.narrow) {
        t.equal(await owner.active(), 'Close panel', 'initial Share focus');
        await owner.press('Tab', { shift: true });
        t.ok(await owner.eval(() => document.activeElement.matches('.share-add input:not([type=radio])')), 'wrap to username');
        await owner.press('Tab');
        t.equal(await owner.active(), 'Close panel', 'skip disabled Find and wrap');
        await owner.press('Escape');
        await owner.waitFor(() => !document.querySelector('.side-panel'), 'close Share');
        t.equal(await owner.active(), 'Share', 'return to opener');
        await share(owner);
      }
      await owner.fill('.share-add input:not([type="radio"])', 'demo-viewer');
      await owner.press('Enter');
      if (t.narrow) {
        await owner.waitFor(() => document.activeElement.matches('.share-add select'), 'focus on the access choice');
        await owner.press('Tab');
        t.equal(await owner.active(), 'Share', 'lookup result action');
        await owner.press('Tab');
        t.equal(await owner.active(), 'Close panel', 'wrap after a lookup');
      }
      await panelButton(owner, 'Share');
      await contains(owner, 'Let them view these 2 reports');
      await owner.settled();
      await fits(t, owner);
      await showsTheme(t, owner);
      await t.shot(owner, 'panel');
      const writes = () => owner.requests.filter((r) => r.method === 'PUT' && /^\/api\/reports\/\d+\/grants$/.test(r.path));
      t.equal(writes().length, 0, 'no implicit report grant');
      const detail = await ask(reader, 'GET', path);
      t.equal(detail.body.items.map((item) => item.report), [null, null], 'redacted reports');
      for (const secret of [...names, 'sales.revenue']) t.ok(!JSON.stringify(detail.body).includes(secret), 'no report content in dashboard response');
      await reader.goto('#/home');
      await contains(reader, 'Shared with me');
      await reader.goto(address);
      t.equal(await reader.count('[data-unshared]'), 2, 'two placeholders');
      t.ok(!(await reader.texts('.page-actions button')).includes('Share'), 'the viewer cannot grant access');
      await panelButton(owner, 'Let them view these 2 reports');
      await owner.settled();
      t.equal(writes().length, 2, 'one grant per report');
      await reader.goto(address);
      t.equal(await reader.texts('.tile-title'), names, 'both reports visible');
      await reader.goto('#/inbox');
      await contains(reader, board.name);
      const notices = (await ask(reader, 'GET', '/api/inbox')).body.items;
      const shared = notices.filter((n) => [board.name, ...names].includes(n.object?.name));
      t.equal(shared.length, 3, 'one notice per grant');
      await reader.click('main button', 'Mark all as read');
      await reader.waitFor(() => !document.querySelector('.inbox-count'), 'the share count clears');
      await panelButton(owner, 'Remove');
      await owner.settled();
      const revoked = (await ask(reader, 'GET', '/api/inbox')).body.items;
      t.equal(revoked.find((n) => n.id === shared.find((i) => i.object.name === board.name).id)?.object, null, 'the revoked notice names nothing');
      await reader.goto(address);
      await contains(reader, 'You do not have access to this');
      t.ok(!(await reader.text('body')).includes(board.name), 'the refusal does not name the dashboard');
      await fits(t, reader);
      await t.shot(reader, 'revoked');
    });
  });

  await t.check('adopting a private folder removes the direct grant, keeping access does not', async () => {
    await fixtures(t, async (owner, reader, make) => {
      const folder = await make('/api/folders', { name: t.name('closed') });
      const board = await make('/api/dashboards', { name: t.name('open'), everyone: 'full' });
      const path = '/api/dashboards/' + board.id;
      await owner.goto('#/home');
      await owner.click('.list-row button', `Move “${board.name}”`);
      await owner.choose('.side-panel select', folder.name);
      await contains(owner, 'Everyone will still be able to open this');
      t.ok(!(await owner.text('.side-panel')).includes('The owner of this folder'), 'everyone already has full access');
      await panelButton(owner, 'Move');
      await owner.settled();
      t.equal((await ask(reader, 'GET', path)).status, 200, 'kept everyone access');
      await owner.goto('#/home/' + folder.id);
      await owner.click('.list-row button', `Move “${board.name}”`);
      await owner.click('.side-panel input[value="folder"]');
      await panelButton(owner, 'Move');
      await owner.settled();
      reader.allowStatus(path, 403);
      t.equal((await ask(reader, 'GET', path)).status, 403, 'adopted private folder access');
    });
  });

  await t.check('unknown user, group name warning, inherited access and deliberate narrowing', async () => {
    await fixtures(t, async (owner, reader, make) => {
      const folder = await make('/api/folders', { name: t.name('granted') });
      const group = t.name('group');
      const inherited = { principal_type: 'group', principal: group, level: 'edit' };
      t.equal((await ask(owner, 'PUT', '/api/folders/' + folder.id + '/grants', inherited)).status, 200, 'set up inherited access');
      const board = await make('/api/dashboards', { name: t.name('nested') });
      const path = '/api/dashboards/' + board.id;
      t.equal((await ask(owner, 'PUT', path, { folder_id: folder.id })).status, 200, 'file dashboard');
      await owner.goto('#/dashboards/' + board.id);
      await share(owner);
      const writes = () => owner.requests.filter((r) => r.method === 'PUT' && r.path === path + '/grants').length;
      const before = writes();
      await owner.fill('.share-add input:not([type="radio"])', t.name('unknown'));
      await owner.press('Enter');
      await contains(owner, 'No one with this username has signed in yet');
      await owner.click('.share-add label', 'Group');
      await owner.fill('.share-add input[list]', group);
      await contains(owner, 'CubeBI cannot check this name');
      await panelButton(owner, 'Share');
      await contains(owner, 'Narrow access');
      await owner.click('dialog[open] button', 'Cancel');
      t.equal(writes(), before, 'no change before confirmation');
      await panelButton(owner, 'Share');
      await owner.click('dialog[open] button', 'Narrow access');
      await owner.settled();
      t.equal(writes(), before + 1, 'one confirmed change');
      t.equal((await ask(owner, 'GET', path + '/grants')).body.grants.map((g) => g.level), ['view'], 'the narrower grant');
      await owner.click('.share-add label', 'Everyone');
      await panelButton(owner, 'Share');
      await owner.settled();
      t.equal((await ask(reader, 'GET', path)).status, 200, 'everyone can view the dashboard');
    });
  });

  await t.check('a malformed group or losing your own full access changes nothing', async () => {
    await fixtures(t, async (owner, _reader, make) => {
      const manager = await t.page('demo-developer');
      await manager.goto('#/home');
      const board = await make('/api/dashboards', { name: t.name('manage') });
      const path = '/api/dashboards/' + board.id + '/grants';
      const me = (await ask(manager, 'GET', '/api/me')).body;
      const grant = { principal_type: 'user', principal: me.sub, level: 'full' };
      t.equal((await ask(owner, 'PUT', path, grant)).status, 200, 'the manager has full access');
      const notices = (await ask(manager, 'GET', '/api/inbox')).body.items;
      const ids = notices.filter(n => n.object?.name === board.name).map(n => n.id);
      t.equal((await ask(manager, 'POST', '/api/inbox/read', { ids })).status, 204, 'acknowledge the direct grant');
      manager.allowStatus(path, 409);
      manager.allowStatus(path, 400);
      await manager.goto('#/dashboards/' + board.id);
      await share(manager);
      await panelButton(manager, 'Remove');
      await contains(manager, 'This would remove your own full access');
      await manager.click('.share-add label', 'Group');
      await manager.fill('.share-add input[list]', 'bad/group');
      await panelButton(manager, 'Share');
      await contains(manager, 'Invalid grant principal');
      t.equal((await ask(owner, 'GET', path)).body.grants.map((g) => [g.principal, g.level]), [[me.sub, 'full']], 'the original grant remains');
    });
  });
}
