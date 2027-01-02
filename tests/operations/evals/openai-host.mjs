// The host holds the credential. The child runs only on the synthetic warehouse
// network. Requests from the child carry no destination or authorization data.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import assert from 'node:assert/strict';
import { request } from 'node:https';
import { OPENAI_MODEL, OPENAI_JUDGE } from '../../evals/lib/judge.mjs';
import { loadSet } from '../../evals/lib/questions.mjs';
import { plan } from './preview.mjs';
import { benchmarkSmallTasks } from './small-tasks.mjs';

const [mode, ...docker] = process.argv.slice(2);
const small = mode === '--small-tasks';
const paid = ['--pay', '--smoke', '--small-tasks'].includes(mode);
const key = paid ? readFileSync(process.env.CUBEBI_OPENAI_KEY_FILE, 'utf8').trim() : '';
if (paid && !/^sk-[a-zA-Z0-9_-]+$/.test(key)) throw Error('Expected an OpenAI key file');
const totals = new Map();
let sent = 0;

function respond(body) {
  if (!paid || ![OPENAI_MODEL, OPENAI_JUDGE, 'gpt-5.4-nano-2026-03-17'].includes(body.model) ||
    body.store !== false || body.service_tier !== 'default' || body.tools?.some(tool => tool.type !== 'function') ||
    Object.keys(body).some(k => !['input','model','tools','tool_choice','parallel_tool_calls','instructions',
      'store','reasoning','service_tier','max_output_tokens'].includes(k))) throw Error('Request refused');
  return new Promise((resolve, reject) => {
    const req = request('https://api.openai.com/v1/responses', {
      method:'POST', rejectUnauthorized:true, signal:AbortSignal.timeout(39000),
      headers: { 'content-type':'application/json', authorization:'Bearer ' + key },
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; if (text.length > 2_000_000) res.destroy(Error()); });
      res.on('error', reject);
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) {
            console.error('OpenAI request failed with HTTP', res.statusCode);
            return reject(Error());
          }
          const data = JSON.parse(text);
          const { input_tokens: input, output_tokens: output, input_tokens_details: { cached_tokens: cached } } = data.usage;
          if (data.model !== body.model || data.service_tier !== 'default' || ![input,output,cached].every(
            n => Number.isSafeInteger(n) && n >= 0) || cached > input) throw Error();
          const count = totals.get(body.model) ?? { calls:0, input:0, cached:0, output:0 };
          count.calls++; count.input += input; count.cached += cached; count.output += output;
          totals.set(body.model, count);
          resolve(data);
        } catch { reject(Error('Invalid model usage or identity')); }
      });
    });
    req.on('error', reject);
    sent++;
    req.end(JSON.stringify(body));
  });
}

async function evaluate() {
  if (small) {
    console.error('32 short OpenAI calls. Estimated USD 0.01224 at 200 input and 100 output tokens each.');
    return benchmarkSmallTasks(async ({model,instructions,input}) => {
      const r = await respond({ model, instructions, input, store:false, service_tier:'default',
        max_output_tokens:100, reasoning:{effort:'none'} });
      if (r.status !== 'completed' || r.output.length !== 1 || r.output[0].content.length !== 1) throw Error();
      return { text:r.output[0].content[0].text, model:r.model, inputTokens:r.usage.input_tokens,
        cachedTokens:r.usage.input_tokens_details.cached_tokens, outputTokens:r.usage.output_tokens };
    });
  }
  if (!paid && mode !== '--preflight') throw Error();
  const {questions} = loadSet(new URL('../../../', import.meta.url));
  const scenario = plan(questions, 3, 'openai');
  console.error('Full run planning estimate at assumed token counts, USD', scenario.total.usd,
    'for up to', scenario.agent.calls, 'answer calls and', scenario.judge.calls, 'reviews. Mode', mode);
  const directory = paid && process.env.CUBEBI_EVAL_EVIDENCE_DIR;
  if (directory) {
    if (!isAbsolute(directory)) throw Error('Use a new absolute private directory');
    mkdirSync(directory,{mode:0o700});
  }
  const ledger = {calls:0,input:0,cached:0,output:0};
  let completed = 0;
  const child = spawn('docker', ['run', ...docker], { stdio:['pipe','pipe','inherit'] });
  const done = once(child,'close').catch(() => [1]);
  const pending = new Set();
  const send = obj => child.stdin.write(JSON.stringify(obj) + '\n');
  child.stdin.on('error', () => child.kill());
  let result;
  try {
    send({mode});
    for await (const line of createInterface({input:child.stdout})) {
      const event = JSON.parse(line);
      if (event.report) result = event.report;
      else if (event.evidence && paid) {
        const {usage} = event.evidence;
        ledger.calls += usage.llmCalls;
        ledger.input += usage.inputTokens + usage.cacheReadTokens;
        ledger.cached += usage.cacheReadTokens;
        ledger.output += usage.outputTokens;
        completed++;
        if (directory) writeFileSync(join(directory, completed + '.json'),
          JSON.stringify(event.evidence), {flag:'wx',mode:0o600});
      }
      else if (Number.isSafeInteger(event.id) && event.body) {
        const task = respond(event.body)
          .then(data => send({id:event.id,data}), () => send({id:event.id,error:true}))
          .finally(() => pending.delete(task));
        pending.add(task);
      } else throw Error();
    }
    if ((await done)[0] !== 0 || !result) throw Error();
    if (paid) {
      assert.equal(completed,result.runs.length);
      assert.deepEqual(ledger,totals.get(OPENAI_MODEL));
      assert.equal(result.runs.filter(r=>r.judgeCallId).length,totals.get(OPENAI_JUDGE)?.calls ?? 0);
    }
    return result;
  } finally {
    if (child.exitCode === null) child.kill();
    await Promise.allSettled(pending);
  }
}

try {
  const report = await evaluate();
  if (!small) {
    report.usage = Object.fromEntries(totals);
    for (const [name, usage] of totals) {
      const [input,hit,output] = name===OPENAI_MODEL ? [750,75,4500] : [2500,250,15000];
      usage.nanoUsd = (usage.input-usage.cached)*input + usage.cached*hit + usage.output*output;
    }
  }
  console.log(JSON.stringify(report,null,2));
  if (mode === '--pay' && !report.coverage?.meetsProposedScores) process.exitCode = 1;
} catch {
  console.error('OpenAI evaluation stopped. No automatic retries or fallback.');
  process.exitCode = 1;
} finally {
  const unknown = sent - [...totals.values()].reduce((count, usage) => count + usage.calls, 0);
  if (unknown) console.error('Requests with unknown usage:', unknown);
  console.error('Observed usage including cached input', JSON.stringify(Object.fromEntries(totals)));
}
