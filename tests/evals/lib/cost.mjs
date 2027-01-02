// The cost estimate and spend budget for an eval run (plan 3.2 package 8b, task 3.6.2). Offline: no model, no
// connection, no key. The runner prints `estimate` without `--pay`; `--max-usd` is enforced with `budget`.
//
// This is a planning scenario using uncached prices. Actual token counts, cache writes
// and provider fallback can change the bill. It is not a bound on a paid run.
//
// Prices are the repo's standard list prices (platform/src/modelUsage.ts, checked 2026-12-24):
// Opus 5.5/5.6 $4 input / $20 output per million tokens; Sonnet 5.6 $2 / $10. Money is carried in integer
// nanodollars (BigInt) and only turned into a number at the end, so no binary floating-point error creeps in.

import { DEEPSEEK_JUDGE, JUDGE_MAX_TOKENS, JUDGE_MODEL, OPENAI_JUDGE, OPENAI_MODEL } from './judge.mjs';

export const PRICES_USD_PER_MILLION = Object.freeze({
  agent: Object.freeze({ model: 'claude-opus-5-5', input: 4, output: 20 }),
  judge: Object.freeze({ model: JUDGE_MODEL, input: 2, output: 10 }),
});

export const DEFAULT_ESTIMATE = Object.freeze({
  repetitions: 3, // plan 3.2 package 8b: three repetitions of every question
  agentCallsPerRun: 12, // plan 3.1 scenario, allowing for multiple provider attempts per turn
  judgeCallsPerRun: 1, // one judge call per run, even when the exact grader might not need one
  inputTokens: 20000, // per call: system prompt, tools, conversation and tool results, resent on every call
  outputTokens: 4000, // per call: below the 16000-token reservation cap in platform/src/spend.ts
});

// Nanodollars per token: $4 per million is 4e9 nanodollars / 1e6 tokens.
const ANTHROPIC_NANO_PER_TOKEN = Object.freeze({
  agent: Object.freeze({ input: 4000n, output: 20000n }),
  judge: Object.freeze({ input: 2000n, output: 10000n }),
});

// Standalone scenario from docs/history/evals/2027-01-01-calendar. Peak
// cache misses, four Flash calls without retries and at most one Pro review.
const DEEPSEEK_NANO_PER_TOKEN = Object.freeze({
  agent: Object.freeze({ input: 300n, output: 1200n }),
  judge: Object.freeze({ input: 1320n, output: 3960n }),
});
const OPENAI_NANO_PER_TOKEN = Object.freeze({
  agent: Object.freeze({ input: 750n, output: 4500n }),
  judge: Object.freeze({ input: 2500n, output: 15000n }),
});
const scenarios = new Map([
  ['anthropic', { model: PRICES_USD_PER_MILLION.agent.model, judgeModel: JUDGE_MODEL, rates: ANTHROPIC_NANO_PER_TOKEN }],
  ['deepseek', { model: 'deepseek-flash', judgeModel: DEEPSEEK_JUDGE, rates: DEEPSEEK_NANO_PER_TOKEN }],
  ['openai', { model: OPENAI_MODEL, judgeModel: OPENAI_JUDGE, rates: OPENAI_NANO_PER_TOKEN }],
]);
export const DEFAULT_PROVIDER = 'anthropic';

const KNOWN_KEYS = new Set(['questions', 'reviewQuestions', 'repetitions', 'inputTokens', 'outputTokens', 'provider']);

function count(value, name, minimum) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new TypeError(`${name} must be a whole number`);
  }
  if (value < minimum) throw new RangeError(`${name} must be at least ${minimum}`);
  return value;
}

function toSafeNumber(value, name) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`${name} is too large to count exactly`);
  return Number(value);
}

// Keep both subtotals exact until after addition, including fractional cents.
function part(calls, input, output, rate) {
  const inputTokens = calls * BigInt(input);
  const outputTokens = calls * BigInt(output);
  return { calls, inputTokens, outputTokens, nanoUsd: inputTokens * rate.input + outputTokens * rate.output };
}

function totals({ calls, inputTokens, outputTokens, nanoUsd }) {
  return {
    usd: toSafeNumber(nanoUsd, 'cost') / 1e9,
    inputTokens: toSafeNumber(inputTokens, 'inputTokens'),
    outputTokens: toSafeNumber(outputTokens, 'outputTokens'),
    calls: toSafeNumber(calls, 'calls'),
  };
}

/**
 * With counts alone assume every question could need review. When the
 * questions are available, pass the number eligible for the selected judge.
 */
