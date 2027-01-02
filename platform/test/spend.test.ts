import { expect, it, vi } from 'vitest';
import { parseSpendLimits, reservation } from '../src/spend.js';
it('accepts zero to disable spend and defaults omitted limits', () => {
  expect(parseSpendLimits({})).toEqual({ userDailyUsd: 2, globalMonthlyUsd: 25, invalid: false });
  expect(parseSpendLimits({ CUBEBI_AI_LIMIT_USER_DAY_USD: '0', CUBEBI_AI_LIMIT_MONTH_USD: '.5' })).toEqual({
    userDailyUsd: 0,
    globalMonthlyUsd: 0.5,
    invalid: false,
  });
});
it.each(['1e2', '-1', 'Infinity', '1.2345678', 'NaN', ' 2'])(
  'fails closed on %s without logging its value',
  (value) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(parseSpendLimits({ CUBEBI_AI_LIMIT_MONTH_USD: value }).invalid).toBe(true);
      expect(log).toHaveBeenCalledOnce();
      expect(JSON.stringify(log.mock.calls)).not.toContain(value);
    } finally {
      log.mockRestore();
    }
  },
);
it('reserves for both attempts and additional input', () => {
  expect(+reservation('chat', 1000)).toBeGreaterThan(+reservation('chat', 0));
  expect(+reservation('chat', 0)).toBeGreaterThan(0.64);
});

it('reserves a single Flash attempt at peak prices, assuming no cache hits', () => {
  expect(reservation('check', 0, 'deepseek')).toBe('0.029491200');
  expect(reservation('analysis', 1000, 'deepseek')).toBe('0.044076000');
  expect(reservation('chat', 1000, 'deepseek')).toBe('0.044076000');
  expect(reservation('chat', 1000)).toBe(reservation('chat', 1000, 'anthropic'));
});

it('reserves one OpenAI attempt with uncached input and the full route output allowance', () => {
  expect(reservation('check', 0, 'openai')).toBe('0.079872000');
  expect(reservation('analysis', 1000, 'openai')).toBe('0.134190000');
  expect(reservation('chat', 1000, 'openai')).toBe('0.134190000');
  expect(() => reservation('chat', -1, 'openai')).toThrow('Invalid prompt size');
});
