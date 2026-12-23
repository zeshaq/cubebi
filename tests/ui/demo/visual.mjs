import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { comparePixels } from './pixels.mjs';

// Keep a small, human-viewable PNG of the whole page, including the last
// tile below the fold. Downsampling suppresses single-pixel raster noise.
export async function visual(page) {
  await page.eval(() => document.fonts.ready.then(() => true));
  const screenshot = await page.screenshot();
  const reference = new URL('./sales-overview.json', import.meta.url);
  const update = process.argv.includes('--record');
  const saved = update ? null : JSON.parse(readFileSync(reference, 'utf8'));
  const [current, expected] = await page.eval(async (actual, baseline) => {
    async function decode(url, scale) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + url;
      await image.decode();
      const canvas = document.createElement('canvas');
      const width = canvas.width = Math.ceil(image.width / scale);
      const height = canvas.height = Math.ceil(image.height / scale);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, width, height);
      return { width, height, data: Array.from(ctx.getImageData(0, 0, width, height).data),
        png: canvas.toDataURL().split(',')[1] };
    }
    return [await decode(actual, 8), baseline && await decode(baseline, 1)];
  }, screenshot.toString('base64'), saved?.png);
  if (update) {
    writeFileSync(reference, JSON.stringify({ png: current.png }) + '\n');
    return;
  }
  for (const image of [current, expected]) image.data = Uint8Array.from(image.data);
  const diff = comparePixels(current, expected, { tolerance: 18, maxFraction: 0.01 });
  console.log('Sales overview pixels changed:', diff.changed, '/', current.width * current.height);
  assert.ok(diff.ok, 'The demo has changed visually. Compare it with the reference before updating it.');
}
