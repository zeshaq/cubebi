import { RETURN_KEY, toKeep } from './components/returnRoute.js';
import { dashboardNavigation, readWithBackoff } from './readBackoff.js';
import { sessionRedirects } from './sessionRedirects.js';
import cube from '@cubejs-client/core';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOP_KEY = 'cubebi-sign-in-redirects';
const LOOP_WINDOW_MS = 60_000;
let csrfToken = '';
let permissions = new Set();
let memoryLoop = null;
const pending = new Set();

const emit = (name, detail = {}) => window.dispatchEvent(new CustomEvent(name, { detail }));

export function currentRoute() {
  return window.location.hash || '#/dashboards';
}

// The refusal by role (plan 1.5 package 1, rule 5): the server's fixed body, and the message the client shows for it. The
// client keys on the body, never on the status alone (the CSRF refusal is a 403 too).
export const ROLE_REFUSAL = 'Not allowed for your role';
export const ROLE_MESSAGE = 'Your role does not allow this';
/** The text to show for an error text: the role message for the role refusal, the text itself otherwise. */
export const shown = (text) => (text === ROLE_REFUSAL ? ROLE_MESSAGE : text);

/**
 * Whether the signed-in person's role holds a permission, from the permissions GET /api/me returned. The client only hides
 * what a role cannot use; the server's gate decides (rule 6).
 */
export function can(permission) {
  return permissions.has(permission);
}

let currentUser = null;
const redirects = sessionRedirects(() => redirectToSignIn());
let dashboardReads = dashboardNavigation();

export function currentMe() {
  return currentUser;
}

export const sessionMarker = redirects.marker;
export const sessionExpired = redirects.expired;

export function setSession(user) {
  redirects.start();
  dashboardReads = dashboardNavigation();
  metaPromise = undefined;
  currentUser = user ? { governed: user.governed === true, downloads: user.downloads === true, scheduledCsv: user.scheduledCsv === true, sub: user.sub, email: user.email, groups: user.groups, viewAs: user.viewAs, country: user.country, linkHosts: user.linkHosts ?? [], timeZones: user.timeZones ?? ['UTC'] } : null;
  csrfToken = user?.csrfToken || '';
  permissions = new Set(Array.isArray(user?.permissions) ? user.permissions : []);
  memoryLoop = null;
  try { sessionStorage.removeItem(LOOP_KEY); } catch { /* Storage may be unavailable. */ }
}

/** The CSRF token of a newer GET /api/me of the same person; the permissions stay the ones the page was drawn with. */
export function keepCsrfToken(me) {
  csrfToken = me?.csrfToken || '';
}

export function clearSession() {
  try { sessionStorage.removeItem(RETURN_KEY); } catch { /* Storage may be unavailable. */ }
  redirects.clear();
  currentUser = null;
  csrfToken = '';
  permissions = new Set();
}

export function restartSignIn() {
  setSession(null);
  return redirectToSignIn('#/dashboards');
}

export function redirectToSignIn(returnTo = currentRoute()) {
  const now = Date.now();
  let previous = memoryLoop;
  try {
    previous = JSON.parse(sessionStorage.getItem(LOOP_KEY) || 'null');
  } catch { /* The in-memory fallback still stops a loop in this page. */ }
  if (previous && now - previous.at < LOOP_WINDOW_MS) {
    emit('cubebi-sign-in-unsupported');
    return false;
  }
  previous = { at: now };
  memoryLoop = previous;
  try { sessionStorage.setItem(LOOP_KEY, JSON.stringify(previous)); } catch { /* The fallback is enough for this page. */ }
  const { path, kept } = toKeep(returnTo, now);
  try {
    sessionStorage.removeItem(RETURN_KEY);
    if (kept) sessionStorage.setItem(RETURN_KEY, JSON.stringify(kept));
  } catch { /* The path alone still works. */ }
  window.location.assign(`/api/auth/login?return_to=${encodeURIComponent(path)}`);
  return true;
}

/**
 * Whether this page has sent the browser to sign-in less than a minute ago. The page still runs until that navigation
 * commits, and a second redirect in that time is taken for a browser that keeps no session, so what asks by itself
 * (App.jsx) stays quiet meanwhile.
 */
export function sentToSignIn() {
  return Boolean(memoryLoop) && Date.now() - memoryLoop.at < LOOP_WINDOW_MS;
}

