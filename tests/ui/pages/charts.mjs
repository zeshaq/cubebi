// The drawings of the demo dashboard, as a Viewer (plan 2.6 package 1): each has a role and a name for assistive technology
// that says what is drawn and holds no value of the data, and each still answers the mouse with its tooltip.
import { fits, showsTheme } from '../shell.mjs';

const DEMO = 'Sales overview';
// The tiles that are drawings: the name of the drawing, and what the tooltip of a mark looks like.
const DRAWINGS = [
  ['Revenue by channel', 'Line chart: Revenue by Channel per month, 4 series', /^[A-Z][a-z]{2} \d{4} .*\$[\d,.]+/],
  ['Revenue by category', 'Bar chart: Revenue by Category', /^\S.* Revenue ?\$[\d,.]+$/],
  ['Quarterly revenue by segment', 'Stacked column chart: Revenue by Segment per quarter, 3 series', /^Q[1-4] \d{4} .*\$[\d,.]+/],
  ['Orders by channel', 'Donut chart: Orders by Channel, 4 slices', /^\S.* [\d,]+ · \d+\.\d%$/],
  ['Return rate by country', 'Bar chart: Return rate by Country', /^\S.* Return rate ?\d+\.\d%$/],
];

async function openDemo(page) {
  await page.goto('#/dashboards');
  await page.click('.link-card', `${DEMO} Demo dashboard on the seeded retail data. 7 tiles`);
  await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the dashboard', { args: [DEMO] });
  await page.settled();
}

export default async function charts(t) {
  await t.check('every drawing has a role and a name with its type and titles, and no value of the data', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    const found = await page.eval(() => [...document.querySelectorAll('.tile')].filter((e) => e.querySelector('[role=img]')).map((e) => {
      const all = [...e.querySelectorAll('[role=img]')];
      return {
        tile: e.querySelector('.tile-title').innerText,
        names: all.map((d) => d.getAttribute('aria-label')),
        drawn: all.every((d) => d.querySelectorAll('svg path').length > 3),
        // What is written in the drawing: the legend's names, the axes' labels, the values beside the marks.
        texts: [...e.querySelectorAll('svg text')].map((x) => x.textContent.trim()).filter((x) => x.length > 1),
      };
    }));
    t.equal(found.map((f) => [f.tile, ...f.names]), DRAWINGS.map(([tile, name]) => [tile, name]), 'the drawings and their names');
    t.equal(found.filter((f) => !f.drawn).map((f) => f.tile), [], 'the drawings without marks');
    t.ok(found.every((f) => f.texts.length > 2), 'a drawing without texts, so its name could not be compared');
    t.equal(found.flatMap((f) => f.texts.filter((x) => f.names[0].includes(x)).map((x) => `${f.tile}: ${x}`)), [], 'the values in the names');
    await showsTheme(t, page);
    await fits(t, page);
    await page.mouseAway();
    await t.shot(page, 'dashboard');
  });

  await t.check('a mark of every drawing has its tooltip', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    for (const [tile, , wanted] of DRAWINGS) {
      // The largest coloured shape of the drawing (the greys are axes and lines), and a point of it that the mouse reaches.
      const at = await page.waitFor((name) => {
        const box = [...document.querySelectorAll('.tile')].find((e) => e.querySelector('.tile-title').innerText === name);
        box.scrollIntoView({ block: 'center' });
        const coloured = (c) => { const n = (c.match(/[\d.]+/g) || []).map(Number); return n.length === 3 && Math.max(...n) - Math.min(...n) > 40; };
        const size = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
        const marks = [...box.querySelectorAll('[role=img] svg path')].filter((e) => { const s = getComputedStyle(e); return coloured(s.fill) || coloured(s.stroke); });
        const mark = marks.sort((a, b) => size(b) - size(a))[0];
        if (!mark) return null;
        if (!coloured(getComputedStyle(mark).fill)) {
          const p = mark.getPointAtLength(mark.getTotalLength() / 2).matrixTransform(mark.getScreenCTM());
          return { x: p.x, y: p.y };
        }
        const r = mark.getBoundingClientRect();
        for (let i = 1; i < 20; i += 1) {
          for (let j = 1; j < 20; j += 1) {
            const p = { x: r.left + (r.width * i) / 20, y: r.top + (r.height * j) / 20 };
            if (document.elementFromPoint(p.x, p.y) === mark) return p;
          }
        }
        return null;
      }, `a mark in ${tile}`, { args: [tile] });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      const text = await page.waitFor((name) => {
        const box = [...document.querySelectorAll('.tile')].find((e) => e.querySelector('.tile-title').innerText === name);
        const tip = [...box.querySelectorAll('[role=img] > div')].find((e) => !e.querySelector('svg') && getComputedStyle(e).visibility !== 'hidden' && e.innerText.trim());
        return tip && tip.innerText.replace(/\s+/g, ' ').trim();
      }, `the tooltip of ${tile}`, { args: [tile] });
      t.ok(wanted.test(text), `the tooltip of ${tile} reads "${text}"`);
    }
    await page.mouseAway();
  });
}
