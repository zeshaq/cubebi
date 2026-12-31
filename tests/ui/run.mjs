// The runner of ./scripts/test-ui.sh (plan 1.1 package 9, ADR 0037), started inside its container:
//   node /ui/run.mjs <check file> [<check file> ...]      (the first line of its stdin is the demo users' password)
// It runs every named file of pages/ once per theme and width and prints one line per check:
//   "  PASS  <file> [<theme> <width>] <check>"  or  "  FAIL  <file> [<theme> <width>] <check>: <why>"
// and at the end "UI-END pass=<n> fail=<n>". It does not decide whether the run passed: test-ui.sh does, from these lines,
// from its own list of the files and from the exit status (0 all checks passed, 1 one failed, 2 the run had to stop).
//
// A check file exports one async function, which gets a Run and calls t.check(name, fn) for each check:
//   export default async function dashboards(t) {
//     await t.check('the list', async () => { const page = await t.page('demo-viewer'); ... });
//   }
// It imports only from tests/ui/, writes the texts it expects in itself, uses no literal id, and names what it creates
// with t.name(), so that test-ui.sh can find and delete it. Around every check the runner itself looks for console errors,
// uncaught exceptions, requests to another origin and unexpected browser dialogs; each fails the check.
//
// One check is repeated, once, and its line says so: one that failed and met net::ERR_NETWORK_CHANGED (build log,
// 2026-12-17). Nothing else is. After a failure the runner removes the reports, dashboards and folders that attempt made,
// by the names it took from t.name(), through the app; when it cannot, the check is not repeated and fails. It is done here
// and not by each check in a finally, because a check file cannot forget it. A package whose checks create anything else
// extends removeMade() below, and leftovers() and content_hash() of test-ui.sh.
// A "view as" context is such a thing (plan 1.4 package 9): it stays with a session that later checks use. When an attempt
// sent a start of one, the runner stops what is active in the sessions of the open pages, before a repeat and after a check
// that failed, and the check's line says so; contexts() of test-ui.sh counts what is left on the copy. The tabs a check
// opened with page.tab() are closed when its attempt ends, also one that failed.
//
// Limits: every wait has its own (driver.mjs) and the whole run has RUN_LIMIT. The container ends by itself, also when
// this process hangs (test-ui.sh starts it under timeout -s KILL) and when the script goes away (its stdin closes).

import { removeMade } from './cleanup.mjs';
import { appendFileSync } from 'node:fs';
import { Browser, CheckError, NETWORK_CHANGED, StopRun, THEMES, WIDTHS, oneLine, saveShot, startForwarder } from './driver.mjs';

const RUN_LIMIT = 20 * 60_000;

const LINE_LIMIT = 30_000; // for the password's line, which test-ui.sh writes as it starts the container

const port = Number(process.env.CUBEBI_UI_PORT);
const upstream = process.env.CUBEBI_UI_UPSTREAM || '';
const objects = process.env.CUBEBI_UI_OBJECTS || '';
const SHOTS = '/shots';
const VIEW_AS = '/api/admin/view-as';
const files = process.argv.slice(2);

const counts = { pass: 0, fail: 0 };
let browser = null;
let running = null; // { where, name } of the check that runs, for the run's own limit

const say = (line) => process.stdout.write(`${line}\n`);
function end(code) {
  say(`UI-END pass=${counts.pass} fail=${counts.fail}`);
  browser?.stop();
  process.exit(code);
}
function stop(why) {
  say(`UI-STOP ${oneLine(why, 300)}`);
  end(2);
}

if (!port || !/^cubebi[a-z0-9-]*-proxy$/.test(upstream) || !/^apitest-ui-[0-9a-f]{8}$/.test(objects) || !files.length) {
  stop('this program is started by scripts/test-ui.sh only (a variable or the list of files is missing)');
}