// ---- Loading the page again (plan 1.4 package 9, D-1.4-ag) ----------------------------------------------------------
// A start and a stop of "view as" change who the answers are for, so the page loads again and nothing of it keeps an answer
// of the other identity. When this tab last did so is kept in sessionStorage, which is the tab's own; App.jsx holds back
// the loads it decides by itself for a few seconds after one (components/viewAs.js), so that no loop can arise. Where
// storage is unavailable nothing survives a load, so the opening of this document counts as one.
const LOADED_KEY = 'cubebi-loaded-again';
let loadedMemory = null;
try {
  sessionStorage.getItem(LOADED_KEY);
} catch {
  loadedMemory = Date.now();
}

/** When this tab last loaded its page again, in milliseconds; null when no time is kept. */
export function lastLoadAgain() {
  try {
    const at = Number(sessionStorage.getItem(LOADED_KEY));
    if (at > 0) return at;
  } catch { /* The time in memory is the one kept then. */ }
  return loadedMemory;
}

/** Loads the page again at the same address, and keeps the time. */
export function loadAgain() {
  loadedMemory = Date.now();
  try { sessionStorage.setItem(LOADED_KEY, String(loadedMemory)); } catch { /* Kept in memory until the load. */ }
  window.location.reload();
}

const retryChanged = () => emit('cubebi-session-retry', { count: pending.size });

// A request the platform answered with 503 "Sign-in service unavailable" waits here: one automatic retry after 10 seconds,
// then until retrySessionRequests() (the banner's "Try again") or its own retry runs it. The platform refused it before
// acting on it, so a waiting request can also be dropped: options.signal, once aborted, ends the wait with an AbortError
// and the request is never sent again. A request that is being sent is never dropped (the server may act on it), so the
// signal does nothing then. options.onWait(run, { automatic }) is told when the request starts waiting (with a function
// that sends it again now, and whether the one automatic retry is still to come, 10 seconds later) and when it stops
// (with null), so that the caller can offer its own way out, for example in a modal dialog that makes the banner
// unreachable, and say truthfully whether the request will be sent again by itself. onWait is called synchronously, at
// the moment the request starts or stops waiting.
function waitForSignInService(retry, state, options) {
  return new Promise((resolve, reject) => {
    const entry = { timer: null, running: false, run: null };
    const stopWaiting = () => {
      if (entry.timer) clearTimeout(entry.timer);
      pending.delete(entry);
      options.signal?.removeEventListener('abort', drop);
      options.onWait?.(null);
      retryChanged();
    };
    function drop() {
      if (entry.running || !pending.has(entry)) return;
      stopWaiting();
      reject(new DOMException('The request was cancelled while it waited for the sign-in service', 'AbortError'));
    }
    entry.run = () => {
      if (entry.running || !pending.has(entry)) return;
      entry.running = true;
      stopWaiting();
      state.automaticDone = true;
      retry().then(resolve, reject);
    };
    if (options.signal?.aborted) {
      reject(new DOMException('The request was cancelled while it waited for the sign-in service', 'AbortError'));
      return;
    }
    pending.add(entry);
    options.signal?.addEventListener('abort', drop);
    options.onWait?.(entry.run, { automatic: !state.automaticDone });
    retryChanged();
    if (!state.automaticDone) entry.timer = setTimeout(entry.run, 10_000);
  });
}

export function retrySessionRequests() {
  for (const entry of [...pending]) entry.run();
}

