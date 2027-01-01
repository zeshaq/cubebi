import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyOperator } from '../src/jobs/healthMail.js';

const smtp = vi.hoisted(() => ({
  sendMail: vi.fn<(message: Record<string, unknown>) => Promise<void>>(),
  close: vi.fn(),
}));
vi.mock('nodemailer', () => ({ default: { createTransport: () => smtp } }));

const sub = 'acbca101-3142-4123-8123-123456789abc';
const recipient = 'operator@example.test';
const changes = { sub, copy: true, failed: ['db', 'cube'], recovered: ['proxy'] };

function directory(role = 'admin', changes: Record<string, unknown> = {}) {
  const records = [
    { access_token: 'test-only', expires_in: 60 },
    { id: sub, username: 'operator', enabled: true, emailVerified: true, email: recipient, ...changes },
    [],
    [{ name: role }],
  ];
  const read = vi.fn(() => Response.json(records.shift()));
  vi.stubGlobal('fetch', read);
  return read;
}

beforeEach(() => {
  for (const [key, value] of Object.entries({
    CUBEBI_DELIVERIES: 'true',
    CUBEBI_MAIL_ENABLED: 'true',
    NODE_ENV: 'test',
    CUBEBI_PUBLIC_URL: 'http://127.0.0.1:18450',
    KEYCLOAK_URL: 'http://keycloak:8080/auth',
    KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'test-only',
    CUBEBI_SMTP_HOST: 'mailpit',
    CUBEBI_SMTP_PORT: '1025',
    CUBEBI_SMTP_FROM: 'reports@cubebi.test',
    CUBEBI_SMTP_USER: '',
    CUBEBI_SMTP_PASSWORD: '',
    CUBEBI_SMTP_PASSTHROUGH: 'false',
    CUBEBI_MEASURES_URL: '',
    CUBEBI_OIDC_ISSUER: '',
  }))
    vi.stubEnv(key, value);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw Error('Unexpected directory call');
    }),
  );
  smtp.sendMail.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('one-shot service status email', () => {
  it('looks up the current administrator and sends only named service changes', async () => {
    const read = directory();
    await notifyOperator(changes);
    expect(read).toHaveBeenCalledTimes(4);
    expect(smtp.sendMail).toHaveBeenCalledTimes(1);
    expect(smtp.sendMail.mock.calls[0]?.[0]).toEqual({
      from: 'reports@cubebi.test',
      to: recipient,
      subject: 'CubeBI service status changed',
      text: 'Failed · db, cube\nRecovered · proxy\n\nRun the CubeBI service status check on the Docker host for current details.',
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(smtp.close).toHaveBeenCalledOnce();
  });
  it('checks the directory again for a recovery after an administrator changes role', async () => {
    directory();
    await notifyOperator({ ...changes, failed: [] });
    directory('developer');
    await expect(notifyOperator(changes)).rejects.toThrow();
    expect(smtp.sendMail).toHaveBeenCalledOnce();
    expect(smtp.sendMail.mock.calls[0]?.[0].text).not.toContain('Failed');
  });
  it.each([
    { enabled: false },
    { emailVerified: false },
    { email: null },
    { email: 'two@example.test,another@example.test' },
    { id: 'different' },
  ])('does not send to an unavailable account %o', async (fields) => {
    directory('admin', fields);
    await expect(notifyOperator(changes)).rejects.toThrow();
    expect(smtp.sendMail).not.toHaveBeenCalled();
  });
  it.each([
    { copy: 'true' },
    { sub: 'mail@example.test' },
    { to: recipient },
    { failed: [], recovered: [] },
    { failed: ['arbitrary line'] },
    { failed: ['cube', 'cube'] },
    { failed: ['proxy'] },
    { recovered: 'db' },
    { log: 'hidden' },
  ])('refuses invalid notice %o before lookup', async (fields) => {
    await expect(notifyOperator({ ...changes, ...fields })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(smtp.sendMail).not.toHaveBeenCalled();
  });
  it.each([
    ['CUBEBI_DELIVERIES', 'false'],
    ['CUBEBI_MAIL_ENABLED', 'false'],
    ['CUBEBI_OIDC_ISSUER', 'https://example.test'],
    ['CUBEBI_MEASURES_URL', 'https://example.test'],
    ['CUBEBI_SMTP_PORT', '465'],
    ['CUBEBI_SMTP_HOST', 'smtp.example.test'],
  ])('keeps a copy local with %s', async (key, value) => {
    vi.stubEnv(key, value);
    await expect(notifyOperator(changes)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(smtp.sendMail).not.toHaveBeenCalled();
  });
  it('submits once through the configured transport and keeps mail errors private', async () => {
    directory();
    vi.stubEnv('CUBEBI_SMTP_HOST', 'smtp.example.test');
    vi.stubEnv('CUBEBI_SMTP_PORT', '587');
    smtp.sendMail.mockRejectedValueOnce(Error('private SMTP transcript'));
    await expect(notifyOperator({ ...changes, copy: false })).rejects.toThrow(/^Report mail delivery failed$/);
    expect(smtp.sendMail).toHaveBeenCalledOnce();
    expect(smtp.close).toHaveBeenCalledOnce();
  });
});
