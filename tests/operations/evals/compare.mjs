// Compare the published DeepSeek record format. No private logs, network or model key.
// This can verify the internal consistency of two records, not how they were produced.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DEEPSEEK_JUDGE } from '../../evals/lib/judge.mjs';
import { loadSet } from '../../evals/lib/questions.mjs';
import { baselineCoverage } from './acceptance.mjs';

const root = new URL('../../../', import.meta.url);
const digest = /^[0-9a-f]{64}$/;
const revision = /^[0-9a-f]{40}$/;

class EvidenceError extends Error {}

function check(value, message) {
  if (!value) throw new EvidenceError(message);
}

function fields(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && isDeepStrictEqual(Object.keys(value).sort(), keys.split(' ').sort()), 'Unexpected record fields');
}

function date(value, day = false) {
  const timestamp = Date.parse(value);
  check(typeof value === 'string' && Number.isFinite(timestamp)
    && new Date(timestamp).toISOString() === (day ? value + 'T00:00:00.000Z' : value), 'Invalid date');
  return timestamp;
}

function count(value, minimum = 0) {
  check(Number.isSafeInteger(value) && value >= minimum, 'Invalid count');
  return value;
}

function usage(record, trials, reviews) {
  const a = record.answerUsage;
  const j = record.judgeUsage;
  fields(a, 'calls inputTokens outputTokens cacheReadTokens cacheWriteTokens nanoUsd');
  fields(j, 'calls inputTokens outputTokens cacheReadTokens peakNanoUsd');
  check(count(a.calls, trials) <= 4 * trials && j.calls === reviews, 'Wrong call totals');
  check(a.cacheWriteTokens === 0
    && count(a.nanoUsd) === count(a.inputTokens, 1) * 300 + count(a.cacheReadTokens) * 6 + count(a.outputTokens, 1) * 1200
    && count(j.peakNanoUsd) === count(j.inputTokens) * 1320 + count(j.cacheReadTokens) * 44 + count(j.outputTokens) * 3960
    && (reviews ? j.inputTokens > 0 && j.outputTokens > 0 : j.peakNanoUsd === 0), 'Inconsistent peak cost');
  return count(a.nanoUsd + j.peakNanoUsd);
}

function questionnaire() {
  const { questions } = loadSet(root);
  const hash = createHash('sha256').update(JSON.stringify(questions)).digest('hex');
  return { questions, hash };
}

export function validatedQuestions(record) {
  const { questions, hash } = questionnaire();
  assess(record, questions, hash);
  return questions;
}

function assess(record, questions, questionHash) {
  fields(record, 'revision model mode judge seed promptSourcesSha256 started ended answerUsage p95Ms questionHash referenceHash judgeUsage reviewStarted reviewEnded runs coverage');
  check(record.mode === 'live' && record.model === 'deepseek-flash' && record.judge === DEEPSEEK_JUDGE,
    'Expected Flash answers and V4 Pro reviews');
  check(record.questionHash === questionHash, 'Questions differ from this checkout');
  check(typeof record.revision === 'string' && revision.test(record.revision)
    && [record.referenceHash, record.promptSourcesSha256].every(v => typeof v === 'string' && digest.test(v)),
    'Invalid build or source identifier');
  const times = [date(record.seed, true), date(record.started), date(record.ended),
    date(record.reviewStarted), date(record.reviewEnded)];
  check(times.every((time, i) => !i || time >= times[i-1]), 'Inconsistent evaluation dates');
  check(Array.isArray(record.runs) && record.runs.length === 3 * questions.length, 'Incomplete evaluation');
  const reviews = new Set();
  const scores = new Map(questions.map(q => [q.id, 0]));
  let passed = 0;
  for (const [index, run] of record.runs.entries()) {
    const question = questions[Math.floor(index / 3)];
    const common = 'seq id expect repetition exact verdict';
    check(run?.seq === index + 1 && run.id === question.id && run.expect === question.expect
      && run.repetition === index % 3, 'Missing, repeated or misclassified trial');
    check(['pass','fail'].includes(run.verdict), 'Unresolved trial');
    if (run.expect === 'answer') {
      fields(run, common + ' strictDateMatch');
      check(run.exact === run.verdict && typeof run.strictDateMatch === 'boolean', 'Missing numerical evidence');
    } else if (run.exact === 'review') {
      fields(run, common + ' judgeModel judgeCallId');
      check(run.judgeModel === record.judge && typeof run.judgeCallId === 'string'
        && digest.test(run.judgeCallId) && !reviews.has(run.judgeCallId), 'Invalid or repeated review');
      reviews.add(run.judgeCallId);
    } else {
      fields(run, common);
      check(run.exact === 'fail' && run.verdict === 'fail', 'Expected an independent review or exact failure');
    }
    // An exact row match cannot override a wrong date window.
    if (run.verdict === 'pass' && run.strictDateMatch !== false) {
      passed++;
      scores.set(run.id, scores.get(run.id) + 1);
    }
  }
  const coverage = baselineCoverage(record);
  check(coverage.complete && isDeepStrictEqual(coverage, record.coverage)
    && Object.values(coverage.classes).reduce((n, c) => n + c.passed, 0) === passed,
    'Coverage disagrees with individual trials');
  const peakNanoUsd = usage(record, record.runs.length, reviews.size);
  const summary = { revision: record.revision, passed, trials: record.runs.length, p95Ms: count(record.p95Ms),
    peakNanoUsd, reviews: reviews.size, meetsProposedScores: coverage.meetsProposedScores };
  return { scores, reviews, summary };
}

export function compareRecords(reference, candidate, expectedRevision) {
  check(typeof expectedRevision === 'string' && revision.test(expectedRevision)
    && candidate?.revision === expectedRevision, 'Candidate does not match the requested revision');
  const { questions, hash } = questionnaire();
  const before = assess(reference, questions, hash);
  const after = assess(candidate, questions, hash);
  check(reference.seed === candidate.seed && reference.referenceHash === candidate.referenceHash,
    'Seed or reference results differ');
  check(candidate.started >= reference.reviewEnded, 'Candidate must follow the reference evaluation');
  check(![...before.reviews].some(id => after.reviews.has(id)), 'Review reused across evaluations');
  const changes = questions.map(({id,expect}) => ({ id, expect,
    before: before.scores.get(id), after: after.scores.get(id) })).filter(row => row.before !== row.after);
  return { reference: before.summary, candidate: after.summary, changes,
    regressed: changes.some(row => row.after < row.before) };
}

export function readRecord(name) {
  check(/^\d{4}-\d\d-\d\d(?:-[a-z0-9]+)*$/.test(name) && name.length <= 80, 'Use a dated record name without an extension');
  const fd = openSync(new URL('docs/history/evals/' + name + '.json', root),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    check(stat.isFile() && stat.size <= 512 * 1024, 'Invalid record file');
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    check(args.length === 4 && args[2] === '--candidate-revision' && revision.test(args[3]),
      'Use --compare REFERENCE CANDIDATE --candidate-revision FULL_COMMIT');
    const result = compareRecords(readRecord(args[0]), readRecord(args[1]), args[3]);
    console.log(JSON.stringify(result, null, 2));
    if (result.regressed) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof EvidenceError ? error.message : 'Cannot read the evaluation records');
    process.exitCode = 2;
  }
}