async function fetchWithAuth(url, init = {}, options = {}, state = { automaticDone: false, origin: sessionMarker() }) {
  const retry = () => fetchWithAuth(url, init, options, state);
  const session = currentUser;
  const token = csrfToken;
  const governedRead = session?.governed && url.startsWith('/cubejs-api/');
  const send = () => fetch(url, governedRead ? { ...init, cache: 'no-store' } : init);
  const current = () => currentUser === session && token === csrfToken;
  const signal = init.signal ?? options.signal;
  const standalone = session && !session.governed;
  const read = () => standalone ? readWithBackoff(url, init, signal, current, send) : send();
  let res;
  if (standalone && options.dashboardNavigation && init.method === 'GET') {
    res = await dashboardReads.navigate(read, signal, current, url !== '/api/dashboards');
  } else if (standalone && (init.method === 'GET' || init.method === 'POST')
      && /^\/cubejs-api\/v1\/(?:load|cubesql)(?:\?|$)/.test(url)) {
    res = await dashboardReads.tile(read, signal, current);
  } else {
    res = await read();
  }
  if (res.status === 401 && options.redirect401 !== false) sessionExpired(state.origin);
  if (res.status === 403) {
    // The refusal by role: what the page was drawn with may be out of date (App.jsx asks GET /api/me again).
    res.clone().json().then((body) => { if (body?.error === ROLE_REFUSAL) emit('cubebi-role-refused'); }, () => {});
  }
  if (res.status === 503) {
    const sessionUnavailable = await res.clone().json()
      .then((body) => body?.error === 'Sign-in service unavailable')
      .catch(() => false);
    if (sessionUnavailable) return waitForSignInService(retry, state, options);
  }
  return res;
}

// Best effort, including when leaving the page. Never retry against a later session.
export function cancelQuery(callerId) {
  void fetch('/cubejs-api/v1/running-query/' + encodeURIComponent(callerId), {
    method: 'DELETE', credentials: 'same-origin', redirect: 'error', keepalive: true,
    headers: { 'X-CSRF-Token': csrfToken },
  }).catch(() => {});
}

class SessionTransport {
  constructor(apiUrl) {
    this.apiUrl = apiUrl;
    this.authorization = 'via-proxy';
  }

