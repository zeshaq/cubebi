import type { ProviderSettings } from './config.js';
import { loadUndici } from './oidc.js';

export type DirectoryOptions = {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: URLSearchParams;
};
export type DirectoryFetch = (
  url: string,
  options: DirectoryOptions & { signal: AbortSignal; redirect: 'manual' | 'error' },
) => Promise<Response>;

// Pin the private CA only on local directory calls. SMTP, Cube and other fetch users keep their own trust.
export function directoryFetch(provider: ProviderSettings): DirectoryFetch {
  if (provider.external || !provider.caCertificates) return fetch;
  const { Agent, fetch: send } = loadUndici();
  const dispatcher = new Agent({ connect: { ca: provider.caCertificates, rejectUnauthorized: true } });
  return (url, options) => send(url, { ...options, dispatcher }) as unknown as Promise<Response>;
}
