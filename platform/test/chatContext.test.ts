import { describe, expect, it } from 'vitest';
import { compactHistory } from '../src/chatContext.js';

const MAX = 48 * 1024;
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');
const budget = (r: ReturnType<typeof compactHistory>): void => {
  expect(r.maxBytes).toBe(MAX);
  expect(r.usedBytes).toBe(bytes(r.messages));
  expect(r.usedBytes).toBeLessThanOrEqual(MAX);
};

describe('compactHistory', () => {
  it('returns short history chronologically', () => {
    const r = compactHistory(
      [
        { kind: 'assistant', text: 'answer two' },
        { kind: 'user', text: 'question two' },
        { kind: 'assistant', text: 'answer one' },
        { kind: 'user', text: 'question one' },
      ],
      4,
    );
    expect(r.messages).toEqual([
      { role: 'user', content: 'question one' },
      { role: 'assistant', content: 'answer one' },
      { role: 'user', content: 'question two' },
      { role: 'assistant', content: 'answer two' },
    ]);
    expect(r.omitted).toBe(0);
    budget(r);
  });

  it('returns empty history as empty', () => {
    const r = compactHistory([], 0);
    expect(r.messages).toEqual([]);
    expect(r.omitted).toBe(0);
    budget(r);
  });

  it('drops a leading assistant message', () => {
    const r = compactHistory(
      [
        { kind: 'user', text: 'second' },
        { kind: 'assistant', text: 'reply' },
      ],
      2,
    );
    expect(r.messages).toEqual([{ role: 'user', content: 'second' }]);
    expect(r.omitted).toBe(1);
    budget(r);
  });

  it('counts escaped and multibyte UTF-8 text by serialized JSON bytes', () => {
    const r = compactHistory(
      [
        { kind: 'assistant', text: 'answer "héllo" \\ 😀\nnext' },
        { kind: 'user', text: 'question café 😀 "x"' },
      ],
      2,
    );
    expect(r.messages).toEqual([
      { role: 'user', content: 'question café 😀 "x"' },
      { role: 'assistant', content: 'answer "héllo" \\ 😀\nnext' },
    ]);
    expect(r.omitted).toBe(0);
    expect(r.usedBytes).toBeGreaterThan(JSON.stringify(r.messages).length);
    budget(r);
  });

  it('keeps newest whole turns and excerpts older user text within budget', () => {
    const older: Parameters<typeof compactHistory>[0] = Array.from({ length: 10 }, (_, i) => ({
      kind: i % 2 ? 'assistant' : 'user',
      text: `${i % 2 ? 'older-answer-' : 'older-user-'}${i}-` + 'x'.repeat(6000),
    }));
    const rows: { kind: 'user' | 'assistant'; text: string }[] = [
      { kind: 'assistant', text: 'newest answer' },
      { kind: 'user', text: 'newest question' },
      ...older,
    ];
    const r = compactHistory(rows, rows.length);
    expect(r.messages.at(-2)).toEqual({ role: 'user', content: 'newest question' });
    expect(r.messages.at(-1)).toEqual({ role: 'assistant', content: 'newest answer' });
    const excerpt = r.messages[0]!;
    expect(excerpt.role).toBe('user');
    expect(excerpt.content).toMatch(/excerpt|earlier|prior|previous|compact/i);
    expect(excerpt.content).toContain('older-user-');
    expect(excerpt.content.length).toBeLessThan(6000);
    expect(r.omitted).toBeGreaterThan(0);
    expect(r.messages.length).toBeLessThan(rows.length);
    budget(r);
  });

  it('omits older assistant-only history that does not fit', () => {
    const r = compactHistory(
      [
        { kind: 'assistant', text: 'newest answer' },
        { kind: 'user', text: 'newest question' },
        { kind: 'assistant', text: 'x'.repeat(30000) },
        { kind: 'assistant', text: 'y'.repeat(30000) },
      ],
      4,
    );
    expect(r.messages).toEqual([
      { role: 'user', content: 'newest question' },
      { role: 'assistant', content: 'newest answer' },
    ]);
    expect(r.omitted).toBe(2);
    budget(r);
  });
});

it('counts older messages outside the database window and never sends an orphaned answer', () => {
  const result = compactHistory(
    [
      { kind: 'assistant', text: 'secret'.repeat(9000) },
      { kind: 'user', text: 'what is my total?' },
    ],
    500,
  );
  budget(result);
  expect(result.omitted).toBe(500);
  expect(result.messages[0]?.content).toContain('what is my total?');
  expect(JSON.stringify(result.messages)).not.toContain('secret');
});
