// Read an application/x-ndjson Response.body, calling onEvent per parsed line. No imports.
const MAX_LINE = 1048576;

export async function readStream(body, onEvent) {
  if (!body || typeof onEvent !== 'function') throw new TypeError('Invalid stream or callback');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let ended = false;
  const handle = async line => {
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line || line.length > MAX_LINE || ended) throw new Error('Malformed NDJSON line');
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error('Malformed NDJSON line');
    }
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.t !== 'string' || !event.t) {
      throw new Error('Malformed NDJSON line');
    }
    if (event.t === 'end') ended = true;
    await onEvent(event);
  };
  const feed = async text => {
    buffer += text;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      await handle(line);
    }
    if (buffer.length > MAX_LINE) throw new Error('NDJSON line too long');
  };
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      await feed(decoder.decode(value, { stream: true }));
    }
    await feed(decoder.decode());
    if (buffer) await handle(buffer);
    if (!ended) throw new Error('Stream ended without end event');
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
