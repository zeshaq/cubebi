// The flow driver of the second-provider proof (scripts/test-realm.sh --idp; plan 1.4 package 4, task 1.4.8). It acts
// as the browser in front of a throwaway cubebi-platform configured for another identity provider (a second Keycloak,
// realm, client, claim names, group names and issuer of its own, behind an https back channel), and as that provider's
// administrator for the set-up. Run in a throwaway container on the pinned Node image on the test network, with the
// script on stdin:
//   docker run -i --rm ... -v <state volume>:/state -e IDP_ADMIN_PASSWORD -e OIDC_PASSWORD -e OIDC_CLIENT_SECRET \
//     -e CUBE_SECRET node:22-alpine@... node --input-type=module - '<options as JSON>' < tests/realm/idp-flow.mjs
//
// Options: { action: "setup" | "steps", map, ... }. map gives the made-up public addresses and where they are reached
// inside the network: { "127.0.0.1:18950": "platform:8080", "127.0.0.1:18951": "keycloak:8080" } (the platform's own
// address is sent as the Host header, which its callback requires; the provider's front channel is plain http inside).
//   setup: { realm, clientId, redirectUri, groups: [...], users: [{ username, groups, region }], groupsClaim,
//            countryClaim } creates the realm through the admin API (the bootstrap administrator of realm master,
//            IDP_ADMIN_PASSWORD), with the client (confidential, the secret OIDC_CLIENT_SECRET, PKCE S256, standard flow
//            only), its two mappers (the groups with their full path, and the user attribute region, under the given
//            claim names), the groups and the users (password OIDC_PASSWORD).
//   steps: { prefix, publicUrl, steps: [...] } runs the steps in order; jars (one per browser, by name) are kept in
//            /state/jars.json between runs, so a browser can come back after the platform was restarted:
//     { do: "signin", jar, user }       a sign-in through the platform, answering the provider's login form (again when
//                                       the platform asks for prompt=login); reports where it ended, the cookies the
//                                       platform set (names only), whether a session cookie is held, and how long the
//                                       callback took
//     { do: "me", jar }                 GET /api/me: status, role, roles, groups, displayName, sub
//     { do: "cube", jar }               GET /cubejs-api/v1/meta through the platform; then the tokens the stub Cube
//                                       upstream recorded for it, each verified with CUBE_SECRET (HS256): the payload
//     { do: "default-prefix", jar }     GET /api/me with the session cookie's value under the default name cubebi_session
//     { do: "rename", user, firstName } the user's first name changed through the admin API
//     { do: "wait-check", jar, from, limitMs }  GET /api/me until displayName is no longer `from` (a session check has
//                                       replaced the row's claims and names), at most limitMs
//     { do: "logout", jar } and { do: "logout-everywhere", jar }  with the CSRF token and the app's Origin
//     { do: "forget", jar }             drops a jar
// Output: one JSON object on stdout. It never holds a password, the client secret, a code, a cookie's value or a token:
// statuses, cookie names, the claims of the tokens for Cube (subjects of made-up users, groups, country, role, times)
// and whether their signature verified.
import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";

const opts = JSON.parse(process.argv[2] || "{}");
const map = opts.map || {};
const out = {};

