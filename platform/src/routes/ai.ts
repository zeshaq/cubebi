import { configureSpend } from '../spend.js';
import { registerAiUsage } from './aiUsage.js';
import { beginCall, parseUsage } from '../modelUsage.js';
import express, { type Express, type Request, type Response } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { boundedJson } from '../boundedJson.js';
import type { AiProvider, Config } from '../config.js';
import { cubeTokenFor } from '../cubeProxy.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { sessionOf } from '../session.js';
import { identityFor } from '../viewAs.js';

// The browser confirms the disclosed provider. Only deployment configuration
// chooses the destination. Older clients always disclosed Anthropic.
export function requireAiProvider(req: Request, provider: AiProvider) {
  if ((req.get('x-cubebi-ai-provider') ?? 'anthropic') !== provider)
    throw new HttpError(409, 'The AI provider changed. Reload the page and review what will be sent.');
}

function administrator(res: Response) {
  const session = sessionOf(res);
  if (!session || identityFor(session).role !== 'admin') throw new HttpError(403, 'Administrator required');
  if (session.viewAs != null) throw new HttpError(409, 'End view as before checking AI');
  return session;
}

async function checkAi(
  secret: string,
  provider: AiProvider,
  cubeToken: string,
  finish: Awaited<ReturnType<typeof beginCall>>,
): Promise<string> {
  let usage: ReturnType<typeof parseUsage> = null;
  let answer: string | undefined;
  try {
    const response = await fetch('http://agent:8080/check', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
      headers: {
        Authorization: 'Bearer ' + secret,
        'Content-Type': 'application/json',
        'x-cubebi-ai-provider': provider,
      },
      body: JSON.stringify({ cubeToken }),
    });
    if (!response.ok && response.status !== 502) await response.body?.cancel();
    else {
      const result = await boundedJson(response, 64 * 1024);
      if (result && typeof result === 'object' && 'usage' in result) usage = parseUsage(result.usage, provider);
      if (
        response.ok &&
        usage?.reason === 'end_turn' &&
        result &&
        typeof result === 'object' &&
        'answer' in result &&
        typeof result.answer === 'string' &&
        result.answer.trim() &&
        Buffer.byteLength(result.answer) <= 16 * 1024
      ) {
        answer = result.answer;
      }
    }
  } catch {
    // Neither request credentials nor upstream error details belong in the response or logs.
  }
  try {
    await finish(usage, answer !== undefined);
  } catch {
    // The pending row remains for reconciliation. A retry could incur another charge.
    throw new HttpError(503, 'Could not record AI usage. Check the call before retrying.');
  }
  if (answer !== undefined) return answer;
  throw new HttpError(502, 'AI check unavailable');
}

export function registerAi(app: Express, pool: pg.Pool, config: Config): void {
  const { aiAgentSecret, cubeApiSecret, aiProvider = 'anthropic' } = config;
  configureSpend(pool, config.spendLimits);
  registerAiUsage(app, pool, config);
  app.get(PATHS.adminAi, (_req, res) => {
    administrator(res);
    res.json({ enabled: Boolean(aiAgentSecret), aiProvider: aiAgentSecret ? aiProvider : undefined });
  });
  app.post(
    PATHS.adminAiCheck,
    express.json({ limit: '1kb' }),
    wrap(async (req, res) => {
      const session = administrator(res);
      if (!aiAgentSecret) throw new HttpError(503, 'AI is disabled');
      requireAiProvider(req, aiProvider);
      const body: unknown = req.body;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length ||
        Object.keys(req.query).length
      )
        throw new HttpError(400, 'AI check requires an empty JSON object');
      // Commit the attempt before contacting the agent, including when the provider later fails.
      await writeRecord(pool, { actor: actorOf(res), action: 'ai.check', detail: {} });
      const token = cubeTokenFor(session, 'admin', cubeApiSecret, Math.floor(Date.now() / 1000));
      const finish = await beginCall(pool, session.userSub, null, 'check', 0, aiProvider);
      res.json({ answer: await checkAi(aiAgentSecret, aiProvider, token, finish) });
    }),
  );
}
