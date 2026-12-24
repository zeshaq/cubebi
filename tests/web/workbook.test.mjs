import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveTab, workbookRows } from '../../web/client/src/components/workbook.js';
import { requestFor } from '../../web/client/src/components/folders.js';

test('only current reports in the workbook appear in saved order', () => {
  const folder = { id: 3, tabs: [7, 4, 5, 6] };
  const reports = [{ id: 6, folder_id: 3 }, { id: 4, folder_id: 9 }, { id: 7, folder_id: 3 }];
  assert.deepEqual(workbookRows(folder, reports), [reports[2], reports[0]]);
});

test('adjacent tab moves preserve membership and leave the previous order intact', () => {
  const ids = Object.freeze([4, 2, 6]);
  assert.deepEqual(moveTab(ids, 1, -1), [2, 4, 6]);
  assert.deepEqual(moveTab(ids, 1, 1), [4, 6, 2]);
  assert.equal(moveTab(ids, 0, -1), ids);
  assert.equal(moveTab(ids, 2, 1), ids);
});

test('workbooks inherit the selected parent on creation', () => {
  const request = requestFor({ act: 'create', folderId: 5, name: ' Sales ', workbook: true });
  assert.deepEqual(request.body, { name: 'Sales', parent_id: 5, workbook: true });
});
