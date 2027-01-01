import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import nodemailer from 'nodemailer';
import { isRelayHost } from '../passthrough.js';

const CONTROL = /[\p{Cc}\p{Cf}]/u;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_DASHBOARD_BYTES = 10 * 1024 * 1024;
const DASHBOARD_FILES = {
  pdf: {
    signature: Buffer.from('%PDF-'),
    filename: 'dashboard.pdf',
    contentType: 'application/pdf',
  },
  png: {
    signature: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    filename: 'dashboard.png',
    contentType: 'image/png',
  },
} as const;

function isHostname(host: string): boolean {
  return host.length <= 253 && host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function isMailbox(address: string): boolean {
  if (typeof address !== 'string' || !address || address.length > 254 || CONTROL.test(address)) return false;
  const [local, domain, extra] = address.split('@');
  return (
    extra === undefined &&
    !!local &&
    local.length <= 64 &&
    /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/i.test(local) &&
    !!domain &&
    domain.includes('.') &&
    isHostname(domain)
  );
}

function smtpConfig() {
  const {
    CUBEBI_SMTP_HOST: host,
    CUBEBI_SMTP_PORT: portText,
    CUBEBI_SMTP_PASSTHROUGH: passthrough = 'false',
    CUBEBI_SMTP_FROM: from,
    CUBEBI_SMTP_USER: user = '',
    CUBEBI_SMTP_PASSWORD: pass = '',
  } = process.env;
  if (passthrough !== 'true' && passthrough !== 'false') return;
  if (!host || (!isHostname(host) && !isIP(host)) || !from || !isMailbox(from)) return;
  if (!portText || !/^[1-9]\d{0,4}$/.test(portText) || Number(portText) > 65535) return;
  const port = Number(portText);
  const relay = passthrough === 'true';
  if (relay && (!isRelayHost(host) || (port !== 465 && port !== 587))) return;
  const mailpit = host === 'mailpit' && port === 1025;
  if (user || pass) {
    if (mailpit || !user.trim() || !pass.trim() || CONTROL.test(user) || CONTROL.test(pass)) return;
  }

  return {
    from,
    options: {
      // Only the TCP destination changes. The upstream selects the TLS mode and identity.
      host: relay ? 'smtp-egress' : host,
      port: relay ? 2525 : port,
      ...(user ? { auth: { user, pass } } : {}),
      secure: port === 465,
      requireTLS: !mailpit && port !== 465,
      ignoreTLS: mailpit,
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2' as const,
        ...(relay ? { servername: host } : {}),
      },
      dnsTimeout: 5_000,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    },
  };
}

export function mailConfigured(): boolean {
  return smtpConfig() !== undefined;
}

function reportLink(value: string): string {
  // Check the original authority before URL parsing can discard empty userinfo or controls.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@') || CONTROL.test(value) || /[\s\\]|%(?:0[\da-f]|1[\da-f]|7f)/i.test(value)) {
    throw new Error('Invalid report link');
  }
  const link = new URL(value);
  const development = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (link.protocol !== 'https:' && !(development && LOOPBACK.has(link.hostname))) {
    throw new Error('Invalid report link');
  }
  return link.href;
}

export async function sendReportMail(to: string, url: string, signal: AbortSignal): Promise<void> {
  return send(to, signal, () => {
    const link = reportLink(url);
    const href = link
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    return {
      subject: 'Your saved CubeBI report is ready',
      text: `Sign in to CubeBI to view your saved report.\n\n${link}`,
      html: `<p>Sign in to CubeBI to view your saved report.</p><p><a href="${href}">View saved report</a></p>`,
    };
  });
}

// The worker verifies the recipient before handing off the rendered dashboard.
export async function sendDashboardFile(
  to: string,
  format: 'pdf' | 'png',
  file: Buffer,
  signal: AbortSignal,
): Promise<void> {
  return send(to, signal, () => {
    if (format !== 'pdf' && format !== 'png') throw new Error('Invalid dashboard format');
    if (!Buffer.isBuffer(file) || !file.length || file.length > MAX_DASHBOARD_BYTES) {
      throw new Error('Invalid dashboard file');
    }
    const { signature, filename, contentType } = DASHBOARD_FILES[format];
    // Keep the bytes checked here stable throughout asynchronous delivery.
    const content = Buffer.from(file);
    if (!content.subarray(0, signature.length).equals(signature)) throw new Error('Invalid dashboard signature');
    return {
      subject: 'Your CubeBI dashboard is ready',
      text: 'Your CubeBI dashboard is attached.',
      attachments: [{ filename, contentType, content }],
    };
  });
}

type DashboardAttachment = { filename: string; contentType: string; content: Buffer };

function isTileCsv(csv: string): boolean {
  // JSON escapes can introduce lone surrogates even after strict UTF-8 decoding.
  if (!csv.startsWith('\uFEFF') || !csv.endsWith('\r\n') || csv.includes('\0') || /\p{Cs}/u.test(csv)) return false;

  // Check record boundaries without changing the renderer's quoting or formula guards.
  let width = 0;
  let fields = 0;
  let header = true;
  let hasTitle = false;
  let at = 1;
  while (at < csv.length) {
    const start = at;
    fields++;
    if (csv[at] === '"') {
      // Quoted fields can contain line breaks and doubled quotes.
      do {
        at = csv.indexOf('"', at + 1);
        if (at < 0) return false;
        at++;
      } while (csv[at] === '"');
      if (header && csv.slice(start + 1, at - 1).trim()) hasTitle = true;
    } else {
      while (at < csv.length && !',"\r\n'.includes(csv.charAt(at))) at++;
      // toCsv always quotes headings and text, including guarded formulas.
      if (header || !/^(?:false|true|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)?$/.test(csv.slice(start, at))) return false;
    }
    if (csv[at] === ',') {
      at++;
    } else if (csv.startsWith('\r\n', at)) {
      if (header) width = fields;
      if (!hasTitle || width !== fields) return false;
      fields = 0;
      header = false;
      at += 2;
    } else {
      return false;
    }
  }
  return !header;
}

