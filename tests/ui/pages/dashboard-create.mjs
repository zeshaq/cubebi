// The lock must work across form submissions and the error panel's retry action.
export default async function dashboardCreate(t) {
  await t.check('one dashboard for rapid submissions, with a deliberate retry after failure', async () => {
    const page = await t.page('demo-explorer');
    const name = t.name('rapid');
    await page.goto('#/dashboards');
    await page.fill('input[placeholder="New dashboard name"]', name);
    await page.eval(() => {
      const real = window.fetch;
      window.creates = 0;
      const hold = new Promise(resolve => { window.releaseCreate = resolve; });
      window.fetch = async (url, init) => {
        if (url === '/api/dashboards' && init?.method === 'POST') {
          window.creates++;
          if (window.creates === 1) return new Response(JSON.stringify({ error: 'Try later' }), { status: 500 });
          await hold;
        }
        return real(url, init);
      };
    });
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('.error-state button'), 'a retry after the failed create');
    t.equal(await page.eval(() => document.querySelector('form button[type=submit]').disabled), false, 'Create is available again');
    // Race the retry against two submissions while its request is pending.
    await page.eval(() => {
      const button = document.querySelector('form button[type=submit]');
      document.querySelector('.error-state button').click();
      button.click();
      button.form.requestSubmit();
    });
    await page.waitFor(() => window.creates >= 2, 'the retry');
    const pending = await page.eval(() => [window.creates, document.querySelector('form button[type=submit]').disabled]);
    await page.eval(() => window.releaseCreate());
    await page.waitFor(n => document.querySelector('h1')?.innerText === n, 'the new dashboard', { args: [name] });
    await page.settled();
    const removed = await page.eval(async n => {
      const me = await (await fetch('/api/me')).json();
      const list = await (await fetch('/api/dashboards')).json();
      const statuses = [];
      for (const board of list.filter(d => d.name === n)) {
        const answer = await fetch('/api/dashboards/' + board.id, { method: 'DELETE', headers: { 'X-CSRF-Token': me.csrfToken } });
        statuses.push(answer.status);
      }
      return statuses;
    }, name);
    t.equal(pending, [2, true], 'one failed attempt and one pending request with Create disabled');
    t.equal(removed, [204], 'only one dashboard was created and deleted');
  });
}
