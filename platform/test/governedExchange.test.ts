import { inspect } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLAIMS, DEFAULT_ROLE_NAMES, type ProviderSettings } from '../src/config.js';
import { makeExchange } from '../src/governedExchange.js';

type Send = (url: string, init: RequestInit) => Promise<Response>;

const provider: ProviderSettings = {
  external: true,
  issuer: 'https://identity.example.invalid',
  authorizationUrl: 'https://identity.example.invalid/authorize',
  tokenUrl: 'https://private.example.invalid/token',
  jwksUrl: 'https://private.example.invalid/keys',
  revocationUrl: 'https://private.example.invalid/revoke',
  redirectUri: 'https://app.example.invalid/api/auth/callback',
  clientAuth: 'client_secret_post',
  clientId: 'demo-client',
  scope: 'openid',
  caCertificates: null,
  claims: DEFAULT_CLAIMS,
  roleNames: DEFAULT_ROLE_NAMES,
};
const secret = 'synthetic-client+secret';
const access = 'synthetic-subject/token==';
const audience = 'demo-service';
const scope = 'demo.read';
const type = 'urn:ietf:params:oauth:token-type:access_token';
const issued = {
  token_type: 'Bearer',
  issued_token_type: type,
  access_token: 'opaque._~-+/token==',
  expires_in: 300,
  scope,
};
const leaked = [secret, access, issued.access_token].join(' ');

async function expectFailure(result: Promise<string>): Promise<void> {
  const error: unknown = await result.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  expect(error).toHaveProperty('message', 'Governed token exchange failed');
  expect(error).not.toHaveProperty('cause');
  for (const credential of [secret, access, issued.access_token]) {
    expect(inspect(error, { showHidden: true })).not.toContain(credential);
  }
}

describe('governed token exchange', () => {
  it('posts exactly the eight exchange fields to the fixed back channel on every attempt', async () => {
    const settings = { ...provider };
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(Response.json(issued))
      .mockResolvedValueOnce(Response.json({ ...issued, access_token: 'another-token', expires_in: 1 }));
    const exchange = makeExchange(settings, secret, audience, scope, send);
    settings.tokenUrl = 'https://other.example.invalid/token';
    const { signal } = new AbortController();
    await expect(exchange(access, signal)).resolves.toBe(issued.access_token);
    await expect(exchange(access, signal)).resolves.toBe('another-token');
    expect(send).toHaveBeenCalledTimes(2);
    for (const [url, init] of send.mock.calls) {
      expect(url).toBe(provider.tokenUrl);
      expect(init).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store' });
      const headers = new Headers(init.headers);
      expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
      expect(headers.has('authorization')).toBe(false);
      expect(init.body).toBeInstanceOf(URLSearchParams);
      const params = new URLSearchParams(init.body as URLSearchParams);
      expect(params.size).toBe(8);
      expect(Object.fromEntries(params)).toEqual({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: provider.clientId,
        client_secret: secret,
        subject_token: access,
        subject_token_type: type,
        requested_token_type: type,
        audience,
        scope,
      });
    }
  });

  it('refuses invalid destinations and unsupported client authentication before sending', () => {
    const send = vi.fn<Send>();
    const invalid: Partial<ProviderSettings>[] = [
      { tokenUrl: 'http://private.example.invalid/token' },
      { tokenUrl: 'https://user:password@private.example.invalid/token' },
      { tokenUrl: 'https://private.example.invalid/token#fragment' },
      { tokenUrl: leaked },
      { clientAuth: 'client_secret_basic' },
    ];
    for (const overrides of invalid) {
      expect(() => makeExchange({ ...provider, ...overrides }, secret, audience, scope, send)).toThrow(
        'Invalid governed exchange settings',
      );
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { access_token: undefined },
    { access_token: 123 },
    { access_token: '' },
    { access_token: 'a b' },
    { access_token: 'invalid=padding' },
    { access_token: 'token\r\nheader: injected' },
    { access_token: access },
    { access_token: secret },
    { token_type: 'Basic' },
    { issued_token_type: 'urn:ietf:params:oauth:token-type:refresh_token' },
    { issued_token_type: undefined },
    { scope: undefined },
    { scope: 'demo.read demo.write' },
    { expires_in: undefined },
    { expires_in: '300' },
    { expires_in: 0 },
    { expires_in: -1 },
    { expires_in: 1.5 },
    { expires_in: Number.MAX_SAFE_INTEGER + 1 },
    { error: 'invalid_grant' },
  ])('rejects invalid token metadata (case %#)', async (overrides) => {
    const send = vi.fn<Send>().mockResolvedValue(Response.json({ ...issued, ...overrides }));
    const exchange = makeExchange(provider, secret, audience, scope, send);
    await expectFailure(exchange(access, new AbortController().signal));
  });

  it('rejects malformed, oversized and non-JSON responses', async () => {
    const headers = { 'content-type': 'application/json' };
    for (const response of [
      Response.json(null),
      Response.json([issued]),
      new Response(null, { headers }),
      new Response(leaked, { headers }),
      new Response(JSON.stringify(issued)),
      Response.json({ ...issued, padding: 'x'.repeat(64 * 1024) }),
    ]) {
      const exchange = makeExchange(provider, secret, audience, scope, vi.fn<Send>().mockResolvedValue(response));
      await expectFailure(exchange(access, new AbortController().signal));
    }
  });

  it('never follows redirects or retries a refusal, and discards provider and transport errors', async () => {
    for (const response of [
      Response.redirect('https://other.example.invalid/token', 307),
      Response.json({ error: 'invalid_grant', error_description: leaked }, { status: 400 }),
      Response.json(issued, { status: 401 }),
      Response.json(issued, { status: 429 }),
      new Error(leaked),
    ]) {
      const send = vi.fn<Send>();
      if (response instanceof Error) send.mockRejectedValue(response);
      else send.mockResolvedValue(response);
      const exchange = makeExchange(provider, secret, audience, scope, send);
      await expectFailure(exchange(access, new AbortController().signal));
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it('skips cancelled requests and propagates cancellation in flight without exposing the reason', async () => {
    const controller = new AbortController();
    const send = vi.fn<Send>().mockReturnValue(
      new Promise<Response>(() => {
        /* Pending until cancelled. */
      }),
    );
    const exchange = makeExchange(provider, secret, audience, scope, send);
    await expectFailure(exchange(access, AbortSignal.abort(new Error(leaked))));
    expect(send).not.toHaveBeenCalled();
    const result = exchange(access, controller.signal);
    controller.abort(new Error(leaked));
    await expectFailure(result);
    expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  });

  it('times out while reading a stalled response body', async () => {
    vi.useFakeTimers();
    try {
      const stream = new ReadableStream<Uint8Array>();
      const response = new Response(stream, { headers: { 'content-type': 'application/json' } });
      const send = vi.fn<Send>().mockResolvedValue(response);
      const exchange = makeExchange(provider, secret, audience, scope, send);
      const checked = expectFailure(exchange(access, new AbortController().signal));
      await vi.advanceTimersByTimeAsync(10_000);
      await checked;
      expect(response.bodyUsed).toBe(true);
      expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
