// Synthetic external provider. Nothing is bound to a network interface or read from process.env.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { loadProvider } from '../../platform/dist/config.js';

const front = 'https://identity.example.invalid';
const back = 'https://private.example.invalid';
const groups = new Map([['reader-a', ['demo-analysts']], ['reader-b', ['demo-readers']], ['reader-c', []], ['reader-d', ['demo-readers']], ['reader-e', ['demo-readers']]]);
const opaque = () => randomBytes(32).toString('base64url');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const invalid = () => json({ error: 'invalid_grant' }, 400);

export function createIdentity({ now = () => Math.floor(Date.now() / 1000), clientId = 'demo-client' } = {}) {
  const { provider, clientSecret } = loadProvider({
    CUBEBI_OIDC_ISSUER: front, CUBEBI_OIDC_AUTHORIZATION_URL: front + '/authorize',
    CUBEBI_OIDC_TOKEN_URL: back + '/token', CUBEBI_OIDC_JWKS_URL: back + '/keys',
    CUBEBI_OIDC_REVOCATION_URL: back + '/revoke', CUBEBI_OIDC_CLIENT_ID: clientId,
    CUBEBI_OIDC_CLIENT_AUTH: 'client_secret_post',
    CUBEBI_OIDC_CLIENT_SECRET: opaque(), CUBEBI_OIDC_ROLES_CLAIM: 'groups', CUBEBI_OIDC_COUNTRY_CLAIM: '-',
    CUBEBI_OIDC_ROLE_NAMES: 'viewer=demo-readers,explorer=demo-analysts,developer=demo-builders,admin=demo-admins',
  }, { publicUrl: 'https://app.example.invalid', keycloakPublicUrl: front, keycloakUrl: back }, opaque());
  const logoutUrl = front + '/logout';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), use: 'sig', kid: opaque(), alg: 'RS256' };
  const codes = new Map(), refresh = new Map(), access = new Map(), hints = new Map(), scoped = new Map();

  function authorize(url, sub) {
    const p = url.searchParams;
    if (new Set(p.keys()).size !== p.size || !groups.has(sub) || url.origin + url.pathname !== provider.authorizationUrl ||
        p.get('client_id') !== provider.clientId || p.get('redirect_uri') !== provider.redirectUri ||
        p.get('scope') !== 'openid' || p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256' ||
        !/^[a-zA-Z0-9_-]{43}$/.test(p.get('code_challenge')) || !p.get('nonce') || !p.get('state')) {
      throw new Error('invalid_request');
    }
    const code = opaque();
    const session = { sub, sid: opaque(), auth_time: now(), active: true };
    codes.set(code, { session, nonce: p.get('nonce'), challenge: p.get('code_challenge') });
    const callback = new URL(provider.redirectUri);
    callback.search = new URLSearchParams({ code, iss: provider.issuer, state: p.get('state') });
    return callback;
  }

  function issue(session, nonce) {
    const { sub, sid, auth_time } = session;
    const claims = {
      iss: provider.issuer, aud: provider.clientId, iat: now(), exp: now() + 300, nonce,
      auth_time, sid, sub, preferred_username: sub, groups: groups.get(sub),
    };
    const input = encode({ kid: jwk.kid, alg: jwk.alg }) + '.' + encode(claims);
    const id = input + '.' + sign('sha256', Buffer.from(input), privateKey).toString('base64url');
    const at = opaque(), rt = opaque();
    hints.set(id, session);
    access.set(at, { session, exp: claims.exp });
    refresh.set(rt, session);
    return json({ token_type: 'Bearer', scope: 'openid', expires_in: claims.exp - claims.iat, id_token: id, access_token: at, refresh_token: rt });
  }

  async function fetch(input, options = {}) {
    const url = new URL(input);
    const method = options.method || 'GET';
    if (url.href === provider.jwksUrl && method === 'GET') return json({ keys: [jwk] });
    if (url.origin + url.pathname === logoutUrl && method === 'GET') {
      const session = hints.get(url.searchParams.get('id_token_hint'));
      const target = url.searchParams.get('post_logout_redirect_uri');
      const state = url.searchParams.get('state');
      if (!session || !state || target !== 'https://app.example.invalid/') return invalid();
      session.active = false;
      return Response.redirect(target + '?' + new URLSearchParams({ state }));
    }
    if (method !== 'POST' || ![provider.revocationUrl, provider.tokenUrl].includes(url.href)) return json({}, 404);
    const p = new URLSearchParams(options.body);
    if (new Set(p.keys()).size !== p.size) return invalid();
    const headers = new Headers(options.headers);
    if (headers.has('authorization') || p.get('client_id') !== provider.clientId ||
        p.get('client_secret') !== clientSecret) return json({ error: 'invalid_client' }, 401);
    if (url.href === provider.revocationUrl) {
      const session = refresh.get(p.get('token'));
      if (session) session.active = false;
      refresh.delete(p.get('token'));
      return json({});
    }
    switch (p.get('grant_type')) {
      case 'authorization_code': {
        const code = codes.get(p.get('code'));
        codes.delete(p.get('code'));
        const challenge = createHash('sha256').update(p.get('code_verifier') || '').digest('base64url');
        if (!code || code.challenge !== challenge || p.get('redirect_uri') !== provider.redirectUri ||
            (p.has('scope') && p.get('scope') !== 'openid')) return invalid();
        return issue(code.session, code.nonce);
      }
      case 'refresh_token': {
        const session = refresh.get(p.get('refresh_token'));
        if (!session?.active || (p.has('scope') && p.get('scope') !== 'openid')) return invalid();
        refresh.delete(p.get('refresh_token'));
        return issue(session);
      }
      case 'urn:ietf:params:oauth:grant-type:token-exchange': {
        const user = access.get(p.get('subject_token'));
        const type = 'urn:ietf:params:oauth:token-type:access_token';
        if (!user?.session.active || user.exp <= now() || p.size !== 8 ||
            p.get('subject_token_type') !== type || p.get('requested_token_type') !== type ||
            p.get('audience') !== 'demo-service' || p.get('scope') !== 'demo.read') return invalid();
        const token = opaque();
        scoped.set(token, user);
        return json({ token_type: 'Bearer', access_token: token, issued_token_type: type, expires_in: user.exp - now(), scope: 'demo.read' });
      }
      default: return json({ error: 'unsupported_grant_type' }, 400);
    }
  }

  // The service consumes the token before applying policy, parsing the query or checking capacity.
  function consume(token) {
    const user = scoped.get(token);
    scoped.delete(token);
    return user && user.exp > now() ? { sub: user.session.sub, clientId } : null;
  }

  return { provider, clientSecret, authorize, fetch, logoutUrl, consume };
}
