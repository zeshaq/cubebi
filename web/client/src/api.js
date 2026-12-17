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

export function setSession(user) {
  csrfToken = user?.csrfToken || '';
  permissions = new Set(Array.isArray(user?.permissions) ? user.permissions : []);
  memoryLoop = null;
  try { sessionStorage.removeItem(LOOP_KEY); } catch { /* Storage may be unavailable. */ }
}

export function clearSession() {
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
  window.location.assign(`/api/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  return true;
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

async function fetchWithAuth(url, init = {}, options = {}, state = { automaticDone: false }) {
  const retry = () => fetchWithAuth(url, init, options, state);
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw e;
  }
  if (res.status === 401 && options.redirect401 !== false) redirectToSignIn();
  if (res.status === 503) {
    const sessionUnavailable = await res.clone().json()
      .then((body) => body?.error === 'Sign-in service unavailable')
      .catch(() => false);
    if (sessionUnavailable) return waitForSignInService(retry, state, options);
  }
  return res;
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
    const subscribe = (callback) => fetchWithAuth(url, init)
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
  if (UNSAFE.has(method)) headers['X-CSRF-Token'] = csrfToken;
  const res = await fetchWithAuth(url, {
    method,
    headers,
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }, { redirect401: options.redirect401, signal: options.signal, onWait: options.onWait });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(shown(data.error) || `${res.status} ${res.statusText}`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const api = {
  get: (u, options) => req('GET', u, undefined, options),
  post: (u, b, options) => req('POST', u, b, options),
  put: (u, b, options) => req('PUT', u, b, options),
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
export async function signOutSession(everywhere, { signal, onWait } = {}) {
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

let metaPromise;
export function loadMeta(force = false) {
  if (!metaPromise || force) {
    metaPromise = api.get('/cubejs-api/v1/meta').then((m) => m.cubes.filter((c) => c.public !== false));
    metaPromise.catch(() => { metaPromise = undefined; });
  }
  return metaPromise;
}

export function viewOf(query) {
  const first = query?.measures?.[0] || query?.dimensions?.[0] || query?.timeDimensions?.[0]?.dimension;
  return first ? first.split('.')[0] : null;
}
