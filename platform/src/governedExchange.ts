import { boundedJson } from './boundedJson.js';
import type { ProviderSettings } from './config.js';

const accessType = 'urn:ietf:params:oauth:token-type:access_token';
const timeoutMs = 10_000;
const maxResponseBytes = 64 * 1024;

function readToken(value: unknown, scope: string): string {
  if (!value || typeof value !== 'object' || Array.isArray(value) || 'error' in value) {
    throw new Error('Invalid exchange response');
  }
  const fields = value as Record<string, unknown>;
  const { access_token: token, expires_in: lifetime } = fields;
  // Check the bearer header syntax without interpreting the opaque token's contents.
  if (
    fields['token_type'] !== 'Bearer' ||
    fields['issued_token_type'] !== accessType ||
    fields['scope'] !== scope ||
    typeof lifetime !== 'number' ||
    !Number.isSafeInteger(lifetime) ||
    lifetime <= 0 ||
    typeof token !== 'string' ||
    !/^[A-Za-z0-9._~+/-]+=*$/.test(token)
  ) {
    throw new Error('Invalid exchange response');
  }
  return token;
}

export function makeExchange(
  provider: ProviderSettings,
  secret: string,
  audience: string,
  scope: string,
  send: (url: string, init: RequestInit & { cache: 'no-store' }) => Promise<Response> = fetch,
): (access: string, signal: AbortSignal) => Promise<string> {
  const { tokenUrl, clientId, clientAuth } = provider;
  const endpoint = URL.canParse(tokenUrl) ? new URL(tokenUrl) : null;
  if (
    endpoint?.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash ||
    clientAuth !== 'client_secret_post' ||
    !clientId.trim() ||
    !secret.trim() ||
    !audience.trim() ||
    !scope.trim()
  ) {
    throw new Error('Invalid governed exchange settings');
  }

  const expectedUrl = endpoint.href;
  async function request(access: string, signal: AbortSignal): Promise<string> {
    const response = await send(tokenUrl, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: clientId,
        client_secret: secret,
        subject_token: access,
        subject_token_type: accessType,
        requested_token_type: accessType,
        audience,
        scope,
      }),
    });
    if (
      signal.aborted ||
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== expectedUrl) ||
      response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json'
    ) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error('Exchange refused');
    }
    const token = readToken(await boundedJson(response, maxResponseBytes), scope);
    if (token === access || token === secret) throw new Error('Invalid exchanged credential');
    return token;
  }

  return async (access, signal) => {
    if (signal.aborted || !access.trim()) throw new Error('Governed token exchange failed');
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    try {
      // Bound the entire read even when an injected transport stops observing abort after headers.
      const cancelled = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('Exchange aborted')), { once: true });
      });
      const token = await Promise.race([request(access, controller.signal), cancelled]);
      controller.signal.throwIfAborted();
      return token;
    } catch {
      // Transport errors, abort reasons and JSON parse errors may contain credentials.
      throw new Error('Governed token exchange failed');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };
}