  request(apiMethod, { method, fetchTimeout, baseRequestId, signal, ...params } = {}) {
    const search = new URLSearchParams(Object.entries(params).map(([key, value]) => [
      key,
      typeof value === 'object' ? JSON.stringify(value) : value,
    ]));
    let url = `${this.apiUrl}/${apiMethod}${search.size ? `?${search}` : ''}`;
    const requestMethod = method ?? (url.length < 2000 ? 'GET' : 'POST');
    if (requestMethod === 'POST') url = `${this.apiUrl}/${apiMethod}`;
    const init = {
      method: requestMethod,
      credentials: 'same-origin',
      headers: {
        Authorization: this.authorization,
        'X-CSRF-Token': csrfToken,
        'x-request-id': baseRequestId || undefined,
        ...(requestMethod === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: requestMethod === 'POST' ? JSON.stringify(params) : null,
      signal: signal || (fetchTimeout ? AbortSignal.timeout(fetchTimeout) : undefined),
    };
    const origin = sessionMarker();
    const subscribe = (callback) => fetchWithAuth(url, init, {}, { automaticDone: false, origin })
      .then((response) => callback(response, () => subscribe(callback)));
    return { subscribe };
  }
}

export const cubeApi = cube('via-proxy', {
  apiUrl: '/cubejs-api/v1',
  transport: new SessionTransport('/cubejs-api/v1'),
});

async function req(method, url, body, options = {}) {
  const headers = body !== undefined ? { 'Content-Type': 'application/json' } : {};
  if (UNSAFE.has(method)) headers['X-CSRF-Token'] = options.csrf ?? csrfToken;
  if (options.aiProvider) headers['X-CubeBI-AI-Provider'] = options.aiProvider;
  const res = await fetchWithAuth(url, {
    method,
    headers,
    credentials: 'same-origin',
    ...(options.stream || options.cancelOnAbort ? { signal: options.signal, redirect: 'error' } : {}),
    body: options.rawFile ? body : body !== undefined ? JSON.stringify(body) : undefined,
  }, {
    redirect401: options.redirect401, signal: options.signal, onWait: options.onWait,
    dashboardNavigation: options.dashboardNavigation,
  });
  if (res.status === 204) return null;
  if (options.stream && res.ok) return res.body;
  if (options.binary && res.ok) return res.blob();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(shown(data.error) || `${res.status} ${res.statusText}`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const api = {
  download: (u, b, signal) => req('POST', u, b, { binary: true, cancelOnAbort: true, signal }),
  get: (u, options) => req('GET', u, undefined, options),
  post: (u, b, options) => req('POST', u, b, options),
  put: (u, b, options) => req('PUT', u, b, options),
  deleteThreads: () => req('DELETE', '/api/threads', { confirm: true }),
  del: (u, options) => req('DELETE', u, undefined, options),
};

// Sign-out from the user menu (plain or everywhere). A 401 is not always "not signed in": a sign-in that completes in
// another tab at the same moment replaces this browser's session (its callback deletes the old row), and a request sent
// with the old cookie then finds no row (G2 pass 3 of epic 1.3, S2). So on a 401 the client asks GET /api/me once with
// whatever cookie the browser now holds: a session there is signed out with a second request, carrying that session's
// CSRF token; no session means the browser is already signed out. Answers true when the sign-out the person asked for
// was made, false when this browser simply had no session left (nothing everywhere was ended then). Never sends the
// browser to sign-in. Any other failure is thrown, as before. signal and onWait reach every request it sends (see
// waitForSignInService): a sign-out that waits for the sign-in service can be retried or dropped by the caller. Once the
// signal is aborted no further request is started either: a request already sent runs to its end (the server may act
// on it), and the sign-out stops there with an AbortError instead of asking GET /api/me or trying again.
export function signOutSession(everywhere, options) {
  return redirects.duringSignOut(() => sendSignOut(everywhere, options));
}

async function sendSignOut(everywhere, { signal, onWait } = {}) {
  const path = everywhere ? '/api/auth/logout-everywhere' : '/api/auth/logout';
  const notSignedIn = (e) => {
    if (e?.status !== 401) throw e;
    return false;
  };
  const stopIfAborted = () => {
    if (signal?.aborted) throw new DOMException('The sign-out was cancelled before its next request', 'AbortError');
  };
  const options = { redirect401: false, signal, onWait };
  const attempt = () => api.post(path, {}, options).then(() => true, notSignedIn);
  stopIfAborted();
  let done = await attempt();
  if (!done) {
    stopIfAborted();
    const me = await api.get('/api/me', options).catch(notSignedIn);
    if (me) {
      setSession(me);
      stopIfAborted();
      done = await attempt();
    }
  }
  clearSession();
  return done;
}

// ---- View as (plan 1.4 package 9, ADR 0036) ---------------------------------------------------------------------------
// The two requests an admin's panel and banner send. `csrf` is the token of the latest GET /api/me: the banner and the
// entry follow that answer, also on a page that still shows an older one. A 201 and a 204 tell the other tabs of this
// browser: the message carries nothing, it only makes them ask GET /api/me themselves. A browser without BroadcastChannel
// has no message; its tabs then notice at their next focus, change of address or role refusal.
// A request that failed may have been acted on all the same (the answer was lost on the way), so this tab then asks GET
// /api/me again (App.jsx). Not after an AbortError: that request was dropped while it waited and the platform had refused it.
let channel = null;
try {
  channel = new BroadcastChannel('cubebi-session');
} catch { /* No channel: see above. */ }

/** Calls `fn` when another tab started or stopped a context; returns the function that ends it. */
export function onSessionChanged(fn) {
  channel?.addEventListener('message', fn);
  return () => channel?.removeEventListener('message', fn);
}

const VIEW_AS = '/api/admin/view-as';
const tellOtherTabs = () => channel?.postMessage(null);

async function change(request) {
  try {
    await request;
  } catch (e) {
    if (e?.name !== 'AbortError') emit('cubebi-view-as-failed');
    throw e;
  }
  tellOtherTabs();
}

export const startViewAs = (context, options) => change(api.post(VIEW_AS, context, options));

export const stopViewAs = (options) => change(api.del(VIEW_AS, options));

let metaPromise;
export function loadMeta(force = false) {
  if (currentUser?.governed || !metaPromise || force) {
    const read = api.get('/cubejs-api/v1/meta').then((m) => m.cubes.filter(c => c.public !== false).map(c => ({
      ...c, dimensions: (c.dimensions || []).filter(d => !d.synthetic),
      syntheticDimensions: (c.dimensions || []).filter(d => d.synthetic),
    })));
    if (currentUser?.governed) return read;
    metaPromise = read;
    // An older retry can fail after a refresh or a new session has loaded its own model.
    read.catch(() => { if (metaPromise === read) metaPromise = undefined; });
  }
  return metaPromise;
}

export function viewOf(query) {
  const first = query?.measures?.[0] || query?.dimensions?.[0] || query?.timeDimensions?.[0]?.dimension;
  return first ? first.split('.')[0] : null;
}
