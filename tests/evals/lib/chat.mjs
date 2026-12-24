// The eval runner's way through the real chat routes (plan 3.2 package 8b): a fresh thread per question,
// one run, the streamed answer read line by line, and the shown query re-run as the persona. The caller
// supplies `request` (session and CSRF handled outside, returning a Response) and `load` (a Cube query as
// the persona, returning { rows } or { error }); nothing here opens a connection. What comes back is the
// shape tests/evals/lib/grade.mjs grades: { shown: { rows } | { error } | null, text, error? }.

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

export function createAsk({ request, load } = {}) {
  if (typeof request !== 'function') throw new TypeError('createAsk needs a request function');
  if (typeof load !== 'function') throw new TypeError('createAsk needs a load function');

  return async function ask(question) {
    if (!isRecord(question) || typeof question.question !== 'string' || !question.question || typeof question.persona !== 'string' || !question.persona)
      throw new TypeError('ask needs a question with question and persona');
    const { persona } = question;
    const text = question.question;
    const post = (path, body) =>
      request(persona, path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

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
      run = await post(`/api/threads/${encodeURIComponent(threadId)}/run`, { text });
    } catch (error) {
      return { shown: null, text: '', error: `chat run failed: ${messageOf(error)}` };
    }
    if (!run?.ok) return { shown: null, text: '', error: `chat run failed: ${statusOf(run)}` };

    const parts = [];
    let buffer = '';
    let shownQuery = null;
    let title = null;
    let end = null;
    const flush = () => {
      if (buffer) parts.push(buffer);
      buffer = '';
    };
    const assemble = () => {
      flush();
      const joined = parts.join('\n');
      return title && !joined.includes(title) ? (joined ? `${joined}\n${title}` : title) : joined;
    };
    const rerun = async () => {
      if (shownQuery === null) return null;
      try {
        const result = await load(persona, shownQuery);
        if (isRecord(result) && typeof result.error === 'string') return { error: result.error };
        if (isRecord(result) && Array.isArray(result.rows)) return { rows: result.rows };
        return { error: 'shown query returned no rows' };
      } catch (error) {
        return { error: messageOf(error) };
      }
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
      } else if (event.t === 'result') {
        let result = event.result;
        if (typeof result === 'string') {
          try {
            result = JSON.parse(result);
          } catch {
            result = null;
          }
        }
        const isChart =
          event.name === 'to_chart';
        if (isChart && !event.isError) {
          if (!isRecord(result) || !isRecord(result.query) || typeof result.chartType !== 'string' || result.error) {
            throw new Error('malformed chart result');
          }
          shownQuery = result.query;
          title = null;
          if (typeof result.title === 'string' && result.title) title = result.title;
          else if (typeof event.input?.title === 'string' && event.input.title) title = event.input.title;
        }
      } else if (event.t === 'end') {
        end = event;
        flush();
      }
    };

    try {
      await consume(run, handle);
    } catch (error) {
      return { shown: await rerun(), text: assemble(), error: `chat stream failed: ${messageOf(error)}` };
    }
    const shown = await rerun();
    if (end && end.outcome !== 'done') {
      return { shown, text: assemble(), error: `chat ended: ${end.outcome ?? 'unknown'}${end.code ? `: ${end.code}` : ''}` };
    }
    return { shown, text: assemble() };
  };
}
