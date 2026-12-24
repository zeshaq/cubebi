import assert from 'node:assert/strict';

const filtered = (query, member, value) => query.filters?.some(f =>
  f.member === member && f.operator === 'equals' && f.values?.[0] === value);

export async function retailJourney(page, loads) {
  await page.goto('#/dashboards/2');
  await page.click('.value-picker button', 'Choose values for sales.country');
  await page.click('.value-picker fieldset label', 'France');
  await page.click('.value-picker button', 'Close');
  await page.click('form[aria-label="Country"] button', 'Apply');
  await page.waitFor(() => location.hash.includes('f.country=equals~France'), 'applied country');
  await page.click('.canvas-time-grain [role=radio]', 'Quarter');
  await page.waitFor(() => location.hash.includes('g.grain=quarter'), 'quarterly grouping');
  await page.settled();
  const selection = loads.length;
  await page.click('.table-action button', 'Travel case');
  await page.click('.side-panel button', 'Filter');
  await page.waitFor(() => location.hash.includes('x.tile-9='), 'product cross-filter');
  await page.settled();
  const address = await page.eval(() => location.hash);
  const headline = q => q.timeDimensions?.[0]?.granularity === 'quarter' &&
    filtered(q, 'sales.country', 'France') && filtered(q, 'sales.product', 'Travel case');
  const original = loads.slice(selection).find(headline);
  assert.ok(original, 'country and product reach the quarterly headline');

  // Leave the page first so an in-memory choice cannot satisfy the URL check.
  await page.goto('#/home');
  const start = loads.length;
  await page.goto(address);
  assert.equal(await page.eval(() => location.hash), address);
  assert.equal(await page.text('.canvas-time-grain [role=radio][aria-checked=true]'), 'Quarter');
  assert.deepEqual(loads.slice(start).find(headline), original, 'copied address reproduces the headline query');
  assert.ok(loads.slice(start).some(q => q.dimensions?.includes('sales.product') &&
    filtered(q, 'sales.country', 'France') && !filtered(q, 'sales.product', 'Travel case')), 'the source keeps its other products');

  await page.click('.table-action button', 'Accessories');
  await page.waitFor(() => document.querySelector('.side-panel a[href^="#/dashboards/1?"]'), 'linked dashboard');
  const detail = loads.length;
  await page.click('.side-panel a', 'Open in Sales overview');
  await page.waitFor(() => location.hash === '#/dashboards/1?m.sales.category=Accessories', 'category detail');
  await page.settled();
  assert.ok(loads.slice(detail).some(q => q.dimensions?.includes('sales.product') && filtered(q, 'sales.category', 'Accessories')));
}
