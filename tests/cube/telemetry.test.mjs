import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const cubeJs = new URL('../../cube/cube.js', import.meta.url);
const source = readFileSync(cubeJs, 'utf8');
const requestId = '123e4567-e89b-42d3-a456-426614174000';

function loadLogger(env = {}) {
  const lines = [];
  const module = { exports: {} };
  runInNewContext(source, {
    module,
    require: createRequire(cubeJs),
    process: { env: { CUBEJS_LOG_LEVEL: 'warn', ...env } },
    Buffer,
    console: { log: (line) => lines.push(JSON.parse(line)) },
    setTimeout: () => 1, // Keep query records queued so the receiver is never contacted.
  });
  return { logger: module.exports.logger, lines };
}

test('completion telemetry is off by default', () => {
  const { logger, lines } = loadLogger();
  logger('Load Request Success', { requestId });
  logger('User Error', { requestId });
  assert.deepEqual(lines.filter((line) => line.service === 'cube'), []);
});

test('completion telemetry emits only the allowed fields at warn level', () => {
  const { logger, lines } = loadLogger({ CUBEBI_OBSERVABILITY: 'true' });
  logger('Load Request Success', {
    requestId: `${requestId}-span-private-span`,
    query: { measures: ['private.measure'] },
    securityContext: { sub: 'private-user' },
    token: 'private-token',
    duration: 123,
  });
  logger('User Error', { requestId: `${requestId}-private-request`, error: 'private-error' });
  assert.deepEqual(lines.filter((line) => line.service === 'cube'), [
    { service: 'cube', event: 'query', requestId, outcome: 'ok' },
    { service: 'cube', event: 'query', requestId, outcome: 'failed' },
  ]);
  assert.equal(lines.find((line) => line.message === 'User Error')?.error, 'private-error');
});

test('completion telemetry requires a UUID v4 prefix and a terminal event', () => {
  const { logger, lines } = loadLogger({ CUBEBI_OBSERVABILITY: 'true' });
  for (const invalid of [undefined, 123, `prefix-${requestId}`, requestId.replace('-42d3-', '-12d3-'),
    requestId.replace('-a456-', '-7456-')]) {
    logger('Load Request Success', { requestId: invalid });
    logger('User Error', { requestId: invalid });
  }
  logger('Executing SQL', { requestId });
  assert.deepEqual(lines.filter((line) => line.service === 'cube'), []);
  logger('Load Request Success', { requestId });
  assert.deepEqual(lines.at(-1), { service: 'cube', event: 'query', requestId, outcome: 'ok' });
});
