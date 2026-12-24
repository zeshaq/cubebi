import { relativeDates } from './dashboard/filterChoices.js';
import { earlierRange, todayIn } from './result/periods.js';

// Use the dashboard's zone and the same calendar rules as period analysis.
// Keep derived dates in the ephemeral shared preview, out of saved questions.
export function comparisonDates(range, zone, now = new Date()) {
  const resolved = relativeDates(range, now, zone);
  if (!resolved) return null;
  const previous = earlierRange({ stored: range, resolved, compare: 'previous', today: todayIn(zone, now) });
  if (previous.reason) return null;
  return resolved[0] + ' to ' + (previous.upTo || resolved[1]) + ' vs ' + previous.from + ' to ' + previous.to;
}

// Refer to a position instead of copying untrusted dashboard text into
// the user's question or storing dashboard metadata in the chat title.
export function insightPrompt(mode, number) {
  const scope = 'Use the shared controls and verify the fields and dates. Query the data for all figures. State what you cannot verify.';
  if (mode === 'summary') return 'Summarize this dashboard. What are the main results and exceptions? ' + scope;
  if (!Number.isSafeInteger(number) || number < 1 || number > 40) return '';
  const tile = 'tile ' + number + ' in the shared list (counting from 1)';
  if (mode === 'explain') return 'Explain ' + tile + '. What does it measure and how should I interpret the result? ' + scope;
  if (mode === 'change') return 'Why did ' + tile + ' change? Query a longer range than shown. Compare the selected period with the previous period and the longer trend. Give exact dates, differences and contributing groups. Separate evidence from hypotheses. ' + scope;
  return '';
}
