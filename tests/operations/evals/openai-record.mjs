// Recompute standalone O5 from individual observations. Never accept the
// candidate's summary on trust or grant credit for an unmeasured prompt.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { OPENAI_MODEL, OPENAI_JUDGE } from '../../evals/lib/judge.mjs';
import { baselineCoverage } from './acceptance.mjs';

const root = new URL('../../../',import.meta.url);
export function sourceId() {
  const sources = execFileSync('git',['ls-tree','-rz','HEAD','--','agent/src','agent/package-lock.json','agents',
    'platform/src/routes/threads.ts','platform/src/agentStream.ts','platform/src/chatRun.ts','platform/src/chatHistory.ts','platform/src/chatContext.ts','platform/src/chatFrames.ts',
    'web/client/src/components/chatHistory.js','tests/evals/questions','tests/evals/personas.json',
    'tests/evals/lib','tests/operations/evals/window.mjs','tests/operations/evals/acceptance.mjs',
    'tests/operations/evals/truth.mjs','tests/operations/evals/openai-copy.mjs',
    'cube/model','cube/cube.js','db/init/sql/warehouse.sql'],{cwd:root});
  return createHash('sha256').update(sources).digest('hex');
}

export function checkRecord(record, current) {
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
    const {calls,input,cached,output,nanoUsd} = usage[name];
    assert.ok([calls,input,cached,output,nanoUsd].every(n=>Number.isSafeInteger(n) && n>=0));
    assert.ok(input>=calls && cached<=input && output>=calls);
    assert.ok(name===OPENAI_MODEL ? calls>=156 && calls<=624 : calls===66);
    assert.equal(nanoUsd,(input-cached)*inRate + cached*hitRate + output*outRate);
  }
  assert.ok(record.runs.every(run=>Number.isSafeInteger(run.latencyMs) && run.latencyMs>=0 &&
    (run.expect==='answer' || /^[a-f0-9]{64}$/.test(run.judgeCallId))));
  return coverage;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv[2] === '--source') console.log(sourceId());
  else {
    const record = JSON.parse(readFileSync(new URL('docs/history/evals/openai.json',root),'utf8'));
    const result = checkRecord(record,sourceId());
    console.log('OpenAI standalone evaluation passed for the current inputs.',result.classes);
  }
}
