// The audit log (#/audit-log, plan 1.7 package 2, ADR 0032), as an Admin, the only role that has it, and as a Viewer, who is
// refused. The records it reads are the copy's own: at least the demo users' sign-ins. Where a check needs more records
// than the smallest page of the search holds, it makes them (reports created and deleted again); records are never deleted.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

const USER = 'demo-admin';
const PATH = '/api/audit-log';
const FORM = '.audit-filters';
const SMALLEST = 25;
const TRUNCATED = `Only the newest ${SMALLEST} records are shown, and there are more. Narrow the time or the other filters to see the rest.`;
const COLUMN = { person: 2, action: 3, outcome: 4 };

const field = (label) => `${FORM} [data-ui="${label}"]`;
/** Marks the form's controls by their labels, so that a check names a field as a person reads it. */
const markFields = (page) => page.eval((form) => {
  for (const l of document.querySelectorAll(`${form} label`)) l.querySelector('input, select').dataset.ui = l.querySelector('span').innerText.trim();
}, FORM);
const column = (page, n) => page.texts(`.audit-result tbody td:nth-child(${n})`);
const searches = (page) => page.requests.filter((r) => r.path === PATH).length;

async function open(page) {
  await page.goto('#/audit-log');
  await markFields(page);
}

/** Presses Search and waits for the answer of exactly this search. */
async function search(page) {
  const before = searches(page);
  await page.click(`${FORM} button`, 'Search');
  const end = Date.now() + 30_000;
  while (searches(page) === before && Date.now() < end) await new Promise((r) => { setTimeout(r, 40); });
  await page.settled();
}

/** Makes records until a search for the smallest page is cut: a report created (with its grant to everyone) and deleted writes three. */
async function enoughRecords(t, page) {
  const names = Array.from({ length: Math.ceil((SMALLEST + 1) / 3) }, () => t.name('audit'));
  const done = await page.eval(async (path, limit, all) => {
    // Every body is read to its end: Chromium counts a request whose answer was not read as still running.
    const ask = async (url, init) => {
      const answer = await fetch(url, init);
      const text = await answer.text();
      return { status: answer.status, body: text ? JSON.parse(text) : null };
    };
    // Always create a known grant. Earlier API tests may have filled the log with other principals.
    const headers = { 'X-CSRF-Token': (await ask('/api/me')).body.csrfToken, 'Content-Type': 'application/json' };
    for (const name of all) {
      const made = await ask('/api/reports', { method: 'POST', headers, body: JSON.stringify({ name, everyone: 'full', query: { measures: ['sales.revenue'] } }) });
      if (made.status !== 201) return `a report was answered ${made.status}`;
      const gone = await ask(`/api/reports/${made.body.id}`, { method: 'DELETE', headers });
      if (gone.status !== 204) return `its deletion was answered ${gone.status}`;
    }
    return (await ask(`${path}?limit=${limit}`)).body.truncated ? 'enough' : 'still not cut';
  }, PATH, SMALLEST, names);
  t.equal(done, 'enough', 'the records the check needs');
}

