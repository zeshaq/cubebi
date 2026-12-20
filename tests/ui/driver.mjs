// The browser driver of ./scripts/test-ui.sh (plan 1.1 package 9, task 1.1.10, ADR 0037): Chromium over the DevTools
// pipe, in plain Node without a package. It runs only inside the container that test-ui.sh starts (read-only root, no
// capability, on the copy's own network). The check files (pages/*.mjs) get a Run (run.mjs) and use the Page below.
//
// What it records and prints. A request is recorded as method, origin and path: never its query, headers or body (a
// sign-in has the password in its body and a code in its query). Every text that reaches the output goes through
// oneLine(): one line, no control character, no query of an address, at most 200 characters. The demo users' password
// comes on this container's stdin (run.mjs), is held by the Browser alone and goes to Chromium only as the text typed into
// Keycloak's form, over the pipe: it is in no process's environment and on no command line.
//
// Waits are for a state, never for a time, and each has a limit (LIMIT, 30 s; CUBE_LIMIT, 90 s where Cube answers), so a
// state that never comes is a failure with its own text.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';

export const LIMIT = 30_000;
export const CUBE_LIMIT = 90_000;
export const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED';

// The sizes the checks run at. 390 px is rule R2's narrow screen (docs/design/ui-patterns.md).
export const WIDTHS = { desktop: { width: 1280, height: 900 }, narrow: { width: 390, height: 844 } };
export const THEMES = ['light', 'dark'];

/** A failure of the thing under test. Anything else that is thrown fails the check too, with its own text. */
export class CheckError extends Error {}
/** The run cannot go on (Keycloak refused a password, Chromium is gone): run.mjs stops with exit 2. */
export class StopRun extends Error {}

/**
 * Any text as one line for the output: no control character, at most 200 characters, and no query: Chromium's own console
 * lines name whole addresses, and the sign-in has a code in one.
 */