// The password is the first line of stdin, so it is in no environment (a process's first one stays readable in
// /proc/<pid>/environ to every process of the same user, whatever it deletes later), on no command line and in no field of
// docker inspect. test-ui.sh writes nothing more and holds stdin open: its end means the script is gone.
const password = await new Promise((resolve) => {
  let text = '';
  let gone = () => stop('stdin ended before its first line, which has to be the password');
  const limit = setTimeout(() => stop(`no password came on stdin within ${LINE_LIMIT / 1000} s`), LINE_LIMIT);
  process.stdin.setEncoding('utf8');
  process.stdin.on('end', () => gone()).on('error', () => gone()).on('data', (chunk) => {
    if (text === null) return;
    text += chunk;
    const at = text.indexOf('\n');
    if (at < 0) return;
    const line = text.slice(0, at);
    text = null;
    clearTimeout(limit);
    if (!line) stop('the first line of stdin, which has to be the password, is empty');
    gone = () => process.exit(3);
    resolve(line);
  });
});

/** What a check file gets: where it runs, its checks, its pages, and its expectations. */
class Run {
  constructor(file, theme, width) {
    this.file = file;
    this.theme = theme;
    this.width = width;
    this.narrow = width === 'narrow';
    this.where = `${file} [${theme} ${width}]`;
    this.notes = [];
    this.made = 0;
    this.own = []; // the names t.name() gave to the attempt that runs
    this.viewedAs = false; // whether the attempt that ran sent a start of a "view as" context
  }

