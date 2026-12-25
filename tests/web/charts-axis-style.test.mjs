// styleAxes (plan 2.6 S2): axis titles, range, formatting and reference lines on a fresh cartesian() option.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { fitDrawing } = await import(new URL('../../web/client/src/components/charts/fitDrawing.js', import.meta.url).href);
const { cartesian } = await import(new URL('../../web/client/src/components/charts/cartesian.js', import.meta.url).href);
const { styleAxes } = await import(new URL('../../web/client/src/components/charts/axisStyle.js', import.meta.url).href);
const pal = JSON.parse(readFileSync(new URL('fixtures/charts/palettes.json', import.meta.url), 'utf8')).light;
const META = { format: 'currency' };

const make = (over = {}) => cartesian({
  categories: ['Jan', 'Feb'],
  series: [{ name: 'Revenue', meta: META, as: over.as || 'bar', data: [1200, 3400] }],
  pal, bars: over.as !== 'line', horizontal: over.horizontal, stacked: over.stacked,
});
const styled = (over = {}, options = {}, meta = META, percent = false) => styleAxes(make(over), options, pal, meta, percent);

test('titles go to the category and value axes, in either orientation, and the same option is returned', () => {
  const option = make();
  assert.equal(styleAxes(option, { category: { title: 'Month' }, value: { title: 'Revenue' } }, pal, META), option);
  assert.equal(option.xAxis.name, 'Month');
  assert.equal(option.yAxis.name, 'Revenue');
  const h = styled({ horizontal: true }, { category: { title: 'Month' }, value: { title: 'Revenue' } });
  assert.equal(h.yAxis.name, 'Month');
  assert.equal(h.xAxis.name, 'Revenue');
  const bare = styled({}, {});
  assert.equal(bare.xAxis.name, undefined);
  assert.equal(bare.yAxis.name, undefined);
});

test('explicit min/max apply to a line; a bar or stack ignores a bound that excludes zero', () => {
  const line = styled({ as: 'line' }, { value: { min: 10, max: 100 } });
  assert.equal(line.yAxis.min, 10); assert.equal(line.yAxis.max, 100);
  const bar = styled({}, { value: { min: 10, max: 100 } });
  assert.equal(bar.yAxis.min, undefined); assert.equal(bar.yAxis.max, 100);
  const barNeg = styled({}, { value: { min: -5, max: -1 } });
  assert.equal(barNeg.yAxis.min, -5); assert.equal(barNeg.yAxis.max, undefined);
  const stacked = styled({ stacked: true }, { value: { min: 5, max: 100 } });
  assert.equal(stacked.yAxis.min, undefined);
  const only = styled({ as: 'line' }, { value: { max: 50 } });
  assert.equal(only.yAxis.max, 50); assert.equal(only.yAxis.min, undefined);
});

test('formatting honours decimals and short, defaulting to short from 10,000 as cartesian does', () => {
  const plain = styled({ as: 'line' }, { value: { decimals: 2, short: false } }, {});
  assert.equal(plain.yAxis.axisLabel.formatter(1.5), '1.50');
  assert.equal(plain.yAxis.axisLabel.formatter(12345), '12,345.00');
  const short = styled({ as: 'line' }, { value: { decimals: 0, short: true } }, {});
  assert.equal(short.yAxis.axisLabel.formatter(12345), '12K');
  assert.equal(styled({ as: 'line' }, {}, {}).yAxis.axisLabel.formatter(12345), '12.3K');
  assert.equal(styled({ as: 'line' }, { value: { decimals: 0 } }).yAxis.axisLabel.formatter(1234.56), '$1,235');
});

