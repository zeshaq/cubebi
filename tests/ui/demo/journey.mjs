import { assertAccessible } from '../accessibility.mjs';
import assert from 'node:assert/strict';

// Use the same keyboard path against both the CI fixture and the seeded app.
async function activate(page, name) {
  for (let i = 0; i < 16; i++) {
    if (await page.active() === name) {
      await page.press('Enter');
      return;
    }
    await page.press('Tab');
  }
  assert.fail('Tab did not reach ' + name);
}

async function tabTo(page, selector) {
  for (let i = 0; i < 48; i++) {
    if (await page.eval(s => document.activeElement.matches(s), selector)) return;
    await page.press('Tab');
  }
  assert.fail('Tab did not reach ' + selector);
}

export async function demoJourney(page, { crossFilter, since = 0 }) {
  assert.equal(typeof crossFilter, 'boolean');
  assert.equal((await page.texts('label')).includes('Highlight matches'), crossFilter, 'highlight option');
  await tabTo(page, '.page-actions select');
  await page.press('Home');
  for (let i = 0; i < 3; i++) await page.press('ArrowDown');
  await page.waitFor(() => location.hash.includes('range=last%2090%20days'), '90-day range');
  await page.settled();
  await tabTo(page, '.tile .table-action button[tabindex="0"]');
  await page.press('ArrowRight');
  await page.press('ArrowRight');
  assert.ok(await page.eval(() => document.activeElement.closest('.drill-cell')), 'the Revenue measure is reachable');
  let opener = await page.active();
  await page.press('Enter');
  await page.waitFor(() => document.querySelector('.side-panel'), 'value actions');
  await assertAccessible(page, [['dialog', 'Value'], ['button', 'Drill']]);
  if (crossFilter) {
    await assertAccessible(page, [['button', 'Filter'], ['button', 'Exclude']]);
    await activate(page, 'Filter');
    await page.waitFor(() => document.querySelector('.dashboard-picks button'), 'the active product filter');
    await page.settled();
    assert.match(await page.text('.dashboard-picks'), /sales.product/);
    await tabTo(page, '.drill-cell button');
    opener = await page.active();
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('.side-panel'), 'filtered value actions');
  } else {
    const actions = await page.texts('.side-panel button');
    assert.ok(!actions.includes('Filter') && !actions.includes('Exclude'), 'no cross-filter actions');
  }
  await activate(page, 'Drill');
  await page.waitFor(() => document.querySelector('.side-panel li button:enabled'), 'drill choices');
  await assertAccessible(page, [['dialog', 'Drill'], ['button', 'Detail rows']]);
  await activate(page, 'Detail rows');
  await page.waitFor(() => document.querySelector('.side-panel tbody tr'), 'order lines');
  assert.ok((await page.texts('.side-panel th')).includes('Order number'));
  await page.press('Escape');
  await page.waitFor(() => !document.querySelector('.side-panel'), 'panel dismissal');
  await page.waitFor(() => document.activeElement.closest('.drill-cell'), 'focus returns to the measure');
  assert.equal(await page.active(), opener);
  assert.equal(page.requests.slice(since).filter(r => r.method === 'PUT').length, 0);
}
