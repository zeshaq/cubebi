import Anthropic from '@anthropic-ai/sdk';

export type Provider = 'anthropic' | 'deepseek';
export type ModelClient = Readonly<{ provider: Provider; messages: Anthropic['beta']['messages'] }>;

// Select the key and destination together at startup. The relay independently
// limits CONNECT to the host selected in its own keyless environment.
export function clientFor(env: NodeJS.ProcessEnv, send: typeof fetch = fetch): ModelClient {
  const provider = env.CUBEBI_AI_PROVIDER ?? 'anthropic';
  if (provider !== 'anthropic' && provider !== 'deepseek') throw new Error('Invalid CUBEBI_AI_PROVIDER');
  const apiKey = provider === 'deepseek' ? env.DEEPSEEK_API_KEY : env.ANTHROPIC_API_KEY;
  if (!apiKey || !/^[!-~]+$/.test(apiKey)) throw new Error('Missing or invalid AI provider key');
  const baseURL = provider === 'deepseek' ? 'https://api.deepseek.com/anthropic' : 'https://api.anthropic.com';

  // The SDK reads this global even with an explicit key and base URL.
  if (process.env.ANTHROPIC_CUSTOM_HEADERS?.trim()) throw new Error('Custom provider headers are not allowed');
  const sdk = new Anthropic({
    apiKey,
    baseURL,
    webhookKey: null,
    openTelemetry: { traces: false, propagation: false },
    maxRetries: 0,
    timeout: 40_000,
    fetch: (url, init) => {
      if (String(url) !== baseURL + '/v1/messages' || init?.method !== 'POST') {
        throw new Error('Invalid model destination');
      }
      return send(url, { ...init, redirect: 'error' });
    },
    logLevel: 'off',
  });
  return Object.freeze({ provider, messages: sdk.beta.messages });
}
