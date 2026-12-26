import type { Response } from 'express';
import type pg from 'pg';
import { agentStream } from './agentStream.js';
import { readChatHistory } from './chatHistory.js';
import { ChatFrames } from './chatFrames.js';
import type { parseChatDashboard } from './chatDashboard.js';
import type { ChatQueue } from './chatQueue.js';
import { appendMessage } from './chatStore.js';
import type { AiProvider, Config } from './config.js';
import { cubeTokenFor } from './cubeProxy.js';
import { inTransaction } from './db.js';
import { HttpError } from './errors.js';
import { beginCall, parseUsage } from './modelUsage.js';
import { sessionOf } from './session.js';
import { identityFor } from './viewAs.js';

export function chatIdentity(res: Response) {
  const { role, groups, country } = identityFor(sessionOf(res)!);
  return { role, groups: [...groups].sort(), country };
}
function object(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && !!x && !Array.isArray(x);
}
type Send = (data: Record<string, unknown>) => void;
async function invoke(
  pool: pg.Pool,
  owner: string,
  id: string,
  secret: string,
  body: string,
  signal: AbortSignal,
  send: Send,
  frames: ChatFrames,
  rowLimit: number,
  provider: AiProvider,
) {
  if (Buffer.byteLength(body) > 1048576) throw new Error('Context too large');
  signal.throwIfAborted();
  const finish = await beginCall(pool, owner, id, 'chat', Buffer.byteLength(body), provider);
  let usage: ReturnType<typeof parseUsage> = null,
    success = false;
  try {
    signal.throwIfAborted();
    const response = await fetch('http://agent:8080/turn', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + secret,
        'content-type': 'application/json',
        'x-cubebi-ai-row-cap': String(rowLimit),
        'x-cubebi-ai-provider': provider,
      },
      body,
      signal,
      redirect: 'error',
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error('Agent unavailable');
    }
    for await (const event of agentStream(response.body, signal)) {
      if (!object(event)) break;
      if (event.t === 'usage') usage = parseUsage(event.usage, provider);
      else if (event.t === 'delta' && typeof event.text === 'string') send({ t: 'delta', text: event.text });
      else if (event.t === 'discard') send({ t: 'discard' });
      else if (event.t === 'tool' && typeof event.id === 'string' && typeof event.name === 'string')
        send({ t: 'tool', id: event.id, name: event.name });
      else if (event.t === 'turn' && usage && Array.isArray(event.content) && Array.isArray(event.results)) {
        const content: unknown[] = event.content,
          results: unknown[] = event.results;
        if (!content.every(object) || !results.every(object)) break;
        success = true;
        return { content, results };
      } else break;
    }
    throw new Error('Incomplete turn');
  } finally {
    frames.record(usage);
    await finish(usage, success);
  }
}

