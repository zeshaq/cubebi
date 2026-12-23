import { describe, expect, it } from 'vitest';
import { ContentRefused, errorAnswer, HttpError } from '../src/errors.js';

describe('errorAnswer', () => {
  it('keeps the status and message of an HttpError', () => {
    expect(errorAnswer(new HttpError(400, 'bad id'))).toEqual({ status: 400, body: { error: 'bad id' }, log: false });
    expect(errorAnswer(new HttpError(404, 'Not found')).status).toBe(404);
  });

  it('a content refusal is 403 and names nothing', () => {
    const body = { error: 'Not allowed for this content' };
    expect(errorAnswer(new ContentRefused())).toEqual({ status: 403, body, log: false });
  });

  it('turns a foreign-key violation into 404 without its text', () => {
    const fk = Object.assign(new Error('insert violates foreign key constraint "dashboard_items_report_id_fkey"'), {
      code: '23503',
    });
    expect(errorAnswer(fk)).toEqual({ status: 404, body: { error: 'Referenced item not found' }, log: false });
  });

  it.each([
    Object.assign(new Error('null value in column "name" of relation "reports" violates not-null constraint'), {
      code: '23502',
    }),
    Object.assign(new Error('invalid input syntax for type json'), { code: '22P02' }),
    Object.assign(new Error('has a status but is not an HttpError'), { status: 418 }),
    new TypeError("Cannot read properties of null (reading 'at')"),
    'a thrown string',
    null,
    undefined,
  ])('answers anything else with a generic 500 that leaks nothing (%#)', (e) => {
    const answer = errorAnswer(e);
    expect(answer).toEqual({ status: 500, body: { error: 'Internal error' }, log: true });
  });
});
