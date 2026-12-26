import { chromium, firefox, webkit } from 'playwright-core';
import { chmodSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { startForwarder } from './driver.mjs';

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
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    await page.goto(origin + '/#/sign-in?error=failed');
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

async function checkSession(context, password) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const sessions = async () => (await context.cookies()).filter(c => c.name.endsWith('cubebi_session'));
  const meStatus = () => page.evaluate(async () => (await fetch('/api/me', {
    mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
  })).status);
  const landing = url => url.origin === origin && url.pathname === '/';

  try {
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      return route.continue();
    });

    check((await sessions()).length === 0, 'Unexpected initial session');
    stage = 'trusted sign-in page';
    const response = await page.goto(origin + '/api/auth/login', { waitUntil: 'domcontentloaded' });
    check(response?.status() === 200 && new URL(page.url()).origin === origin, 'Sign-in page failed');
    // WebKit does not expose every intermediate redirect header. The curl flow checks each hop.
    check(response.headers()['strict-transport-security'] === 'max-age=31536000', 'Missing sign-in HSTS');
    stage = 'sign-in cookies and anonymous identity';
    const signin = (await context.cookies()).filter(c => /^cubebi_signin_[0-9a-f]{8}$/.test(c.name));
    check(signin.length === 1 && secure(signin[0], '/api/auth', 'Lax'), 'Invalid sign-in cookie');
    check((await sessions()).length === 0, 'Session before login');
    check(await meStatus() === 401, 'Anonymous identity accepted');

    stage = 'login form';
    const form = page.locator('#kc-form-login');
    await form.locator('[name="username"]').fill('owner');
    check(new URL(page.url()).origin === origin, 'Unexpected form origin');
    await form.locator('[name="password"]').fill(password);
    await form.locator('#kc-login').click();
    stage = 'callback';
    await page.waitForURL(landing, { waitUntil: 'domcontentloaded' });

    const cookies = await sessions();
    check(cookies.length === 1 && cookies[0].name === '__Host-cubebi_session' &&
      secure(cookies[0], '/', 'Strict'), 'Invalid session cookie');
    stage = 'account menu';
    const account = page.locator('.user-menu > button');
    await account.waitFor();
    stage = 'CSRF refusal';
    const refusal = await page.evaluate(async () => (await fetch('/api/auth/logout', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    })).status);
    check(refusal === 403, 'Expected CSRF refusal');

    stage = 'identity after refusal';
    const owner = await page.evaluate(async () => {
      const response = await fetch('/api/me', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (response.status !== 200) return false;
      const me = await response.json();
      return me.username === 'owner' && me.role === 'admin';
    });
    check(owner, 'Expected the signed-in owner after refusal');

    stage = 'sign out through the account menu';
    await account.click();
    const [logout] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + '/api/auth/logout' && r.request().method() === 'POST'),
      page.getByRole('menuitem', { name: 'Sign out', exact: true }).click(),
    ]);
    check(logout.status() === 200, 'Logout failed');
    await page.getByRole('heading', { name: 'You are signed out', exact: true }).waitFor();
    stage = 'signed-out cookies and identity';
    check((await sessions()).length === 0, 'Session cookie retained after logout');
    const markers = (await context.cookies()).filter(c => c.name === 'cubebi_signed_out');
    check(markers.length === 1 && secure(markers[0], '/api/auth', 'Lax'), 'Invalid sign-out marker');
    check(await meStatus() === 401, 'Identity accepted after logout');
  } finally {
    await page.close();
  }
}

const password = readFileSync(0, 'utf8');
for (const dir of ['/tmp/.pki/nssdb', '/tmp/.local/share/pki/nssdb', '/tmp/firefox']) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  copyFileSync('/app/cert9.db', dir + '/cert9.db');
  // NSS requires a writable profile database. Keep the mount read-only.
  chmodSync(dir + '/cert9.db', 0o600);
}
const server = await startForwarder(18450, 'proxy', 8443);
for (const engine of [chromium, firefox, webkit]) {
  let context;
  try {
    stage = 'browser startup';
    context = await engine.launchPersistentContext('/tmp/' + engine.name(), { headless: true });
    stage = 'HTTPS sign-in recovery';
    await checkRecovery(context);
    stage = 'initial browser session';
    await checkSession(context, password);
    console.log(engine.name(), 'trusted HTTPS recovery, login, session cookies and logout passed');
  } catch (error) {
    // Playwright errors can include callback URLs, form values and request details.
    console.error(engine.name(), error instanceof SessionError ? error.message : 'failed during ' + stage);
    process.exitCode = 1;
  } finally {
    await context?.close();
  }
}
server.close();
