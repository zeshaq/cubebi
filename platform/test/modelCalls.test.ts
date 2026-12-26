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