test('reference lines: up to 5, dashed 1.5px, muted, labelled, on the value axis, stretching explicit bounds', () => {
  const option = styled({ as: 'line' }, {
    value: { min: 0, max: 100 },
    referenceLines: [{ value: 120, label: 'Target' }, { value: -5, label: 'Floor' }, { value: 1 }, { value: 2 }, { value: 3 }, { value: 4 }],
  }, {});
  assert.equal(option.yAxis.min, -5); assert.equal(option.yAxis.max, 120);
  assert.equal(option.yAxis.show, true);
  const mark = option.series[0].markLine;
  assert.equal(mark.data.length, 5);
  assert.equal(mark.lineStyle.type, 'dashed'); assert.equal(mark.lineStyle.width, 1.5);
  assert.equal(mark.lineStyle.color, pal.ink2);
  assert.equal(mark.data[0].yAxis, 120); assert.equal(mark.data[0].name, 'Target');
  assert.match(mark.data[0].label.formatter({ value: 120 }), /Target/);
  assert.match(mark.data[0].label.formatter({ value: 120 }), /120/);
  assert.equal(mark.data[1].yAxis, -5);
  const h = styled({ horizontal: true }, { referenceLines: [{ value: 9, label: 'T' }] });
  assert.equal(h.series[0].markLine.data[0].xAxis, 9);
  assert.equal('yAxis' in h.series[0].markLine.data[0], false);
  assert.equal(styled({ as: 'line' }, {}).series[0].markLine, undefined);
});

test('percent: 0..100% axis, bounds and reference lines ignored, titles kept', () => {
  const option = styled({}, {
    category: { title: 'Month' }, value: { title: 'Share', min: 10, max: 90, decimals: 1 },
    referenceLines: [{ value: 50, label: 'Half' }],
  }, META, true);
  assert.equal(option.xAxis.name, 'Month'); assert.equal(option.yAxis.name, 'Share');
  assert.equal(option.yAxis.min, 0); assert.equal(option.yAxis.max, 100);
  assert.equal(option.series[0].markLine, undefined);
  assert.equal(option.yAxis.axisLabel.formatter(50), '50.0%');
  assert.equal(styled({}, {}, {}, true).yAxis.axisLabel.formatter(25), '25%');
});

test('a reference outside the data expands an automatic range without hiding zero', () => {
  const { yAxis } = styled({}, { referenceLines: [{ value: -50 }, { value: 4000 }] });
  assert.equal(yAxis.min({ min: 1200, max: 3400 }), -50);
  assert.equal(yAxis.max({ min: 1200, max: 3400 }), 4000);
  assert.equal(yAxis.min({ min: -100, max: 5000 }), undefined);
  assert.equal(yAxis.max({ min: -100, max: 5000 }), undefined);
});

test('short plots reduce vertical ticks without changing explicit bounds, titles or formats', () => {
  const full = styled({ as: 'line' }, { category: { title: 'Month' }, value: { min: 10, max: 100, decimals: 2 } });
  const compact = fitDrawing(full, 120);
  assert.ok(compact.media.every(rule => rule.option.yAxis.splitNumber === 2));
  assert.deepEqual(compact.yAxis, { ...full.yAxis, nameGap: 16, nameTruncate: { maxWidth: 52 } });
  assert.equal(compact.xAxis, full.xAxis);
  assert.ok(fitDrawing(full, 300).media.every(rule => rule.option.yAxis.splitNumber === 5));
  assert.equal(full.yAxis.splitNumber, undefined);
});

test('resize limits affect only drawn strings and preserve the underlying categories and formatter', () => {
  for (const horizontal of [false, true]) {
    const option = make({ horizontal });
    const category = horizontal ? 'yAxis' : 'xAxis';
    const value = horizontal ? 'xAxis' : 'yAxis';
    const drawing = fitDrawing(option, 120);
    assert.equal(drawing[category].data, option[category].data);
    assert.equal(drawing[value].axisLabel.formatter, option[value].axisLabel.formatter);
    assert.equal(option[category].axisLabel.width, undefined);
    for (const { option: overrides } of drawing.media) {
      assert.equal(overrides[category].axisLabel.overflow, 'truncate');
      assert.equal(overrides[value].axisLabel, undefined);
    }
  }
});