export function oneLine(value, max = 200) {
  const s = String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>?#]*)[?#][^\s'"<>]*/gi, '$1')
    .replace(/(\/[^\s'"<>?#]*)\?[^\s'"<>]*/g, '$1')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** An address for records and messages: origin and path, never the query or the fragment. */
export function place(url) {
  try {
    const u = new URL(url);
    if (['data:', 'blob:', 'about:'].includes(u.protocol)) return { origin: u.protocol, path: '' };
    return { origin: u.origin === 'null' ? u.protocol : u.origin, path: u.pathname };
  } catch {
    return { origin: 'unreadable address', path: '' };
  }
}

/**
 * The forwarder: the app has one address, http://127.0.0.1:<port of the copy>, so the container listens there on its own
 * loopback and passes every connection on to the copy's proxy. The browser then sends the same Host and Origin as on the
 * host.
 */
export function startForwarder(port, upstreamHost, upstreamPort) {
  const server = createServer((client) => {
    const up = createConnection({ host: upstreamHost, port: upstreamPort });
    const end = () => {
      client.destroy();
      up.destroy();
    };
    client.on('error', end).on('close', end);
    up.on('error', end).on('close', end);
    client.pipe(up).pipe(client);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

// Chromium's fixed command line. --no-sandbox: its own sandbox needs rights the container does not get. The rest turns off
// what a browser does by itself (updates, sync, discovery, reports), maps every name but 127.0.0.1 to nothing, and makes it
// a desktop with a mouse: headless Chromium otherwise matches (hover: none), and the app then shows what it hides until
// hover. No debugging port is ever opened: the DevTools protocol runs over a pipe.
const FLAGS = [
  '--headless',
  '--no-sandbox',
  '--remote-debugging-pipe',
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--no-proxy-server',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-pings',
  '--disable-background-networking',
  '--disable-breakpad',
  '--disable-client-side-phishing-detection',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-dev-shm-usage',
  '--disable-domain-reliability',
  '--disable-extensions',
  '--disable-field-trial-config',
  '--disable-gpu',
  '--disable-search-engine-choice-screen',
  '--disable-sync',
  // BackForwardCache keeps a process for every page that was left.
  '--disable-features=AutofillServerCommunication,BackForwardCache,CertificateTransparencyComponentUpdater,DialMediaRouteProvider,'
    + 'GlobalMediaControls,InterestFeedContentSuggestions,MediaRouter,OptimizationHints,PasswordLeakDetection,Translate',
  '--metrics-recording-only',
  '--mute-audio',
  '--password-store=basic',
  '--force-color-profile=srgb',
  '--hide-scrollbars',
  '--lang=en-US',
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
];

const KEYS = {
  Tab: ['Tab', 9],
  Enter: ['Enter', 13, '\r'],
  Escape: ['Escape', 27],
  Space: ['Space', 32, ' ', ' '],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowUp: ['ArrowUp', 38],
  ArrowRight: ['ArrowRight', 39],
  ArrowDown: ['ArrowDown', 40],
  Home: ['Home', 36],
  End: ['End', 35],
};

export class Browser {
  /** @param {{ base: string, password: string, home: string }} options */
  constructor({ base, password, home }) {
    this.base = base;
    this.home = home;
    this.#password = password;
    this.pages = new Set();
    this.contexts = new Map(); // demo user -> { context, page }
    this.passwordsSent = 0;
  }

  #password;
  #next = 1;
  #waiting = new Map();
  #sessions = new Map();
  #proc = null;
  #gone = '';

  async start() {
    for (const d of ['profile', 'config', 'cache', 'tmp']) mkdirSync(`${this.home}/${d}`, { recursive: true });
    // Nothing of this process's environment: a renderer inherits Chromium's.
    const env = {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      HOME: this.home,
      TMPDIR: `${this.home}/tmp`,
      XDG_CONFIG_HOME: `${this.home}/config`,
      XDG_CACHE_HOME: `${this.home}/cache`,
      LANG: 'C.UTF-8',
    };
    this.#proc = spawn('/usr/bin/chromium-browser', [...FLAGS, `--user-data-dir=${this.home}/profile`, 'about:blank'], {
      env,
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    });
    const gone = (why) => {
      if (this.#gone) return;
      this.#gone = why;
      for (const w of this.#waiting.values()) w.reject(new StopRun(why));
      this.#waiting.clear();
    };
    this.#proc.on('error', (e) => gone(`Chromium could not be started (${e.code || e.message})`));
    this.#proc.on('exit', (code, signal) => gone(`Chromium ended by itself (${signal || `exit ${code}`})`));
    this.#proc.stdio[3].on('error', () => gone('the pipe to Chromium broke'));
    let rest = Buffer.alloc(0);
    this.#proc.stdio[4].on('data', (chunk) => {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      for (let at = rest.indexOf(0); at >= 0; at = rest.indexOf(0)) {
        const message = JSON.parse(rest.subarray(0, at).toString('utf8'));
        rest = rest.subarray(at + 1);
        this.#onMessage(message);
      }
    });
    const version = await this.send('Browser.getVersion');
    await this.send('Target.setDiscoverTargets', { discover: true });
    return version.product;
  }

  #onMessage(message) {
    if (message.id) {
      const w = this.#waiting.get(message.id);
      this.#waiting.delete(message.id);
      if (!w) return;
      if (message.error) w.reject(new Error(`DevTools ${w.method}: ${message.error.message}`));
      else w.resolve(message.result);
      return;
    }
    if (message.sessionId) {
      this.#sessions.get(message.sessionId)?.onEvent(message);
      return;
    }
    // A page that one of ours opened (window.open, target=_blank) is outside every check: it fails the running one.
    if (message.method === 'Target.targetCreated') {
      const info = message.params.targetInfo;
      if (info.type === 'page' && info.openerId) {
        const from = [...this.pages].find((p) => p.targetId === info.openerId);
        from?.problem(`the page opened another page (${place(info.url).origin})`);
      }
    }
  }

  send(method, params = {}, sessionId = undefined, limit = LIMIT) {
    if (this.#gone) return Promise.reject(new StopRun(this.#gone));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new CheckError(`the browser did not answer ${method} within ${limit / 1000} s`));
      }, limit);
      this.#waiting.set(id, {
        method,
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.#proc.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  /** A new page in a browser context of its own (its own cookies and storage). */
  async newPage({ theme, width }) {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, { targetId, sessionId, browserContextId });
    this.#sessions.set(sessionId, page);
    this.pages.add(page);
    await page.open({ theme, width });
    return page;
  }

  /**
   * A second tab beside `first`, in its browser context: the two share the cookies, the sign-in and the BroadcastChannel,
   * each has its own sessionStorage. A window of its own, so that neither is a hidden tab. It is one of `pages`, so its
   * errors and requests are the running check's.
   */
  async newTab(first) {
    const { browserContextId } = first;
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, { targetId, sessionId, browserContextId });
    page.isTab = true;
    this.#sessions.set(sessionId, page);
    this.pages.add(page);
    await page.open({ theme: first.theme, width: first.width });
    return page;
  }

  /** Closes a tab of newTab() alone: disposing of the browser context would end the first page's sign-in. */
  async closeTab(page) {
    this.pages.delete(page);
    this.#sessions.delete(page.sessionId);
    await this.send('Target.closeTarget', { targetId: page.targetId });
  }

  async closePage(page) {
    if (page.isTab) {
      await this.closeTab(page);
      return;
    }
    for (const p of [...this.pages]) if (p.isTab && p.browserContextId === page.browserContextId) await this.closeTab(p);
    this.pages.delete(page);
    this.#sessions.delete(page.sessionId);
    for (const [user, p] of this.contexts) if (p === page) this.contexts.delete(user);
    await this.send('Target.disposeBrowserContext', { browserContextId: page.browserContextId });
  }

  addSession(sessionId, page) {
    this.#sessions.set(sessionId, page);
  }

  /**
   * Signs in as a demo user on `page`, which must stand on Keycloak's sign-in form. The password goes out once. Keycloak's
   * refusal of it ends the run at once (StopRun): it is never sent a second time, because repeated refusals lock the user.
   * One thing is answered a second time: when the user's last sign-out everywhere lies in the same whole second as this
   * sign-in, the platform asks Keycloak to ask again (a form without an error). Returns the note that says so, or ''.
   */
  async typePassword(page, user) {
    let note = '';
    for (let round = 1; ; round += 1) {
      const onlyPassword = await page.eval(() => !document.querySelector('#username:not([type=hidden])'));
      if (!onlyPassword) await page.fill('#username', user);
      await page.focus('#password');
      await this.send('Input.insertText', { text: this.#password }, page.sessionId);
      this.passwordsSent += 1;
      const form = await page.eval(() => {
        window.cubebiUiForm = true; // gone with the document, so the next form is told from this one
        return true;
      });
      if (!form) throw new CheckError('the sign-in form could not be marked');
      await page.click('#kc-login');
      const state = await page.waitFor(
        () => {
          if (document.querySelector('.app .rail, .app .shell-bar')) return 'app';
          if (window.cubebiUiForm || document.readyState !== 'complete') return '';
          if (!document.querySelector('#password')) return '';
          // Read as a question only when it can be nothing else: the form of a new authorisation request, without an error.
          // The answer to a password Keycloak refused has the address of the form's action (login-actions) and an error.
          const asked = window.location.pathname.endsWith('/protocol/openid-connect/auth');
          const error = document.querySelector('.pf-m-error, .pf-m-danger, [aria-invalid="true"], [id^="input-error-"]:not([id^="input-error-container-"])');
          return asked && !error ? 'again' : 'refused';
        },
        `the app after signing in as ${user}`,
      );
      if (state === 'app') return note;
      if (state === 'refused') {
        throw new StopRun(`Keycloak refused the sign-in of ${user}; the password was sent ${this.passwordsSent === 1 ? 'once' : `${round} time(s) for this sign-in`} and is not sent again`);
      }
      if (round === 2) throw new CheckError(`Keycloak asked ${user} for the password a third time`);
      note = `the sign-in of ${user} was asked for a second time (it fell in the whole second of the last sign-out)`;
      // The platform accepts only a password given after that whole second, and asks no third time (ADR 0025; rule 12 of
      // plan 1.3, as signIn() of tests/api/lib.mjs): the clock has to reach the next one first.
      const second = Math.floor(Date.now() / 1000);
      while (Math.floor(Date.now() / 1000) === second) await new Promise((r) => { setTimeout(r, 1000 - (Date.now() % 1000)); });
    }
  }

  async stop() {
    if (!this.#proc || this.#gone) return;
    this.#gone = 'Chromium was closed by the runner';
    this.#proc.kill('SIGKILL');
  }
}

export class Page {
  constructor(browser, { targetId, sessionId, browserContextId }) {
    this.browser = browser;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.browserContextId = browserContextId;
    this.problems = []; // since the check began: console errors, exceptions, foreign requests, unexpected dialogs
    this.networkErrors = []; // since the check began: the error texts of failed loads
    this.requests = []; // since the check began: { method, origin, path, status }
    this.inFlight = new Map();
    this.loaders = new WeakMap(); // the document each of these requests belongs to (Chromium's loader id)
    this.allowed = [];
    this.onDialog = null;
    this.dialogs = [];
  }

  send(method, params, limit) {
    return this.browser.send(method, params, this.sessionId, limit);
  }

  /** A second tab of this browser, in this page's theme and width. The runner closes it when the check ends (run.mjs). */
  tab() {
    return this.browser.newTab(this);
  }

  async open({ theme, width }) {
    for (const domain of ['Page', 'Runtime', 'Log', 'Network', 'DOM', 'Accessibility']) await this.send(`${domain}.enable`);
    await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await this.setWidth(width);
    await this.setTheme(theme);
  }

  // ---- What the page did -------------------------------------------------------------------------------------------

  problem(text) {
    this.problems.push(oneLine(text));
  }

  /** The start of a check: what was recorded before it is not its. */
  begin() {
    this.problems = [];
    this.networkErrors = [];
    this.requests = [];
    this.allowed = [];
    this.dialogs = [];
    this.onDialog = null;
  }

  /**
   * Expects the console line Chromium writes for a failed load of this path with this status (the 401 of GET /api/me
   * before a sign-in). Anything else on the console stays a failure.
   */
  allowStatus(path, status) {
    this.allowed.push({ path, status });
  }

  onEvent({ method, params }) {
    switch (method) {
      case 'Network.requestWillBeSent': {
        const at = { method: params.request.method, ...place(params.request.url), status: 0 };
        if (['data:', 'blob:', 'about:'].includes(at.origin)) break;
        this.inFlight.set(params.requestId, at);
        this.loaders.set(at, params.loaderId);
        this.requests.push(at);
        if (at.origin !== this.browser.base) this.problem(`a request to another origin: ${at.method} ${at.origin}${at.path}`);
        break;
      }
      case 'Page.frameNavigated':
        // The page itself is another document now. What the one before it had asked for and not yet got was dropped with it,
        // and Chromium does not always say so: a page that loads again by itself would never come to rest.
        if (params.frame.parentId) break;
        for (const [id, at] of this.inFlight) if (this.loaders.get(at) !== params.frame.loaderId) this.inFlight.delete(id);
        break;
      case 'Network.responseReceived': {
        const at = this.inFlight.get(params.requestId);
        if (at) at.status = params.response.status;
        break;
      }
      case 'Network.loadingFinished':
        this.inFlight.delete(params.requestId);
        break;
      case 'Network.loadingFailed':
        this.inFlight.delete(params.requestId);
        if (!params.canceled) this.networkErrors.push(oneLine(params.errorText));
        break;
      case 'Runtime.consoleAPICalled':
        if (params.type === 'error' || params.type === 'assert') {
          this.problem(`console error: ${params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
        }
        break;
      case 'Runtime.exceptionThrown': {
        const d = params.exceptionDetails;
        this.problem(`uncaught exception: ${d.exception?.description || d.exception?.value || d.text}`);
        break;
      }
      case 'Log.entryAdded': {
        const { entry } = params;
        if (entry.level !== 'error') break;
        const at = place(entry.url || '');
        const status = Number(/status of (\d{3})/.exec(entry.text)?.[1] || 0);
        // The app has no icon, and Chromium asks for one by itself, once: not the page's doing.
        if (status === 404 && at.path === '/favicon.ico') break;
        if (status && this.allowed.some((a) => a.path === at.path && a.status === status)) break;
        this.problem(`console error: ${entry.text}${entry.url ? ` (${at.path})` : ''}`);
        break;
      }
      case 'Page.javascriptDialogOpening': {
        const answer = this.onDialog;
        this.dialogs.push(oneLine(params.message));
        if (!answer) this.problem(`an unexpected browser dialog: ${params.message}`);
        this.send('Page.handleJavaScriptDialog', { accept: answer === 'accept' }).catch(() => {});
        break;
      }
      case 'Target.attachedToTarget': {
        // A frame or a worker of this page: its requests and console lines are this page's.
        const { sessionId } = params;
        this.browser.addSession(sessionId, this);
        for (const domain of ['Network', 'Runtime', 'Log']) this.browser.send(`${domain}.enable`, {}, sessionId).catch(() => {});
        break;
      }
      case 'Inspector.targetCrashed':
        this.problem('the page crashed');
        break;
      default:
    }
  }

  // ---- Reading -----------------------------------------------------------------------------------------------------

  /** Runs a function in the page with JSON arguments and returns its JSON result (true for an element, which has none). */
  async eval(fn, ...args) {
    const r = await this.send('Runtime.evaluate', {
      expression: `Promise.resolve((${fn})(...${JSON.stringify(args)})).then((v) => (v instanceof Node ? true : v))`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new CheckError(`the page could not be read: ${oneLine(r.exceptionDetails.exception?.description || r.exceptionDetails.text)}`);
    }
    return r.result.value;
  }

  /** Waits until fn(...args), run in the page, gives a true value, and returns it. `what` names the state in the failure. */
  async waitFor(fn, what, { limit = LIMIT, args = [] } = {}) {
    const end = Date.now() + limit;
    for (;;) {
      let value;
      try {
        value = await this.eval(fn, ...args);
      } catch (e) {
        if (e instanceof StopRun) throw e;
        value = null; // The document is being replaced; the next look finds the new one.
      }
      if (value) return value;
      if (Date.now() > end) throw new CheckError(`waited ${limit / 1000} s for ${what}, which never came`);
      await new Promise((r) => { setTimeout(r, 40); });
    }
  }

  /**
   * Waits until the page shows its data: no request running, no skeleton and no loading bar (a Cube query that answers
   * "Continue wait" keeps its bar), fonts loaded, and the document and its running animations at rest.
   */
  async settled({ limit = CUBE_LIMIT } = {}) {
    const end = Date.now() + limit;
    for (;;) {
      const left = end - Date.now();
      await this.waitFor(
        () => document.readyState === 'complete'
          && document.querySelector('#root')?.childElementCount > 0
          && !document.querySelector('.skeleton, .loading-bar')
          && !document.querySelector('#root > .auth-page > p.muted')
          && document.fonts.status === 'loaded'
          && document.getAnimations().every((a) => a.playState !== 'running'),
        'the page to show its data',
        { limit: Math.max(1, left) },
      );
      if (this.inFlight.size === 0 && await this.#quiet()) return;
      if (Date.now() > end) {
        const open = [...this.inFlight.values()].map((r) => `${r.method} ${r.path}`).join(', ');
        throw new CheckError(`waited ${limit / 1000} s for the page to come to rest (${open || 'the document kept changing'})`);
      }
    }
  }

  /** Waits until no request of this page is running. */
  async idle({ limit = CUBE_LIMIT } = {}) {
    const end = Date.now() + limit;
    while (this.inFlight.size) {
      if (Date.now() > end) throw new CheckError(`waited ${limit / 1000} s for ${[...this.inFlight.values()].map((r) => `${r.method} ${r.path}`).join(', ')}`);
      await new Promise((r) => { setTimeout(r, 40); });
    }
  }

  /** Whether the document stays unchanged over 250 ms (the charts draw in frames) with no request started meanwhile. */
  async #quiet() {
    const before = this.requests.length;
    const still = await this.eval(() => new Promise((resolve) => {
      let timer;
      const seen = new MutationObserver(() => {
        clearTimeout(timer);
        seen.disconnect();
        resolve(false);
      });
      seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      timer = setTimeout(() => {
        seen.disconnect();
        resolve(true);
      }, 250);
    })).catch((e) => {
      if (e instanceof StopRun) throw e;
      return false;
    });
    return still && this.requests.length === before;
  }

  /** The visible text of the first element a selector finds ('' when there is none), white space made single. */
  text(selector) {
    return this.eval((s) => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' ').trim(), selector);
  }

  texts(selector) {
    return this.eval((s) => [...document.querySelectorAll(s)].map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim()), selector);
  }

  count(selector) {
    return this.eval((s) => document.querySelectorAll(s).length, selector);
  }

  hash() {
    return this.eval(() => window.location.hash);
  }

  /** The accessible name and role Chromium computes for the element an expression gives, or null. */
  async #named(expression) {
    const { result } = await this.send('Runtime.evaluate', { expression });
    if (!result.objectId) return null;
    const { nodes } = await this.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
    await this.send('Runtime.releaseObject', { objectId: result.objectId });
    const node = nodes[0];
    return { name: oneLine(node?.name?.value || '', 120), role: node?.role?.value || '' };
  }

  /** The active element as "name"; "(no element)" when focus is on none (the document's body). */
  async active() {
    const on = await this.eval(() => Boolean(document.activeElement) && document.activeElement !== document.body
      && document.activeElement !== document.documentElement);
    if (!on) return '(no element)';
    const a = await this.#named('document.activeElement');
    return a?.name || `(no name: ${a?.role || 'unknown'})`;
  }

  async activeRole() {
    return (await this.#named('document.activeElement'))?.role || '';
  }

  /**
   * The Tab order from the top of the page (or, with `from`, from just after the element that has focus), as accessible
   * names. An element without a name fails. A box that Chromium stops at only because its content scrolls (a wide table on
   * a narrow screen; it has no tabindex of its own) is no control and is left out. The walk ends when focus leaves the document, or comes back to an element it
   * was on (a dialog or the narrow navigation holds focus). At most `max` stops.
   */
  async tabOrder({ from = 'top', max = 400 } = {}) {
    if (from === 'top') {
      await this.eval(() => {
        const { body } = document;
        body.tabIndex = -1;
        body.focus();
        body.removeAttribute('tabindex');
        window.scrollTo(0, 0);
      });
    }
    await this.eval(() => { window.cubebiUiSeen = new Set(); });
    const names = [];
    for (;;) {
      await this.press('Tab');
      const at = await this.eval(() => {
        const a = document.activeElement;
        if (!a || a === document.body || a === document.documentElement) return 'out';
        if (window.cubebiUiSeen.has(a)) return 'again';
        window.cubebiUiSeen.add(a);
        return a.tabIndex < 0 ? 'scrolls' : 'on';
      });
      if (at === 'scrolls') continue;
      if (at !== 'on') return names;
      const a = await this.#named('document.activeElement');
      if (!a?.name) {
        const which = await this.eval(() => document.activeElement.outerHTML.slice(0, 80));
        throw new CheckError(`the Tab order holds a control without an accessible name after "${names.at(-1) || 'the top'}": ${oneLine(which)}`);
      }
      names.push(a.name);
      if (names.length > max) throw new CheckError(`the Tab order has more than ${max} stops`);
    }
  }

  /** Fails when the page is wider than the window; names the widest element that stands out. */
  async noOverflow() {
    const r = await this.eval(() => {
      const wide = document.documentElement.scrollWidth;
      const room = document.documentElement.clientWidth;
      if (wide <= room) return null;
      const out = [...document.querySelectorAll('body *')].map((e) => ({ e, right: e.getBoundingClientRect().right }))
        .filter((x) => x.right > room + 0.5).sort((a, b) => b.right - a.right)[0];
      const name = out ? `${out.e.tagName.toLowerCase()}${out.e.className && typeof out.e.className === 'string' ? `.${out.e.className.split(' ')[0]}` : ''}` : 'unknown';
      return { wide, room, name };
    });
    if (r) throw new CheckError(`the page is ${r.wide} px wide in a window of ${r.room} px (widest: ${r.name})`);
  }

  // ---- Acting ------------------------------------------------------------------------------------------------------

  async setWidth(width) {
    const { width: w, height: h } = WIDTHS[width];
    this.width = width;
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  }

  /**
   * The theme as a person's saved choice: set before any script of a page runs, so the page must be opened after it. The
   * system's theme is the other one, so that a page which ignores the saved choice shows the wrong one; `system: 'same'` is
   * for Keycloak's form, which knows only the system's.
   */
  async setTheme(theme, { system = 'other' } = {}) {
    this.theme = theme;
    if (this.themeScript) await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.themeScript });
    const source = `try { localStorage.setItem('cubebi-theme', ${JSON.stringify(theme)}); } catch {}`;
    this.themeScript = (await this.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
    const value = (theme === 'dark') === (system === 'same') ? 'dark' : 'light';
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  }

  /** Opens an address of the app (a path or a hash) as a new document, and does not wait for its data. */
  async navigate(path) {
    this.inFlight.clear();
    // Away first: an address that differs only in its hash would not load a new document.
    await this.send('Page.navigate', { url: 'about:blank' });
    const r = await this.send('Page.navigate', { url: `${this.browser.base}/${path}` });
    if (r.errorText) {
      this.networkErrors.push(oneLine(r.errorText));
      throw new CheckError(`the address /${path.split('?')[0]} could not be opened: ${r.errorText}`);
    }
  }

  async goto(path, options) {
    await this.navigate(path);
    await this.settled(options);
  }

  /** Goes to a hash inside the open page, as a link in the app does, and waits for its data. */
  async follow(hash) {
    await this.eval((h) => { window.location.hash = h; }, hash);
    await this.settled();
  }

  async press(key, { shift = false } = {}) {
    const [code, number, text, value] = KEYS[key];
    const event = {
      key: value || code, code, windowsVirtualKeyCode: number, nativeVirtualKeyCode: number, modifiers: shift ? 8 : 0,
    };
    await this.send('Input.dispatchKeyEvent', { ...event, type: text ? 'keyDown' : 'rawKeyDown', text });
    await this.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }

  /** The middle of the first element a selector finds whose text (or accessible label) is `name`, scrolled into view. */
  async #middle(selector, name) {
    const find = (s, n) => {
      const all = [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length > 0);
      const label = (e) => (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim();
      const el = n === null ? all[0] : all.find((e) => label(e) === n);
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      return top && (el === top || el.contains(top) || top.contains(el)) ? { x, y } : null;
    };
    return this.waitFor(find, `${name === null ? selector : `"${name}" (${selector})`} where the mouse reaches it`, { args: [selector, name] });
  }

  async click(selector, name = null) {
    const { x, y } = await this.#middle(selector, name);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async hover(selector, name = null) {
    const { x, y } = await this.#middle(selector, name);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }

  /** The mouse in the window's corner, so that no hover is left over in a check or a screenshot. */
  async mouseAway() {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  }

  async focus(selector) {
    await this.waitFor((s) => {
      const el = document.querySelector(s);
      el?.focus();
      return Boolean(el) && document.activeElement === el;
    }, `${selector} to take focus`, { args: [selector] });
  }

  /** Replaces the text of a field, as a person who selects it all and types. */
  async fill(selector, text) {
    await this.focus(selector);
    await this.eval((s) => document.querySelector(s).select(), selector);
    if (text) await this.send('Input.insertText', { text });
  }

  /** Chooses an option of a select by its text. */
  async choose(selector, label) {
    const done = await this.waitFor((s, l) => {
      const el = document.querySelector(s);
      const option = [...(el?.options || [])].find((o) => o.text === l);
      if (!option || el.disabled) return false;
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, `the option "${label}" of ${selector}`, { args: [selector, label] });
    return done;
  }

  /** A screenshot of the whole page, from its top, as PNG bytes. */
  async screenshot() {
    await this.mouseAway();
    await this.eval(() => window.scrollTo(0, 0)); // the rail is sticky: scrolled, it would stand in the middle of the picture
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    return Buffer.from(data, 'base64');
  }
}

export function saveShot(folder, name, bytes) {
  writeFileSync(`${folder}/${name}.png`, bytes);
}
