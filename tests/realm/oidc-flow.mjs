// A standard-flow OpenID Connect client for the realm tests (scripts/test-realm.sh, packages 2 and 4 of the 1.2 plan).
// It signs in only through the browser flow: it asks Keycloak's authorization endpoint, follows the pages Keycloak
// shows (the login form, and after it the forced password change, the one-time-code set-up or the one-time-code form)
// with form posts, and redeems the code at the token endpoint, as a browser and the platform would. The one exception
// is the option directGrant, which tries a direct grant only to show that Keycloak refuses it.
//
// Run in a throwaway container on the pinned Node image, on the test network, with the script on stdin:
//   docker run -i --rm ... -e OIDC_PASSWORD [-e OIDC_CLIENT_SECRET] [-e OIDC_NEW_PASSWORD] node:22-alpine@... \
//     node --input-type=module - '<options as JSON>' < tests/realm/oidc-flow.mjs
//
// Options: base (Keycloak inside the network, e.g. http://keycloak:8080/auth), realm, clientId, redirectUri,
// pkce ("S256" or "none"), verifier (optional: "wrong" redeems the code with another PKCE verifier than the one the
// challenge was made from), scope (default "openid"), username (for a sign-in), signIn (default true: follow the login
// form), token (default true: redeem the code), account (optional: { country } to try to set through the account
// API with the access token, and { leaveGroups: true } to try to leave the user's groups there), and:
//   wrongPassword  true: sign in with a random password instead of OIDC_PASSWORD (a failed sign-in).
//   newPasswords   the answers to Keycloak's forced password change, in order, by name: "short" (a made-up 10
//                  characters), "username" (the user name), "email" (opts.email), "current" (OIDC_PASSWORD, which the
//                  history refuses) and "new" (OIDC_NEW_PASSWORD). The message Keycloak shows after each is reported.
//   profile        answer Keycloak's VERIFY_PROFILE page with { email, firstName, lastName } after the password.
//   otp            "setup": when Keycloak asks the user to set up a one-time code, read the secret from the page, send
//                  a code made from it, and after the sign-in completes sign in again with a fresh browser (no cookie):
//                  the user must be asked for a code; a wrong code is refused, the right one completes the sign-in.
//   directGrant    true: no browser flow; a password grant for clientId at the token endpoint (expected refused).
// The password comes only from OIDC_PASSWORD, a new one only from OIDC_NEW_PASSWORD and a client secret only from
// OIDC_CLIENT_SECRET, all in the environment, passed by name.
//
// Output: one JSON object on stdout, the result of each step. It never holds a password, the client secret, the
// one-time-code secret or a code, the authorization code, or a token: only statuses, the messages Keycloak shows,
// whether a code came back, the claims of the ID token that the tests compare (iss, aud, azp, groups, country,
// roles), the refresh token's type (its typ claim: Refresh or Offline) and the granted scope.
import { createHash, createHmac, randomBytes } from "node:crypto";

const opts = JSON.parse(process.argv[2] || "{}");
const base = new URL(opts.base);
const out = {};
let jar = new Map();

