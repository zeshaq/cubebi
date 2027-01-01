import assert from 'node:assert/strict';
import { checkContrast } from './contrast.mjs';

// Use the already open, saved draft from the history journey.
export async function modelIssueJourney(page, state) {
  const editor = '#model-editor-yaml';
  const { yaml: saved, revision } = state;
  const text = [
    'views:', '  - name: sales', '    title: Regional sales', '    cubes:',
    '      - join_path: order_lines', '        includes:',
    ...Array.from({ length: 45 }, (_, index) => '          - metric_' + (index + 1)),
    '          - revenue', '          - units', '    title: Sales again', '',
  ].join('\n');
  const message = 'Line 54, column 5. Duplicate key. Keep just one entry with this name.';
  const expected = text.indexOf('title: Sales again');
  const visible = value => page.waitFor(t => document.body.innerText.includes(t), value, { args:[value] });
  const jumpCount = () => page.eval(() => [...document.querySelectorAll('button')]
    .filter(button => button.textContent.startsWith('Go to line ')).length);
  const checkValue = () => page.eval(() => document.querySelector('#model-editor-yaml').value);
  const allowed = page.allowed.length;
  page.allowStatus('/api/admin/model-drafts/sales', 400);
  state.issue = { status: 400, error: message, methods: [] };
  await page.fill(editor, text);
  await page.eval(() => { document.querySelector('#model-editor-yaml').scrollTop = 0; });
  await page.click('button', 'Validate');
  await visible(message);
  await visible('Go to line 54');
  assert.equal(await jumpCount(), 1);
  assert.ok(await page.eval(() => {
    const input = document.querySelector('#model-editor-yaml');
    const descriptions = [input.getAttribute('aria-describedby'), input.getAttribute('aria-errormessage')];
    return input.getAttribute('aria-invalid') === 'true' && descriptions.some(ids =>
      ids?.split(/\s+/).some(id => document.getElementById(id)?.textContent.includes('Line 54, column 5.')));
  }));
  await checkContrast(page, 'YAML issue location');
  await page.noOverflow();
  await page.eval(() => [...document.querySelectorAll('button')].find(b => b.textContent==='Go to line 54').focus());
  await page.press('Enter');
  await page.waitFor(offset => {
    const el = document.querySelector('#model-editor-yaml');
    return document.activeElement === el && el.selectionStart === offset && el.scrollTop > 0;
  }, 'focus and reveal the duplicate key', { args: [expected] });
  assert.equal(await checkValue(), text);
  assert.deepEqual(state.issue.methods, ['POST']);
  await page.fill(editor, text + '# edited');
  assert.equal(await jumpCount(), 0);
  assert.ok(await page.eval(() => !document.querySelector('[aria-invalid="true"]#model-editor-yaml')));
  await page.click('button', 'Save draft');
  await visible('Go to line 54');
  assert.deepEqual(state.issue.methods, ['POST','PUT']);
  const prefix = '    title: ' + 'x'.repeat(240);
  const wide = 'views:\n  - name: sales\n' + prefix + '@';
  await page.fill(editor, wide);
  await page.eval(() => { document.querySelector('#model-editor-yaml').scrollLeft = 0; });
  state.issue.error = 'Line 3, column ' + (prefix.length + 1) + '. Check this value.';
  await page.click('button', 'Validate');
  await visible('Go to line 3');
  await page.click('button', 'Go to line 3');
  await page.waitFor(offset => {
    const el = document.querySelector('#model-editor-yaml');
    return document.activeElement === el && el.selectionStart === offset && el.scrollLeft > 0;
  }, 'reveal the column on a long line', { args:[wide.length - 1] });
  assert.equal(await checkValue(), wide);
  await page.noOverflow();
  state.issue.error = 'Line 999, column 3. Invalid location.';
  await page.click('button', 'Validate');
  await visible(state.issue.error);
  assert.equal(await jumpCount(), 0);
  state.issue.error = 'Use one valid YAML document.';
  await page.click('button', 'Validate');
  await visible(state.issue.error);
  assert.equal(await jumpCount(), 0);
  assert.equal(await checkValue(), wide);
  assert.equal(state.revision, revision);
  assert.equal(state.yaml, saved);
  assert.deepEqual(state.issue.methods, ['POST','PUT','POST','POST','POST']);
  page.allowed.splice(allowed);
  state.issue = null;
  await page.fill(editor, saved);
  await visible(`Revision ${revision} · Saved`);
  assert.equal(await jumpCount(), 0);
  console.log('Model issue location, keyboard navigation, preserved text and invalid location fallback passed.');
}
