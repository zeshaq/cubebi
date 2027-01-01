// The caller destroys this page after one capture. All data comes from the
// print route. Limit rows after it lays out the data and before rasterising.
export async function capture(page, format, selector, tiles) {
  const timeout = 10000;
  const target = page.locator(selector);
  await target.waitFor({ state: 'visible', timeout });
  await page.waitForFunction(
    () => document.fonts.status === 'loaded' && !document.querySelector('.skeleton, [aria-busy="true"]'),
    null,
    { timeout },
  );
  const data = await target.evaluate(
    (element, { format, tiles }) => {
      const paper = element.closest('.paper');
      // A tab or filter may have been removed between requesting and rendering the file.
      // Do not deliver the fallback view under the original selection.
      if (!paper || paper.querySelector('[role="alert"], [data-chart="failed"], [data-view-notice]')) throw Error();
      if (format === 'csv') {
        // Match the entire visible selection before reading any Cube answers.
        const remaining = new Set(tiles.map(String));
        const selected = [];
        for (const section of paper.querySelectorAll('section[data-tile]')) {
          if (!section.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          const box = section.getBoundingClientRect();
          if (!box.width || !box.height) continue;
          const id = section.getAttribute('data-tile');
          if (!remaining.delete(id) || typeof section.cubebiReadCsv !== 'function') throw Error();
          selected.push({ itemId: Number(id), section });
        }
        if (remaining.size || selected.length !== tiles.length) throw Error();
        selected.sort((a, b) => a.itemId - b.itemId);

        // Bound the actual JSON, including escapes and UTF-8, before it leaves the page.
        const encoder = new TextEncoder();
        let available = 10 * 1024 * 1024 - 2; // Array brackets.
        const entries = [];
        for (const { itemId, section } of selected) {
          const csv = section.cubebiReadCsv();
          if (
            typeof csv !== 'string' ||
            csv.length > available ||
            !csv.startsWith('\uFEFF"') ||
            !csv.endsWith('\r\n')
          )
            throw Error();
          // A quoted heading can itself contain commas, escaped quotes or line breaks.
          let hasHeading = false;
          let start = 1;
          for (;;) {
            if (csv[start] !== '"') throw Error();
            let end = csv.indexOf('"', start + 1);
            while (end !== -1 && csv[end + 1] === '"') end = csv.indexOf('"', end + 2);
            if (end === -1) throw Error();
            if (end > start + 1) hasHeading = true;
            if (csv.startsWith('\r\n', end + 1)) break;
            if (csv[end + 1] !== ',') throw Error();
            start = end + 2;
          }
          if (!hasHeading) throw Error();
          const entry = JSON.stringify({ itemId, csv });
          if (entry.length > available) throw Error();
          available -= encoder.encode(entry).length + (entries.length ? 1 : 0);
          if (available < 0) throw Error();
          entries.push(entry);
        }
        return '[' + entries.join(',') + ']';
      }
      if (element !== paper) {
        // Keep the simulated identity notice, including in a tile image.
        const context = paper.querySelector(':scope > p[role="status"]');
        paper.replaceChildren(...(context ? [context] : []), element);
      }
      const limit = format === 'png' ? 100 : 500;
      for (const table of paper.querySelectorAll('.result-table')) {
        const rows = [...table.querySelectorAll('tbody tr[data-line]')];
        if (rows.length <= limit) continue;
        rows.slice(limit).forEach((row) => row.remove());
        const notice = document.createElement('p');
        notice.textContent = 'Showing the first ' + limit + ' rows. More rows match.';
        table.append(notice);
      }
    },
    { format, tiles },
  );
  if (format === 'csv') return Buffer.from(data, 'utf8');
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