// ---- HTTP as a browser, through the address map --------------------------------------------------------------------
function target(url) {
  const u = new URL(url);
  const inside = map[u.host];
  if (!inside) throw new Error(`no route for ${u.host}`);
  const [host, port] = inside.split(":");
  // The platform is sent its public address as Host; the provider's own name otherwise.
  const hostHeader = u.host === new URL(opts.publicUrl || "http://127.0.0.1:1").host ? u.host : inside;
  return { host, port: Number(port), path: u.pathname + u.search, hostHeader, key: u.host };
}
function send(method, url, { jar, headers = {}, body } = {}) {
  const t = target(url);
  const cookies = jar ? jar[t.key] || {} : {};
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const h = { host: t.hostHeader, ...headers };
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h["content-length"] = Buffer.byteLength(body);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const req = http.request({ host: t.host, port: t.port, method, path: t.path, headers: h }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => {
        const set = [].concat(res.headers["set-cookie"] || []);
        const names = [];
        for (const c of set) {
          const pair = c.split(";")[0];
          const i = pair.indexOf("=");
          if (i <= 0) continue;
          const name = pair.slice(0, i).trim();
          const value = pair.slice(i + 1);
          names.push(name);
          if (!jar) continue;
          jar[t.key] = jar[t.key] || {};
          if (value === "" || /;\s*max-age=0\b/i.test(c)) delete jar[t.key][name];
          else jar[t.key][name] = value;
        }
        resolve({ status: res.statusCode, location: res.headers.location || "", text, setNames: names, ms: Date.now() - started, key: t.key });
      });
    });
    req.on("error", reject);
    req.setTimeout(30000, () => req.destroy(new Error("request timed out after 30 s")));
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// ---- Jars, kept between runs ----------------------------------------------------------------------------------------
const STATE = "/state/jars.json";
let jars = {};
if (opts.action === "steps") {
  try {
    jars = JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    jars = {};
  }
}
const saveJars = () => {
  mkdirSync("/state", { recursive: true });
  writeFileSync(STATE, JSON.stringify(jars), { mode: 0o600 });
};

// ---- Pages of the provider -------------------------------------------------------------------------------------------
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#x3D;/g, "=").replace(/&#61;/g, "=").replace(/&quot;/g, '"');
const formAction = (html, id) => {
  for (const m of html.matchAll(/<form\b[^>]*>/g)) {
    if (m[0].includes(`id="${id}"`)) {
      const a = m[0].match(/\baction="([^"]+)"/);
      return a ? decode(a[1]) : null;
    }
  }
  return null;
};
const pageError = (html) => {
  const m = html.match(/id="kc-error-message"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/);
  return m ? decode(m[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() : null;
};

async function signin(jarName, user) {
  const jar = (jars[jarName] = jars[jarName] || {});
  const r = { platformCookies: [], logins: 0, callbacks: 0 };
  let url = `${opts.publicUrl}/api/auth/login?return_to=%23%2Fdashboards`;
  let res = await send("GET", url, { jar });
  const pub = new URL(opts.publicUrl).host;
  const note = (x) => {
    if (x.key === pub) r.platformCookies.push(...x.setNames);
  };
  note(res);
  for (let hop = 0; hop < 20; hop++) {
    if ([301, 302, 303, 307].includes(res.status)) {
      const next = new URL(res.location, url);
      if (next.host === pub && (next.pathname === "/" || next.pathname === "") && next.hash) {
        r.final = next.hash;
        break;
      }
      url = next.toString();
      const isCallback = next.host === pub && next.pathname === "/api/auth/callback";
      if (isCallback) r.callbacks++;
      res = await send("GET", url, { jar });
      if (isCallback) r.callbackMs = res.ms;
      note(res);
      continue;
    }
    if (res.status === 200 && formAction(res.text, "kc-form-login")) {
      r.logins++;
      const action = new URL(formAction(res.text, "kc-form-login"), url).toString();
      url = action;
      res = await send("POST", action, {
        jar,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ username: user, password: process.env.OIDC_PASSWORD || "", credentialId: "" }).toString(),
      });
      note(res);
      continue;
    }
    r.stopped = { status: res.status, error: pageError(res.text) };
    break;
  }
  r.platformCookies = [...new Set(r.platformCookies)];
  r.session = Object.keys(jar[pub] || {}).some((n) => n === `${opts.prefix}_session`);
  return r;
}

async function me(jarName, cookieOverride) {
  const jar = jars[jarName] || {};
  const res = cookieOverride
    ? await send("GET", `${opts.publicUrl}/api/me`, { headers: { cookie: cookieOverride } })
    : await send("GET", `${opts.publicUrl}/api/me`, { jar });
  let b = {};
  try {
    b = JSON.parse(res.text);
  } catch {
    b = {};
  }
  return { status: res.status, role: b.role, roles: b.roles, groups: b.groups, displayName: b.displayName, sub: b.sub, csrf: b.csrfToken };
}

