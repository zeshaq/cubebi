import { expect, it } from 'vitest';
import { parseUsage } from '../src/modelUsage.js';

const row = {
  model: 'claude-opus-5-5',
  inputTokens: 10,
  outputTokens: 10,
  cacheReadTokens: 10,
  cacheWriteTokens: 10,
  hourWriteTokens: 1,
};
const usage = { durationMs: 20, stopReason: 'end_turn', attempts: [row] };
it('prices normal input, output, cache reads and both cache lifetimes per attempt', () => {
  const parsed = parseUsage({ ...usage, attempts: [row, { ...row, model: 'claude-sonnet-5-6', prompt: 'secret' }] });
  expect(parsed).toMatchObject({ cost: '0.000442500', read: 20, write: 20, input: 20, output: 20 });
  expect(JSON.stringify(parsed)).not.toContain('secret');
  expect(parseUsage({ ...usage, attempts: [{ ...row, model: 'claude-future' }] })?.cost).toBeNull();
});
it('never stores untrusted stop text or invalid usage', () => {
  expect(parseUsage({ ...usage, stopReason: 'private' })?.reason).toBe('unknown');
  for (const n of [-1, Infinity, NaN, 1.5, 10000001, '5', null])
    expect(parseUsage({ ...usage, attempts: [{ ...row, inputTokens: n }] })).toBeNull();
  expect(parseUsage({ ...usage, attempts: [{ ...row, hourWriteTokens: 11 }] })).toBeNull();
  expect(parseUsage({ ...usage, attempts: [] })).toBeNull();
});

it('prices DeepSeek Flash cache misses, hits and output separately at peak rates', () => {
  const flash = { ...row, model: 'deepseek-flash', cacheWriteTokens: 0, hourWriteTokens: 0 };
  const record = { ...usage, attempts: [flash] };
  expect(parseUsage(record, 'deepseek')).toMatchObject({
    model: 'deepseek-flash',
    cost: '0.000015060',
    input: 10,
    output: 10,
    read: 10,
    write: 0,
  });
  expect(parseUsage({ ...usage, attempts: [{ ...flash, cacheWriteTokens: 1 }] }, 'deepseek')?.cost).toBeNull();
  expect(parseUsage({ ...usage, attempts: [{ ...flash, model: 'deepseek-v4-pro' }] }, 'deepseek')).toBeNull();
  expect(parseUsage({ ...usage, attempts: [flash, flash] }, 'deepseek')).toBeNull();
  expect(parseUsage({ ...usage, attempts: [{ ...flash, inputTokens: -1 }] }, 'deepseek')).toBeNull();
  expect(parseUsage(record, 'anthropic')).toBeNull();
  expect(parseUsage(usage, 'deepseek')).toBeNull();
});

const mini = {
  model: 'gpt-5.4-mini-2026-03-17',
  inputTokens: 3,
  outputTokens: 2,
  cacheReadTokens: 15,
  cacheWriteTokens: 0,
  hourWriteTokens: 0,
};

it('prices OpenAI uncached input, cached input and output separately', () => {
  const record = { ...usage, attempts: [{ ...mini, prompt: 'private', nanoUsd: 0 }] };
  expect(parseUsage(record, 'openai')).toEqual({
    attempts: [{ ...mini, nanoUsd: 12375 }],
    model: mini.model,
    input: 3,
    output: 2,
    read: 15,
    write: 0,
    duration: 20,
    cost: '0.000012375',
    reason: 'end_turn',
  });
  expect(parseUsage(record)).toBeNull();
  expect(parseUsage(record, 'deepseek')).toBeNull();
});

it('accepts only one attempt with the pinned OpenAI model', () => {
  for (const model of ['gpt-5.4-mini', 'gpt-5.4-mini-2026-03-18', 'deepseek-flash', row.model])
    expect(parseUsage({ ...usage, attempts: [{ ...mini, model }] }, 'openai')).toBeNull();
  expect(parseUsage({ ...usage, attempts: [] }, 'openai')).toBeNull();
  expect(parseUsage({ ...usage, attempts: [mini, mini] }, 'openai')).toBeNull();
});

it('rejects OpenAI cache writes and missing or invalid counters', () => {
  for (const change of [
    { cacheWriteTokens: 1 },
    { hourWriteTokens: 1 },
    { cacheWriteTokens: 1, hourWriteTokens: 1 },
    { inputTokens: -1 },
    { outputTokens: 1.5 },
    { cacheReadTokens: 10000001 },
    { cacheReadTokens: undefined },
    { cacheWriteTokens: '0' },
    { hourWriteTokens: null },
  ])
    expect(parseUsage({ ...usage, attempts: [{ ...mini, ...change }] }, 'openai')).toBeNull();
});
