import { describe, expect, it } from 'vitest';
import { agentStream } from '../src/agentStream.js';

const encoder = new TextEncoder();
const bytes = (text: string): Uint8Array => encoder.encode(text);

function streamFrom(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function chunkBytes(data: Uint8Array, size: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < data.byteLength; offset += size) {
    chunks.push(data.slice(offset, offset + size));
  }
  return chunks;
}

async function collect(body: ReadableStream<Uint8Array>, signal = new AbortController().signal): Promise<unknown[]> {
  const values: unknown[] = [];
  for await (const value of agentStream(body, signal)) values.push(value);
  return values;
}

function controllable() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    body,
    enqueue: (chunk: Uint8Array) => controller.enqueue(chunk),
    close: () => controller.close(),
    get cancelled() {
      return cancelled;
    },
  };
}

describe('agentStream', () => {
  it('yields parsed values from arbitrary chunks, including multibyte UTF-8', async () => {
    const text = ['{"text":"héllo 🌍"}', '[1,2]', '"x"', '42', 'null'].join('\n');
    expect(await collect(streamFrom(chunkBytes(bytes(text), 1)))).toEqual([
      { text: 'héllo 🌍' },
      [1, 2],
      'x',
      42,
      null,
    ]);
  });

  it('handles multiple lines per chunk, CRLF, blank lines and an unterminated final line', async () => {
    const chunks = [bytes('{"a":1}\r\n\n{"b":2}\r'), bytes('\n{"c":3}')];
    expect(await collect(streamFrom(chunks))).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });

  it('yields nothing for an empty stream', async () => {
    expect(await collect(streamFrom([]))).toEqual([]);
  });

  it('accepts a line just under 1 MiB', async () => {
    const value = 'a'.repeat(1_048_573);
    expect(await collect(streamFrom([bytes(`"${value}"\n`)]))).toEqual([value]);
  });

  it('rejects an oversized line as it accumulates, without a newline', async () => {
    const stream = controllable();
    const generator = agentStream(stream.body, new AbortController().signal);
    stream.enqueue(bytes(`"${'a'.repeat(1_048_577)}"`));
    await expect(generator.next()).rejects.toThrow();
  });

  it('rejects an oversized second line after yielding the first', async () => {
    const chunks = [bytes('{"a":1}\n'), ...chunkBytes(bytes(`"${'a'.repeat(1_048_577)}"\n`), 65_536)];
    const generator = agentStream(streamFrom(chunks), new AbortController().signal);
    await expect(generator.next()).resolves.toEqual({ done: false, value: { a: 1 } });
    await expect(generator.next()).rejects.toThrow();
  });

  it('rejects malformed JSON after yielding earlier values', async () => {
    const generator = agentStream(streamFrom([bytes('{"a":1}\nnot-json\n')]), new AbortController().signal);
    await expect(generator.next()).resolves.toEqual({ done: false, value: { a: 1 } });
    await expect(generator.next()).rejects.toThrow();
  });

  it('rejects a malformed final line without a newline', async () => {
    const generator = agentStream(streamFrom([bytes('{"a":1}\nnot-json')]), new AbortController().signal);
    await expect(generator.next()).resolves.toEqual({ done: false, value: { a: 1 } });
    await expect(generator.next()).rejects.toThrow();
  });

  it('rejects when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(collect(streamFrom([bytes('{"a":1}\n')]), controller.signal)).rejects.toThrow();
  });

  it('does not yield values after abort', async () => {
    const stream = controllable();
    const controller = new AbortController();
    const generator = agentStream(stream.body, controller.signal);
    stream.enqueue(bytes('{"a":1}\n'));
    await expect(generator.next()).resolves.toEqual({ done: false, value: { a: 1 } });
    controller.abort();
    try {
      expect(await generator.next()).toEqual({ done: true, value: undefined });
    } catch (error) {
      expect((error as Error).name).toBe('AbortError');
    }
  });

  it('cancels the stream when aborted while waiting for more data', async () => {
    const stream = controllable();
    const controller = new AbortController();
    const generator = agentStream(stream.body, controller.signal);
    stream.enqueue(bytes('{"a":1}\n'));
    await expect(generator.next()).resolves.toEqual({ done: false, value: { a: 1 } });
    const pending = generator.next();
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(stream.cancelled).toBe(true);
  });
});
