// The caller destroys this page after one capture. All data comes from the
// print route. Limit rows after it lays out the data and before rasterising.
export async function capture(page, format, selector) {
  const timeout = 10000;
  const target = page.locator(selector);
  await target.waitFor({ state: 'visible', timeout });
  await page.waitForFunction(
    () => document.fonts.status === 'loaded' && !document.querySelector('.skeleton, [aria-busy="true"]'),
    null,
    { timeout },
  );
  await target.evaluate(
    (element, limit) => {
      const paper = element.closest('.paper');
      // A tab or filter may have been removed between requesting and rendering the file.
      // Do not deliver the fallback view under the original selection.
      if (!paper || paper.querySelector('[role="alert"], [data-chart="failed"], [data-view-notice]')) throw Error();
      if (element !== paper) {
        // Keep the simulated identity notice, including in a tile image.
        const context = paper.querySelector(':scope > p[role="status"]');
        paper.replaceChildren(...(context ? [context] : []), element);
      }
      for (const table of paper.querySelectorAll('.result-table')) {
        const rows = [...table.querySelectorAll('tbody tr[data-line]')];
        if (rows.length <= limit) continue;
        rows.slice(limit).forEach((row) => row.remove());
        const notice = document.createElement('p');
        notice.textContent = 'Showing the first ' + limit + ' rows. More rows match.';
        table.append(notice);
      }
    },
    format === 'png' ? 100 : 500,
  );
  const paper = page.locator('.paper');
  const box = await paper.boundingBox();
  if (!box || box.width > 1120 || box.height > (format === 'png' ? 8000 : 40000)) throw Error();
  const output =
    format === 'png'
      ? await paper.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', timeout })
      : await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout });
  if (!output.length || output.length > 10 * 1024 * 1024) throw Error();
  return output;
}
