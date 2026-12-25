import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/logRedact.js';

describe('redactSecrets', () => {
  it('removes a supplied password', () => {
    expect(redactSecrets('failed with made-up-password', ['made-up-password'])).toBe('failed with [hidden]');
  });

  it('removes a longer secret before a shorter one that is its suffix', () => {
    expect(redactSecrets('value made-up-secret', ['secret', 'made-up-secret'])).toBe('value [hidden]');
  });

  it('removes a one-character secret', () => {
    expect(redactSecrets('a b a', ['a'])).toBe('[hidden] b [hidden]');
  });

  it('does not erase the message for an empty secret', () => {
    expect(redactSecrets('hello', [''])).toBe('hello');
    expect(redactSecrets('hello', ['', 'bye'])).toBe('hello');
  });

  it('removes a URL password', () => {
    expect(redactSecrets('failed postgres://bi_app:made-up@db:5432/bi_app', [])).toBe(
      'failed postgres://bi_app:[hidden]@db:5432/bi_app',
    );
    expect(redactSecrets('failed postgres://bi_app:made%2Dup%40pw@db:5432/bi_app', [])).toBe(
      'failed postgres://bi_app:[hidden]@db:5432/bi_app',
    );
    expect(redactSecrets('failed https://user@host/path', [])).toBe('failed https://user@host/path');
  });

  it('leaves a message with no secret unchanged', () => {
    expect(redactSecrets('nothing to hide', [])).toBe('nothing to hide');
    expect(redactSecrets('nothing to hide', ['other'])).toBe('nothing to hide');
  });
});
