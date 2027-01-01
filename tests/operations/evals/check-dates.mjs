// Reconcile public date decisions with private, saved Chat streams. Never execute the SQL
// or include an exception, filename or captured value in the output.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { readRecord, validatedQuestions } from './compare.mjs';
import { checkWindow } from './window.mjs';

function requireEvidence(value) {
  if (!value) throw new Error('Incomplete date evidence');
}

function readStream(directory, seq) {
  const file = join(directory, String(seq).padStart(3, '0') + '-stream.json');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    requireEvidence(stat.isFile() && stat.size <= 1024 * 1024);
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

// This record format has exactly one displayed result per numerical trial.
// Match its query and rows to the completed tool call, never to chat text or a failed attempt.
function displayedQuery({ events, display }) {
  requireEvidence(Array.isArray(events) && Array.isArray(display)
    && events.at(-1)?.t === 'end' && events.at(-1).outcome === 'done'
    && events.filter(e => e.t === 'end').length === 1);
  const calls = events.filter(e => e.t === 'tool' && e.name === 'query');
  const results = events.filter(e => e.t === 'result' && e.name === 'query');
  const cards = display.filter(c => c.kind === 'result');
  requireEvidence(calls.length === 1 && results.length === 1 && cards.length === 1);
  const [call] = calls, [result] = results, [card] = cards;
  requireEvidence(typeof call.id === 'string' && call.id && call.id === result.id
    && events.indexOf(call) < events.indexOf(result) && result.isError === false
    && !result.result?.error && result.result?.truncated === false && card.truncated === false
    && Array.isArray(card.rows) && isDeepStrictEqual(card.rows, result.result.rows)
    && typeof card.sql === 'string' && result.input?.sql === card.sql
    && (call.input == null || call.input.sql === card.sql));
  return card.sql;
}

export function checkDates(record, directory) {
  const questions = validatedQuestions(record);
  requireEvidence(isAbsolute(directory) && lstatSync(directory).isDirectory());
  const byId = new Map(questions.map(q => [q.id, q.truth]));
  const trials = record.runs.filter(r => r.expect === 'answer');
  const exceptions = [];
  let matched = 0;
  let previous = Date.parse(record.started);
  const end = Date.parse(record.ended);
  for (const { seq, id, repetition, strictDateMatch } of trials) {
    let window;
    try {
      const stream = readStream(directory, seq);
      const { capturedAt, receivedAt } = stream;
      requireEvidence(stream.revision === record.revision && stream.seq === seq
        && Number.isSafeInteger(capturedAt) && Number.isSafeInteger(receivedAt)
        && previous <= capturedAt && capturedAt < receivedAt && receivedAt <= end);
      previous = receivedAt;
      window = checkWindow(displayedQuery(stream), byId.get(id).timeDimensions, capturedAt, receivedAt);
    } catch {
      window = 'invalid-evidence';
    }
    if (window === 'match') matched++;
    if (window !== 'match' || !strictDateMatch) {
      exceptions.push({ id, repetition, window, recordedMatch: strictDateMatch });
    }
  }
  return { revision: record.revision, numericalTrials: trials.length, matched, exceptions };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 3 || args[1] !== '--streams' || !isAbsolute(args[2])) {
    console.error('Use --check-dates RECORD --streams ABSOLUTE_DIRECTORY');
    process.exitCode = 2;
  } else {
    try {
      const report = checkDates(readRecord(args[0]), args[2]);
      console.log(JSON.stringify(report, null, 2));
      if (report.exceptions.some(e => ['unsupported', 'invalid-evidence'].includes(e.window))) process.exitCode = 2;
      else if (report.exceptions.length) process.exitCode = 1;
    } catch {
      console.error('Cannot verify the record or its capture directory');
      process.exitCode = 2;
    }
  }
}