export default async function auditLog(t) {
  await t.check('an Admin: the list, the Tab order, the theme and the width', async () => {
    const page = await t.page(USER);
    await open(page);
    t.equal(await page.text('h1'), 'Audit log', 'the title');
    t.equal(await page.texts('.audit-result thead th'), ['Time', 'Person', 'Action', 'Outcome', 'Object', 'Detail'], 'the columns');
    t.ok((await column(page, COLUMN.action)).includes('sign-in'), 'the list holds no sign-in, and this user has signed in');
    const times = await page.eval(() => [...document.querySelectorAll('.audit-result tbody time')].map((e) => e.dateTime));
    t.equal(times, [...times].sort().reverse(), 'the times, newest first');
    // Chromium's field for a time is several Tab stops in one element, at which the walk ends: the rest is walked from after it.
    await tabOrder(t, page, USER, ['Name', 'Subject', 'Action', 'Outcome', 'From']);
    await page.focus(field('Show'));
    t.equal((await page.tabOrder({ from: 'here' }))[0], 'Search', 'the Tab stop after the last field');
    if (!t.narrow) {
      t.ok(await page.eval(() => { const w = document.querySelector('.audit-result .table-wrap'); return w.scrollWidth <= w.clientWidth; }),
        'the table is cut at its right edge, where the detail is, on a wide screen');
    }
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'list');
    await escapeFromAccountMenu(t, page, USER, 'View as…');
  });

  await t.check('an Admin: the filters by action, outcome, name, subject and time', async () => {
    const page = await t.page(USER);
    await open(page);
    await page.choose(field('Action'), 'sign-in');
    await page.choose(field('Outcome'), 'ok');
    await page.fill(field('Name'), USER.slice(2).toUpperCase());
    await search(page);
    const people = await column(page, COLUMN.person);
    t.ok(people.length > 0, 'the search by a part of the name finds nothing');
    t.ok(people.every((p) => p.startsWith(`${USER} `)), 'the search by name lists another person');
    t.equal([...new Set(await column(page, COLUMN.action)), ...new Set(await column(page, COLUMN.outcome))], ['sign-in', 'ok'], 'the actions and outcomes found');
    await fits(t, page);
    await t.shot(page, 'filtered');
    // The subject the list shows beside the name finds the same records.
    await page.fill(field('Name'), '');
    await page.fill(field('Subject'), people[0].slice(USER.length + 1));
    await search(page);
    t.equal(await column(page, COLUMN.person), people, 'the people found by the subject');
    // A time after every record: nothing, and the page says so.
    await page.eval((s) => {
      const el = document.querySelector(s);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '2999-01-01T00:00');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, field('From'));
    await search(page);
    t.equal([await page.count('.audit-result tbody tr'), await page.text('.audit-result .empty')], [0, 'No records match these filters.'], 'the rows and the empty state');
    await fits(t, page);
    await t.shot(page, 'empty');
  });

  await t.check('an Admin: a result cut at the limit says so', async () => {
    const page = await t.page(USER);
    await open(page);
    await enoughRecords(t, page);
    await page.choose(field('Show'), String(SMALLEST));
    await search(page);
    t.equal([await page.count('.audit-result tbody tr'), await page.text('.audit-truncated')], [SMALLEST, TRUNCATED], 'the rows and the notice');
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'truncated');
    // Those reports are open to everyone, which is a record of its own: what it says, and to whom access was given.
    await page.choose(field('Action'), 'report.grant');
    await search(page);
    t.equal(await page.text('.audit-result tbody tr td:last-child'), '{"level":"full","principal":null,"previous_level":null,"principal_type":"everyone"}', 'the detail of a grant to everyone');
    await fits(t, page);
    await t.shot(page, 'grants');
    await page.choose(field('Action'), 'Any');
    await page.fill(field('Name'), 'apitest-ui-nobody');
    await search(page);
    t.equal([await page.count('.audit-truncated'), await page.count('.audit-result .empty')], [0, 1], 'the notice and the empty state of a search that finds nothing');
  });

  await t.check('an Admin: a search the server refuses shows the error, and the next one works', async () => {
    const page = await t.page(USER);
    await open(page);
    page.allowStatus(PATH, 400);
    const setTimes = (from, to) => page.eval((pairs) => {
      for (const [s, v] of pairs) {
        const el = document.querySelector(s);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }, [[field('From'), from], [field('To'), to]]);
    await setTimes('2026-12-02T00:00', '2026-12-01T00:00');
    await search(page);
    t.equal([await page.text('.error-state .error'), await page.count('.audit-result')], ['The audit log could not be searched: “From” must not be after “To”.', 0], 'the error and the older result');
    await fits(t, page);
    await t.shot(page, 'error');
    await setTimes('', '');
    await search(page);
    t.equal([await page.count('.error-state'), await page.count('.audit-result tbody tr') > 0], [0, true], 'the error and the result of the next search');
  });

  await t.check('a Viewer is refused the audit log', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/audit-log');
    t.equal(await page.text('.no-access'), 'Not available Your role does not allow this', 'the refusal');
    t.equal(searches(page), 0, 'the number of searches');
    t.equal(await page.eval(() => [...document.querySelectorAll('.rail-items a')].map((a) => a.textContent.trim())), ['Inbox', 'Home', 'Dashboards', 'Reports'], 'the items of the rail');
    await tabOrder(t, page, 'demo-viewer', []);
    await fits(t, page);
  });
}
