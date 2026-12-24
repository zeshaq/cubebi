import type { Response } from 'express';
import { boundedJson } from './boundedJson.js';
import { chatIdentity } from './chatRun.js';
import type { Config } from './config.js';
import { cubeTokenFor } from './cubeProxy.js';
import { HttpError } from './errors.js';
import { sessionOf } from './session.js';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export async function chatMenu(res: Response, config: Config, skillsOnly = false) {
  const identity = chatIdentity(res);
  const cubeToken = cubeTokenFor(sessionOf(res)!, identity.role, config.cubeApiSecret, Math.floor(Date.now() / 1000));
  try {
    const response = await fetch('http://agent:8080/menu', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + config.aiAgentSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...identity, cubeToken, skillsOnly }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error();
    }
    const data = await boundedJson(response, 4 * 1024 * 1024);
    if (!object(data) || !Array.isArray(data.skills) || !Array.isArray(data.suggestions)) throw new Error();
    const skills = data.skills.map((item: unknown) => {
      if (
        !object(item) ||
        typeof item.name !== 'string' ||
        !/^[a-z0-9-]+$/.test(item.name) ||
        typeof item.title !== 'string' ||
        typeof item.description !== 'string'
      )
        throw new Error();
      return { name: item.name, title: item.title, description: item.description };
    });
    const suggestions = data.suggestions.map((item: unknown) => {
      if (
        !object(item) ||
        typeof item.view !== 'string' ||
        !Array.isArray(item.questions) ||
        !item.questions.every((q: unknown) => typeof q === 'string')
      )
        throw new Error();
      return { view: item.view, questions: item.questions };
    });
    return { skills, suggestions };
  } catch {
    throw new HttpError(502, 'Chat menu unavailable');
  }
}
