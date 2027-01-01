import { chromium, firefox, webkit } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { NETWORK_CHANGED, startForwarder } from './driver.mjs';

const origin = 'https://reports.example.test:18450';
const host = new URL(origin).hostname;

class SessionError extends Error {}
let stage;
function check(ok, label) {
  if (!ok) throw new SessionError(label);
}

function secure(cookie, path, sameSite) {
  return cookie.domain === host && cookie.path === path && cookie.sameSite === sameSite &&
    cookie.secure && cookie.httpOnly && cookie.partitionKey === undefined;
}

async function checkRecovery(context) {
  stage = 'opening a recovery tab';
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    stage = 'loading the public HTTPS sign-in page';
    const open = () => page.goto(origin + '/#/sign-in?error=failed');
    try {
      await open();
    } catch (error) {
      // Like the UI suite, repeat only an interrupted read on a network change.
      // Do not repeat a certificate failure or any authentication request.
      if (!error.message?.includes(NETWORK_CHANGED)) throw error;
      console.log('Repeating the public sign-in page once after', NETWORK_CHANGED);
      await open();
    }
    stage = 'reading the HTTPS sign-in guidance';
    const help = page.locator('.auth-card');
    await help.getByRole('heading', { name: 'Sign in to CubeBI' }).waitFor();
    for (const stopped of [false, true]) {
      if (stopped) {
        // Render the loop-stop message without forcing a failed authentication.
        await page.evaluate(() => window.dispatchEvent(new Event('cubebi-sign-in-unsupported')));
        await help.getByRole('heading', { name: 'Sign-in could not keep a session' }).waitFor();
      }
      const text = await help.innerText();
      check(text.includes(host) && !text.includes('127.0.0.1') && !text.includes('plain HTTP'),
        'Recovery advice does not match the HTTPS site');
    }
  } finally {
    await page.close();
  }
}

