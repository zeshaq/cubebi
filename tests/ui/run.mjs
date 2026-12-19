// The runner of ./scripts/test-ui.sh (plan 1.1 package 9, ADR 0037), started inside its container:
//   node /ui/run.mjs <check file> [<check file> ...]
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
// 2026-12-17). Nothing else is.
//
// Limits: every wait has its own (driver.mjs) and the whole run has RUN_LIMIT. The container ends by itself, also when
// this process hangs (test-ui.sh starts it under timeout -s KILL) and when the script goes away (its stdin closes).

import { appendFileSync } from 'node:fs';
import { Browser, CheckError, NETWORK_CHANGED, StopRun, THEMES, WIDTHS, oneLine, saveShot, startForwarder } from './driver.mjs';

const RUN_LIMIT = 15 * 60_000;

// The password leaves this process's environment before anything else is started (Chromium gets none of it anyway).
const password = process.env.DEMO_USERS_PASSWORD || '';
delete process.env.DEMO_USERS_PASSWORD;
const port = Number(process.env.CUBEBI_UI_PORT);
const upstream = process.env.CUBEBI_UI_UPSTREAM || '';
const objects = process.env.CUBEBI_UI_OBJECTS || '';
const SHOTS = '/shots';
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

// test-ui.sh holds this container's stdin open and writes nothing to it: its end means the script is gone.
process.stdin.on('end', () => process.exit(3)).on('error', () => process.exit(3)).resume();

if (!password || !port || !/^cubebi[a-z0-9-]*-proxy$/.test(upstream) || !/^apitest-ui-[0-9a-f]{8}$/.test(objects) || !files.length) {
  stop('this program is started by scripts/test-ui.sh only (a variable or the list of files is missing)');
}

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
  }

  async check(name, fn) {
    if (running) throw new CheckError(`the check "${name}" was started inside "${running.name}"`);
    running = { where: this.where, name };
    let why = '';
    let repeated = false;
    try {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const r = await this.#attempt(name, fn);
        why = r.why;
        if (!why || !r.networkChanged || attempt === 2) break;
        repeated = true;
      }
    } finally {
      running = null;
    }
    const notes = [...this.notes, ...(repeated ? [`repeated once: ${NETWORK_CHANGED}`] : [])];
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
    for (const p of browser.pages) p.begin();
    const why = [];
    try {
      await fn();
    } catch (e) {
      if (e instanceof StopRun) throw e;
      why.push(oneLine(e?.message || e, 400));
    }
    // One more answer from every page, so that the events sent before it have arrived.
    const requests = [];
    let networkChanged = false;
    for (const p of browser.pages) {
      await p.eval(() => true).catch((e) => {
        if (e instanceof StopRun) throw e;
      });
      why.push(...new Set(p.problems));
      if (p.networkErrors.includes(NETWORK_CHANGED)) networkChanged = true;
      requests.push(...p.requests.map((r) => `  ${r.method} ${r.origin}${r.path} ${r.status || '-'}`));
    }
    appendFileSync(`${SHOTS}/requests.txt`, `${[`${this.where} ${name}`, ...requests].join('\n')}\n`);
    return { why: why.join(' | '), networkChanged };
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
    return `${objects}-${label}-${this.theme[0]}${this.width[0]}${this.made}`;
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
