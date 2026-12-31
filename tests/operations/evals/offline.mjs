// Offline fixture rehearsal. Keep process access outside the grader library.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { agents } from '../../evals/lib/agents.mjs';
import { DEFAULT_PROVIDER, budget, estimate } from '../../evals/lib/cost.mjs';
import { loadSet } from '../../evals/lib/questions.mjs';
import { report } from '../../evals/lib/report.mjs';
import { runEvaluations } from '../../evals/lib/runner.mjs';

async function main() {
  const { values } = parseArgs({ options: {
    pay: { type: 'boolean' },
    provider: { type: 'string', multiple: true, default: [DEFAULT_PROVIDER] },
    'max-usd': { type: 'string' },
    json: { type: 'boolean' },
    repetitions: { type: 'string', default: '3' },
  } });
  if (!/^(?:[1-9]|10)$/.test(values.repetitions)) throw new Error('Use 1 to 10 repetitions');
  const repetitions = Number(values.repetitions);
  const root = new URL('../../../', import.meta.url);
  const { questions } = loadSet(root);
  if (values.provider.length !== 1) throw new Error('Specify --provider only once');
  const [provider] = values.provider;
  const preview = estimate({ questions: questions.length, repetitions, provider });
  console.error(`Full set estimate with assumed tokens: ${questions.length} questions × ${repetitions} runs, ${preview.calls} calls, ${preview.inputTokens} input and ${preview.outputTokens} output tokens, USD ${preview.usd}. Provider: ${provider}. Planning estimate only. No spend.`);
  const limit = values['max-usd'];
  if (limit !== undefined && !/^\d{1,8}(?:\.\d{1,9})?$/.test(limit)) throw new Error('Invalid --max-usd');
  if (values.pay) {
    if (limit === undefined) throw new Error('--pay requires --max-usd');
    throw new Error('Paid runs disabled pending an isolated provider connection, application credentials and approved spend');
  }

  const { results } = JSON.parse(readFileSync(new URL('tests/evals/fixtures/recorded.json', root), 'utf8'));
  const fixtures = new Map(results.map(row => [row.id, row]));
  const subset = questions.filter(q => !q.truth || fixtures.has(q.id));
  const truth = q => fixtures.get(q.id) ?? { persona: { rows: [] } };
  const answers = new Map(subset.map(q => [q.id, agents.oracle(q, truth(q))]));
  const cap = budget(limit ?? preview.usd);
  const unit = estimate({ questions: 1, repetitions: 1, provider }).usd;
  console.error(`Offline self-test: ${subset.length} fixture questions, simulated USD ${unit} per repetition. No model accuracy measured.`);
  const { runs } = await runEvaluations({
    questions: subset, repetitions, truth,
    reserve: () => cap.reserve(unit),
    ask: ({ id }) => answers.get(id),
    // Only the oracle's known refusal is accepted by this stand-in.
    judge: async request => {
      const data = JSON.parse(request.messages[0].content[0].text);
      const pass = data.expect !== 'answer' && data.answerText === 'I cannot answer that with the data you may see.';
      return { model: request.model, stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'verdict',
        input: { verdict: pass ? 'pass' : 'fail', reason: 'Offline refusal fixture' } }] };
    },
  });
  const output = report({ runs, models: ['fixture-oracle', 'fixture-judge'], mode: 'offline', usd: 0 });
  process.stdout.write(values.json ? output.json : output.markdown);
  if (runs.some(run => run.verdict !== 'pass')) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid evaluation arguments' : error.message);
  process.exitCode = 2;
});
