import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePixels } from '../ui/demo/pixels.mjs';

const frame = () => ({ data: new Uint8Array(400), width: 10, height: 10 });

test('demo reference tolerates raster noise but detects a changed region', () => {
  const before = frame();
  const after = frame();
  const compare = () => comparePixels(after, before, { tolerance: 18, maxFraction: 0.01 });
  after.data.fill(18);
  assert.equal(compare().changed, 0);
  after.data.fill(200, 0, 4);
  assert.deepEqual(compare(), { changed: 1, fraction: 0.01, ok: true });
  after.data[398] = 19;
  assert.equal(compare().ok, false);
});

test('a differently shaped or truncated reference cannot pass a visual check', () => {
  assert.throws(() => comparePixels(frame(), { ...frame(), width: 20, height: 5 }), /dimension mismatch/);
  assert.throws(() => comparePixels(frame(), { ...frame(), data: new Uint8Array(399) }), /length/);
});
