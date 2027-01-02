import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clientFor } from '../src/provider.js';
import { requestModel } from '../src/model.js';

const guide = readFileSync(new URL('../../../docs/guide/ai-and-your-data.md', import.meta.url), 'utf8');
for (const provider of ['anthropic', 'deepseek', 'openai'] as const) {
  const env = { CUBEBI_AI_PROVIDER: provider, ANTHROPIC_API_KEY: 'fixture', DEEPSEEK_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture' };
  for (const route of ['chat', 'check'] as const) {
    test(provider + ' ' + route + ' outbound request fields match the data disclosure', async () => {
      const marker = '| `' + (provider === 'anthropic' ? '' : provider + '-') + route + '` |';
      const line = guide.split('\n').find(row => row.startsWith(marker));
      assert.ok(line);
      const expected = Array.from(line.slice(marker.length).matchAll(/`(\w+)`/g), match => match[1]).sort();
      let actual: string[] = [];
      const client = clientFor(env, async (_url, init) => {
        actual = Object.keys(JSON.parse(String(init?.body))).sort();
        return Response.json({ error: 'fixture' }, { status: 400 });
      });
      const prompt = { system:'test', messages:[{role:'user' as const,content:'test'}], tools:[{
        name:'list_views', input_schema:{ type:'object' as const, properties:{} },
      }] };
      await assert.rejects(requestModel(client, route, prompt, AbortSignal.timeout(3000), () => {}));
      assert.deepEqual(actual, expected);
    });
  }
}
