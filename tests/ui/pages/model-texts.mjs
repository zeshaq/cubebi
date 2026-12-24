// The texts of the data model page (#/model, plan 3.2 package 1, task 3.5.5), as a Developer: every view and every member
// it lists shows a description. tests/cube/model-descriptions.test.mjs holds the texts themselves to their rules; this
// check sees that they come through Cube and are on the page. The page's other checks are in model.mjs.
import { fits } from '../shell.mjs';

const USER = 'demo-developer';
// One text of each kind, as a person reads it: a view's own, and one a member has from its cube.
const SALES = 'Revenue, units, cost and margin at order-line grain, by date, product, channel, order status and customer attributes.';
const REVENUE = 'Quantity times unit price, net of line discounts, for orders of every status.';
const COLUMNS = ['Name', 'Member', 'Type', 'Description', 'Where used'];

/** What the page lists: per view its name, its description, and per member the name, the description and the headings. */
const listed = (page) => page.eval(() => [...document.querySelectorAll('.model-view')].map((v) => ({
  view: v.querySelector('h2 code').innerText.trim(),
  text: v.querySelector(':scope > p')?.innerText.trim() ?? '',
  headings: [...v.querySelectorAll('thead tr')].map((r) => [...r.cells].map((c) => c.innerText.trim())),
  members: [...v.querySelectorAll('tbody tr')].map((r) => ({ name: r.cells[1].innerText.trim(), text: r.cells[3].innerText.trim() })),
})));

export default async function modelTexts(t) {
  await t.check('every view and every member shows a description', async () => {
    const page = await t.page(USER);
    await page.goto('#/model');
    const views = await listed(page);
    t.equal(views.map((v) => v.view).sort(), ['orders_overview', 'sales'], 'the views');
    for (const v of views) {
      t.equal(v.headings, [COLUMNS, COLUMNS], `the headings of ${v.view}: measures and dimensions`);
      t.ok(v.members.length > 0, `${v.view} lists no member`);
      t.ok(v.text, `${v.view} shows no description`);
      t.equal(v.members.filter((m) => !m.text).map((m) => m.name), [], `the members of ${v.view} without a description`);
    }
    const sales = views.find((v) => v.view === 'sales');
    t.equal(sales.text, SALES, 'the description of sales');
    t.equal(sales.members.find((m) => m.name === 'sales.revenue')?.text, REVENUE, 'the description of sales.revenue');
    await fits(t, page);
    await t.shot(page, 'texts');
  });
}