// URLs Keycloak builds from its public host name are sent to the same path inside the network.
const inside = (u) => {
  const p = new URL(u, base);
  return new URL(p.pathname + p.search, base.origin).toString();
};
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function request(url, init = {}) {
  const res = await fetch(inside(url), {
    ...init,
    redirect: "manual",
    headers: { ...(init.headers || {}), cookie: cookieHeader() },
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1));
  }
  return res;
}
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const decodeEntities = (s) =>
  s.replace(/&amp;/g, "&").replace(/&#x3D;/g, "=").replace(/&#61;/g, "=").replace(/&quot;/g, '"');
const text = (s) => decodeEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
// The error text of Keycloak's error page, without markup (for example "Invalid parameter: redirect_uri").
const pageError = (html) => {
  const m = html.match(/id="kc-error-message"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/);
  return m ? text(m[1]) : null;
};
// The messages a login page shows: its alert and the error under each field, in page order, without duplicates.
const messages = (html) => {
  const found = [];
  const re = /(?:class="[^"]*kc-feedback-text[^"]*"|id="input-error[^"]*")[^>]*>([\s\S]*?)<\/(?:span|div)>/g;
  for (const m of html.matchAll(re)) {
    const t = text(m[1]);
    if (t && !found.includes(t)) found.push(t);
  }
  return found;
};
// The action of the form with the given id (attributes in any order), or null.
const formAction = (html, id) => {
  for (const m of html.matchAll(/<form\b[^>]*>/g)) {
    if (m[0].includes(`id="${id}"`)) {
      const a = m[0].match(/\baction="([^"]+)"/);
      return a ? decodeEntities(a[1]) : null;
    }
  }
  return null;
};
const hidden = (html, name) => {
  const m = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`));
  const v = m && m[0].match(/\bvalue="([^"]*)"/);
  return v ? decodeEntities(v[1]) : null;
};
// A redirect's target without its code (the tests only need to know whether one came back).
const describe = (loc) => {
  if (!loc) return null;
  const u = new URL(loc, base);
  const q = new URLSearchParams(u.search);
  return {
    to: u.origin + u.pathname,
    code: q.has("code"),
    error: q.get("error"),
    errorDescription: q.get("error_description"),
    stateMatches: q.get("state") === state,
  };
};
const postForm = (action, fields) =>
  request(action, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
// A time-based one-time code (RFC 6238 with HMAC-SHA1, 6 digits, 30 s, the realm's policy) for the given counter.
// Keycloak's key is the bytes of the secret string it puts in the set-up form.
const totp = (secret, counter) => {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", Buffer.from(secret, "utf8")).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0");
};
const counterNow = () => Math.floor(Date.now() / 1000 / 30);

const verifier = b64url(randomBytes(32));
const state = b64url(randomBytes(12));
const realmUrl = `${opts.base}/realms/${opts.realm}`;
const authUrl = () => {
  const auth = new URL(`${realmUrl}/protocol/openid-connect/auth`);
  auth.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: opts.scope || "openid",
    state,
    nonce: b64url(randomBytes(12)),
    ...(opts.pkce === "S256"
      ? { code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" }
      : {}),
  }).toString();
  return auth.toString();
};
const password = () => (opts.wrongPassword ? b64url(randomBytes(18)) : process.env.OIDC_PASSWORD || "");
const newPassword = (name) =>
  ({
    short: "Made-up-10",
    username: opts.username,
    email: opts.email || "",
    current: process.env.OIDC_PASSWORD || "",
    new: process.env.OIDC_NEW_PASSWORD || "",
  })[name] ?? "";

// signIn(): the authorization request and the login form; returns { res, body } of the page after the password.
async function signIn(record) {
  let res = await request(authUrl());
  let body = await res.text();
  const action = formAction(body, "kc-form-login");
  record.authorize = {
    status: res.status,
    loginForm: Boolean(action),
    error: pageError(body),
    redirect: describe(res.headers.get("location")),
  };
  if (!action || opts.signIn === false) return null;
  res = await postForm(action, { username: opts.username, password: password(), credentialId: "" });
  body = await res.text();
  return { res, body };
}

// pages(step, record): follows the pages Keycloak shows after the password until a redirect comes back or a page is
// left unanswered; returns the redirect's location or null.
let setupCounter = null;
let otpSecret = null;
async function pages(step, record) {
  let { res, body } = step;
  const newPasswords = [...(opts.newPasswords || [])];
  for (let i = 0; i < 12; i++) {
    const loc = res.headers.get("location");
    if (loc) {
      // Back at the client (a code or an error), or on to another page of Keycloak's (login-actions/…).
      const u = new URL(loc, base);
      const r = new URL(opts.redirectUri, base);
      if (u.pathname === r.pathname || !u.pathname.startsWith(new URL(realmUrl).pathname + "/login-actions/")) return loc;
      res = await request(loc);
      body = await res.text();
      continue;
    }
    let action;
    if ((action = formAction(body, "kc-passwd-update-form"))) {
      record.passwordUpdate = record.passwordUpdate || [];
      const name = newPasswords.shift();
      if (name === undefined) return null;
      const value = newPassword(name);
      const fields = { "password-new": value, "password-confirm": value, "logout-sessions": "on" };
      if (opts.profile) {
        fields.username = opts.username;
        fields.email = opts.profile.email;
        fields.firstName = opts.profile.firstName;
        fields.lastName = opts.profile.lastName;
      }
      res = await postForm(action, fields);
      body = await res.text();
      record.passwordUpdate.push({ answer: name, status: res.status, messages: messages(body), done: res.status === 302 });
    } else if ((action = formAction(body, "kc-update-profile-form"))) {
      if (!opts.profile) return null;
      res = await postForm(action, {
        username: opts.username,
        email: opts.profile.email,
        firstName: opts.profile.firstName,
        lastName: opts.profile.lastName,
      });
      body = await res.text();
      record.profileUpdate = { status: res.status, messages: messages(body), done: res.status === 302 };
    } else if ((action = formAction(body, "kc-totp-settings-form"))) {
      record.otpSetupForm = true;
      if (opts.otp !== "setup") return null;
      otpSecret = hidden(body, "totpSecret");
      setupCounter = counterNow();
      const fields = { totp: totp(otpSecret, setupCounter), totpSecret: otpSecret, userLabel: "apitest" };
      const mode = hidden(body, "mode");
      if (mode) fields.mode = mode;
      res = await postForm(action, fields);
      body = await res.text();
      record.otpSetup = { status: res.status, messages: messages(body) };
    } else if ((action = formAction(body, "kc-otp-login-form"))) {
      record.otpAsked = true;
      if (!otpSecret) return null;
      const selected = hidden(body, "selectedCredentialId");
      const right = () => {
        const c = counterNow();
        return totp(otpSecret, c === setupCounter ? c + 1 : c);
      };
      const wrong = String((Number(right()) + 500000) % 1000000).padStart(6, "0");
      res = await postForm(action, { otp: wrong, ...(selected ? { selectedCredentialId: selected } : {}) });
      body = await res.text();
      record.otpWrong = { status: res.status, code: Boolean(res.headers.get("location")), messages: messages(body) };
      action = formAction(body, "kc-otp-login-form");
      if (!action) return res.headers.get("location");
      res = await postForm(action, { otp: right(), ...(selected ? { selectedCredentialId: selected } : {}) });
      body = await res.text();
      record.otpRight = { status: res.status };
    } else {
      record.page = { status: res.status, loginForm: Boolean(formAction(body, "kc-form-login")), messages: messages(body) };
      return null;
    }
  }
  return null;
}

// redeem(code): the code redeemed at the token endpoint (the platform's step in epic 1.3).
async function redeem(code) {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: opts.redirectUri,
    client_id: opts.clientId,
    ...(opts.pkce === "S256" ? { code_verifier: opts.verifier === "wrong" ? b64url(randomBytes(32)) : verifier } : {}),
  });
  if (process.env.OIDC_CLIENT_SECRET) form.set("client_secret", process.env.OIDC_CLIENT_SECRET);
  const res = await request(`${realmUrl}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const tok = await res.json().catch(() => ({}));
  const result = { status: res.status, error: tok.error || null };
  // The refresh token's type (Keycloak's typ claim: "Refresh", or "Offline" for an offline token) and the granted
  // scope, never the token itself (plan 1.3 package 2, D-1.3-l).
  if (typeof tok.refresh_token === "string") {
    try {
      result.refreshTyp = JSON.parse(Buffer.from(tok.refresh_token.split(".")[1], "base64url").toString()).typ ?? null;
    } catch {
      result.refreshTyp = "unreadable";
    }
  } else {
    result.refreshTyp = null;
  }
  result.scope = typeof tok.scope === "string" ? tok.scope : null;
  if (tok.id_token) {
    const c = JSON.parse(Buffer.from(tok.id_token.split(".")[1], "base64url").toString());
    result.idToken = { iss: c.iss, aud: c.aud, azp: c.azp, groups: c.groups, country: c.country, roles: c.roles };
  }
  return { result, accessToken: tok.access_token };
}

