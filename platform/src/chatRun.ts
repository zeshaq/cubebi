import type { Response } from 'express';
import type pg from 'pg';
import { agentStream } from './agentStream.js';
import type { ChatQueue } from './chatQueue.js';
import { appendMessage } from './chatStore.js';
import type { Config } from './config.js';
import { cubeTokenFor } from './cubeProxy.js';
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
) {
  if (Buffer.byteLength(body) > 1048576) throw new Error('Context too large');
  signal.throwIfAborted();
  const finish = await beginCall(pool, owner, id, 'chat', Buffer.byteLength(body));
  let usage: ReturnType<typeof parseUsage> = null,
    success = false;
  try {
    signal.throwIfAborted();
    const response = await fetch('http://agent:8080/turn', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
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
      if (event.t === 'usage') usage = parseUsage(event.usage);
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
  const send: Send = (data) => {
    if (res.destroyed || res.writableEnded) return;
    if (res.writableLength > 1048576) {
      disconnect.abort();
      res.destroy();
      return;
    }
    res.write(JSON.stringify({ n: ++n, call, ...data }) + '\n');
  };
  const beat = setInterval(() => send({ t: 'beat' }), 15000);
  const save = async (message: Parameters<typeof appendMessage>[3]) => {
    signal.throwIfAborted();
    if (!(await appendMessage(pool, owner, id, message))) throw new Error('Thread removed');
  };
  try {
    await queue.run(id, signal, async () => {
      if (!(await pool.query('UPDATE chat_threads SET access_context=$3::jsonb WHERE ' + match, args)).rowCount)
        throw new Error('Thread unavailable');
      const history = await pool.query<{ kind: string; text: string }>(
        "SELECT kind,payload->>'text' AS text FROM chat_messages WHERE thread_id=$1 AND kind IN ('user','assistant') ORDER BY id DESC LIMIT 12",
        [id],
      );
      const messages: { role: string; content: unknown }[] = [];
      let bytes = 0;
      for (const row of history.rows) {
        bytes += Buffer.byteLength(row.text);
        if (bytes > 131072) break;
        messages.unshift({ role: row.kind, content: row.text });
      }
      while (messages[0]?.role === 'assistant') messages.shift();
      await save({ kind: 'user', payload: { text } });
      messages.push({ role: 'user', content: text });
      for (call = 1; call <= 4; call++) {
        if (call > 1 && !(await pool.query('SELECT id FROM chat_threads WHERE ' + match, args)).rowCount)
          throw new Error('Thread removed');
        const cubeToken = cubeTokenFor(session, identity.role, config.cubeApiSecret, Math.floor(Date.now() / 1000));
        const body = JSON.stringify({ ...identity, cubeToken, messages });
        const { content, results } = await invoke(pool, owner, id, config.aiAgentSecret!, body, signal, send);
        const answer = content.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('');
        const tools = content.filter((b) => b.type === 'tool_use');
        if (tools.length !== results.length) throw new Error('Missing tool results');
        if (answer.trim()) await save({ kind: 'assistant', payload: { text: answer } });
        if (!tools.length) {
          if (!answer.trim()) throw new Error('No answer');
          send({ t: 'end', outcome: 'done', code: null });
          return;
        }
        for (const { id: callId, name, input } of tools) {
          const item = results.find((r) => r.tool_use_id === callId);
          if (
            typeof callId !== 'string' ||
            typeof name !== 'string' ||
            !object(input) ||
            typeof item?.content !== 'string'
          )
            throw new Error('Invalid tool exchange');
          const result: unknown = JSON.parse(item.content);
          await save({ kind: 'tool_call', payload: { callId, name, input } });
          await save({ kind: 'tool_result', payload: { callId, result, isError: item.is_error === true } });
          send({ t: 'result', id: callId, name, result });
        }
        messages.push({ role: 'assistant', content }, { role: 'user', content: results });
      }
      call = 4;
      send({ t: 'end', outcome: 'limit', code: 'max_calls' });
    });
  } catch (error) {
    const limited = error instanceof HttpError && error.status === 429;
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
