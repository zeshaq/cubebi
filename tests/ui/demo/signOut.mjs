import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

function expire(res) {
  res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":"Not signed in"}');
}

function signedOut(res) {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
}

// Control the order of two HTTP responses without relying on a slow server.
export async function signOutChecks(page, intercept) {
  const inbox = '/api/inbox/unread';
  const account = '.user-menu > button';
  const allowed = page.allowed.length;
  for (const action of ['Sign out', 'Sign out everywhere', 'During sign-out', 'Expired']) {
    const during = action === 'During sign-out';
    const received = Promise.withResolvers();
    let pending, logout;
    const signIns = [];
    const signOuts = [];
    intercept((url, res) => {
      const path = url.pathname;
      if (path === inbox && !pending) {
        pending = res;
        received.resolve();
        return true;
      }
      if (path === '/api/auth/logout' || path === '/api/auth/logout-everywhere') {
        signOuts.push(path);
        if (during) {
          logout = res;
          expire(pending);
        } else signedOut(res);
        return true;
      }
      if (path === '/api/auth/login') {
        signIns.push(url.searchParams.get('return_to'));
        res.writeHead(200, { 'Content-Type': 'text/html' }).end('<div id="root"><h1>Test sign-in</h1></div>');
        return true;
      }
      return false;
    });
    try {
      page.allowStatus(inbox, 401);
      await page.navigate('#/dashboards');
      await page.waitFor(() => document.querySelector('.user-menu > button') &&
        document.body.innerText.includes('Sales overview'), 'active account and dashboard');
      await Promise.race([received.promise, delay(5000, undefined, { ref: false })]);
      assert.ok(pending, 'expected the initial unread count request');
      const everywhere = action === 'Sign out everywhere';
      const heading = everywhere ? 'You are signed out everywhere' : 'You are signed out';
      if (action !== 'Expired') {
        await page.click(account);
        await page.click('.user-menu [role=menuitem]', during ? 'Sign out' : action);
        if (everywhere) await page.click('button', 'Yes, sign out everywhere');
        if (during) {
          await page.waitFor(path => performance.getEntriesByType('resource')
            .some(entry => new URL(entry.name).pathname === path), 'Inbox reply before sign-out', { args: [inbox] });
          signedOut(logout);
        }
        await page.waitFor(h => document.querySelector('h1')?.textContent === h, heading, { args: [heading] });
        assert.deepEqual(signOuts, [everywhere ? '/api/auth/logout-everywhere' : '/api/auth/logout']);
      }

      if (!during) expire(pending);
      if (action !== 'Expired') {
        await page.settled({ limit: 5000 });
        assert.deepEqual(signIns, [], 'a late response must not restart sign-in');
        assert.equal(await page.text('h1'), heading);
        await page.click('button', 'Sign in');
      } else {
        assert.deepEqual(signOuts, []);
      }
      await page.waitFor(() => document.querySelector('h1')?.textContent === 'Test sign-in', 'expected sign-in');
      assert.deepEqual(signIns, ['#/dashboards']);
    } finally {
      if (pending && !pending.writableEnded) pending.end();
      if (logout && !logout.writableEnded) logout.end();
      page.allowed.splice(allowed);
      intercept(undefined);
    }
  }
  console.log('Inbox responses during and after sign-out, sign-out everywhere, explicit sign-in and session expiry passed.');
}
