import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';

// Simulate the other administrator saving before both an initial save
// and a second validation. Only an explicit PUT can change shared state.
export function conflictReply(state, method, body, send, original) {
  const { conflict, revision, yaml } = state;
  conflict.requests.push({ method, body });
  if (method === 'GET') {
    if (conflict.refused) return send(403, { error: 'Private server detail' });
    return send(200, { revision, yaml, original: conflict.drift ? original + '# changed\n' : original });
  }
  if (body.revision !== revision) return send(409, { error: 'Reload the newer draft before continuing' });
  if (method === 'PUT') {
    state.yaml = body.yaml;
    state.revision++;
  }
  send(200, { revision: state.revision, yaml: body.yaml, removed: [], added: [], affected: [],
    affectedDetails: {}, certified: { checked: 2, affected: [], reviewRequired: false } });
}

export async function conflictJourney(page, state) {
  const editor = '#model-editor-yaml';
  const reviewed = '#model-conflict-yaml';
  const use = 'Continue with reviewed YAML';
  const read = selector => page.eval(s => document.querySelector(s).value, selector);
  const disabled = name => page.eval(n => [...document.querySelectorAll('button')].find(b => b.textContent === n)?.disabled, name);
  const click = text => page.click('button', text);
  const wait = text => page.waitFor(t => document.body.innerText.includes(t), text, { args: [text] });
  const requests = [];
  state.conflict = { requests };
  const methods = () => requests.map(r => r.method).join(' ');
  const base = state.revision;
  const local = state.yaml.replace('Monthly sales', 'Regional sales');
  const allowed = page.allowed.length;
  page.allowStatus('/api/admin/model-drafts/sales',409);
  page.allowStatus('/api/admin/model-drafts/sales',403);

  try {
    await page.fill(editor, local);
    state.yaml = state.yaml.replace('by month.', 'by quarter.');
    state.revision++;
    await click('Save draft');
    await wait('Compare with latest');
    assert.equal(await read(editor), local);
    assert.equal(await disabled('Save draft'), true);
    assert.equal(await disabled('Download review patch'), true);
    state.conflict.refused = true;
    await click('Compare with latest');
    await wait('You do not have access to the newer draft.');
    assert.equal(await page.count(reviewed), 0);
    assert.ok(!await page.eval(() => document.body.innerText.includes('Private server detail')));
    state.conflict.refused = false;
    state.conflict.drift = true;
    await click('Compare with latest');
    await wait('Could not confirm a newer revision');
    assert.equal(await page.count(reviewed), 0);
    assert.equal(await read(editor), local);
    state.conflict.drift = false;
    await click('Compare with latest');
    await page.waitFor(n => document.querySelector('#conflict-heading')?.textContent === 'Review revision ' + n,
      'newer revision heading', { args: [state.revision] });
    assert.equal(await page.eval(() => document.activeElement.id), 'conflict-heading');
    const combined = local.replace('by month.', 'by quarter.');
    assert.equal(await read(reviewed), combined);
    assert.equal(await read(editor), local);
    assert.equal(methods(), 'PUT GET GET GET');
    assert.match((await page.texts('.model-conflict-comparisons pre'))[0], /Regional sales/);
    assert.match((await page.texts('.model-conflict-comparisons pre'))[1], /by quarter\./);
    await page.noOverflow();
    await checkContrast(page, 'Concurrent draft comparison');
    await click(use);
    await wait(`Revision ${base + 1} · Unsaved changes`);
    assert.equal(await read(editor), combined);
    assert.equal(await page.count(reviewed), 0);
    assert.equal(methods(), 'PUT GET GET GET');
    assert.equal(await disabled('Download saved YAML'), true);

    // The same line changed again before this person validated the proposal.
    state.yaml = state.yaml.replace('Monthly sales', 'Quarterly sales');
    state.revision++;
    await click('Validate');
    await wait('Compare with latest');
    assert.deepEqual(requests.at(-1).body, { revision: base + 1, yaml: combined });
    await click('Compare with latest');
    await wait('These changes need manual review.');
    assert.equal(await read(editor), combined);
    assert.equal(await read(reviewed), state.yaml);
    assert.equal(await disabled(use), true);
    const resolved = combined.replace('Regional sales', 'Quarterly regional sales');
    await page.fill(reviewed, resolved);
    page.onDialog = 'dismiss';
    await click('Reload latest');
    page.onDialog = null;
    assert.equal(await read(reviewed), resolved);
    assert.equal(await read(editor), combined);
    await click(use);
    await wait(`Revision ${base + 2} · Unsaved changes`);
    assert.equal(await read(editor), resolved);
    assert.equal(methods(), 'PUT GET GET GET POST GET');
    await click('Validate');
    await wait('Changes remain unsaved.');
    assert.equal(state.revision, base + 2);
    await click('Save draft');
    await wait(`Revision ${base + 3} · Saved`);
    assert.deepEqual(requests.slice(-2), ['POST','PUT'].map(method =>
      ({ method, body: { revision: base + 2, yaml: resolved } })));
    assert.equal(state.yaml, resolved);

    // A concurrent identical save needs no extra write.
    const same = resolved.replace('Quarterly regional sales', 'Seasonal sales');
    await page.fill(editor, same);
    state.yaml = same;
    state.revision++;
    await click('Validate');
    await wait('Compare with latest');
    await click('Compare with latest');
    await wait('Your edits are already saved in this revision.');
    await click('Use saved revision');
    await wait(`Revision ${base + 4} · Saved`);
    assert.equal(await read(editor), same);
    assert.equal(methods(), 'PUT GET GET GET POST GET POST PUT POST GET');
    console.log('Concurrent edits, permissions, drift, repeated conflicts and explicit saves passed.');
  } finally {
    page.allowed.splice(allowed);
    page.onDialog = null;
    state.conflict = null;
  }
}
