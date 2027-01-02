// Recompute standalone O5 from individual observations. Never accept the
// candidate's summary on trust or grant credit for an unmeasured prompt.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkWindow } from './window.mjs';
import { grade } from '../../evals/lib/grade.mjs';
import { loadSet } from '../../evals/lib/questions.mjs';
import { pathToFileURL } from 'node:url';
import { OPENAI_MODEL, OPENAI_JUDGE } from '../../evals/lib/judge.mjs';
import { baselineCoverage } from './acceptance.mjs';

const root = new URL('../../../',import.meta.url);
export function sourceId() {
  const sources = execFileSync('git',['ls-tree','-rz','HEAD','--','agent/src','agent/package.json','agent/package-lock.json','agents',
    'platform/src/routes/threads.ts','platform/src/agentStream.ts','platform/src/chatRun.ts','platform/src/chatHistory.ts','platform/src/chatContext.ts','platform/src/chatFrames.ts',
    'platform/src/cubeIdentity.ts','platform/src/permissions.ts','platform/src/chatDashboard.ts',
    'platform/src/chatStore.ts','tests/operations/evals/openai-host.mjs','tests/operations/evals/openai-copy.sh',
    'tests/operations/sample-warehouse.sh','cube/Dockerfile',
    'web/client/src/components/chatHistory.js','tests/evals/questions','tests/evals/personas.json',
    'tests/evals/lib','tests/operations/evals/window.mjs','tests/operations/evals/acceptance.mjs',
    'tests/operations/evals/truth.mjs','tests/operations/evals/openai-copy.mjs',
    'cube/model','cube/cube.js','db/init/sql/warehouse.sql'],{cwd:root});
  return createHash('sha256').update(sources).digest('hex');
}

function fields(value, keys) {
  assert.deepEqual(Object.keys(value).sort(), keys.split(' ').sort(), 'Unexpected report fields');
}

export function checkRecord(record, current) {
  fields(record,'sourceId seed started ended revision mode model judge questions personas loads runs coverage usage');
  assert.match(current,/^[a-f0-9]{64}$/);
  assert.equal(record.mode,'live');
  assert.equal(record.model,OPENAI_MODEL);
  assert.equal(record.judge,OPENAI_JUDGE);
  assert.match(record.revision,/^[a-f0-9]{40}$/);
  assert.equal(record.sourceId,current,'Changed model or prompt requires a fresh standalone measurement');
  assert.equal(record.seed,'2026-12-02');
  assert.equal(record.questions,52);
  assert.equal(record.personas,10);
  assert.equal(record.loads,67);
  for (const t of [record.started,record.ended]) assert.equal(new Date(t).toISOString(),t);
  assert.ok(record.started < record.ended);
  assert.deepEqual(Object.keys(record.usage).sort(),[OPENAI_MODEL,OPENAI_JUDGE].sort());
  assert.equal(record.runs.length,156);
  const coverage = baselineCoverage(record);
  assert.deepEqual(record.coverage,coverage);
  assert.ok(coverage.meetsProposedScores,'Standalone O5 requires all 156 trials to pass');
  const usage = record.usage;
  for (const [name,inRate,hitRate,outRate] of [[OPENAI_MODEL,750,75,4500],[OPENAI_JUDGE,2500,250,15000]]) {
    fields(usage[name],'calls input cached output nanoUsd');
    const {calls,input,cached,output,nanoUsd} = usage[name];
    assert.ok([calls,input,cached,output,nanoUsd].every(n=>Number.isSafeInteger(n) && n>=0));
    assert.ok(input>=calls && cached<=input && output>=calls);
    assert.ok(name===OPENAI_MODEL ? calls>=156 && calls<=624 : calls===66);
    assert.equal(nanoUsd,(input-cached)*inRate + cached*hitRate + output*outRate);
  }
  for (const run of record.runs) {
    fields(run,'id expect repetition latencyMs exact verdict ' +
      (run.expect==='answer' ? 'strictDateMatch' : 'judgeModel judgeCallId'));
    assert.ok(Number.isSafeInteger(run.latencyMs) && run.latencyMs>=0);
    if (run.expect!=='answer') assert.match(run.judgeCallId,/^[a-f0-9]{64}$/);
  }
  return coverage;
}

// A local audit can independently recheck every saved query window and
// ledger count. Use boolean comparisons to keep captured data out of errors.
export function checkEvidence(record, directory) {
  assert.ok(isAbsolute(directory) && lstatSync(directory).isDirectory());
  const {questions} = loadSet(root);
  const byId = new Map(questions.map(q=>[q.id,q]));
  const pending = new Map(record.runs.map(run=>[run.id+'/'+run.repetition, run]));
  const totals = {calls:0,input:0,cached:0,output:0};
  const files = readdirSync(directory, {withFileTypes:true});
  assert.equal(files.length,pending.size);
  for (const file of files) {
    assert.ok(file.isFile() && /^\d+\.json$/.test(file.name));
    const capture = JSON.parse(readFileSync(join(directory,file.name),'utf8'));
    const {run,queries,started,received,answer,review,usage} = capture;
    const key = run.id+'/'+run.repetition;
    assert.ok(isDeepStrictEqual(pending.get(key),run) && pending.delete(key));
    assert.ok(started>=Date.parse(record.started) && received<=Date.parse(record.ended) &&
      received-started===run.latencyMs && capture.exact.verdict===run.exact);
    assert.ok(isDeepStrictEqual(grade(byId.get(run.id),capture.results,answer),capture.exact));
    if (run.expect==='answer') {
      const visible = queries.filter(q=>!q.isError && Array.isArray(q.result?.rows));
      assert.ok(visible.length===1 && visible[0].result.truncated===false &&
        isDeepStrictEqual(visible[0].result.rows,answer.shown?.rows));
      const time = byId.get(run.id).truth.timeDimensions;
      assert.equal(checkWindow(visible[0].sql,time,started,received),'match');
    } else assert.ok(review?.verdict==='pass' && typeof review.reason==='string' && !!review.reason.trim());
    totals.calls+=usage.llmCalls;
    totals.input+=usage.inputTokens+usage.cacheReadTokens;
    totals.cached+=usage.cacheReadTokens;
    totals.output+=usage.outputTokens;
  }
  const {nanoUsd,...reported} = record.usage[OPENAI_MODEL];
  assert.deepEqual(totals,reported);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv[2] === '--source') console.log(sourceId());
  else {
    const record = JSON.parse(readFileSync(new URL('docs/history/evals/openai.json',root),'utf8'));
    const result = checkRecord(record,sourceId());
    if (process.argv.length > 2) {
      if (process.argv[2] !== '--evidence' || process.argv.length !== 4) throw Error('Expected --evidence DIRECTORY');
      try { checkEvidence(record,process.argv[3]); }
      catch { throw Error('Private evidence does not match the report'); }
    }
    console.log('OpenAI standalone evaluation passed for the current inputs.',result.classes);
  }
}
