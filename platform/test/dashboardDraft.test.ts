import { describe, expect, it } from 'vitest';
import { acceptDashboard } from '../src/dashboardFormat.js';
import { draftChange } from '../src/dashboardDraft.js';
import { HttpError } from '../src/errors.js';

const uid = '78715d81-0997-4090-a405-4b26ebfb1782';
const document = acceptDashboard({
  formatVersion: 1,
  title: 'Sample',
  description: '',
  settings: { crossFilter: false, dateRange: null, timeZone: null },
  widgets: [
    { id: 'tile-41', type: 'chart', report: uid, position: { x: 0, y: 0, w: 6, h: 4 } },
    { id: 'tile-42', type: 'chart', report: uid, position: { x: 6, y: 0, w: 6, h: 4 } },
  ],
});
const grouped = acceptDashboard({
  formatVersion: 1,
  title: 'Sample',
  description: '',
  settings: { crossFilter: false, dateRange: null, timeZone: null },
  widgets: [
    {
      id: 'group',
      type: 'grid',
      position: { x: 0, y: 0, w: 12, h: 5 },
      widgets: [{ id: 'tile-41', type: 'chart', report: uid, position: { x: 0, y: 0, w: 6, h: 4 } }],
    },
  ],
});

function refused(status: number, run: () => unknown): void {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).status).toBe(status);
    return;
  }
  throw new Error(`expected HttpError ${status}`);
}

describe('draftChange metadata', () => {
  it('updates title, description and date range without changing the widgets or the input', () => {
    const changed = draftChange(41, document, {
      method: 'PUT',
      path: '/api/dashboards/41',
      body: { name: 'Renamed', description: 'About', date_range: 'last 7 days' },
    });
    expect(changed).toMatchObject({ title: 'Renamed', description: 'About', settings: { dateRange: 'last 7 days' } });
    expect(changed.widgets).toEqual(document.widgets);
    expect(document).toMatchObject({ title: 'Sample', description: '', settings: { dateRange: null } });
  });

  it('normalizes an empty date range to null', () => {
    expect(
      draftChange(41, document, {
        method: 'PUT',
        path: '/api/dashboards/41',
        body: { name: 'Renamed', description: '', date_range: '' },
      }),
    ).toMatchObject({ title: 'Renamed', description: '', settings: { dateRange: null } });
  });

  it.each([
    { description: '', date_range: null, name: '' },
    { description: 'x' },
    { description: '', date_range: null, name: 1 },
    { name: 'x', description: null, date_range: null },
    { description: '', name: 'x', date_range: 7 },
    { description: '', date_range: null, name: 'x', folder_id: 1 },
    { name: 'x', layout: { crossFilter: true, widgets: [] } },
  ])('refuses an invalid metadata body %j', (body) => {
    refused(400, () => draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41', body }));
  });
});

describe('draftChange layout', () => {
  it('applies a layout through applyLayout, keeping each tile report', () => {
    const changed = draftChange(41, document, {
      method: 'PUT',
      path: '/api/dashboards/41',
      body: {
        layout: {
          crossFilter: true,
          widgets: [
            { id: 'tile-42', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 } },
            { id: 'tile-41', type: 'chart', position: { x: 6, y: 0, w: 6, h: 4 } },
          ],
        },
      },
    });
    expect(changed.settings.crossFilter).toBe(true);
    expect(changed.widgets).toMatchObject([
      { id: 'tile-42', report: uid },
      { id: 'tile-41', report: uid },
    ]);
  });

  it('refuses a layout naming a report or an unknown tile', () => {
    const base = { method: 'PUT', path: '/api/dashboards/41' } as const;
    refused(400, () =>
      draftChange(41, document, {
        ...base,
        body: {
          layout: {
            crossFilter: false,
            widgets: [{ id: 'tile-41', type: 'chart', report: uid, position: { x: 0, y: 0, w: 6, h: 4 } }],
          },
        },
      }),
    );
    refused(409, () =>
      draftChange(41, document, {
        ...base,
        body: {
          layout: {
            crossFilter: false,
            widgets: [{ id: 'tile-99', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 } }],
          },
        },
      }),
    );
  });
});

