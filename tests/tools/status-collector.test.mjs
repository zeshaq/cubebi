import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// No daemon access. Exercise the same collector with a broken probe and
// an absent queue so zero never masks a deployment or permissions problem.
test('read-only service checks distinguish missing, failed, optional and queued states', () => {
  const result = spawnSync('python3', ['-B', '-c', `
import runpy, json
collect = runpy.run_path("scripts/collect-status.py")["collect"]
def fake(*args):
    if args[1] == 'ps':
        return 'cubebi-rb-db\\ncubebi-rb-platform\\ncubebi-rb-cube\\ncubebi-rb-realm'
    if args[1] == 'container':
        if args[-1].endswith('-realm'): return 'exited 0'
        return 'running 0 healthy'
    if 'node' in args: return json.dumps([True, False] + [True] * 7)
    if args[-1] == 'SELECT 1': return '1'
    if 'job_runs' in args[-1]: return depth
    return None
collect.__globals__['command'] = fake
for depth in ('0', None, '23'):
    print(json.dumps(collect('cubebi-rb', '18550')))
`], { cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(r => r.queueDepth), [0, null, 23]);
  const state = Object.fromEntries(rows[0].services.map(s => [s.name, s.state]));
  assert.equal(state.db, 'healthy');
  assert.equal(state.realm, 'healthy');
  assert.equal(state.cube, 'failed');
  assert.equal(state.keycloak, 'failed');
  assert.equal(state.renderer, 'off');
});
