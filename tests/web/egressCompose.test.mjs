import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const overlay = read('docker-compose.ai.yml');
const block = name => overlay.split('\n  ' + name + ':\n')[1].split(/\n(?= {0,2}\S)/)[0];

// Pin the small overlay's explicit declarations. verify-egress.sh checks the
// effective topology Docker actually created, including merged overrides.
test('the agent uses a dedicated private route to the CONNECT proxy', () => {
  assert.match(block('agent'), /^    networks: \[agent-local, agent-link\]$/m);
  assert.match(block('agent'), /^      NODE_USE_ENV_PROXY: "1"$/m);
  assert.match(block('agent'), /^      HTTPS_PROXY: http:\/\/egress:8080$/m);
  for (const name of ['agent-local', 'agent-link']) {
    assert.match(block(name), /^    internal: true$/m);
  }
  assert.match(block('egress'), /^    networks: \[agent-link, uplink\]$/m);
  assert.doesNotMatch(block('egress'), /ports:|secrets:|env_file:|volumes:/);
  assert.doesNotMatch(block('agent'), /ports:/);
  assert.match(read('egress/Dockerfile'), /^FROM node:22-alpine@sha256:[0-9a-f]{64}$/m);
});

test('the selected provider reaches both callers, the agent and the keyless relay', () => {
  const selector = '      CUBEBI_AI_PROVIDER: ${CUBEBI_AI_PROVIDER:-anthropic}';
  for (const name of ['platform', 'agent', 'egress']) {
    assert.ok(block(name).split('\n').includes(selector));
  }
  const delivery = read('docker-compose.delivery-ai.yml').split('\n  worker:\n')[1];
  assert.ok(delivery.split('\n').includes(selector));
  const relayEnv = block('egress').split('    environment:\n')[1].split(/\n    \S/)[0];
  assert.equal(relayEnv, selector);
  for (const name of ['DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) {
    assert.ok(block('agent').split('\n').includes('      ' + name + ': ${' + name + ':-}'));
    for (const config of [delivery, block('platform'), block('egress'), block('cube')]) {
      assert.equal(config.includes(name), false);
    }
  }
});