// ---- The tokens the stub Cube upstream recorded ----------------------------------------------------------------------
async function records() {
  const res = await new Promise((resolve, reject) => {
    const req = http.get({ host: "cube", port: 4000, path: "/__records" }, (r) => {
      let t = "";
      r.on("data", (c) => (t += c));
      r.on("end", () => resolve(t));
    });
    req.on("error", reject);
  });
  return JSON.parse(res);
}
function verifyHs256(token) {
  const parts = String(token).split(".");
  if (parts.length !== 3) return { verified: false };
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  const want = createHmac("sha256", process.env.CUBE_SECRET || "").update(`${parts[0]}.${parts[1]}`).digest();
  const got = Buffer.from(parts[2], "base64url");
  const verified = header.alg === "HS256" && got.length === want.length && timingSafeEqual(got, want);
  return { verified, alg: header.alg, keys: Object.keys(payload).sort(), payload, lifetime: payload.exp - payload.iat };
}
async function cube(jarName) {
  const before = (await records()).length;
  const res = await send("GET", `${opts.publicUrl}/cubejs-api/v1/meta`, { jar: jars[jarName] || {} });
  const recs = (await records()).slice(before);
  return {
    status: res.status,
    forwarded: recs.length,
    tokens: recs.map((x) => {
      // The platform sends the token as the whole Authorization header, as Cube reads it (a Bearer prefix is allowed).
      const m = /^Bearer (.+)$/.exec(x.authorization || "");
      const token = m ? m[1] : x.authorization || "";
      const v = verifyHs256(token);
      return { path: x.path, ...v };
    }),
  };
}

