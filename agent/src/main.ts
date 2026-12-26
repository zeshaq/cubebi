import { createTurn } from './turn.js';
import { loadAgentConfig } from './config.js';
import { check } from './check.js';
import { clientFor } from './provider.js';
import { skillMenu } from './skills.js';
import { suggestions } from './suggestions.js';
import { createServer } from './server.js';
import { listenForMetrics } from './metrics.js';

const { AI_ENABLED, AI_AGENT_SECRET, CUBEBI_OBSERVABILITY } = process.env;
if (AI_ENABLED !== 'true') {
  console.info('AI disabled');
} else if (!AI_AGENT_SECRET || !/^[!-~]{32,}$/.test(AI_AGENT_SECRET)) {
  throw new Error('Missing or invalid AI configuration');
} else {
  const client = clientFor(process.env);
  const config = loadAgentConfig('/app/agents');
  if (config.state === 'faulty') {
    for (const fault of config.faults) console.error(fault);
    process.exit(1);
  }
  const server = createServer(AI_AGENT_SECRET, (token, signal, record) => check(client, token, signal, record), createTurn(client, config),
    async (identity, signal) => ({
      skills: skillMenu(config, identity),
      suggestions: identity.skillsOnly ? [] : await suggestions(config, identity.cubeToken, signal),
    }), client.provider);
  if (CUBEBI_OBSERVABILITY === 'true') listenForMetrics(server);
  server.listen(8080, '0.0.0.0');
}
