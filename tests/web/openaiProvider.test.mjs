import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiProviderName } from '../../web/client/src/components/aiProvider.js';

test('discloses OpenAI only for its exact provider ID and preserves legacy names', () => {
  assert.equal(aiProviderName('openai'), 'OpenAI');
  assert.equal(aiProviderName('deepseek'), 'DeepSeek');
  assert.equal(aiProviderName('anthropic'), 'Anthropic');
  assert.equal(aiProviderName(), 'Anthropic');
});

test('never echoes or coerces an unrecognized provider into a disclosed name', () => {
  for (const provider of [null, '', 'OpenAI', ' openai', 'openai ', 'openai\n', 'other', ['openai'], '__proto__']) {
    assert.equal(aiProviderName(provider), 'the configured AI provider');
  }
});