  async check(name, fn) {
    if (running) throw new CheckError(`the check "${name}" was started inside "${running.name}"`);
    running = { where: this.where, name };
    let why = '';
    let again = '';
    try {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const r = await this.#attempt(name, fn);
        why = r.why;
        if (!why) break;
        // A failed assertion must not leave fixtures for unrelated checks on this copy.
        const undone = await this.#removeMade(name);
        if (undone.why) {
          why = `${why} | cleanup failed: ${undone.why}`;
          break;
        }
        if (!r.networkChanged || attempt === 2) {
          if (undone.removed) this.notes.push(`${undone.removed} object(s) of the failed attempt were removed`);
          if (undone.stopped) this.notes.push(`${undone.stopped} view-as context(s) it left were stopped`);
          break;
        }
        again = `repeated once: ${NETWORK_CHANGED}${undone.removed ? `; ${undone.removed} object(s) of the first attempt were removed` : ''}`
          + `${undone.stopped ? `; ${undone.stopped} view-as context(s) of the first attempt were stopped` : ''}`;
      }
    } finally {
      running = null;
    }
    const notes = [...this.notes, ...(again ? [again] : [])];
    const note = notes.length ? ` (${notes.join('; ')})` : '';
    if (why) {
      counts.fail += 1;
      say(`  FAIL  ${this.where} ${name}: ${why}${note}`);
    } else {
      counts.pass += 1;
      say(`  PASS  ${this.where} ${name}${note}`);
    }
  }

  async #attempt(name, fn) {
    this.notes = [];
    this.own = [];
    for (const p of browser.pages) p.begin();
    const why = [];
    try {
      await fn();
    } catch (e) {
      if (e instanceof StopRun) throw e;
      why.push(oneLine(e?.message || e, 400));
    }
    // One more answer from every page, so that the events sent before it have arrived.
    let networkChanged = false;
    for (const p of browser.pages) {
      await p.eval(() => true).catch((e) => {
        if (e instanceof StopRun) throw e;
      });
      why.push(...new Set(p.problems));
      if (p.networkErrors.includes(NETWORK_CHANGED)) networkChanged = true;
    }
    this.#record(name);
    this.viewedAs = [...browser.pages].some((p) => p.requests.some((r) => r.method === 'POST' && r.path === VIEW_AS));
    for (const p of [...browser.pages]) {
      if (!p.isTab) continue;
      await browser.closeTab(p).catch((e) => {
        if (e instanceof StopRun) throw e;
        why.push(`a tab of the check could not be closed (${oneLine(e?.message || e)})`);
      });
    }
    return { why: why.join(' | '), networkChanged };
  }

  /** The requests of every page since its last begin(), into requests.txt under this title. */
  #record(title) {
    const requests = [...browser.pages].flatMap((p) => p.requests.map((r) => `  ${r.method} ${r.origin}${r.path} ${r.status || '-'}`));
    appendFileSync(`${SHOTS}/requests.txt`, `${[`${this.where} ${title}`, ...requests].join('\n')}\n`);
  }

  /**
   * Stops the "view as" context of every session an open page has, with a plain request of that page. Returns how many were
   * stopped, or why one may still be active.
   */
  async #stopContexts(check) {
    let stopped = 0;
    const left = [];
    for (const p of browser.pages) p.begin();
    for (const page of browser.pages) {
      try {
        const r = await page.eval(async (base, path) => {
          if (window.location.origin !== base) return 'none'; // never opened, so without a session of its own
          const answer = await fetch('/api/me');
          const text = await answer.text();
          if (answer.status === 401) return 'none';
          if (!answer.ok) return `GET /api/me answered ${answer.status}`;
          const me = JSON.parse(text);
          if (!me.viewAs) return 'none';
          const stop = await fetch(path, { method: 'DELETE', headers: { 'X-CSRF-Token': me.csrfToken } });
          await stop.text();
          return stop.status === 204 ? 'stopped' : `the stop answered ${stop.status}`;
        }, browser.base, VIEW_AS);
        if (r === 'stopped') stopped += 1;
        else if (r !== 'none') left.push(r);
      } catch (e) {
        if (e instanceof StopRun) throw e;
        left.push(oneLine(e?.message || e));
      }
    }
    this.#record(`${check}: the view-as contexts it left are stopped`);
    return { stopped, why: left.length ? `a view-as context it started may still be active (${left.join('; ')})` : '' };
  }

  /**
   * Removes the dashboards, reports and folders (leaves first, in the tree as it is now) that carry a name the attempt took from t.name(), through the app and as whoever is
   * signed in on one of the open pages (a page without a session, or whose role may not delete, leaves it to the next).
   * Returns how many went, or why they could not. A "view as" context the attempt started is stopped first: under it the
   * session may not be allowed to delete, and the repeated check would find it active.
   */
  async #removeMade(check) {
    let stopped = 0;
    if (this.viewedAs) {
      const contexts = await this.#stopContexts(check);
      if (contexts.why) return { removed: 0, stopped: contexts.stopped, why: contexts.why };
      stopped = contexts.stopped;
    }
    if (!this.own.length) return { removed: 0, stopped, why: '' };
    for (const p of browser.pages) p.begin();
    const visit = async (page, remove) => {
      try {
        await page.idle(); // a request that saves has its answer first
        page.onDialog = 'accept'; // the app's question about unsaved changes, should it ask one
        await page.navigate('');
        await page.waitFor(() => document.readyState === 'complete', 'the app to clean up the failed attempt');
        const r = await page.eval(async ({ names, remove }) => {
          // Every body is read to its end: Chromium counts a request whose answer was not read as still running.
          const ask = async (path, init) => {
            const answer = await fetch(path, init);
            const text = await answer.text();
            return { ok: answer.ok, text };
          };
          const me = await ask('/api/me');
          if (!me.ok) return null;
          const headers = { 'X-CSRF-Token': JSON.parse(me.text).csrfToken };
          const n = { removed: 0, left: 0 };
          for (const kind of ['dashboards', 'reports']) {
            const list = await ask(`/api/${kind}`);
            if (!list.ok) return { error: 'cannot list content' };
            for (const { id } of JSON.parse(list.text).filter((o) => names.includes(o.name))) {
              if (!remove) { n.left += 1; continue; }
              const answer = await ask(`/api/${kind}/${id}`, { method: 'DELETE', headers });
              n[answer.ok ? 'removed' : 'left'] += 1;
            }
          }
          for (;;) {
            const list = await ask('/api/folders');
            if (!list.ok) return { error: 'cannot list content' };
            const flat = (tree) => tree.flatMap((f) => [f, ...flat(f.children)]);
            const own = flat(JSON.parse(list.text)).filter((f) => names.includes(f.name));
            if (!own.length) break;
            if (!remove) { n.left += own.length; break; }
            let gone = 0;
            for (const { id } of own.filter((f) => !f.children.length)) {
              if ((await ask(`/api/folders/${id}`, { method: 'DELETE', headers })).ok) gone += 1;
            }
            n.removed += gone;
            if (!gone) {
              n.left += own.length;
              break;
            }
          }
          return n;
        }, { names: this.own, remove });
        await page.settled();
        return r;
      } catch (e) {
        if (e instanceof StopRun) throw e;
        return { error: oneLine(e?.message || e) };
      }
    };
    const { removed, why } = await removeMade([...browser.pages], visit);
    this.#record(`${check}: cleanup after a failed attempt`);
    return { removed, stopped, why };
  }

  /** A page signed in as this demo user, in the theme and width of this round. The sign-in is kept for later checks. */
  async page(user) {
    if (!running) throw new CheckError('t.page() is for use inside a check');
    let page = browser.contexts.get(user);
    if (!page) {
      page = await this.fresh();
      try {
        await this.signIn(page, user);
      } catch (e) {
        if (!(e instanceof StopRun)) await this.close(page);
        throw e;
      }
      browser.contexts.set(user, page);
      // The refusals before the sign-in belong to it, not to the check that happened to need the page first.
      page.allowed = [];
    }
    await page.setWidth(this.width);
    if (page.theme !== this.theme) await page.setTheme(this.theme);
    return page;
  }

  /** A page in a browser context of its own, signed in as nobody. */
  async fresh() {
    return browser.newPage({ theme: this.theme, width: this.width });
  }

  /** Opens the app at `path` without a session and signs in through Keycloak's form. */
  async signIn(page, user, path = '') {
    page.allowStatus('/api/me', 401);
    await page.navigate(path);
    await page.waitFor(
      () => document.readyState === 'complete' && window.location.pathname.startsWith('/auth/') && document.querySelector('#password'),
      'the sign-in form',
    );
    const note = await browser.typePassword(page, user);
    if (note) this.notes.push(note);
    await page.settled();
  }

  close(page) {
    return browser.closePage(page);
  }

  /** The name of an object a check makes: apitest-ui-<this run>-<label>-<n>, different at every call. */
  name(label) {
    this.made += 1;
    const name = `${objects}-${label}-${this.theme[0]}${this.width[0]}${this.made}`;
    this.own.push(name);
    return name;
  }

  async shot(page, name) {
    saveShot(SHOTS, `${this.file.replace(/\.mjs$/, '')}-${name}-${this.theme}-${this.width}`, await page.screenshot());
  }

  ok(value, what) {
    if (!value) throw new CheckError(what);
  }

  equal(actual, expected, what) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) throw new CheckError(`${what}: wanted ${oneLine(b, 160)}, got ${oneLine(a, 160)}`);
  }

  /**
   * A list of names against what is expected: a text, or a regular expression where a part changes (a time). Says where
   * the two first differ.
   */
  names(actual, expected, what) {
    const same = (a, e) => (e instanceof RegExp ? e.test(a ?? '') : a === e);
    for (let i = 0; i < Math.max(actual.length, expected.length); i += 1) {
      if (i >= actual.length || i >= expected.length || !same(actual[i], expected[i])) {
        throw new CheckError(`${what}: stop ${i + 1} is ${i < actual.length ? `"${oneLine(actual[i], 80)}"` : 'missing'}, wanted `
          + `${i < expected.length ? `"${oneLine(expected[i], 80)}"` : 'none'}`);
      }
    }
  }
}