// ---- The provider's admin API ------------------------------------------------------------------------------------------
const KC = opts.kcBase || "http://keycloak:8080/auth";
async function admin(method, path, body) {
  const tok = await adminToken();
  const res = await fetch(`${KC}/admin/realms${path}`, {
    method,
    headers: { authorization: `Bearer ${tok}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}
let cachedToken = null;
async function adminToken() {
  if (cachedToken) return cachedToken;
  const res = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: opts.adminUser || "temp-admin",
      password: process.env.IDP_ADMIN_PASSWORD || "",
    }).toString(),
  });
  if (res.status !== 200) throw new Error(`the admin token was refused (${res.status})`);
  cachedToken = (await res.json()).access_token;
  return cachedToken;
}

async function setup() {
  const r = {};
  const realm = opts.realm;
  r.realm = (await admin("POST", "", { realm, enabled: true, sslRequired: "none", registrationAllowed: false })).status;
  const profile = await admin("GET", `/${realm}/users/profile`);
  r.profileRead = profile.status;
  r.profile = (await admin("PUT", `/${realm}/users/profile`, { ...profile.json, unmanagedAttributePolicy: "ENABLED" })).status;
  r.groups = [];
  for (const g of opts.groups) r.groups.push((await admin("POST", `/${realm}/groups`, { name: g })).status);
  const mapper = (name, type, config) => ({
    name,
    protocol: "openid-connect",
    protocolMapper: type,
    config: { "id.token.claim": "true", "access.token.claim": "true", "userinfo.token.claim": "true", ...config },
  });
  r.client = (
    await admin("POST", `/${realm}/clients`, {
      clientId: opts.clientId,
      protocol: "openid-connect",
      enabled: true,
      publicClient: false,
      clientAuthenticatorType: "client-secret",
      secret: process.env.OIDC_CLIENT_SECRET || "",
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      implicitFlowEnabled: false,
      serviceAccountsEnabled: false,
      redirectUris: [opts.redirectUri],
      webOrigins: [],
      attributes: { "pkce.code.challenge.method": "S256" },
      protocolMappers: [
        mapper("member-of", "oidc-group-membership-mapper", { "claim.name": opts.groupsClaim, "full.path": "true" }),
        mapper("region", "oidc-usermodel-attribute-mapper", {
          "user.attribute": "region",
          "claim.name": opts.countryClaim,
          "jsonType.label": "String",
        }),
      ],
    })
  ).status;
  r.users = [];
  for (const u of opts.users) {
    const created = await admin("POST", `/${realm}/users`, {
      username: u.username,
      enabled: true,
      email: `${u.username}@example.invalid`,
      emailVerified: true,
      firstName: "Apitest",
      lastName: u.username,
      attributes: u.region ? { region: [u.region] } : {},
      groups: u.groups,
      credentials: [{ type: "password", value: process.env.OIDC_PASSWORD || "", temporary: false }],
    });
    r.users.push(created.status);
  }
  // Read back: every user's groups and region as the realm holds them.
  r.readBack = {};
  for (const u of opts.users) {
    const found = await admin("GET", `/${realm}/users?username=${encodeURIComponent(u.username)}&exact=true`);
    const id = found.json?.[0]?.id;
    const groups = id ? await admin("GET", `/${realm}/users/${id}/groups`) : { json: [] };
    r.readBack[u.username] = {
      groups: (groups.json || []).map((g) => g.path).sort(),
      region: found.json?.[0]?.attributes?.region?.[0] ?? null,
    };
  }
  return r;
}

async function rename(user, firstName) {
  const found = await admin("GET", `/${opts.realm}/users?username=${encodeURIComponent(user)}&exact=true`);
  const u = found.json?.[0];
  if (!u) return { status: found.status, found: false };
  return { status: (await admin("PUT", `/${opts.realm}/users/${u.id}`, { ...u, firstName })).status };
}

async function waitCheck(jarName, from, limitMs) {
  const t0 = Date.now();
  for (;;) {
    const m = await me(jarName);
    if (m.status !== 200) return { status: m.status, afterMs: Date.now() - t0 };
    if (m.displayName !== from) return { status: 200, displayName: m.displayName, afterMs: Date.now() - t0 };
    if (Date.now() - t0 > limitMs) return { status: "limit", afterMs: Date.now() - t0 };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function logout(jarName, path) {
  const m = await me(jarName);
  const res = await send("POST", `${opts.publicUrl}${path}`, {
    jar: jars[jarName] || {},
    headers: { "x-csrf-token": m.csrf || "", origin: opts.publicUrl, "content-type": "application/json" },
    body: "{}",
  });
  return { status: res.status, cookies: res.setNames, meStatus: m.status };
}

// ---- Main -------------------------------------------------------------------------------------------------------------
try {
  if (opts.action === "setup") {
    out.setup = await setup();
  } else if (opts.action === "steps") {
    out.steps = [];
    for (const s of opts.steps) {
      let r;
      if (s.do === "signin") r = await signin(s.jar, s.user);
      else if (s.do === "me") {
        const { csrf: _csrf, ...rest } = await me(s.jar);
        r = rest;
      } else if (s.do === "cube") r = await cube(s.jar);
      else if (s.do === "default-prefix") {
        const pub = new URL(opts.publicUrl).host;
        const value = (jars[s.jar] || {})[pub]?.[`${opts.prefix}_session`];
        const { csrf: _csrf, ...rest } = await me(s.jar, value ? `cubebi_session=${value}` : "cubebi_session=");
        r = { ...rest, held: Boolean(value) };
      } else if (s.do === "rename") r = await rename(s.user, s.firstName);
      else if (s.do === "wait-check") r = await waitCheck(s.jar, s.from, s.limitMs || 150000);
      else if (s.do === "logout") r = await logout(s.jar, "/api/auth/logout");
      else if (s.do === "logout-everywhere") r = await logout(s.jar, "/api/auth/logout-everywhere");
      else if (s.do === "forget") {
        delete jars[s.jar];
        r = { forgotten: true };
      } else r = { error: `unknown step ${s.do}` };
      out.steps.push({ step: s.do, jar: s.jar, user: s.user, ...r });
    }
    saveJars();
  } else {
    out.error = "unknown action";
  }
} catch (e) {
  out.error = String(e && e.message ? e.message : e).slice(0, 200);
  if (opts.action === "steps") saveJars();
}
console.log(JSON.stringify(out));
