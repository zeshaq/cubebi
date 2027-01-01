import test from 'node:test';
import assert from 'node:assert/strict';
import { fileForm, fileState, visibleCharts } from '../../web/client/src/components/dashboardAttachment.js';
import { summaryForm, summaryState } from '../../web/client/src/components/dashboardSummary.js';

const sources = [{ itemId: 2, reportId: 12, version: 3 }];
const projection = { dashboard: { title: 'Sales' }, sources };
const data = { filesEnabled: true, emailEnabled: true, delivery: { email: true } };
const saved = { ...data, delivery: { email: true, fileId: 17, fileFormat: 'pdf' } };

test('ordinary reminders and Inbox-only schedules omit file fields even on older responses', () => {
  for (const result of [data, {}, { delivery: { email: true } },
    { ...data, filesEnabled: false, delivery: { fileFormat: null, fileId: null } }]) {
    const draft = fileForm(result);
    assert.equal(draft.format, null);
    const state = fileState(result, draft, null, !!result.delivery?.email);
    assert.deepEqual(state.put, {});
    assert.deepEqual(state.now, {});
  }
});

test('new attachments require email and send only the format and readable sources', () => {
  for (const format of ['pdf', 'png']) {
    const draft = { ...fileForm(data), format };
    const choice = fileState(data, draft, projection, true);
    assert.deepEqual(choice.put, { file: { format, sources } });
    assert.equal(choice.changed, true);
    assert.equal(choice.now, null);
    assert.equal(fileState(data, draft, projection, false).put, null);
    assert.equal(fileState(data, draft, null, true).put, null);
  }
});

test('saved file and private AI summary retain separate approvals on save and run', () => {
  const result = { ...saved, aiEnabled: true, aiProvider: 'openai', rowLimit: 10,
    delivery: { ...saved.delivery, summaryId: 23, aiProvider: 'openai' } };
  const ai = summaryState(result, summaryForm(result), projection);
  const draft = fileForm(result);
  const file = fileState(result, draft, projection, true);
  assert.deepEqual({ ...ai.put, ...file.put }, {
    summaryId: 23, summary: projection, fileId: 17, file: { format: 'pdf', sources },
  });
  assert.deepEqual({ ...ai.now, ...file.now }, { summaryId: 23, fileId: 17 });
  const changed = fileState(result, { ...draft, format: 'png' }, projection, true);
  assert.deepEqual(changed.put, { fileId: 17, file: { format: 'png', sources } });
  assert.equal(changed.now, null);
});

test('lost availability blocks attachments but allows guarded removal with or without reminders', () => {
  const draft = fileForm(saved);
  for (const [result, preview] of [[saved, null], [saved, { sources: [] }],
    [{ ...saved, filesEnabled: false }, projection], [{ ...saved, emailEnabled: false }, projection]]) {
    const blocked = fileState(result, draft, preview, true);
    assert.equal(blocked.put, null);
    assert.equal(blocked.now, null);
    const off = fileState(result, { ...draft, format: null }, preview, result.emailEnabled);
    assert.deepEqual(off.put, { fileId: 17, file: null });
    assert.equal(off.now, null);
  }
});

test('Refresh cannot adopt a different approval or silently remove one', () => {
  const replaced = { ...saved, delivery: { ...saved.delivery, fileId: 18 } };
  const switched = { ...saved, delivery: { ...saved.delivery, fileFormat: 'png' } };
  for (const [before, after] of [[saved, data], [data, saved], [saved, replaced], [saved, switched]]) {
    const state = fileState(after, { ...fileForm(before), format: null }, projection, true);
    assert.equal(state.stale, true);
    assert.equal(state.put, null);
    assert.equal(state.now, null);
  }
});

test('unsupported formats cannot run or save until explicitly changed or removed', () => {
  for (const fileFormat of ['zip', null, '']) {
    const result = { ...saved, delivery: { ...saved.delivery, fileFormat } };
    const draft = fileForm(result);
    const state = fileState(result, draft, projection, true);
    assert.equal(state.put, null);
    assert.equal(state.now, null);
    assert.deepEqual(fileState(result, { ...draft, format: null }, null, false).put,
      { fileId: 17, file: null });
  }
});

test('CSV approvals track only rendered chart IDs, including nested and default tabs', () => {
  const items = [2, 4, 5].map(id => ({ id, report: { name: 'Chart ' + id } }));
  const chart = id => ({ id: 'tile-' + id, type: 'chart' });
  const nested = { type: 'tabs', id: 'inner', tabs: [
    { id: 'd', widgets: [{...chart(4), title:'Top cities'}] }, { id: 'e', widgets: [chart(5)] },
  ] };
  const board = { items, layout: { widgets: [{ type: 'tabs', id: 'root', tabs: [
    { id: 'a', widgets: [{ type:'text' }] }, { id: 'b', widgets: [{ type:'grid', widgets:[nested, chart(2)] }] },
  ] }] } };
  assert.deepEqual(visibleCharts(board, new Map()), []);
  assert.deepEqual(visibleCharts({ items }).map(tile => tile.id), [2,4,5]);
  const selected = visibleCharts(board, new Map([['root','b']]));
  assert.deepEqual(selected, [{id:2,name:'Chart 2'}, {id:4,name:'Top cities'}]);
  const result = { ...data, delivery:{ email:true, fileId:22, fileFormat:'csv', fileTiles:[2,4] } };
  const draft = fileForm(result);
  const sources = items.map(({ id }) => ({itemId:id,reportId:id,version:1}));
  const choice = charts => fileState(result, draft, {sources}, true, charts);
  assert.deepEqual(choice(selected).now, {fileId:22});
  assert.deepEqual(choice(selected).put, {fileId:22, file:{format:'csv', sources, tiles:[2,4]}});
  const switched = choice(visibleCharts(board, new Map([['root','b'],['inner','e']])));
  assert.equal(switched.now, null);
  assert.equal(switched.differentTiles, true);
  assert.deepEqual(switched.put.file.tiles, [2,5]);
  assert.equal(choice([]).put, null);
  assert.equal(fileState(data, { ...fileForm(data), format: 'csv' }, {sources}, false, selected).put, null);
  assert.deepEqual(fileState(result, { ...draft, format:null }, null, false).put, {fileId:22,file:null});
});
