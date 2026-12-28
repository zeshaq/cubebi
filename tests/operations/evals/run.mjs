// Only on a disposable stack, with the temporary accounts of test-api.sh.
import assert from 'node:assert/strict';
import { BASE, signIn, me, testUser, logout } from '../../api/lib.mjs';
import { loadSet } from '../../evals/lib/questions.mjs';
import { loadTruth } from './load.mjs';
import { checkTruth } from './truth.mjs';

if (BASE === 'http://127.0.0.1:18450') throw new Error('Evaluation requires a copy');
const {questions, personas} = loadSet(new URL('../../../', import.meta.url));
const sessions = new Map();
const answers = new Map();
async function load(id, truth) {
  const key = JSON.stringify([id,truth]);
  if (!answers.has(key)) answers.set(key, loadTruth(sessions.get(id), truth));
  return answers.get(key);
}
try {
  for (const [id, persona] of personas) {
    const {jar} = await signIn(testUser(sessions.size + 1));
    const {body} = await me(jar);
    assert.ok(body.csrfToken);
    sessions.set(id,{jar,csrf:body.csrfToken});
    assert.equal(body.role,persona.role,id);
    assert.equal(body.country,persona.country,id);
    assert.deepEqual([...body.groups].sort(),[...persona.groups].sort(),id);
  }
  let failures = 0;
  for (const q of questions) {
    try {
      const results = q.truth ? {
        persona: await load(q.persona,q.truth),
        unrestricted: await load('developer-finance-everywhere',q.truth),
        ...(q.seen_by && { seen_by: await load(q.seen_by,q.truth) }),
      } : {};
      checkTruth(q,results,personas.get(q.persona));
    } catch (error) {
      console.error(q.id, error.message);
      failures++;
    }
  }
  console.log(`Evaluation truths: ${questions.length} questions, ${answers.size} distinct loads, ${failures} faults`);
  if (failures) process.exitCode = 1;
} finally {
  for (const {jar,csrf} of sessions.values()) await logout(jar,csrf);
}