export function estimateBreakdown(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('estimate needs an object with questions');
  }
  for (const key of Object.keys(options)) {
    if (!KNOWN_KEYS.has(key)) throw new TypeError(`unknown estimate option ${key}`);
  }
  const provider = Object.hasOwn(options, 'provider') ? options.provider : DEFAULT_PROVIDER;
  if (!scenarios.has(provider)) throw new TypeError('provider must be anthropic, deepseek or openai');
  const standalone = provider !== 'anthropic';
  const { model, judgeModel, rates } = scenarios.get(provider);
  const {
    questions,
    reviewQuestions = questions,
    repetitions = DEFAULT_ESTIMATE.repetitions,
    inputTokens = DEFAULT_ESTIMATE.inputTokens,
    outputTokens = DEFAULT_ESTIMATE.outputTokens,
  } = options;
  const q = count(questions, 'questions', 0);
  const reps = count(repetitions, 'repetitions', 1);
  const input = count(inputTokens, 'inputTokens', 0);
  const output = count(outputTokens, 'outputTokens', 0);

  const reviews = count(reviewQuestions, 'reviewQuestions', 0);
  if (reviews > q) throw new RangeError('reviewQuestions cannot exceed questions');
  const agentCalls = BigInt(q) * BigInt(reps) * BigInt(standalone ? 4 : DEFAULT_ESTIMATE.agentCallsPerRun);
  const judgeCalls = BigInt(reviews) * BigInt(reps) * BigInt(DEFAULT_ESTIMATE.judgeCallsPerRun);
  const agent = part(agentCalls, input, output, rates.agent);
  const judge = part(judgeCalls, input, standalone ? Math.min(output, JUDGE_MAX_TOKENS) : output, rates.judge);
  return {
    agent: { model, ...totals(agent) },
    judge: { model: judgeModel, ...totals(judge) },
    total: totals({
      calls: agent.calls + judge.calls,
      nanoUsd: agent.nanoUsd + judge.nanoUsd,
      inputTokens: agent.inputTokens + judge.inputTokens,
      outputTokens: agent.outputTokens + judge.outputTokens,
    }),
  };
}

export function estimate(options) {
  return estimateBreakdown(options).total;
}

/** Parse a decimal (number or string) into exact nanodollars. Numbers go through their shortest decimal form. */
function toNanoDollars(value, name) {
  if (typeof value !== 'number' && typeof value !== 'string') throw new TypeError(`${name} must be a decimal amount`);
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError(`${name} must be a finite decimal amount`);
  const text = typeof value === 'string' ? value.trim() : String(value);
  if (text.length > 64) throw new RangeError(`${name} is too large to count exactly`);
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) throw new TypeError(`${name} must be a decimal amount`);
  const [, sign, whole = '', fraction = '', bareFraction = '', exponentText = '0'] = match;
  const exponent = Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) throw new RangeError(`${name} is too large to count exactly`);
  const digits = whole + (fraction || bareFraction);
  if (!digits) throw new TypeError(`${name} must be a decimal amount`);
  const shift = exponent - (fraction || bareFraction).length + 9; // 9 = nanodollars per dollar
  const magnitude = BigInt(digits);
  let nano;
  if (shift >= 0) {
    nano = magnitude * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    if (magnitude % divisor !== 0n) throw new RangeError(`${name} has more than nine decimal places`);
    nano = magnitude / divisor;
  }
  toSafeNumber(nano, name);
  return sign === '-' && nano !== 0n ? -nano : nano;
}

/**
 * A spend cap in USD. `reserve(usd)` deducts only when the whole amount fits in what is left: it throws before
 * overspending and leaves the budget unchanged. Amounts are checked in integer nanodollars, so 0.1 + 0.1 + 0.1
 * spends exactly 0.3. Returns the remaining amount.
 */
export function budget(maxUsd) {
  const max = toNanoDollars(maxUsd, 'maxUsd');
  if (max < 0n) throw new RangeError('maxUsd must not be negative');
  let reserved = 0n;
  const remaining = () => Number(max - reserved) / 1e9;
  const api = {
    reserve(usd) {
      const amount = toNanoDollars(usd, 'usd');
      if (amount < 0n) throw new RangeError('usd must not be negative');
      if (amount > max - reserved) {
        throw new Error(`reserve of ${usd} exceeds the remaining budget of ${remaining()} USD`);
      }
      reserved += amount;
      return remaining();
    },
    get maxUsd() {
      return Number(max) / 1e9;
    },
    get reserved() {
      return Number(reserved) / 1e9;
    },
    get remaining() {
      return remaining();
    },
  };
  return Object.freeze(api);
}
