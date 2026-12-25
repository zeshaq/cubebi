// Unpaid copy preflight. Prints the estimate, then refuses paid runs and the live app. No model call, no score.
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { estimate } from '../../evals/lib/cost.mjs';
import { loadSet } from '../../evals/lib/questions.mjs';

export function assertCopyUrl(url) {
  const match = typeof url === 'string' ? /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(url) : null;
  const port = match ? Number(match[1]) : NaN;
  if (!match || port < 1 || port > 65535 || port === 18450) {
    throw new Error('Refused: the live app is refused; CUBEBI_URL must be an isolated copy at http://127.0.0.1:<port> with a port from 1 to 65535, not 18450');
  }
  return url;
}

export function assertUnpaid(pay) {
  if (pay === true) {
    throw new Error('Paid runs disabled pending an isolated provider connection, application credentials and approved spend');
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    pay: { type: 'boolean' },
    repetitions: { type: 'string', default: '3' },
  } });
  if (!/^(?:[1-9]|10)$/.test(values.repetitions)) throw new Error('Use 1 to 10 repetitions');
  const repetitions = Number(values.repetitions);
  const root = new URL('../../../', import.meta.url);
  const { questions } = loadSet(root);
  const preview = estimate({ questions: questions.length, repetitions });
  console.error(`Full set estimate with assumed tokens: ${questions.length} questions × ${repetitions} runs, ${preview.calls} calls, ${preview.inputTokens} input and ${preview.outputTokens} output tokens, USD ${preview.usd}. No spend.`);
  assertUnpaid(values.pay);
  assertCopyUrl(process.env.CUBEBI_URL);
  console.error('Preflight only: no model call, no score.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid evaluation arguments' : error.message);
    process.exitCode = 2;
  });
}
