// The eval runner's way through the real chat routes (plan 3.2 package 8b): a fresh thread per question,
// one run, and the streamed answer read line by line. The caller supplies `request` (session and CSRF
// handled outside, returning a Response). Existing callers can still pass `load`, but a fresh query
// cannot tell us which rows were shown. The grader receives { shown: { rows } | null, text, error? }.

import { historyCards } from '../../../web/client/src/components/chatHistory.js';

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const messageOf = (error) => (error && typeof error.message === 'string' ? error.message : String(error));
const statusOf = (response) => (response && response.status !== undefined ? response.status : 'unknown');

async function readJson(response) {
  if (typeof response?.json === 'function') return response.json();
  if (typeof response?.text === 'function') return JSON.parse(await response.text());
  throw new Error('no body to read');
}

async function readLines(response, onLine) {
  const body = response?.body;
  if (typeof body === 'string') {
    for (const line of body.split('\n')) await onLine(line);
    return;
  }
  if (body && typeof body.getReader === 'function') {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const reader = body.getReader();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          await onLine(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
      }
      buffer += decoder.decode();
      if (buffer) await onLine(buffer);
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    return;
  }
  if (body && typeof body[Symbol.asyncIterator] === 'function') {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffer = '';
    for await (const chunk of body) {
      buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        await onLine(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer) await onLine(buffer);
    return;
  }
  if (typeof response?.text === 'function') {
    for (const line of (await response.text()).split('\n')) await onLine(line);
    return;
  }
  throw new Error('chat run returned no stream');
}

async function consume(response, onEvent) {
  let ended = false;
  await readLines(response, async (raw) => {
    let line = raw.trimEnd();
    if (line.startsWith('data:')) line = line.slice(5).trim();
    if (!line) return;
    if (ended) throw new Error('unexpected event after chat end');
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error('malformed chat stream line');
    }
    if (!isRecord(event) || typeof event.t !== 'string' || !event.t) throw new Error('malformed chat stream line');
    if (event.t === 'end') ended = true;
    await onEvent(event);
  });
  if (!ended) throw new Error('chat stream ended without end event');
}

function shownIn(history) {
  // A chart changes an existing card's presentation. Count every displayed row once, including
  // duplicates across cards, and distinguish a visible empty table from no result at all.
  const results = historyCards(history).filter((card) => card.kind === 'result');
  return results.length ? { rows: results.flatMap((card) => card.rows) } : null;
}

export function createAsk({ request, provider } = {}) {
  if (typeof request !== 'function') throw new TypeError('createAsk needs a request function');
  if (provider !== undefined && !['deepseek', 'anthropic', 'openai'].includes(provider))
    throw new TypeError('createAsk provider must be deepseek or anthropic or openai');
  const runHeaders = provider === undefined ? {} : { 'X-CubeBI-AI-Provider': provider };

  return async function ask(question) {
    if (!isRecord(question) || typeof question.question !== 'string' || !question.question || typeof question.persona !== 'string' || !question.persona)
      throw new TypeError('ask needs a question with question and persona');
    const { persona } = question;
    const text = question.question;
    const post = (path, body, headers) =>
      request(persona, path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

    let created;
    try {
      created = await post('/api/threads', { title: Array.from(text).slice(0, 80).join('') });
    } catch (error) {
      return { shown: null, text: '', error: `thread creation failed: ${messageOf(error)}` };
    }
    if (!created?.ok) return { shown: null, text: '', error: `thread creation failed: ${statusOf(created)}` };
    let threadId;
    try {
      const data = await readJson(created);
      threadId = typeof data?.id === 'string' && data.id ? data.id : null;
    } catch (error) {
      return { shown: null, text: '', error: `thread creation failed: ${messageOf(error)}` };
    }
    if (!threadId) return { shown: null, text: '', error: 'thread creation failed: no thread id' };

    let run;
    try {
      run = await post(`/api/threads/${encodeURIComponent(threadId)}/run`, { text }, runHeaders);
    } catch (error) {
      return { shown: null, text: '', error: `chat run failed: ${messageOf(error)}` };
    }
    if (!run?.ok) return { shown: null, text: '', error: `chat run failed: ${statusOf(run)}` };

    const parts = [];
    let buffer = '';
    const tools = new Map();
    const history = [];
    let title = null;
    let end = null;
    const flush = () => {
      if (buffer) parts.push(buffer);
      buffer = '';
    };
    const assemble = () => {
      flush();
      const joined = parts.join('\n');
      const text = title && !joined.includes(title) ? (joined ? `${joined}\n${title}` : title) : joined;
      return { shown: shownIn(history), text };
    };
    const handle = (event) => {
      if (event.t === 'delta') {
        if (typeof event.text === 'string') buffer += event.text;
      } else if (event.t === 'discard') {
        buffer = '';
      } else if (event.t === 'message') {
        const content = typeof event.content === 'string' ? event.content : event.text;
        // The platform emits a full message after the tool announcements.
        // Replace its streamed preview once, then preserve it across turns.
        if (typeof content !== 'string') throw new Error('invalid chat message');
        buffer = content;
        flush();
      } else if (event.t === 'tool') {
        if (typeof event.id === 'string') tools.set(event.id, event);
      } else if (event.t === 'result') {
        const tool = tools.get(event.id);
        tools.delete(event.id);
        const name = tool?.name ?? event.name;
        const input = tool?.input ?? event.input;
        let result = event.result;
        if (typeof result === 'string') {
          try {
            result = JSON.parse(result);
          } catch {
            result = null;
          }
        }
        // Some streams carry the tool name and input only on the result. Replay each completed
        // pair in display order, including failed calls so historyCards sees query boundaries.
        const callId = String(history.length);
        history.push(
          { kind: 'tool_call', payload: { callId, name, input } },
          { kind: 'tool_result', payload: { callId, result, isError: event.isError } },
        );
        if (name === 'to_chart' && !event.isError && typeof result?.error !== 'string') {
          if (!isRecord(result) || !isRecord(result.query) || typeof result.chartType !== 'string' || result.error) {
            throw new Error('malformed chart result');
          }
          title = null;
          if (typeof result.title === 'string' && result.title) title = result.title;
          else if (typeof input?.title === 'string' && input.title) title = input.title;
        }
      } else if (event.t === 'end') {
        end = event;
        flush();
      }
    };

    try {
      await consume(run, handle);
    } catch (error) {
      return { ...assemble(), error: `chat stream failed: ${messageOf(error)}` };
    }
    if (end && end.outcome !== 'done') {
      return { ...assemble(), error: `chat ended: ${end.outcome ?? 'unknown'}${end.code ? `: ${end.code}` : ''}` };
    }
    return assemble();
  };
}
