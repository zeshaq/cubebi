import type pg from 'pg';
import { parseAiProvider, parseAiRows, loadProvider, localKeycloakTls } from '../config.js';
import { contentIdentity, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { directoryFetch } from '../directoryTransport.js';
import { knownClaims } from '../directory.js';
import { inSnapshot } from '../db.js';
import { identityFor } from '../viewAs.js';
import { sendReportMail, mailConfigured } from './mail.js';
import { DisabledOwnerError, resolveOwner } from './owner.js';
import { scheduledSummary } from './summary.js';
import type { Handler } from './runner.js';

type Target = ReportRow & { email: boolean; prompt: string; ai_provider: string; version: number };

export function deliveryHandler(pool: pg.Pool, env: NodeJS.ProcessEnv): Handler {
  const origin = env.CUBEBI_PUBLIC_URL;
  const keycloakUrl = localKeycloakTls(env) ? 'https://keycloak:8443/auth' : 'http://keycloak:8080/auth';
  if (!origin || env.CUBEBI_OIDC_ISSUER || env.CUBEBI_MEASURES_URL || env.KEYCLOAK_URL !== keycloakUrl)
    throw Error('Delivery requires the standalone directory');
  const { provider } = loadProvider(env, { publicUrl: origin, keycloakPublicUrl: origin + '/auth', keycloakUrl }, '');
  if (provider.external || !knownClaims(provider)) throw Error('Delivery requires the standalone directory');
  const send = directoryFetch(provider);
  const directory = {
    keycloakUrl,
    directoryClientSecret: env.KEYCLOAK_DIRECTORY_CLIENT_SECRET ?? '',
  };
  const ai = env.CUBEBI_SCHEDULED_AI === 'true' && env.AI_ENABLED === 'true';
  const aiProvider = ai ? parseAiProvider(env.CUBEBI_AI_PROVIDER) : undefined;
  return {
    repeatable: false,
    async run(job, signal) {
      if (!job.schedule_id || job.issuer !== provider.issuer || job.kind !== 'delivery')
        throw Error('Unknown schedule');
      const stopForNoAccess = async () => {
        if (signal.aborted) return;
        await pool.query(
          `UPDATE schedules SET state='stopped',reason='no_access',updated_at=now()
           WHERE id=$1 AND state='active' AND kind='delivery' AND owner_sub=$2 AND target_id=$3 AND issuer=$4`,
          [job.schedule_id, job.person_sub, job.target_id, job.issuer],
        );
      };
      const read = async () => {
        const owner = await resolveOwner(directory, job.person_sub, signal, send).catch(async (error: unknown) => {
          if (error instanceof DisabledOwnerError) await stopForNoAccess();
          throw error;
        });
        const { role, groups, country } = identityFor(owner);
        const context = JSON.stringify({ role, groups: [...groups].sort(), country });
        const target = await inSnapshot(pool, async (db) => {
          const row = (
            await db.query<Target>(
              `
          SELECT d.email,d.prompt,d.ai_provider,r.id,r.folder_id,r.owner_sub,r.query_kind,r.query,r.version
          FROM report_deliveries d JOIN reports r ON r.id=d.report_id
          JOIN schedules s ON s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
          WHERE d.id=$1 AND d.owner_sub=$2 AND d.issuer=$3 AND s.id=$4 AND s.kind='delivery' AND s.state='active'`,
              [job.target_id, job.person_sub, job.issuer, job.schedule_id],
            )
          ).rows[0];
          if (!row || row.query_kind !== 'json' || (row.prompt && role === 'viewer')) return;
          const obj = reportObject(row);
          if ((await loadContent(db, [obj])).mayView(contentIdentity(owner), obj)) return row;
        });
        signal.throwIfAborted();
        if (!target) {
          await stopForNoAccess();
          throw Error('Access unavailable');
        }
        if (target.email && (!owner.email || env.CUBEBI_MAIL_ENABLED !== 'true' || !mailConfigured()))
          throw Error('Email unavailable');
        return { owner, target, context };
      };
      const { owner, target, context } = await read();
      let recipient = owner.email;
      if (target.prompt) {
        if (!aiProvider || aiProvider !== target.ai_provider) throw Error('AI unavailable');
        const answer = await scheduledSummary(
          pool,
          {
            provider,
            cubeUrl: 'http://cube:4000',
            cubeApiSecret: env.CUBEJS_API_SECRET ?? '',
            aiAgentSecret: env.AI_AGENT_SECRET ?? '',
            aiProvider,
            aiMaxRows: parseAiRows(env.CUBEBI_AI_ROW_CAP),
          },
          owner,
          target.query as Record<string, unknown>,
          target.prompt,
          signal,
          job.request_id,
        );
        const current = await read();
        if (
          context !== current.context ||
          target.version !== current.target.version ||
          target.id !== current.target.id ||
          target.email !== current.target.email ||
          target.ai_provider !== current.target.ai_provider ||
          target.prompt !== current.target.prompt
        )
          throw Error('Access changed');
        recipient = current.owner.email;
        const saved = await pool.query(
          `UPDATE report_deliveries d SET answer=$2,answer_context=$3,answer_version=$4,answered_at=now()
        FROM reports r WHERE d.id=$1 AND r.id=d.report_id AND r.version=$4`,
          [job.target_id, answer, context, target.version],
        );
        if (!saved.rowCount) throw Error('Report changed');
      }
      signal.throwIfAborted();
      if (target.email && recipient) await sendReportMail(recipient, origin + '/#/reports/' + target.id, signal);
    },
  };
}
