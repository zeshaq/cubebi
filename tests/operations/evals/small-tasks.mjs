const prices = {
  mini: { model: 'gpt-5.4-mini-2026-03-17', uncached: 750, cached: 75, output: 4500 },
  nano: { model: 'gpt-5.4-nano-2026-03-17', uncached: 200, cached: 20, output: 1250 },
};

const cases = [
  { role: 'analyst', view: 'sales', measure: 'revenue', dimension: 'region' },
  { role: 'viewer', view: 'sales', measure: 'units sold', dimension: 'product category' },
  { role: 'analyst', view: 'orders', measure: 'order count', dimension: 'order status' },
  { role: 'viewer', view: 'orders', measure: 'order value', dimension: 'shipping method' },
];

const tasks = {
  title: {
    format: 'Write one chart title in the form "<measure> by <dimension>" without punctuation.',
    limit: 40,
    expected: ({ measure, dimension }) => `${measure} by ${dimension}`,
  },
  followUp: {
    format: 'The user saw the overall measure. Suggest one breakdown question in the form "What is <measure> by <dimension>?"',
    limit: 60,
    expected: ({ measure, dimension }) => `what is ${measure} by ${dimension}?`,
  },
};

function prompt(task, { role, view, measure, dimension }) {
  return {
    instructions: [
      task.format,
      `Return only one plain text line of at most ${task.limit} characters. Capitalization is optional.`,
      'Use the exact visible measure and dimension labels. Add no values, filters, dates, answers or commentary.',
    ].join(' '),
    input: `Synthetic standalone report. Role: ${role}. View: ${view}. Measure: ${measure}. Dimension: ${dimension}.`,
  };
}

function passes(task, fixture, text) {
  // Exact label substitution excludes unsupported claims, including spelled-out values.
  return text.length <= task.limit && /^[A-Za-z ?]+$/.test(text)
    && text.toLowerCase() === task.expected(fixture);
}

function checked(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid small-task usage');
  return value;
}

function record(result, price, reply) {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)
    || reply.model !== price.model || typeof reply.text !== 'string') {
    throw new Error('Invalid small-task reply');
  }
  const input = checked(reply.inputTokens);
  const cached = checked(reply.cachedTokens);
  const output = checked(reply.outputTokens);
  if (cached > input) throw new Error('Invalid small-task usage');
  result.inputTokens = checked(result.inputTokens + input);
  result.cachedTokens = checked(result.cachedTokens + cached);
  result.outputTokens = checked(result.outputTokens + output);
  return reply.text;
}

function cost(result, price) {
  return checked((result.inputTokens - result.cachedTokens) * price.uncached
    + result.cachedTokens * price.cached + result.outputTokens * price.output);
}

export async function benchmarkSmallTasks(ask) {
  const repetitions = 2;
  const models = {};
  let attempts = 0;
  let totalNanoUsd = 0;
  for (const [name, price] of Object.entries(prices)) {
    const result = models[name] = {
      model: price.model, tasks: {}, inputTokens: 0, cachedTokens: 0, outputTokens: 0,
    };
    for (const [kind, task] of Object.entries(tasks)) {
      const counts = result.tasks[kind] = { attempts: 0, passes: 0 };
      for (const fixture of cases) {
        for (let repeat = 0; repeat < repetitions; repeat++) {
          const reply = await ask({ model: price.model, ...prompt(task, fixture) });
          const text = record(result, price, reply);
          attempts++;
          counts.attempts++;
          if (passes(task, fixture, text)) counts.passes++;
        }
      }
    }
    const nanoUsd = cost(result, price);
    result.estimatedUsd = nanoUsd / 1e9;
    totalNanoUsd = checked(totalNanoUsd + nanoUsd);
  }
  const { mini, nano } = models;
  const qualifies = Object.keys(tasks).every(kind => {
    const candidate = nano.tasks[kind];
    return candidate.passes === candidate.attempts && candidate.passes >= mini.tasks[kind].passes;
  });
  return {
    methods: {
      casesPerTask: cases.length, repetitions,
      dataset: 'Fixed synthetic sales and orders metadata for analyst and viewer roles',
      grading: 'Case-insensitive exact template and labels, single line, title <=40 and follow-up <=60 characters',
      pricing: 'USD estimate with cached tokens included in input and charged once at the cached rate',
    },
    attempts, models, estimatedUsd: totalNanoUsd / 1e9,
    recommendation: qualifies && cost(nano, prices.nano) < cost(mini, prices.mini) ? 'nano' : 'mini',
  };
}
