// Both CLI paths use the same scenario. A numerical mismatch can reach
// Sonnet under the original rubric but never a standalone judge.
import { estimateBreakdown } from '../../evals/lib/cost.mjs';

export function plan(questions, repetitions, provider) {
  const standalone = provider === 'deepseek' || provider === 'openai';
  const reviewQuestions = questions.filter(q => !standalone || q.expect !== 'answer').length;
  return estimateBreakdown({ questions: questions.length, reviewQuestions, repetitions, provider });
}

export function preview(questions, repetitions, provider) {
  const scenario = plan(questions, repetitions, provider);
  const { agent, judge, total } = scenario;
  console.error(`Full set estimate with assumed tokens: ${questions.length} questions × ${repetitions} runs, ${total.calls} calls, ${total.inputTokens} input and ${total.outputTokens} output tokens, USD ${total.usd}. Provider: ${provider}. Planning estimate only. No spend.`);
  console.error(`Answers: ${agent.calls} ${agent.model} calls, USD ${agent.usd}. Reviews: ${judge.calls} ${judge.model} calls, USD ${judge.usd}.`);
  return scenario;
}
