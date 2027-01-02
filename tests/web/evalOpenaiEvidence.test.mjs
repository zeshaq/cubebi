import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { OPENAI_MODEL } from '../evals/lib/judge.mjs';
import { checkEvidence } from '../operations/evals/openai-record.mjs';

test('local audit replays exact grading and compares the query, display, date range and usage', t => {
  const directory = mkdtempSync(join(tmpdir(), 'sample-evidence-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const started = Date.UTC(2027, 0, 2);
  const run = { id:'revenue-last-12-months', repetition:0, expect:'answer', latencyMs:50,
    verdict:'pass', exact:'pass', strictDateMatch:true };
  const usage = { llmCalls:2, inputTokens:18, cacheReadTokens:2, outputTokens:7 };
  const record = {
    started:new Date(started).toISOString(), ended:new Date(started+100).toISOString(),
    runs:[run], usage:{ [OPENAI_MODEL]:{calls:2,input:20,cached:2,output:7} },
  };
  const sql = "SELECT MEASURE(revenue) FROM sales WHERE ordered_at >= '2026-01-01' AND ordered_at < '2027-01-01'";
  const rows = [{ revenue:'123' }];
  const capture = {
    started, received:started+50, run, usage,
    results:{persona:{rows:[{'sales.revenue':'123'}]}},
    queries:[{sql,result:{rows,truncated:false}}],
    answer:{shown:{rows},text:'123'},
    exact:{verdict:'pass',reason:'the shown rows are the truth'},
  };
  function check(value) {
    writeFileSync(join(directory,'1.json'),JSON.stringify(value));
    checkEvidence(record,directory);
  }
  assert.throws(() => checkEvidence(record,directory));
  check(capture);
  for (const mutate of [
    c => { c.results.persona.rows[0]['sales.revenue'] = '999'; },
    c => { c.queries[0].result.rows = []; },
    c => { c.queries[0].result.truncated = true; },
    c => { c.queries[0].sql = sql.replace('2027-01-01','2027-01-02'); },
    c => { c.queries.push(c.queries[0]); },
    c => { c.run.repetition++; },
    c => { c.received++; },
    c => { c.usage.inputTokens++; },
  ]) {
    const changed = structuredClone(capture);
    mutate(changed);
    assert.throws(() => check(changed));
  }
});
