// The whole app on a free port with signed-in people of any role and a stand-in database client (test/folders.test.ts,
// test/dashboards.test.ts, test/contentAccess.test.ts), and made-up content behind it. Every value is made up.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { createApp } from '../../src/app.js';
import type { AlertLoad } from '../../src/alerts/check.js';
import { AUDIT_SQL } from '../../src/audit.js';
import { loadConfig } from '../../src/config.js';
import { newToken, sessionIdHash } from '../../src/cookies.js';
import { SNAPSHOT } from '../../src/db.js';
import type { Oidc } from '../../src/oidc.js';
import type { Role } from '../../src/roles.js';
import { Sealer } from '../../src/seal.js';
import type { ViewAsContext } from '../../src/viewAs.js';
import { RecordingAudit } from './audit.js';
import { World } from './content.js';
import { FakeClock, MemoryStore } from './memory.js';

const PUBLIC = 'http://127.0.0.1:18550';
const SESSION_KEY = Buffer.alloc(32, 11);

export interface Asked {
  text: string;
  values?: unknown[];
}
/** What the stand-in answers a statement: rows, a row count, or an error to reject with. */
export type Answerer = (text: string, values?: unknown[]) => { rows?: unknown[]; rowCount?: number } | Error;
export interface Signed {
  value: string;
  csrf: string;
}

export class TestApp {
  /** Every statement asked, in order, on the pool or a client. */
  seen: Asked[] = [];
  alertLoad: AlertLoad = () => Promise.resolve([{ 'made.up': 1 }]);
  audit = new RecordingAudit();
  /** The content the statements of the content routes are answered from. */
  world = World.open();
  /** Answers every statement but the audit insert and BEGIN, COMMIT and ROLLBACK. */
  answer: Answerer = (text, values) => this.world.answer(text, values) ?? { rows: [] };
  /** What the audit insert answers. */
  auditAnswer: ReturnType<Answerer> = { rowCount: 1 };
  private readonly clock = new FakeClock();
  private readonly store = new MemoryStore(this.clock);
  private readonly sealer = new Sealer(SESSION_KEY);
  private server!: http.Server;

  get origin() {
    return 'http://127.0.0.1:' + (this.server.address() as AddressInfo).port;
  }

  stored(s: Signed) {
    return this.store.get(sessionIdHash(s.value))!.row;
  }

  async start(directoryFetch?: typeof fetch, aiSecret?: string, aiProvider?: string): Promise<void> {
    const query = (text: string, values?: unknown[]): Promise<unknown> => {
      this.seen.push({ text, values });
      if ([SNAPSHOT, 'BEGIN', 'COMMIT', 'ROLLBACK'].includes(text)) return Promise.resolve({ rows: [], rowCount: 0 });
      const a = text === AUDIT_SQL.insert ? this.auditAnswer : this.answer(text, values);
      if (a instanceof Error) return Promise.reject(a);
      const rows = a.rows ?? [];
      return Promise.resolve({ rows, rowCount: a.rowCount ?? rows.length });
    };
    const db = { query, on: () => {}, off: () => {}, release: () => {} };
    const pool = { query, connect: () => Promise.resolve(db) } as unknown as pg.Pool;
    const config = loadConfig({
      AI_ENABLED: aiSecret ? 'true' : 'false',
      AI_AGENT_SECRET: aiSecret,
      CUBEBI_AI_PROVIDER: aiProvider,
      CUBEJS_API_SECRET: 'made-up-cube-secret-for-content-tests',
      APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
      CUBEBI_PUBLIC_URL: PUBLIC,
      CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
      KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
      KEYCLOAK_URL: 'http://keycloak:8080/auth',
      KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
      KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
      KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-client-secret-0123456789abcdef0123456789',
    });
    const app = createApp(config, pool, {
      oidc: {} as Oidc,
      directoryFetch,
      alertLoad: (session, query) => this.alertLoad(session, query),
      store: this.store,
      sealer: this.sealer,
      clock: this.clock,
      log: () => {},
      audit: { after: (input) => this.audit.after(input) },
    });
    this.server = app.listen(0, '127.0.0.1');
    await new Promise((r) => this.server.once('listening', r));
  }

  stop(): Promise<void> {
    return new Promise((r) => this.server.close(() => r()));
  }

  reset(): void {
    this.seen = [];
    this.audit = new RecordingAudit();
    this.world = World.open();
    this.answer = (text, values) => this.world.answer(text, values) ?? { rows: [] };
    this.auditAnswer = { rowCount: 1 };
  }

  texts(): string[] {
    return this.seen.map((q) => q.text);
  }
  values(text: string): unknown[] | undefined {
    return this.seen.find((q) => q.text === text)?.values;
  }

  /** The parameters of every audit insert after the actor's two, in order: action, outcome, type, id, detail. */
  records(): unknown[][] {
    return this.seen.filter((q) => q.text === AUDIT_SQL.insert).map((q) => (q.values ?? []).slice(2));
  }

  /** A session of a person of this role; their subject is made-up-sub-<role> unless another is given. */
  async session(
    role: Role,
    viewAs: ViewAsContext | null = null,
    { sub = `made-up-sub-${role}`, groups = [] }: { sub?: string; groups?: string[] } = {},
  ): Promise<Signed> {
    const value = newToken();
    const csrf = newToken();
    const hash = sessionIdHash(value);
    await this.store.createExclusive(
      {
        idHash: hash,
        userSub: sub,
        idpSid: 'made-up-idp-session',
        username: `made-up-${role}`,
        displayName: 'Made Up',
        email: 'made-up@example.invalid',
        claims: { groups, roles: [role], country: null },
        csrfToken: csrf,
        refreshEnc: this.sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
        authTime: new Date(this.clock.now()),
      },
      null,
    );
    const stored = this.store.get(hash);
    if (!stored) throw new Error('no session row');
    stored.row.viewAs = viewAs;
    return { value, csrf };
  }

  /** One request; its JSON body, or undefined without one. */
  async send(s: Signed, method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const { status, body: answered } = await this.raw(s, method, path, body);
    return { status, body: answered };
  }

  /** The same with the answer's headers. */
  raw(
    s: Signed,
    method: string,
    path: string,
    body?: unknown,
    aiProvider?: string,
  ): Promise<{ status: number; body: unknown; headers: http.IncomingHttpHeaders }> {
    const text = body === undefined ? '' : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: (this.server.address() as AddressInfo).port,
          method,
          path,
          headers: {
            host: '127.0.0.1:18550',
            cookie: `cubebi_session=${s.value}`,
            'x-csrf-token': s.csrf,
            ...(aiProvider ? { 'x-cubebi-ai-provider': aiProvider } : {}),
            origin: PUBLIC,
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(text)),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (c: Buffer) => (data += c.toString()));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body: data === '' ? undefined : (JSON.parse(data) as unknown),
              headers: res.headers,
            }),
          );
        },
      );
      req.on('error', reject);
      req.end(text);
    });
  }
}

/** A foreign-key violation as Postgres reports it. */
export const foreignKey = (constraint: string): Error =>
  Object.assign(new Error('made-up violation'), { code: '23503', constraint });