describe('draftChange order and width', () => {
  it('reorders with the current widths through repack', () => {
    const changed = draftChange(41, document, {
      method: 'PUT',
      path: '/api/dashboards/41/order',
      body: { itemIds: [42, 41] },
    });
    expect(changed.widgets).toMatchObject([
      { id: 'tile-42', position: { x: 0, y: 0, w: 6 } },
      { id: 'tile-41', position: { x: 6, y: 0, w: 6 } },
    ]);
  });

  it.each([{ itemIds: [] }, { itemIds: [41] }, { itemIds: [41, 41] }, { itemIds: [41, 99] }])(
    'refuses an order that is not the current tiles %j',
    (body) => refused(400, () => draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/order', body })),
  );

  it('refuses an order body with another key', () => {
    refused(400, () =>
      draftChange(41, document, {
        method: 'PUT',
        path: '/api/dashboards/41/order',
        body: { itemIds: [41, 42], extra: 1 },
      }),
    );
  });

  it('refuses a non-array or bad-id order with 400', () => {
    refused(400, () =>
      draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/order', body: { itemIds: '41' } }),
    );
    refused(400, () =>
      draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/order', body: { itemIds: [41, 0] } }),
    );
    refused(400, () => draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/order', body: {} }));
  });

  it('changes a tile width through repack, treating only exactly 2 as wide', () => {
    const wide = draftChange(41, document, {
      method: 'PUT',
      path: '/api/dashboards/41/items/41',
      body: { width: 2 },
    });
    expect(wide.widgets).toMatchObject([
      { id: 'tile-41', position: { x: 0, y: 0, w: 12 } },
      { id: 'tile-42', position: { x: 0, y: 4, w: 6 } },
    ]);
    refused(400, () =>
      draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/items/41', body: { width: 3 } }),
    );
  });

  it('refuses a width for a missing tile and invalid width bodies', () => {
    refused(404, () =>
      draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/items/99', body: { width: 2 } }),
    );
    refused(400, () => draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/items/41', body: {} }));
    refused(400, () =>
      draftChange(41, document, { method: 'PUT', path: '/api/dashboards/41/items/41', body: { width: 2, extra: 1 } }),
    );
  });

  it('refuses legacy width and order changes for grouped tiles', () => {
    refused(400, () =>
      draftChange(41, grouped, { method: 'PUT', path: '/api/dashboards/41/items/41', body: { width: 2 } }),
    );
    refused(400, () =>
      draftChange(41, grouped, { method: 'PUT', path: '/api/dashboards/41/order', body: { itemIds: [41] } }),
    );
  });
});

describe('draftChange removal', () => {
  it('removes a tile and a grouped tile through withoutTiles', () => {
    expect(draftChange(41, document, { method: 'DELETE', path: '/api/dashboards/41/items/41' }).widgets).toMatchObject([
      { id: 'tile-42' },
    ]);
    const removed = draftChange(41, grouped, { method: 'DELETE', path: '/api/dashboards/41/items/41' });
    expect(removed.widgets).toMatchObject([{ id: 'group', widgets: [], position: { h: 3 } }]);
  });

  it('refuses deletion of a missing tile', () => {
    refused(404, () => draftChange(41, document, { method: 'DELETE', path: '/api/dashboards/41/items/99' }));
  });
});

describe('draftChange request shape', () => {
  it.each([
    null,
    [[]],
    { method: 'PUT', path: '/api/dashboards/41' },
    { method: 'PUT', path: '/api/dashboards/41', body: { name: 'x', description: '', date_range: null }, extra: 1 },
    { method: 'put', path: '/api/dashboards/41', body: { name: 'x', description: '', date_range: null } },
    { method: 'GET', path: '/api/dashboards/41' },
    { method: 'POST', path: '/api/dashboards/41/items', body: { report_id: 1, width: 1 } },
    { method: 'PUT', path: '/api/dashboards/41/unknown', body: {} },
    { method: 'PUT', path: '/api/dashboards/42', body: { name: 'x', description: '', date_range: null } },
    { method: 'PUT', path: '/api/dashboards/041', body: { name: 'x', description: '', date_range: null } },
    { method: 'PUT', path: '/api/dashboards/41/', body: { name: 'x', description: '', date_range: null } },
    { method: 'PUT', path: '/api/dashboards/41/items/abc', body: { width: 2 } },
    { method: 'DELETE', path: '/api/dashboards/41/items/41', body: {} },
    { method: 'DELETE', path: '/api/dashboards/41/items/0' },
  ])('refuses %j', (change) => {
    refused(400, () => draftChange(41, document, change));
  });

  it('refuses a bad dashboard id', () => {
    refused(400, () =>
      draftChange(0, document, {
        method: 'PUT',
        path: '/api/dashboards/41',
        body: { name: 'x', description: '', date_range: null },
      }),
    );
  });
});
