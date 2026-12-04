// A standard-flow OpenID Connect client for the realm tests (scripts/test-realm.sh, package 2 of the 1.2 plan).
// It never uses a direct grant: it asks Keycloak's authorization endpoint, follows the login page's own form with a
// user name and password, and redeems the code at the token endpoint, as a browser and the platform would.
//
// Run in a throwaway container on the pinned Node image, on the test network, with the script on stdin:
//   docker run -i --rm ... -e OIDC_PASSWORD [-e OIDC_CLIENT_SECRET] node:22-alpine@... \
//     node --input-type=module - '<options as JSON>' < tests/realm/oidc-flow.mjs
//
// Options: base (Keycloak inside the network, e.g. http://keycloak:8080/auth), realm, clientId, redirectUri,
// pkce ("S256" or "none"), verifier (optional: "wrong" redeems the code with another PKCE verifier than the one the
// challenge was made from), scope (default "openid"), username (for a sign-in), signIn (default true: follow the login
// form), token (default true: redeem the code), account (optional: { country } to try to set through the account
// API with the access token). The password comes only from OIDC_PASSWORD and a client secret only from
// OIDC_CLIENT_SECRET, both in the environment, passed by name.
//
// Output: one JSON object on stdout, the result of each step. It never holds the password, the client secret, the
// code, or a token: only statuses, error texts, whether a code came back, and the claims of the ID token that the
// tests compare (iss, aud, azp, groups, country, roles).
import { createHash, randomBytes } from "node:crypto";

const opts = JSON.parse(process.argv[2] || "{}");
const base = new URL(opts.base);
const out = {};
const jar = new Map();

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
// The error text of Keycloak's error page, without markup (for example "Invalid parameter: redirect_uri").
const pageError = (html) => {
  const m = html.match(/id="kc-error-message"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/);
  return m ? m[1].replace(/<[^>]+>/g, "").trim() : null;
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

const verifier = b64url(randomBytes(32));
const state = b64url(randomBytes(12));
const realmUrl = `${opts.base}/realms/${opts.realm}`;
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

try {
  // 1. The authorization request.
  let res = await request(auth.toString());
  let body = await res.text();
  const form = body.match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/);
  out.authorize = {
    status: res.status,
    loginForm: Boolean(form),
    error: pageError(body),
    redirect: describe(res.headers.get("location")),
  };
  if (!form || opts.signIn === false) throw null;

  // 2. The login form, as the page posts it.
  res = await request(decodeEntities(form[1]), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      username: opts.username,
      password: process.env.OIDC_PASSWORD || "",
      credentialId: "",
    }).toString(),
  });
  body = await res.text();
  const loc = res.headers.get("location");
  out.login = { status: res.status, error: pageError(body), redirect: describe(loc) };
  const code = loc ? new URL(loc, base).searchParams.get("code") : null;
  if (!code || opts.token === false) throw null;

  // 3. The code redeemed at the token endpoint (the platform's step in epic 1.3), with the verifier if PKCE was used.
  const form2 = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: opts.redirectUri,
    client_id: opts.clientId,
    ...(opts.pkce === "S256" ? { code_verifier: opts.verifier === "wrong" ? b64url(randomBytes(32)) : verifier } : {}),
  });
  if (process.env.OIDC_CLIENT_SECRET) form2.set("client_secret", process.env.OIDC_CLIENT_SECRET);
  res = await request(`${realmUrl}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form2.toString(),
  });
  const tok = await res.json().catch(() => ({}));
  out.token = { status: res.status, error: tok.error || null };
  if (tok.id_token) {
    const c = JSON.parse(Buffer.from(tok.id_token.split(".")[1], "base64url").toString());
    out.token.idToken = { iss: c.iss, aud: c.aud, azp: c.azp, groups: c.groups, country: c.country, roles: c.roles };
  }
  if (!tok.access_token || !opts.account) throw null;

  // 4. The account API with the user's own access token: read the user, try to change country, read again.
  const h = { authorization: `Bearer ${tok.access_token}`, accept: "application/json" };
  const accountUrl = `${realmUrl}/account/`;
  res = await request(accountUrl, { headers: h });
  const before = await res.json().catch(() => null);
  out.account = { read: res.status, countryBefore: before?.attributes?.country ?? null };
  if (before) {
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
} catch (e) {
  if (e !== null) out.failure = String(e && e.message ? e.message : e);
}
process.stdout.write(JSON.stringify(out) + "\n");
