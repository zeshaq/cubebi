// Test-only entry point inside the agent image. The production server, SDK,
// turn loop and query tool run normally. The model transport stays in process.
import { clientFor } from './dist/src/provider.js';
import { createServer } from './dist/src/server.js';
import { createTurn } from './dist/src/turn.js';
import { play } from './play.mjs';

const secret = process.env.CUBEBI_TEST_CHANNEL;
if (!secret || !/^[a-f0-9]{64}$/.test(secret)) throw Error('Missing test channel');
const send = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const target = new URL(url);
  if (target.origin !== 'http://cube:4000' || target.pathname !== '/cubejs-api/v1/cubesql' ||
      init?.method !== 'POST' || init.redirect !== 'error') throw Error('Only the sample Cube query is available');
  return send(url, init);
};
const model = clientFor({ CUBEBI_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'fixture' }, play);
const config = { state:'ready', settings:{}, certified_queries:[], skills:[], rules:[] };
const turn = createTurn(model, config);
const server = createServer(secret, async () => { throw Error('No connection check'); }, turn, undefined, model.provider);
server.listen(0, '127.0.0.1', () => console.log('ready ' + server.address().port));