export function checkedTileFiles(data: Buffer, tiles: readonly number[]): DashboardAttachment[] {
  // The wire size includes all CSV bytes plus JSON framing and escaping.
  if (!Buffer.isBuffer(data) || !data.length || data.length > MAX_DASHBOARD_BYTES) {
    throw new Error('Invalid dashboard tiles');
  }
  if (!Array.isArray(tiles) || !tiles.length || tiles.length > 40) throw new Error('Invalid dashboard tiles');
  const pending = new Set<number>(tiles);
  if (pending.size !== tiles.length) throw new Error('Invalid dashboard tiles');
  for (const id of pending) {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid dashboard tiles');
  }

  let json: string;
  let files: unknown;
  try {
    json = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    files = JSON.parse(json);
  } catch {
    // JSON parser errors can include private field values.
    throw new Error('Invalid dashboard tiles');
  }
  if (!Array.isArray(files) || files.length !== pending.size) {
    throw new Error('Invalid dashboard tiles');
  }
  const attachments = files.map((file: unknown) => {
    if (!file || typeof file !== 'object' || Array.isArray(file)) throw new Error('Invalid dashboard tiles');
    const keys = Object.keys(file);
    if (keys.length !== 2 || !keys.includes('itemId') || !keys.includes('csv')) {
      throw new Error('Invalid dashboard tiles');
    }
    const { itemId, csv } = file as Record<string, unknown>;
    if (typeof itemId !== 'number' || !pending.delete(itemId) || typeof csv !== 'string' || !isTileCsv(csv)) {
      throw new Error('Invalid dashboard tiles');
    }
    return { filename: `tile-${itemId}.csv`, contentType: 'text/csv; charset=utf-8', content: Buffer.from(csv) };
  });
  // The renderer writes compact JSON. A repeated key would be silently
  // discarded on parse and would no longer match the validated body.
  if (JSON.stringify(files) !== json) throw new Error('Invalid dashboard tiles');
  return attachments;
}

export async function sendDashboardTiles(
  to: string,
  data: Buffer,
  tiles: readonly number[],
  signal: AbortSignal,
): Promise<void> {
  return send(to, signal, () => ({
    subject: 'Your CubeBI dashboard is ready',
    text: 'Your CubeBI dashboard CSV files are attached.',
    attachments: checkedTileFiles(data, tiles),
  }));
}

// No delivery ID, dashboard name, controls, data or attachment belongs in a reminder.
// The authenticated Inbox resolves each private notice when the owner opens it.
export async function sendInboxReminder(to: string, origin: string, signal: AbortSignal): Promise<void> {
  return send(to, signal, () => {
    const base = new URL(reportLink(origin));
    if (origin !== base.origin && origin !== base.origin + '/') throw new Error('Invalid Inbox origin');
    return {
      subject: 'Check your CubeBI Inbox',
      text: 'Sign in to CubeBI to check your Inbox.\n\n' + base.origin + '/#/inbox',
    };
  });
}

// The host supplies only changes for the services in collect-status.py.
// Never interpolate inspection detail, an endpoint, a log line or a recipient.
const services = new Set([
  'proxy',
  'platform',
  'db',
  'keycloak',
  'cube',
  'cube-refresh',
  'cubestore',
  'db-setup',
  'migrate',
  'realm',
  'worker',
  'renderer',
  'docs',
  'mailpit',
  'https-entry',
  'smtp-egress',
  'directory-egress',
  'agent',
  'egress',
]);

function serviceNames(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((name: unknown) => typeof name === 'string' && services.has(name));
}

export function serviceNotice(failed: unknown, recovered: unknown) {
  if (!serviceNames(failed) || !serviceNames(recovered)) throw Error('Invalid status change');
  const all = [...failed, ...recovered];
  if (!all.length || new Set(all).size !== all.length) throw Error('Invalid status change');
  const lines = [
    ...(failed.length ? ['Failed · ' + failed.join(', ')] : []),
    ...(recovered.length ? ['Recovered · ' + recovered.join(', ')] : []),
    '',
    'Run the CubeBI service status check on the Docker host for current details.',
  ];
  const text = lines.join('\n');
  return (to: string, signal: AbortSignal) =>
    send(to, signal, () => ({ subject: 'CubeBI service status changed', text }));
}

async function send(
  to: string,
  signal: AbortSignal,
  message: () => {
    subject: string;
    text: string;
    html?: string;
    attachments?: DashboardAttachment[];
  },
): Promise<void> {
  const config = smtpConfig();
  if (!config) throw new Error('Report mail is not configured');
  if (!isMailbox(to)) throw new Error('Invalid report recipient');
  if (signal.aborted) throw new Error('Report mail cancelled');

  try {
    const content = message();
    const transport = nodemailer.createTransport(config.options);
    const finished = new AbortController();
    try {
      const delivery = transport.sendMail({
        from: config.from,
        to,
        ...content,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      // Bound the entire send, including time spent between SMTP operations.
      const timeout = delay(30_000, undefined, {
        signal: AbortSignal.any([signal, finished.signal]),
      }).then(() => {
        throw new Error('Report mail timed out');
      });
      await Promise.race([delivery, timeout]);
    } finally {
      finished.abort();
      transport.close();
    }
  } catch {
    // URL parsing, abort reasons and SMTP replies can all contain private values.
    throw new Error('Report mail delivery failed');
  }
}
