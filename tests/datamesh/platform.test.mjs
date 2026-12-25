// Full HTTP boundary on an ephemeral loopback port. No deployment credentials or database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { createApp } from '../../platform/dist/app.js';
import { loadConfig, ConfigError } from '../../platform/dist/config.js';
import { Oidc } from '../../platform/dist/oidc.js';
import { Sealer } from '../../platform/dist/seal.js';
import { openTokens, sealTokens } from '../../platform/dist/sessionTokens.js';
import { contentIdentity, maySeeSql } from '../../platform/dist/contentAccess.js';
import { createIdentity } from './identity.mjs';
import { createMeasures, origin } from './measures.mjs';

function settings({ provider: p, clientSecret }) {
  return {
    APP_DB_URL: 'postgres://db.invalid/bi_app', CUBEBI_SESSION_KEY: randomBytes(32).toString('hex'),
    CUBEBI_PROXY_TLS: '1', CUBEBI_PUBLIC_URL: new URL(p.redirectUri).origin,
    CUBEBI_OIDC_ISSUER: p.issuer, CUBEBI_OIDC_AUTHORIZATION_URL: p.authorizationUrl,
    CUBEBI_OIDC_TOKEN_URL: p.tokenUrl, CUBEBI_OIDC_JWKS_URL: p.jwksUrl, CUBEBI_OIDC_REVOCATION_URL: p.revocationUrl,
    CUBEBI_OIDC_CLIENT_AUTH: p.clientAuth, CUBEBI_OIDC_CLIENT_ID: p.clientId, CUBEBI_OIDC_CLIENT_SECRET: clientSecret,
    CUBEBI_OIDC_ROLES_CLAIM: 'groups', CUBEBI_OIDC_COUNTRY_CLAIM: '-',
    CUBEBI_OIDC_ROLE_NAMES: 'viewer=demo-readers,explorer=demo-analysts,developer=demo-builders,admin=demo-admins',
    CUBEBI_MEASURES_URL: origin, CUBEBI_MEASURES_SCOPE: 'demo.read',
    CUBEBI_MEASURES_AUDIENCE: 'demo-service', CUBEBI_MEASURES_PER_PERSON: '1',
  };
}

test('governed startup needs no development services and refuses partial or unsafe settings', () => {
  const env = settings(createIdentity());
  const config = loadConfig(env);
  assert.equal(config.governed.origin, origin);
  assert.equal(config.cubeUrl, '');
  assert.equal(config.internalToken, '');
  assert.ok(!JSON.stringify(config).includes(env.CUBEBI_OIDC_CLIENT_SECRET));
  assert.throws(() => loadConfig({ CUBEBI_MEASURES_CA_FILE: '/unused' }), /CUBEBI_MEASURES_URL/);
  for (const change of [
    { CUBEBI_MEASURES_URL: '' }, { CUBEBI_MEASURES_URL: origin + '/other' },
    { CUBEBI_MEASURES_URL: 'http://reports.example.invalid' }, { CUBEBI_MEASURES_SCOPE: 'read write' },
    { CUBEBI_MEASURES_AUDIENCE: '' }, { CUBEBI_MEASURES_PER_PERSON: '0' }, { CUBEBI_MEASURES_PER_PERSON: '33' },
    { CUBEBI_OIDC_CLIENT_AUTH: 'client_secret_basic' }, { CUBEBI_OIDC_CLIENT_ID: '' },
    { CUBEBI_OIDC_CLIENT_SECRET: '' }, { AI_ENABLED: 'true' }, { CUBEBI_PROXY_TLS: '0' },
  ]) assert.throws(() => loadConfig({ ...env, ...change }), ConfigError);
});

const prefix = '/cubejs-api/v1/';
const query = { measures: ['orders.count'] };
const load = prefix + 'load?queryType=multi&query=' + encodeURIComponent(JSON.stringify(query));

