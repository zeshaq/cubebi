import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import loader from './roadmap.data.mts'

const plan = fileURLToPath(new URL('./standalone-ui.md', import.meta.url))

// Supply only the standalone task tables in memory. Keep all real milestone inputs.
function withPlan(t, markdown) {
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === plan ? markdown : read(file, ...args))
  return loader.load()
}

function batch(id, anchor, status = '☐') {
  return `### ${id} Test batch {#${anchor}}
| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| ${id}.1 | Example | M | 2.1.3 | ${status} |
`
}

test('standalone progress and the first open batch are independent of milestone progress', (t) => {
  const { standaloneUI: original, ...shared } = loader.load()
  assert.ok(original.epics.length > 0)
  const { standaloneUI, ...after } = withPlan(t,
    '## High priority\n' + batch('2.900', 'first', '✅') + batch('2.901', 'second'))
  assert.deepEqual(after, shared)
  assert.deepEqual([standaloneUI.done, standaloneUI.total, standaloneUI.wDone, standaloneUI.wTotal], [1, 2, 2, 4])
  assert.deepEqual(standaloneUI.epics.map(e => [e.anchor, e.open]), [['first', false], ['second', true]])
  assert.equal(standaloneUI.epics[0].label, 'High priority')
})

test('reject an epic already used by M2', (t) => {
  assert.throws(() => withPlan(t, batch('2.1', 'duplicate')), /already belongs to a shared milestone/)
})

test('reject two batches linking to the same heading', (t) => {
  assert.throws(() => withPlan(t, batch('2.900', 'same') + batch('2.901', 'same')), /unique batch anchor/)
})

test('standalone tasks use the same status checks as phase tasks', (t) => {
  assert.throws(() => withPlan(t, batch('2.900', 'first', 'maybe')), /status of 2\.900\.1/)
})
