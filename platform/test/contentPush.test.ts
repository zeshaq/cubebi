import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { push } from '../src/contentPush.js';

const { question, once } = vi.hoisted(() => ({ question: vi.fn(), once: vi.fn() }));
vi.mock('node:readline/promises', () => ({ createInterface: () => ({ question, once, close: () => {} }) }));
const send = vi.fn<typeof fetch>();
const data = Buffer.from('{"example":"private"}');
const code = 'b'.repeat(32);
let output: string;
beforeEach(() => {
  output = '';
  const write = (value: unknown) => {
    output += String(value);
    return true;
  };
  vi.spyOn(process.stderr, 'write').mockImplementation(write);
  vi.spyOn(process.stdout, 'write').mockImplementation(write);
  vi.stubGlobal('fetch', send);
  question.mockResolvedValue(code);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each([
  'http://example.org',
  'http://127.0.0.1.example.org',
  'https://secret@example.org',
  'https://example.org/secret',
  'https://example.org?secret',
  'https://example.org#secret',
  'file:///secret',
])('refuses %s before prompting', async (bad) => {
  expect(await push(data, bad)).toBe(2);
  expect(question).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(output).not.toContain('secret');
});
it('binds the challenge to raw bytes and sends no browser credentials', async () => {
  const origin = 'http://127.0.0.1:18450';
  send.mockResolvedValueOnce(Response.json({ id: 42 }, { status: 201 }));
  expect(await push(data, origin)).toBe(0);
  const [url, request] = send.mock.calls[0]!;
  expect(url).toBe(origin + '/api/content/apply?mode=copy');
  expect(request).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit', body: new Uint8Array(data) });
  const header = new Headers(request?.headers).get('authorization')!;
  const [prefix, verifier, digest] = header.split('.');
  const hash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
  expect(prefix).toBe('Content ' + code);
  expect(digest).toBe(hash(data));
  expect(output).toContain(origin + '/#/apply/' + hash(verifier + ':' + digest));
  expect(output).not.toContain(verifier!);
  expect(output).not.toContain(code);
  expect(output).not.toContain('private"}');
});
it('never prints an error response or follows up with a second copy', async () => {
  send.mockResolvedValueOnce(new Response('secret', { status: 403 }));
  expect(await push(data, 'https://example.org')).toBe(1);
  expect(output).not.toContain('secret');
  expect(send).toHaveBeenCalledTimes(1);
});

it('refuses closed input without sending a request', async () => {
  once.mockImplementationOnce((_name: string, close: () => void) => close());
  question.mockReturnValueOnce(new Promise<string>(() => {}));
  expect(await push(data, 'https://example.org')).toBe(2);
  expect(send).not.toHaveBeenCalled();
});
