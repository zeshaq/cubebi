// Build agent/ first. Nothing here needs a running stack or model credentials.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clientFor } from '../../agent/dist/src/provider.js';
import { createTurn } from '../../agent/dist/src/turn.js';
import { play, question, sql } from './chat-copy/play.mjs';

const config = { state:'ready',settings:{},certified_queries:[],rules:[],skills:[] };
const client = clientFor({ CUBEBI_AI_PROVIDER:'deepseek', DEEPSEEK_API_KEY:'fixture' },play);
const handle = createTurn(client,config);

for (const [name,role,data,expected] of [
  ['masked', 'developer', [['France','210.12',null]], 'France: revenue 210.12, cost hidden.'],
  ['visible', 'developer', [['Germany','192.44','14.20']], 'Germany: revenue 192.44, cost 14.20.'],
  ['no rows', 'developer', [], 'No visible countries.'],
  ['no query tool', 'viewer', [], 'Query tool unavailable.'],
]) test('scripted Chat answer follows the actual tool response · ' + name, async t => {
  const fetch = t.mock.method(globalThis,'fetch',async (url,init) => {
    assert.equal(String(url),'http://cube:4000/cubejs-api/v1/cubesql');
    assert.equal(init.headers.Authorization, 'synthetic-identity');
    assert.equal(JSON.parse(init.body).query, sql);
    return new Response([JSON.stringify({schema:['country','revenue','cost'].map(name=>({name}))}),
      JSON.stringify({data})].join('\n'));
  });
  const messages = [{role:'user',content:question}];
  const events=[];
  const run = () => handle({ cubeToken:'synthetic-identity', role, groups:[], country:null, messages },
    AbortSignal.timeout(4000), e => events.push(e));
  await run();
  if (role === 'developer') {
    const first = events.at(-1);
    assert.equal(first.t,'turn');
    assert.equal(first.results.length,1);
    messages.push({role:'assistant',content:first.content},{role:'user',content:first.results});
    await run();
  }
  assert.equal(fetch.mock.callCount(), role === 'developer' ? 1 : 0);
  assert.equal(events.at(-1).t,'turn');
  assert.deepEqual(events.at(-1).results, []);
  assert.equal(events.at(-1).content[0].text,expected);
});

test('the scripted model refuses truncated, failed and overbroad tool data', async () => {
  for (const value of [{ truncated:true,rows:[] },{ error:'unavailable' },{ truncated:false,rows:[{},{}] }]) {
    const messages = [{role:'user',content:question},{role:'assistant',content:[]},
      {role:'user',content:[{type:'tool_result',tool_use_id:'cost-report',content:JSON.stringify(value)}]}];
    await assert.rejects(play('',{body:JSON.stringify({messages})}), /Unexpected data scope/);
  }
});

test('the Chat copy check refuses the live prefix before it can start Docker', () => {
  const file = fileURLToPath(new URL('./chat-copy/verify.sh',import.meta.url));
  const probe = spawnSync('bash',['-c',`
    source "$1"
    slot_copy_project() { echo cubebi-rb; }
    docker() { echo "unexpected Docker call"; return 1; }
    P=cubebi SLOT=0 verify_chat_copy
  `, 'probe',file],{encoding:'utf8'});
  assert.equal(probe.status,2);
  assert.match(probe.stderr,/designated rehearsal copy/);
  assert.equal(probe.stdout,'');
});

test('an unrelated project, changed warehouse or enabled application stops before the fixture', () => {
  const file = fileURLToPath(new URL('./chat-copy/verify.sh',import.meta.url));
  for (const scenario of ['project','data','profile']) {
    const probe = spawnSync('bash',['-c',`
      source "$1"
      scenario=$2
      slot_copy_project() { echo cubebi-rb3; }
      sample_fingerprint() { if [[ $scenario == data ]]; then echo other; else echo sample; fi; }
      docker() {
        if [[ $1 == container && $2 == inspect ]]; then
          local project=cubebi-rb3
          if [[ $scenario == project ]]; then project=other; fi
          printf '%064d %s %s healthy\\n' 1 "$project" "$5" | sed 's/ cubebi-rb3-/ /'
        elif [[ $1 == exec && $3 == node && $4 == -e && $scenario == profile ]]; then
          return 1
        else
          echo "unexpected Docker call"
          return 1
        fi
      }
      REFERENCE_FP=sample P=cubebi-rb3 SLOT=3 verify_chat_copy
    `, 'probe',file,scenario],{encoding:'utf8'});
    assert.equal(probe.status,2,scenario);
    assert.match(probe.stderr,({project:/healthy copy/,data:/reference sample/,profile:/AI-off rehearsal/})[scenario]);
    assert.equal(probe.stdout,'');
  }
});

test('cleanup waits for the temporary container to release its image and reports a persistent conflict', () => {
  const file = fileURLToPath(new URL('./chat-copy/verify.sh',import.meta.url));
  for (const delay of [2, 200]) {
    const probe = spawnSync('bash', ['-c', `
      set -eu
      source "$1"
      remaining=$2
      sleep() { :; }
      docker() {
        case "$*" in
          "container stop -t 3 fixture") return 0 ;;
          "container inspect fixture")
            if (( remaining == 0 )); then return 1; fi
            remaining=$((remaining-1))
            ;;
          "image rm copy:local") (( remaining == 0 )) ;;
          *) echo 'unexpected Docker call' >&2; exit 10 ;;
        esac
      }
      remove_chat_fixture fixture copy:local
    `, 'probe',file,String(delay)],{encoding:'utf8'});
    assert.equal(probe.status,delay===2?0:1);
    assert.equal(probe.stderr,'');
  }
});
