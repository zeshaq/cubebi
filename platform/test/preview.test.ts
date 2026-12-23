import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';

describe('next five scheduled runs', () => {
  const app = new TestApp();
  const path = '/api/schedules/preview';
  beforeAll(() => app.start());
  beforeEach(() => app.reset());
  afterAll(() => app.stop());

  it.each([
    { every: 'hour', minute: 12 },
    { every: 'day', time: '08:45' },
    { every: 'week', days: [2, 5], time: '10:00' },
    { every: 'month', day: 31, time: '00:00' },
  ])('previews $every in the selected zone without writing', async (form) => {
    const response = await app.raw(await app.session('explorer'), 'POST', path, { ...form, timeZone: 'Asia/Dhaka' });
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const rows = response.body as { at: string; local: string }[];
    expect(rows).toHaveLength(5);
    let last = Date.now() - 5000;
    for (const row of rows) {
      expect(Date.parse(row.at)).toBeGreaterThan(last);
      expect(row.local).toContain('+06:00');
      last = Date.parse(row.at);
    }
    expect(app.texts()).toEqual([]);
  });

  it('refuses viewer access and malformed forms', async () => {
    const form = { every: 'hour', minute: 12, timeZone: 'UTC' };
    expect((await app.send(await app.session('viewer'), 'POST', path, form)).status).toBe(403);
    const editor = await app.session('explorer');
    for (const body of [
      { ...form, minute: 60 },
      { ...form, owner: 'other' },
      { ...form, timeZone: 'Etc/GMT' },
    ]) {
      expect((await app.send(editor, 'POST', path, body)).status).toBe(400);
    }
  });
});
