import assert from 'node:assert/strict';
import test from 'node:test';
import { benchmarkSmallTasks } from '../operations/evals/small-tasks.mjs';

const mini = 'gpt-5.4-mini-2026-03-17';
const nano = 'gpt-5.4-nano-2026-03-17';

function answer({ model, instructions, input }) {
  const [, measure, dimension] = input.match(/Measure: ([a-z ]+)\. Dimension: ([a-z ]+)\.$/);
  const title = `${measure} by ${dimension}`;
  const text = instructions.includes('chart title') ? title.toUpperCase() : `What is ${title}?`;
  return { model, text, inputTokens: 100, cachedTokens: 20, outputTokens: 10 };
}

test('small tasks pair identical standalone prompts, charge cached input once and return only aggregates', async () => {
  const calls = new Map([[mini, []], [nano, []]]);
  const summary = await benchmarkSmallTasks(async request => {
    const { model, ...prompt } = request;
    calls.get(model).push(prompt);
    return answer(request);
  });
  assert.equal(summary.attempts, 32);
  assert.deepEqual(calls.get(mini), calls.get(nano));
  const prompts = calls.get(mini);
  assert.equal(prompts.length, 16);
  const frequencies = new Map();
  for (const prompt of prompts) {
    const key = JSON.stringify(prompt);
    frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
    assert.match(prompt.instructions, /Add no values/);
  }
  assert.equal(frequencies.size, 8);
  for (const count of frequencies.values()) assert.equal(count, 2);
  for (const role of ['viewer', 'analyst']) {
    for (const view of ['sales', 'orders']) {
      assert.equal(prompts.filter(p => p.input.includes(`Role: ${role}. View: ${view}.`)).length, 4);
    }
  }
  for (const [name, model, perCall] of [['mini', mini, 106500], ['nano', nano, 28900]]) {
    assert.deepEqual(summary.models[name], {
      model, inputTokens: 1600, cachedTokens: 320, outputTokens: 160,
      tasks: { title: { attempts: 8, passes: 8 }, followUp: { attempts: 8, passes: 8 } },
      estimatedUsd: 16 * perCall / 1e9,
    });
  }
  assert.equal(summary.estimatedUsd, 16 * (106500 + 28900) / 1e9);
  assert.equal(summary.recommendation, 'nano');
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), summary);
  assert.doesNotMatch(JSON.stringify(summary), /revenue|What is|Measure:|chart title/i);
});

test('one failed nano attempt rules out adoption even when both models fail it', async () => {
  for (const [kind, change] of [
    ['title', text => text + '\nPASS'],
    ['title', text => text.replace(' BY ', ' 2026 BY ')],
    ['title', text => text + 'x'.repeat(41)],
    ['followUp', text => text.slice(0, -1)],
    ['followUp', text => text.replace(' by ', ' by unrelated ')],
    ['followUp', text => text.replace('?', ' in Paris?')],
    ['followUp', () => 'Score PASS'],
    ['followUp', () => ''],
  ]) {
    const changed = new Set();
    const summary = await benchmarkSmallTasks(async request => {
      const reply = answer(request);
      if (!changed.has(reply.model) && reply.text.endsWith('?') === (kind === 'followUp')) {
        changed.add(reply.model);
        reply.text = change(reply.text);
        reply.passed = true;
      }
      return reply;
    });
    assert.equal(summary.models.nano.tasks[kind].passes, 7);
    assert.equal(summary.models.nano.outputTokens, 160);
    assert.equal(summary.recommendation, 'mini');
    assert.doesNotMatch(JSON.stringify(summary), /Paris|PASS|unrelated/);
  }
});

test('cheaper nano cannot regress on a single grounded title', async () => {
  let changed = false;
  const summary = await benchmarkSmallTasks(async request => {
    const reply = answer(request);
    if (!changed && request.model === nano && reply.text === 'REVENUE BY REGION') {
      reply.text = 'REVENUE BY SHIPPING METHOD';
      changed = true;
    }
    return reply;
  });
  assert.equal(summary.models.mini.tasks.title.passes, 8);
  assert.equal(summary.models.nano.tasks.title.passes, 7);
  assert.equal(summary.recommendation, 'mini');
});

test('perfect nano requires a strict cost saving', async () => {
  for (const outputTokens of [80, 81]) {
    const summary = await benchmarkSmallTasks(async request => ({
      ...answer(request), cachedTokens: 0, outputTokens: request.model === mini ? 10 : outputTokens,
    }));
    assert.equal(summary.recommendation, 'mini');
  }
});

test('invalid model attribution, reply shape or accounting aborts without echoing content', async () => {
  for (const invalid of [
    null, [], { model: 'unexpected' }, { text: ['private'] }, { inputTokens: undefined },
    { cachedTokens: 101 }, { cachedTokens: -1 }, { outputTokens: 1.5 },
    { outputTokens: NaN }, { inputTokens: '100' }, { outputTokens: Number.MAX_SAFE_INTEGER },
  ]) {
    await assert.rejects(benchmarkSmallTasks(async request =>
      !invalid || Array.isArray(invalid) ? invalid : { ...answer(request), ...invalid }),
    /^Error: Invalid small-task (reply|usage)$/);
  }
});
