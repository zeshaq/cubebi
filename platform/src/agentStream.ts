export async function* agentStream(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '',
    bytes = 0;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const item = await reader.read();
      signal.throwIfAborted();
      if (item.done) break;
      bytes += item.value.byteLength;
      if (bytes > 2097152) throw new Error('Agent response too large');
      const lines = decoder.decode(item.value, { stream: true }).split('\n');
      lines[0] = pending + lines[0];
      pending = lines.pop()!;
      if (Buffer.byteLength(pending) > 1048576) throw new Error('Agent event too large');
      for (const line of lines) {
        signal.throwIfAborted();
        if (Buffer.byteLength(line) > 1048576) throw new Error('Agent event too large');
        if (line.trim()) yield JSON.parse(line);
      }
    }
    pending += decoder.decode();
    if (Buffer.byteLength(pending) > 1048576) throw new Error('Agent event too large');
    if (pending.trim()) yield JSON.parse(pending);
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
