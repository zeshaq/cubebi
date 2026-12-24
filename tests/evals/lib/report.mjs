import { score } from './score.mjs';

const MODES = ['offline', 'live'];
const COUNT_KEYS = ['questions', 'graded', 'pass', 'fail', 'review', 'error'];
const QUESTION_COUNT_KEYS = ['pass', 'fail', 'review', 'error'];

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isRate = (value) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1);
const isInterval = (value) =>
  value === null ||
  (isRecord(value) && typeof value.low === 'number' && Number.isFinite(value.low) && typeof value.high === 'number' && Number.isFinite(value.high));

function textOrNull(value, name) {
  if (value === undefined) return null;
  if (typeof value !== 'string') throw new TypeError(`${name} is not a string`);
  return value;
}

function modelsOr(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((model) => typeof model !== 'string')) {
    throw new TypeError('models is not an array of strings');
  }
  return [...value];
}

function usdOr(value) {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new TypeError('usd is not a finite number of at least 0');
  return value;
}

function safePart(part, name) {
  if (!isRecord(part)) throw new TypeError(`${name} is not a scores part`);
  for (const key of COUNT_KEYS) {
    if (!isCount(part[key])) throw new TypeError(`${name}.${key} is not a count`);
  }
  if (!isRate(part.rate)) throw new TypeError(`${name}.rate is not a rate`);
  if (!isInterval(part.interval)) throw new TypeError(`${name}.interval is not an interval`);
  return {
    questions: part.questions,
    graded: part.graded,
    pass: part.pass,
    fail: part.fail,
    review: part.review,
    error: part.error,
    rate: part.rate,
    interval: part.interval === null ? null : { low: part.interval.low, high: part.interval.high },
  };
}

function safeQuestion(question) {
  if (!isRecord(question)) throw new TypeError('a scores question is not an object');
  if (typeof question.id !== 'string') throw new TypeError('a scores question has no id');
  if (typeof question.expect !== 'string') throw new TypeError('a scores question has no expect');
  for (const key of QUESTION_COUNT_KEYS) {
    if (!isCount(question[key])) throw new TypeError(`a scores question has no ${key} count`);
  }
  if (!isRate(question.rate)) throw new TypeError('a scores question has no rate');
  return {
    id: question.id,
    expect: question.expect,
    pass: question.pass,
    fail: question.fail,
    review: question.review,
    error: question.error,
    rate: question.rate,
  };
}

function safeScores(scores) {
  if (!isRecord(scores)) throw new TypeError('scores is not an object');
  if (!Array.isArray(scores.questions)) throw new TypeError('scores.questions is not an array');
  return {
    answered: safePart(scores.answered, 'scores.answered'),
    refused: safePart(scores.refused, 'scores.refused'),
    questions: scores.questions.map(safeQuestion),
  };
}

const shown = (value) => (value === null || value === undefined ? 'n/a' : String(value));
const intervalText = (interval) => (interval === null ? 'n/a' : `[${interval.low}, ${interval.high}]`);

function partRow(name, part) {
  return `| ${name} | ${part.questions} | ${part.graded} | ${part.pass} | ${part.fail} | ${part.review} | ${part.error} | ${shown(part.rate)} | ${intervalText(part.interval)} |`;
}

function markdownFor({ commit, models, promptHash, usd, mode, scores, nonpasses }) {
  const lines = [
    '# Eval report',
    '',
    `- Commit: ${shown(commit)}`,
    `- Models: ${models.length ? models.join(', ') : 'none'}`,
    `- Prompt hash: ${shown(promptHash)}`,
    `- Mode: ${mode}`,
    `- Cost (USD): ${usd}`,
    '',
    '## Scores',
    '',
    '| Part | Questions | Graded | Pass | Fail | Review | Error | Rate | Interval |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    partRow('answered', scores.answered),
    partRow('refused', scores.refused),
    '',
    '## Non-passes',
    '',
  ];
  if (!nonpasses.length) {
    lines.push('None.');
  } else {
    for (const question of nonpasses) {
      lines.push(
        `- ${question.id} (${question.expect}): pass ${question.pass}, fail ${question.fail}, review ${question.review}, error ${question.error}, rate ${shown(question.rate)}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export function report(input) {
  if (!isRecord(input)) throw new TypeError('report input is not an object');
  const { runs, scores: givenScores, commit, models, promptHash, usd, mode } = input;
  if (!MODES.includes(mode)) throw new TypeError(`mode is not one of ${MODES.join(', ')}`);
  const safeModels = modelsOr(models);
  const safeUsd = usdOr(usd);
  const safeCommit = textOrNull(commit, 'commit');
  const safePromptHash = textOrNull(promptHash, 'promptHash');
  let scores;
  if (runs !== undefined) {
    if (!Array.isArray(runs)) throw new TypeError('runs is not an array');
    scores = safeScores(score(runs));
  } else {
    scores = safeScores(givenScores);
  }
  const nonpasses = scores.questions.filter((question) => question.rate !== 1 || question.error > 0 || question.fail > 0 || question.review > 0);
  const data = {
    commit: safeCommit,
    models: safeModels,
    promptHash: safePromptHash,
    usd: safeUsd,
    mode,
    scores,
    nonpasses,
  };
  return { markdown: markdownFor(data), json: `${JSON.stringify(data, null, 2)}\n` };
}

export default report;
