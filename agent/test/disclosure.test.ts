import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clientFor } from '../src/check.js';
import { requestModel } from '../src/model.js';

const guide = readFileSync(new URL('../../../docs/guide/ai-and-your-data.md', import.meta.url), 'utf8');
for (const route of ['chat', 'check'] as const) {
  test(route + ' outbound request fields match the data disclosure', async () => {
    const marker = '| `' + route + '` |';
    const line = guide.split('\n').find(row => row.startsWith(marker));
    assert.ok(line);
    const expected = Array.from(line.slice(marker.length).matchAll(/`(\w+)`/g), match => match[1]).sort();
    let actual: string[] = [];
    const client = clientFor('fixture', async (_url, init) => {
      actual = Object.keys(JSON.parse(String(init?.body))).sort();
      return Response.json({ error: 'fixture' }, { status: 400 });
    });
    const prompt = { system:'test', messages:[{role:'user' as const,content:'test'}], tools:[] };
    await assert.rejects(requestModel(client, route, prompt, AbortSignal.timeout(3000), () => {}));
    assert.deepEqual(actual, expected);
  });
}