setTimeout(() => {
  counts.fail += 1;
  const at = running || { where: 'run.mjs [light desktop]', name: 'between two checks' };
  say(`  FAIL  ${at.where} ${at.name}: the whole run passed its limit of ${RUN_LIMIT / 60_000} minutes`);
  end(1);
}, RUN_LIMIT);

try {
  await startForwarder(port, upstream, 8080);
  browser = new Browser({ base: `http://127.0.0.1:${port}`, password, home: '/tmp/chromium' });
  say(`Chromium: ${oneLine(await browser.start())}`);
  for (const file of files) {
    const began = Date.now();
    let checks = null;
    try {
      checks = (await import(`./pages/${file}`)).default;
      if (typeof checks !== 'function') throw new CheckError('it exports no default function');
    } catch (e) {
      counts.fail += 1;
      say(`  FAIL  ${file} [light desktop] the file can be loaded: ${oneLine(e?.message || e)}`);
      continue;
    }
    for (const theme of THEMES) {
      for (const width of Object.keys(WIDTHS)) {
        const t = new Run(file, theme, width);
        try {
          await checks(t);
        } catch (e) {
          if (e instanceof StopRun) throw e;
          counts.fail += 1;
          say(`  FAIL  ${t.where} the file outside its checks: ${oneLine(e?.message || e)}`);
        }
      }
    }
    say(`  time  ${file}: ${((Date.now() - began) / 1000).toFixed(0)} s`);
  }
  end(counts.fail ? 1 : 0);
} catch (e) {
  stop(e instanceof StopRun ? e.message : `the runner failed: ${e?.message || e}`);
}