async function fixture(t, onRead, afterRead) {
  const idp = createIdentity();
  const config = loadConfig(settings(idp));
  const sealer = new Sealer(config.sessionKey);
  const oidc = new Oidc(config.provider, idp.clientSecret, { fetch: idp.fetch, retainAccess: true });
  const rows = new Map();
  const store = {
    async createExclusive(row) {
      rows.set(row.idHash.toString('hex'), row);
      return { maxAgeSeconds: 3600 };
    },
    async load(id) {
      const row = rows.get(id.toString('hex'));
      return row ? { row, state: row.due ? 'due' : 'fresh', touchDue: false } : null;
    },
    async claimCheck(id) { return (await this.load(id)).row.refreshEnc; },
    async recordCheck(id, record) {
      Object.assign((await this.load(id)).row, record, { due: false });
      return { recorded: true, viewAsEnded: false };
    },
    async signOut(id) { rows.delete(id.toString('hex')); return []; },
  };
  const service = createMeasures({consume: idp.consume, onRead});
  const stats = { exchanges: 0, reads: 0, cancels: 0 };
  const cancelled = Promise.withResolvers();
  const measuresFetch = async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    if (url === idp.provider.tokenUrl) {
      stats.exchanges++;
      return idp.fetch(url, init);
    }
    assert.equal(new URL(url).origin, origin);
    const headers = new Headers(init.headers);
    assert.ok(!headers.has('cookie') && !headers.has('x-csrf-token'));
    assert.notEqual(headers.get('x-request-id'), 'browser-id');
    if (init.method === 'DELETE') {
      stats.cancels++;
      const response = await service(url, init);
      cancelled.resolve(response.status);
      return response;
    }
    stats.reads++;
    const response = await service(url, init);
    return afterRead ? afterRead(response) : response;
  };
  const app = createApp(config, {}, { store, oidc, sealer, audit: { after: async () => {} }, measuresFetch });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  function call(path, {cookie, csrf} = {}, method = 'GET', body, extra = {}) {
    const headers = {host: new URL(config.publicUrl).host, origin: config.publicUrl, ...extra};
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    if (body) headers['content-type'] = 'application/json';
    return new Promise((resolve, reject) => {
      const req = request({hostname:'127.0.0.1', port:server.address().port, method, path, headers}, res => {
        let text = '';
        res.setEncoding('utf8').on('data', x => { text += x; });
        res.on('end', () => resolve({status:res.statusCode, headers:res.headers, text}));
        res.on('error', reject);
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  async function login(person) {
    const begin = await call('/api/auth/login');
    const auth = idp.authorize(new URL(begin.headers.location), person);
    const back = await call(auth.pathname + auth.search, {cookie: begin.headers['set-cookie'][0].split(';')[0]});
    const cookie = back.headers['set-cookie']?.find(c => c.startsWith('__Host-cubebi_session='))?.split(';')[0];
    assert.ok(cookie, 'a successful callback creates a secure session');
    const row = [...rows.values()].at(-1);
    return { cookie, csrf: row.csrfToken, row };
  }
  return {call,login,stats,cancelled,sealer,idp};
}

test('real sign-in, SDK loads, rotation, policy refusals and revocation', {timeout:15000}, async t => {
  const {call,login,stats,sealer,idp} = await fixture(t);
  assert.equal((await call(load)).status, 401);
  const a = await login('reader-a');
  const b = await login('reader-b');
  const pair = () => openTokens(sealer, a.row.idHash, a.row.refreshEnc);
  const first = pair();
  assert.ok(first.access && first.refresh && !a.row.refreshEnc.includes(first.access));
  assert.equal(openTokens(sealer, b.row.idHash, a.row.refreshEnc), null);
  const meta = await call(prefix + 'meta', a);
  assert.equal(meta.status, 200);
  assert.equal(meta.headers['cache-control'], 'no-store');
  assert.equal(meta.headers.etag, undefined);
  assert.equal(JSON.parse(meta.text).cubes[0].measures.length, 2);
  for (const [user, count] of [[a,'19'],[b,'7']]) {
    const response = await call(load,user,'GET',undefined,{'x-request-id':'browser-id',authorization:'Bearer ignored'});
    assert.equal(response.status,200);
    assert.equal(JSON.parse(response.text).results[0].data[0]['orders.count'],count);
  }
  a.row.due = true;
  const post = await call(prefix+'load',a,'POST',JSON.stringify({query}));
  assert.equal(post.status,200);
  assert.equal(JSON.parse(post.text).data[0]['orders.count'],'19');
  assert.ok(pair().access !== first.access && pair().refresh !== first.refresh);
  assert.equal(stats.exchanges,4);
  a.row.claims.roles = ['admin'];
  assert.equal(maySeeSql(contentIdentity({...a.row, governed:true})), false);
  const me = await call('/api/me',a);
  assert.equal(JSON.parse(me.text).governed,true);
  assert.ok(!JSON.parse(me.text).permissions.some(x=>/sql|extended|query-log/.test(x)));
  for (const response of [post,meta,me]) {
    assert.ok(![pair().refresh,pair().access,first.access,first.refresh].some(s=>response.text.includes(s)));
  }
  for (const path of ['sql','cubesql','cubesql/params','sql-filters','convert-query','dry-run','meta?extended=true']) {
    assert.equal((await call(prefix+path,a)).status,404);
  }
  assert.equal((await call(prefix+'load',{cookie:a.cookie},'POST',JSON.stringify({query}))).status,403);
  assert.equal((await call(load+'&renewQuery=true',a)).status,400);
  assert.equal((await call(prefix+'load',a,'POST','{"query":null,"query":{"measures":["orders.count"]}}')).status,400);
  a.row.viewAs = {role:'viewer',country:'France',groups:[]};
  for (const path of [load,prefix+'meta']) assert.equal((await call(path,a)).status,403);
  a.row.viewAs = null;
  assert.equal(stats.exchanges,4);
  const current = pair();
  assert.equal((await call('/api/auth/logout',a,'POST')).status,200);
  assert.equal((await call(load,a)).status,401);
  const {exchange} = await import('./client.mjs');
  assert.equal((await exchange(idp,current.access)).status,400);
  assert.equal((await call(load,b)).status,200);
});

test('cancel targets only this session and uses a fresh exchange for the minted ID', {timeout:10000}, async t => {
  const started = Promise.withResolvers();
  const hold = Promise.withResolvers();
  t.after(() => hold.resolve());
  const {call,login,stats,cancelled} = await fixture(t, () => { started.resolve(); return hold.promise; });
  const a = await login('reader-a');
  const other = await login('reader-a');
  const pending = call(load,a,'GET',undefined,{'x-request-id':'browser-id'});
  await started.promise;
  const cancel = user => call(prefix+'running-query/browser-id',user,'DELETE');
  assert.equal(JSON.parse((await cancel(other)).text).cancelled,0);
  assert.equal(JSON.parse((await cancel(a)).text).cancelled,1);
  assert.equal((await pending).status,409);
  assert.equal(await cancelled.promise,200);
  assert.deepEqual(stats,{exchanges:2,reads:1,cancels:1});
});

test('a view-as change during backoff blocks the next exchange', {timeout:10000}, async t => {
  let person;
  const api = await fixture(t, undefined, () => {
    person.row.viewAs = {role:'viewer',country:'France',groups:[]};
    return Response.json({}, {status:429, headers:{'retry-after':'0'}});
  });
  person = await api.login('reader-a');
  const response = await api.call(load, person);
  assert.equal(response.status, 503);
  assert.equal(api.stats.exchanges, 1);
  assert.equal(api.stats.reads, 1);
});

test('missing, expired and swapped subject credentials fail before any exchange', {timeout:10000}, async t => {
  const {call, login, stats, sealer} = await fixture(t);
  const a = await login('reader-a');
  const b = await login('reader-b');
  const {idHash, refreshEnc} = a.row;
  const {refresh, access} = openTokens(sealer, idHash, refreshEnc);
  for (const value of [
    sealTokens(sealer, idHash, refresh, {}),
    sealTokens(sealer, idHash, refresh, {subjectToken:{access,expires:Date.now()-1}}),
    b.row.refreshEnc,
  ]) {
    a.row.refreshEnc = value;
    const response = await call(load, a);
    assert.equal(response.status, 503);
    assert.ok(!response.text.includes(refresh) && !response.text.includes(access));
  }
  assert.equal(stats.exchanges, 0);
});