async function checkSession(context, passwords) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const sessions = async () => (await context.cookies()).filter(c => c.name.endsWith('cubebi_session'));
  const markers = async () => (await context.cookies()).filter(c => c.name === 'cubebi_signed_out');
  const account = page.locator('.user-menu > button');
  const meStatus = () => page.evaluate(async () => (await fetch('/api/me', {
    mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
  })).status);
  const landing = url => url.origin === origin && url.pathname === '/';

  async function openLogin() {
    stage = 'trusted sign-in page';
    const response = await page.goto(origin + '/api/auth/login', { waitUntil: 'domcontentloaded' });
    check(response?.status() === 200 && new URL(page.url()).origin === origin, 'Sign-in page failed');
    // WebKit does not expose every intermediate redirect header. The curl flow checks each hop.
    check(response.headers()['strict-transport-security'] === 'max-age=31536000', 'Missing sign-in HSTS');
  }

  async function login(username) {
    check((await sessions()).length === 0, 'Unexpected initial session');
    await openLogin();
    stage = 'sign-in cookies and anonymous identity';
    const signin = (await context.cookies()).filter(c => /^cubebi_signin_[0-9a-f]{8}$/.test(c.name));
    check(signin.length === 1 && secure(signin[0], '/api/auth', 'Lax'), 'Invalid sign-in cookie');
    check((await sessions()).length === 0, 'Session before login');
    check(await meStatus() === 401, 'Anonymous identity accepted');

    stage = 'login form';
    const form = page.locator('#kc-form-login');
    await form.locator('[name="username"]').fill(username);
    check(new URL(page.url()).origin === origin, 'Unexpected form origin');
    await form.locator('[name="password"]').fill(passwords[username]);
    await form.locator('#kc-login').click();
    stage = 'callback for ' + username;
    await page.waitForURL(landing, { waitUntil: 'domcontentloaded' });

    const cookies = await sessions();
    check(cookies.length === 1 && cookies[0].name === '__Host-cubebi_session' &&
      secure(cookies[0], '/', 'Strict'), 'Invalid session cookie');
    check((await markers()).length === 0, 'Sign-out marker retained after login');
    stage = 'account menu';
    await account.waitFor();
  }

  async function checkIdentity(username, role) {
    stage = 'signed-in identity';
    const matches = await page.evaluate(async expected => {
      const response = await fetch('/api/me', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (response.status !== 200) return false;
      const me = await response.json();
      return me.username === expected.username && me.role === expected.role;
    }, { username, role });
    check(matches, 'Expected the signed-in ' + username);
  }

  async function checkIdleExpiry() {
    // Navigate directly in the trusted browser so no application code refreshes the session.
    async function status(path) {
      const response = await page.goto(origin + path, { waitUntil: 'commit' });
      check(response?.url() === origin + path && !response.request().redirectedFrom(),
        'Unexpected idle check redirect');
      return response.status();
    }

    stage = 'settling signed-in requests';
    await page.waitForLoadState('networkidle');
    await page.goto('about:blank');
    await delay(2000);
    stage = 'identity before inactivity';
    check(await status('/api/me') === 200, 'Missing session before inactivity');
    await page.goto('about:blank');

    stage = 'waiting for idle expiry';
    const duration = 31 * 60 * 1000;
    const start = performance.now();
    await delay(duration + 1000);
    const elapsed = performance.now() - start;
    check(elapsed >= duration, 'Idle wait ended early');
    console.log(idleBrowser, 'idle wait in seconds:', Math.floor(elapsed / 1000));

    stage = 'protected reads after inactivity';
    check(await status('/api/me') === 401, 'Identity accepted after inactivity');
    check(await status('/api/reports') === 401, 'Reports accepted after inactivity');
    await openLogin();
    stage = 'sign-in after inactivity';
    const form = page.locator('#kc-form-login');
    await form.or(account).first().waitFor();
    check(new URL(page.url()).origin === origin, 'Unexpected sign-in origin after inactivity');
    if (await form.isVisible()) return 'sign-in form';
    check(landing(new URL(page.url())), 'Unexpected SSO landing page');
    await checkIdentity('owner', 'admin');
    return 'owner account via SSO';
  }

  async function logout() {
    stage = 'opening the account menu to sign out';
    await account.click();
    stage = 'choosing Sign out';
    const [logout] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + '/api/auth/logout' && r.request().method() === 'POST'),
      page.getByRole('menuitem', { name: 'Sign out', exact: true }).click().then(() => {
        stage = 'waiting for the sign-out response';
      }),
    ]);
    check(logout.status() === 200, 'Logout failed');
    stage = 'showing the signed-out page';
    await page.getByRole('heading', { name: 'You are signed out', exact: true }).waitFor();
    stage = 'signed-out cookies and identity';
    check((await sessions()).length === 0, 'Session cookie retained after logout');
    const signedOut = await markers();
    check(signedOut.length === 1 && secure(signedOut[0], '/api/auth', 'Lax'), 'Invalid sign-out marker');
    check(await meStatus() === 401, 'Identity accepted after logout');
    // A fresh Keycloak auth_time must be strictly later than sign-out.
    // Both timestamps are whole seconds, as in the API session tests.
    await new Promise(resolve => setTimeout(resolve, 1100 - Date.now() % 1000));
  }

  try {
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      return route.continue();
    });

    await login('owner');
    if (idleBrowser) {
      await checkIdentity('owner', 'admin');
      return await checkIdleExpiry();
    }
    stage = 'CSRF refusal';
    const refusal = await page.evaluate(async () => (await fetch('/api/auth/logout', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    })).status);
    check(refusal === 403, 'Expected CSRF refusal');
    await checkIdentity('owner', 'admin');
    await logout();

    await login('viewer');
    await checkIdentity('viewer', 'viewer');
    await logout();

    await login('viewer');
    await checkIdentity('viewer', 'viewer');
    // Complete the landing page's initial reads before losing the session.
    // Otherwise those reads can start sign-in while this test is still on /api/me.
    stage = 'loading the signed-in dashboard list';
    await page.waitForLoadState('networkidle');
    check(!page.url().includes('#/reports'), 'Unexpected reports page before the test');
    stage = 'session loss';
    // Simulate loss of both first-party sessions in this private context.
    // Leaving the directory cookie in place would allow immediate SSO.
    await context.clearCookies();
    check((await sessions()).length === 0, 'Session cookie still present');
    check(await meStatus() === 401, 'Identity accepted after session loss');
    stage = 'reloading private content without a session';
    // Trigger a protected read in the tab which held the private view.
    const reportsStatus = await page.evaluate(async () => (await fetch('/api/reports', {
      mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    })).status);
    check(reportsStatus === 401, 'Reports were not refused after session loss');
    // The shell can request private navigation data before Reports mounts.
    // Whichever protected read finishes first must trigger a new sign-in.
    await Promise.all([
      page.waitForResponse(r => r.url().startsWith(origin + '/api/') && r.status() === 401),
      page.evaluate(() => { location.hash = '#/reports'; }),
    ]);
    stage = 'sign-in after session loss';
    await page.locator('#kc-form-login').waitFor({ timeout: 15000 });
    check(new URL(page.url()).origin === origin, 'Unexpected recovery origin');
    check(await page.locator('.user-menu').count() === 0, 'Account menu rendered after session loss');
    check(await page.getByText(/^(owner|viewer)$/i).count() === 0, 'Private identity rendered after session loss');
  } finally {
    await page.close();
  }
}