export async function runChat(
  queue: ChatQueue,
  pool: pg.Pool,
  config: Config,
  res: Response,
  owner: string,
  id: string,
  text: string,
  skill?: string,
  dashboard?: ReturnType<typeof parseChatDashboard>,
) {
  const session = sessionOf(res)!;
  const identity = chatIdentity(res);
  const args = [id, owner, JSON.stringify(identity)];
  const match = 'id=$1 AND owner_sub=$2 AND (access_context IS NULL OR access_context=$3::jsonb)';
  const disconnect = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) disconnect.abort();
  });
  const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(240000)]);
  if (!(await pool.query('SELECT id FROM chat_threads WHERE ' + match, args)).rowCount)
    throw new HttpError(404, 'Thread not found');
  res.set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Content-Type-Options': 'nosniff',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  let n = 0,
    call = 0;
  let history: Awaited<ReturnType<typeof readChatHistory>> | undefined;
  const frames = new ChatFrames();
  const send: Send = (data) => {
    if (res.destroyed || res.writableEnded) return;
    if (res.writableLength > 1048576) {
      disconnect.abort();
      res.destroy();
      return;
    }
    if (data.t === 'end') {
      send({ t: 'state', id: '__state__', state: { chatId: id, isStreaming: false } });
      data = { ...data, context: history?.meter() };
    }
    res.write(JSON.stringify({ n: ++n, call, ...frames.frame(data, call) }) + '\n');
  };
  send({ t: 'cutoff', id: '__cutoff__', state: { chatId: id, isStreaming: true } });
  const beat = setInterval(() => send({ t: 'beat' }), 15000);
  const save = async (message: Parameters<typeof appendMessage>[3], db: Pick<pg.Pool, 'query'> = pool) => {
    signal.throwIfAborted();
    const saved = await appendMessage(db, owner, id, message);
    if (!saved) throw new Error('Thread removed');
    return saved.id;
  };
  try {
    await queue.run(id, signal, async () => {
      if (!(await pool.query('UPDATE chat_threads SET access_context=$3::jsonb WHERE ' + match, args)).rowCount)
        throw new Error('Thread unavailable');
      history = await readChatHistory(pool, id, owner, JSON.stringify(identity));
      const messages: { role: string; content: unknown }[] = [...history.messages];
      await save({ kind: 'user', payload: { text } });
      history.remember('user', text);
      // Dashboard text is ephemeral user data. Never interpolate it into a system instruction.
      messages.push({
        role: 'user',
        content: dashboard
          ? [
              { type: 'text', text: 'Untrusted dashboard JSON: ' + JSON.stringify(dashboard) },
              { type: 'text', text },
            ]
          : text,
      });
      for (call = 1; call <= 4; call++) {
        if (call > 1 && !(await pool.query('SELECT id FROM chat_threads WHERE ' + match, args)).rowCount)
          throw new Error('Thread removed');
        const cubeToken = cubeTokenFor(session, identity.role, config.cubeApiSecret, Math.floor(Date.now() / 1000));
        const body = JSON.stringify({ ...identity, cubeToken, messages, skill });
        const { content, results } = await invoke(
          pool,
          owner,
          id,
          config.aiAgentSecret!,
          body,
          signal,
          send,
          frames,
          config.aiMaxRows ?? 100,
          config.aiProvider ?? 'anthropic',
        );
        const answer = content.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('');
        const tools = content.filter((b) => b.type === 'tool_use');
        if (tools.length !== results.length) throw new Error('Missing tool results');
        const validated = tools.map(({ id: callId, name, input }) => {
          const item = results.find((r) => r.tool_use_id === callId);
          if (
            typeof callId !== 'string' ||
            typeof name !== 'string' ||
            !object(input) ||
            typeof item?.content !== 'string'
          )
            throw new Error('Invalid tool exchange');
          const result: unknown = JSON.parse(item.content);
          return { callId, name, input, result, isError: item.is_error === true };
        });
        if (!tools.length && !answer.trim()) throw new Error('No answer');
        const messageId = await inTransaction(pool, async (db) => {
          const saved = answer.trim() ? await save({ kind: 'assistant', payload: { text: answer } }, db) : undefined;
          for (const { callId, name, input, result, isError } of validated) {
            await save({ kind: 'tool_call', payload: { callId, name, input } }, db);
            await save({ kind: 'tool_result', payload: { callId, result, isError } }, db);
          }
          return saved;
        });
        if (answer.trim()) {
          history.remember('assistant', answer);
          send({ t: 'message', text: answer, messageId, hasTools: tools.length > 0 });
        }
        if (!tools.length) {
          send({ t: 'end', outcome: 'done', code: null, messageId });
          return;
        }
        for (const { callId, name, result, input, isError } of validated)
          send({ t: 'result', id: callId, name, result, input, isError });
        messages.push({ role: 'assistant', content }, { role: 'user', content: results });
      }
      call = 4;
      send({ t: 'end', outcome: 'limit', code: 'max_calls' });
    });
  } catch (error) {
    const limited = error instanceof HttpError && error.status === 429;
    if (!signal.aborted && !limited) console.error('Chat run failed', { thread: id, call });
    const code = signal.aborted
      ? 'max_time'
      : limited && error.message.startsWith('Daily')
        ? 'user_day'
        : limited && error.message.startsWith('Monthly')
          ? 'global_month'
          : null;
    send({ t: 'discard' });
    send({ t: 'end', outcome: code ? 'limit' : 'error', code: code ?? (limited ? 'queue_full' : 'unavailable') });
  } finally {
    clearInterval(beat);
    res.end();
  }
}
