import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { parseContent, canonicalContent } = vi.hoisted(() => ({
  parseContent: vi.fn(),
  canonicalContent: vi.fn(),
}));
vi.mock('../src/contentFile.js', () => ({ parseContent }));
vi.mock('../src/contentString.js', () => ({ canonicalContent }));

import { main, MAX_CONTENT_BYTES } from '../src/contentTool.js';

let dir: string;
const file = (name: string, text: string): string => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};
const run = (args: string[]): { code: number; out: string; err: string } => {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  });
  try {
    return { code: main(args), out: out.join(''), err: err.join('') };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'content-tool-'));
  parseContent.mockImplementation((bytes: Uint8Array) => {
    const text = new TextDecoder().decode(bytes);
    if (text === 'bad') throw new Error('/reports/0: invalid');
    return { text };
  });
  canonicalContent.mockImplementation((parsed: unknown) => `canonical:${JSON.stringify(parsed)}\n`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('check', () => {
  it('accepts a good file and hands parseContent bytes', () => {
    const path = file('good.json', 'good');
    expect(run(['check', path])).toEqual({ code: 0, out: `ok ${path}\n`, err: '' });
    expect(parseContent).toHaveBeenCalledTimes(1);
    expect(parseContent.mock.calls[0]![0]).toBeInstanceOf(Uint8Array);
  });

  it('checks every file and refuses when one is invalid', () => {
    const good = file('good.json', 'good');
    const bad = file('bad.json', 'bad');
    const result = run(['check', good, bad]);
    expect(result.code).toBe(1);
    expect(result.out).toBe(`ok ${good}\n`);
    expect(result.err).toBe(`fail ${bad}: /reports/0: invalid\n`);
    expect(parseContent).toHaveBeenCalledTimes(2);
  });

  it('refuses an oversized file before parsing', () => {
    const path = file('big.json', 'x'.repeat(MAX_CONTENT_BYTES + 1));
    expect(run(['check', path]).code).toBe(1);
    expect(parseContent).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toHaveLength(MAX_CONTENT_BYTES + 1);
  });

  it('reports an unreadable file with exit 2 and writes nothing', () => {
    const missing = join(dir, 'missing.json');
    expect(run(['check', missing])).toEqual({ code: 2, out: '', err: `fail ${missing}: cannot read file\n` });
    expect(parseContent).not.toHaveBeenCalled();
  });
});

describe('format', () => {
  it('writes canonicalContent to stdout and leaves the file untouched', () => {
    const path = file('good.json', 'good');
    expect(run(['format', path])).toEqual({ code: 0, out: 'canonical:{"text":"good"}\n', err: '' });
    expect(canonicalContent).toHaveBeenCalledWith({ text: 'good' });
    expect(readFileSync(path, 'utf8')).toBe('good');
  });

  it('refuses an invalid file with no stdout and no write', () => {
    const path = file('bad.json', 'bad');
    expect(run(['format', path]).code).toBe(1);
    expect(run(['format', path]).out).toBe('');
    expect(canonicalContent).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe('bad');
  });

  it('needs exactly one file', () => {
    expect(run(['format']).code).toBe(2);
    expect(run(['format', 'a.json', 'b.json']).code).toBe(2);
  });
});

describe('usage', () => {
  it('refuses unknown commands and missing arguments', () => {
    expect(run([]).code).toBe(2);
    expect(run(['check']).code).toBe(2);
    expect(run(['diff', 'a.json', 'b.json']).code).toBe(2);
    expect(run(['diff', 'a.json', 'b.json']).err).toContain('Usage:');
  });

  it('says where apply happens', () => {
    const result = run(['apply', 'a.json']);
    expect(result.code).toBe(2);
    expect(result.err).toContain('Import in the app');
  });
});

it('does no networking and writes no files', () => {
  const source = readFileSync(new URL('../src/contentTool.ts', import.meta.url), 'utf8');
  for (const forbidden of [
    'fetch(',
    'node:net',
    'node:http',
    'process.env',
    'writeFile',
    'createWriteStream',
    'require(',
  ]) {
    expect(source).not.toContain(forbidden);
  }
});