const idleBrowser = process.argv[2];
const engines = [chromium, firefox, webkit].filter(engine =>
  idleBrowser === undefined || engine.name() === idleBrowser);
check(process.argv.length <= 3 && engines.length > 0, 'Invalid idle browser selection');
const passwords = JSON.parse(readFileSync(0, 'utf8'));
// Use the same NSS version to create and read each disposable profile.
// No host trust store, service keys or shared browser state are mounted.
const issuer = '/etc/ssl/certs/ca-certificates.crt';
const expected = new X509Certificate(readFileSync(issuer)).raw;
for (const dir of ['/tmp/.pki/nssdb', '/tmp/.local/share/pki/nssdb', '/tmp/firefox']) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cert = (...args) => execFileSync('certutil', ['-d', 'sql:' + dir, ...args], { timeout: 10000 });
  cert('-N', '--empty-password');
  cert('-A', '-n', 'cubebi-test', '-t', 'C,,', '-i', issuer);
  check(cert('-L', '-n', 'cubebi-test', '-r').equals(expected), 'Wrong HTTPS test issuer');
}
const server = await startForwarder(18450, 'proxy', 8443);
for (const engine of engines) {
  let context;
  try {
    stage = 'browser startup';
    context = await engine.launchPersistentContext('/tmp/' + engine.name(), { headless: true });
    console.log(engine.name(), context.browser().version());
    if (idleBrowser) {
      stage = 'initial idle browser session';
      const recovery = await checkSession(context, passwords);
      console.log(engine.name(), 'HTTPS identity and reports returned 401 after inactivity, then', recovery);
      continue;
    }
    stage = 'HTTPS sign-in recovery';
    await checkRecovery(context);
    stage = 'initial browser session';
    await checkSession(context, passwords);
    console.log(engine.name(), 'trusted HTTPS recovery, account switch, session cookies, logout and session loss passed');
  } catch (error) {
    // Playwright errors can include callback URLs, form values and request details.
    // Only emit an engine error code, never the rest of the Playwright message.
    const reason = error.message?.match(/\bnet::ERR_[A-Z_0-9]{1,60}\b/)?.[0];
    const detail = reason || (error.name === 'TimeoutError' ? 'timeout' : 'browser error');
    console.error(engine.name(), error instanceof SessionError ? error.message : 'failed during ' + stage + ' (' + detail + ')');
    process.exitCode = 1;
  } finally {
    await context?.close();
  }
}
server.close();