try {
  if (opts.directGrant) {
    // Only to show the refusal: a password grant, no browser.
    const form = new URLSearchParams({
      grant_type: "password",
      client_id: opts.clientId,
      username: opts.username,
      password: process.env.OIDC_PASSWORD || "",
      scope: "openid",
    });
    if (process.env.OIDC_CLIENT_SECRET) form.set("client_secret", process.env.OIDC_CLIENT_SECRET);
    const res = await request(`${realmUrl}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const tok = await res.json().catch(() => ({}));
    out.directGrant = {
      status: res.status,
      error: tok.error || null,
      errorDescription: tok.error_description || null,
      token: Boolean(tok.access_token || tok.id_token),
    };
    throw null;
  }

  // 1. The authorization request and the login form, then the pages after it.
  const step = await signIn(out);
  if (!step) throw null;
  out.login = { status: step.res.status, error: pageError(step.body), messages: messages(step.body) };
  const loc = await pages(step, out.login);
  out.login.redirect = describe(loc);
  const code = loc ? new URL(loc, base).searchParams.get("code") : null;

  // 2. With a one-time code set up: sign in again with a fresh browser, which must be asked for the code.
  if (code && opts.otp === "setup" && otpSecret) {
    jar = new Map();
    out.second = {};
    const again = await signIn(out.second);
    if (again) {
      out.second.login = { status: again.res.status, messages: messages(again.body) };
      const loc2 = await pages(again, out.second.login);
      out.second.login.redirect = describe(loc2);
      const code2 = loc2 ? new URL(loc2, base).searchParams.get("code") : null;
      if (code2) out.second.token = (await redeem(code2)).result;
    }
  }
  if (!code || opts.token === false) throw null;

  // 3. The code redeemed, with the verifier if PKCE was used.
  const { result, accessToken } = await redeem(code);
  out.token = result;
  if (!accessToken || !opts.account) throw null;

  // 4. The account API with the user's own access token: read the user, try to change country, read again; try to
  //    leave the user's groups, read them again.
  const h = { authorization: `Bearer ${accessToken}`, accept: "application/json" };
  const accountUrl = `${realmUrl}/account/`;
  let res = await request(accountUrl, { headers: h });
  const before = await res.json().catch(() => null);
  out.account = { read: res.status, countryBefore: before?.attributes?.country ?? null };
  if (before && opts.account.country) {
    const changed = { ...before, attributes: { ...(before.attributes || {}), country: [opts.account.country] } };
    res = await request(accountUrl, {
      method: "POST",
      headers: { ...h, "content-type": "application/json" },
      body: JSON.stringify(changed),
    });
    out.account.update = res.status;
    out.account.updateError = (await res.text()).slice(0, 300) || null;
    res = await request(accountUrl, { headers: h });
    const after = await res.json().catch(() => null);
    out.account.countryAfter = after?.attributes?.country ?? null;
  }
  if (opts.account.leaveGroups) {
    res = await request(`${accountUrl}groups`, { headers: h });
    const groups = (await res.json().catch(() => null)) || [];
    out.account.groupsBefore = groups.map((g) => g.path || g.name);
    out.account.leave = [];
    for (const g of groups) {
      res = await request(`${accountUrl}groups/${encodeURIComponent(g.id)}`, { method: "DELETE", headers: h });
      out.account.leave.push(res.status);
    }
    res = await request(`${accountUrl}groups`, { headers: h });
    out.account.groupsAfter = ((await res.json().catch(() => null)) || []).map((g) => g.path || g.name);
  }
} catch (e) {
  if (e !== null) out.failure = String(e && e.message ? e.message : e);
}
process.stdout.write(JSON.stringify(out) + "\n");
