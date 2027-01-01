import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mailConfigured, sendDashboardFile, sendInboxReminder, sendReportMail } from '../src/jobs/mail.js';

const smtp = vi.hoisted(() => {
  const sendMail = vi.fn<() => Promise<void>>();
  const close = vi.fn();
  return { sendMail, close, createTransport: vi.fn(() => ({ sendMail, close })) };
});

vi.mock('nodemailer', () => ({ default: { createTransport: smtp.createTransport } }));
vi.mock('node:timers/promises', { spy: true });

const owner = 'report.owner+weekly@example.test';
const sender = 'reports@example.test';
const report = 'https://cube.example.test/reports/42';

function send(to = owner, url = report, signal = new AbortController().signal) {
  return sendReportMail(to, url, signal);
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('CUBEBI_SMTP_HOST', 'mailpit');
  vi.stubEnv('CUBEBI_SMTP_PORT', '1025');
  vi.stubEnv('CUBEBI_SMTP_PASSTHROUGH', undefined);
  vi.stubEnv('CUBEBI_SMTP_FROM', sender);
  vi.stubEnv('CUBEBI_SMTP_USER', undefined);
  vi.stubEnv('CUBEBI_SMTP_PASSWORD', undefined);
  smtp.sendMail.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('Inbox reminders', () => {
  it('sends only the fixed authenticated Inbox address to the verified recipient', async () => {
    await sendInboxReminder(owner, 'https://analytics.example.test', new AbortController().signal);
    expect(smtp.sendMail).toHaveBeenCalledExactlyOnceWith({
      from: sender,
      to: owner,
      subject: 'Check your CubeBI Inbox',
      text: 'Sign in to CubeBI to check your Inbox.\n\nhttps://analytics.example.test/#/inbox',
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it.each([
    'https://analytics.example.test/path',
    'https://analytics.example.test/?filter=private',
    'https://analytics.example.test/#/dashboards/4',
    'https://user@analytics.example.test',
    'http://analytics.example.test',
  ])('refuses an invalid public origin %s before creating a transport', async (origin) => {
    await expect(sendInboxReminder(owner, origin, new AbortController().signal)).rejects.toThrow();
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });
});

describe('dashboard files', () => {
  const pdf = Buffer.from('%PDF-1.7\n');
  const png = Buffer.from('89504e470d0a1a0a0000000d', 'hex');

  it.each([
    ['pdf', pdf, 'dashboard.pdf', 'application/pdf'],
    ['png', png, 'dashboard.png', 'image/png'],
  ] as const)('sends a fixed message with one %s attachment', async (format, bytes, filename, contentType) => {
    const file = Buffer.from(bytes);
    const pending = sendDashboardFile(owner, format, file, new AbortController().signal);
    file.fill(0);
    await pending;
    expect(smtp.sendMail).toHaveBeenCalledExactlyOnceWith({
      from: sender,
      to: owner,
      subject: 'Your CubeBI dashboard is ready',
      text: 'Your CubeBI dashboard is attached.',
      attachments: [{ filename, contentType, content: bytes }],
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it('accepts exactly 10 MiB and refuses one byte more before connecting', async () => {
    const file = Buffer.alloc(10 * 1024 * 1024 + 1);
    pdf.copy(file);
    const { signal } = new AbortController();
    await expect(sendDashboardFile(owner, 'pdf', file, signal)).rejects.toThrow(/^Report mail delivery failed$/);
    expect(smtp.createTransport).not.toHaveBeenCalled();
    await sendDashboardFile(owner, 'pdf', file.subarray(0, -1), signal);
    expect(smtp.sendMail).toHaveBeenCalledOnce();
  });

  it.each([
    { format: 'pdf', file: Buffer.alloc(0) },
    { format: 'pdf', file: png },
    { format: 'png', file: pdf },
    { format: 'pdf', file: Buffer.from('%PDFx1.7') },
    { format: 'pdf', file: Buffer.from(' %PDF-1.7') },
    { format: 'pdf', file: Buffer.from('a55044462d', 'hex') },
    { format: 'png', file: png.subarray(0, 7) },
    { format: 'png', file: Buffer.from('89504e470d0a1a00', 'hex') },
    { format: 'PDF', file: pdf },
    { format: 'png ', file: png },
    { format: 'jpg', file: png },
    { format: ['pdf'], file: pdf },
    { format: 'pdf', file: null },
    { format: 'pdf', file: new Uint8Array(pdf) },
    { format: 'pdf', file: '/tmp/dashboard.pdf' },
    { format: 'pdf', file: report },
    { format: 'pdf', file: { path: '/tmp/dashboard.pdf' } },
    { format: 'pdf', file: { href: report } },
    { format: 'pdf', file: { content: pdf, headers: { Bcc: sender } } },
    { format: 'pdf', file: [pdf, pdf] },
  ])('refuses invalid format or content case %# before connecting', async ({ format, file }) => {
    await expect(
      sendDashboardFile(owner, format as 'pdf' | 'png', file as Buffer, new AbortController().signal),
    ).rejects.toThrow(/^Report mail delivery failed$/);
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it.each([
    { to: owner + ',' + sender },
    { to: owner + '\r\nBcc: ' + sender },
    { to: 'Owner <' + owner + '>' },
    { to: [owner] },
  ])('refuses invalid dashboard recipient case %#', async ({ to }) => {
    await expect(sendDashboardFile(to as string, 'pdf', pdf, new AbortController().signal)).rejects.toThrow(
      'Invalid report recipient',
    );
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it('checks cancellation and SMTP configuration before connecting', async () => {
    await expect(sendDashboardFile(owner, 'png', png, AbortSignal.abort(owner))).rejects.toThrow(
      /^Report mail cancelled$/,
    );
    vi.stubEnv('CUBEBI_SMTP_HOST', undefined);
    await expect(sendDashboardFile(owner, 'png', png, new AbortController().signal)).rejects.toThrow(
      'Report mail is not configured',
    );
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it('redacts SMTP errors and closes the transport', async () => {
    smtp.sendMail.mockRejectedValueOnce(new Error('Private delivery details for ' + owner));
    await expect(sendDashboardFile(owner, 'pdf', pdf, new AbortController().signal)).rejects.toThrow(
      /^Report mail delivery failed$/,
    );
    expect(smtp.close).toHaveBeenCalledOnce();
  });
});

describe('report mail', () => {
  it('sends a fixed message and escaped link to one owner through Mailpit', async () => {
    const url = 'http://127.0.0.1:18450/reports/42?a=1&b=2';
    expect(mailConfigured()).toBe(true);
    await send(owner, url);
    expect(smtp.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'mailpit',
        port: 1025,
        secure: false,
        requireTLS: false,
        ignoreTLS: true,
      }),
    );
    expect(smtp.createTransport).not.toHaveBeenCalledWith(
      expect.objectContaining({ auth: expect.anything() as unknown }),
    );
    expect(smtp.sendMail).toHaveBeenCalledExactlyOnceWith({
      from: sender,
      to: owner,
      subject: 'Your saved CubeBI report is ready',
      text: `Sign in to CubeBI to view your saved report.\n\n${url}`,
      html: '<p>Sign in to CubeBI to view your saved report.</p><p><a href="http://127.0.0.1:18450/reports/42?a=1&amp;b=2">View saved report</a></p>',
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it.each([
    ['HOST', undefined],
    ['HOST', 'mailpit\n'],
    ['HOST', 'smtp://mailpit'],
    ['PORT', undefined],
    ['PORT', '1025junk'],
    ['PORT', '0'],
    ['PORT', '65536'],
    ['FROM', undefined],
    ['FROM', 'reports@example.test,other@example.test'],
    ['FROM', 'reports@example.test\r\nBcc: other@example.test'],
  ])('refuses invalid SMTP %s (%s)', async (key, value) => {
    vi.stubEnv(`CUBEBI_SMTP_${key}`, value);
    expect(mailConfigured()).toBe(false);
    await expect(send()).rejects.toThrow('Report mail is not configured');
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it('refuses authentication over plaintext and incomplete credentials over TLS', async () => {
    vi.stubEnv('CUBEBI_SMTP_USER', 'test-user');
    vi.stubEnv('CUBEBI_SMTP_PASSWORD', 'test-only');
    expect(mailConfigured()).toBe(false);
    await expect(send()).rejects.toThrow('Report mail is not configured');
    vi.stubEnv('CUBEBI_SMTP_HOST', 'smtp.example.test');
    vi.stubEnv('CUBEBI_SMTP_USER', undefined);
    expect(mailConfigured()).toBe(false);
    vi.stubEnv('CUBEBI_SMTP_USER', 'test-user');
    vi.stubEnv('CUBEBI_SMTP_PASSWORD', undefined);
    expect(mailConfigured()).toBe(false);
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it.each([
    ['smtp.example.test', 465, true],
    ['smtp.example.test', 587, false],
    ['mailpit.example.test', 1025, false],
    ['localhost', 1025, false],
    ['mailpit', 2525, false],
  ] as const)('requires verified TLS at %s on port %i', async (host, port, secure) => {
    vi.stubEnv('CUBEBI_SMTP_HOST', host);
    vi.stubEnv('CUBEBI_SMTP_PORT', String(port));
    vi.stubEnv('CUBEBI_SMTP_USER', 'test-user');
    vi.stubEnv('CUBEBI_SMTP_PASSWORD', 'test-only');
    expect(mailConfigured()).toBe(true);
    await send();
    expect(smtp.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host,
        port,
        secure,
        requireTLS: !secure,
        ignoreTLS: false,
        tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
        auth: { user: 'test-user', pass: 'test-only' },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      }),
    );
  });

  describe('SMTP passthrough', () => {
    const host = 'smtp.example.test';

    beforeEach(() => {
      vi.stubEnv('CUBEBI_SMTP_PASSTHROUGH', 'true');
      vi.stubEnv('CUBEBI_SMTP_HOST', host);
      vi.stubEnv('CUBEBI_SMTP_PORT', '587');
    });

    it.each([
      ['465', true],
      ['587', false],
    ] as const)('verifies the upstream through smtp-egress for port %s', async (port, secure) => {
      vi.stubEnv('CUBEBI_SMTP_PORT', port);
      vi.stubEnv('CUBEBI_SMTP_USER', 'test-user');
      vi.stubEnv('CUBEBI_SMTP_PASSWORD', 'test-only');
      expect(mailConfigured()).toBe(true);
      await send();
      expect(smtp.createTransport).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          host: 'smtp-egress',
          port: 2525,
          secure,
          requireTLS: !secure,
          ignoreTLS: false,
          tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
          auth: { user: 'test-user', pass: 'test-only' },
        }),
      );
      expect(smtp.sendMail).toHaveBeenCalledOnce();
    });

    it('uses the direct transport when explicitly disabled', async () => {
      vi.stubEnv('CUBEBI_SMTP_PASSTHROUGH', 'false');
      await send();
      expect(smtp.createTransport).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ host, port: 587, requireTLS: true }),
      );
    });

    it.each([
      ['', host, '587'],
      ['TRUE', host, '587'],
      ['1', host, '465'],
      ['true ', 'mailpit', '1025'],
      ['true', 'mailpit', '1025'],
      ['true', 'mailpit', '587'],
      ['true', '127.0.0.1', '465'],
      ['true', '::1', '587'],
      ['true', 'smtp://example.test', '587'],
      ['true', host, '25'],
      ['true', host, '1025'],
      ['true', host, '2525'],
      ['true', host, '0587'],
    ])('refuses flag %j and upstream %s:%s before connecting', async (flag, upstream, port) => {
      vi.stubEnv('CUBEBI_SMTP_PASSTHROUGH', flag);
      vi.stubEnv('CUBEBI_SMTP_HOST', upstream);
      vi.stubEnv('CUBEBI_SMTP_PORT', port);
      expect(mailConfigured()).toBe(false);
      await expect(send()).rejects.toThrow('Report mail is not configured');
      expect(smtp.createTransport).not.toHaveBeenCalled();
    });

    it('does not retry in plaintext when STARTTLS fails', async () => {
      smtp.sendMail.mockRejectedValueOnce(new Error('STARTTLS unavailable'));
      await expect(send()).rejects.toThrow(/^Report mail delivery failed$/);
      expect(smtp.createTransport).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ host: 'smtp-egress', port: 2525, requireTLS: true, ignoreTLS: false }),
      );
      expect(smtp.createTransport).not.toHaveBeenCalledWith(expect.objectContaining({ opportunisticTLS: true }));
      expect(smtp.sendMail).toHaveBeenCalledOnce();
      expect(smtp.close).toHaveBeenCalledOnce();
    });
  });

  it.each([
    '',
    'owner',
    'Owner <owner@example.test>',
    'owner@example.test,other@example.test',
    'owner@example.test;other@example.test',
    'owner@example.test\r\nBcc: other@example.test',
    'owner@example.test\n',
    'a\u0000b@example.test',
    'a..b@example.test',
    'owner@-example.test',
    'owner@@example.test',
  ])('refuses an invalid recipient %j', async (to) => {
    await expect(send(to)).rejects.toThrow('Invalid report recipient');
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it.each([
    '/reports/42',
    '//cube.example.test/reports/42',
    'javascript:alert(1)',
    'https:example.test',
    'https://',
    'https://owner:private@example.test/',
    'https://owner@example.test/',
    'https://@example.test/',
    'https://example.test/\r\nBcc:other@example.test',
    'https://example.test/%0a',
    'http://cube.example.test/',
    'http://localhost.example.test/',
    'http://127.0.0.1@example.test/',
    'http://192.168.0.1/',
  ])('refuses unsafe link case %# before connecting', async (url) => {
    await expect(send(owner, url)).rejects.toThrow(/^Report mail delivery failed$/);
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('limits HTTP on %s to development', async (host) => {
    const url = `http://${host}:18450/reports/42`;
    vi.stubEnv('NODE_ENV', 'production');
    await expect(send(owner, url)).rejects.toThrow();
    expect(smtp.createTransport).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'development');
    await send(owner, url);
    expect(smtp.sendMail).toHaveBeenCalledOnce();
  });

  it('discards private error details and closes the transport after failure', async () => {
    smtp.sendMail.mockRejectedValueOnce(new Error(`SMTP reply containing ${owner} and ${report}`));
    await expect(send()).rejects.toThrow(/^Report mail delivery failed$/);
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it('bounds the total wait even if SMTP never settles', async () => {
    vi.mocked(delay).mockResolvedValueOnce(undefined);
    smtp.sendMail.mockReturnValueOnce(new Promise<void>(() => {}));
    await expect(send()).rejects.toThrow(/^Report mail delivery failed$/);
    expect(delay).toHaveBeenCalledWith(30_000, undefined, expect.anything());
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it('does not start a cancelled send or expose the abort reason', async () => {
    await expect(send(owner, report, AbortSignal.abort(owner))).rejects.toThrow(/^Report mail cancelled$/);
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it('stops waiting and closes the transport on cancellation during delivery', async () => {
    const controller = new AbortController();
    smtp.sendMail.mockReturnValueOnce(new Promise<void>(() => {}));
    const pending = send(owner, report, controller.signal);
    controller.abort(new Error(owner));
    await expect(pending).rejects.toThrow(/^Report mail delivery failed$/);
    expect(smtp.close).toHaveBeenCalledOnce();
  });
});
