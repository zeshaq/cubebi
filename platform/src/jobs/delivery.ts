import type pg from 'pg';
import { parseAiProvider, parseAiRows } from '../config.js';
import { contentIdentity, loadContent, reportObject } from '../contentAccess.js';
import { inSnapshot, inTransaction } from '../db.js';
import { identityFor } from '../viewAs.js';
import { sendInboxReminder, sendReportMail, mailConfigured } from './mail.js';
import { DisabledOwnerError, resolveOwner, jobDirectory } from './owner.js';
import { checkDashboardDelivery, dashboardPublisher, deliveryContext } from './dashboardDelivery.js';
import { chatDelivery } from './chatDelivery.js';
import { scheduledSummary } from './summary.js';
import { answerPublisher } from './reportAnswer.js';
import { checkPrompt, type ConditionalReport } from './promptCondition.js';
import type { Handler } from './runner.js';

type Target = ConditionalReport & { email: boolean; prompt: string; ai_provider: string };

export function deliveryHandler(pool: pg.Pool, env: NodeJS.ProcessEnv): Handler {
  const { origin, provider, send, directory } = jobDirectory(env);
  const currentProvider = () =>
    env.CUBEBI_SCHEDULED_AI === 'true' && env.AI_ENABLED === 'true'
      ? parseAiProvider(env.CUBEBI_AI_PROVIDER)
      : undefined;
  const aiProvider = currentProvider();
  const cube = { cubeUrl: 'http://cube:4000', cubeApiSecret: env.CUBEJS_API_SECRET ?? '' };
  const settings = () => {
    if (!aiProvider) throw Error('AI unavailable');
    return {
      provider,
      ...cube,
      aiAgentSecret: env.AI_AGENT_SECRET ?? '',
      aiProvider,
      aiMaxRows: parseAiRows(env.CUBEBI_AI_ROW_CAP),
    };
  };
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
      const lookup = () => resolveOwner(directory, job.person_sub, signal, send);
      const {
        rows: [route],
      } = await pool.query<{ inbox_reminder: boolean; chat: boolean }>(
        `SELECT inbox_reminder,chat_context IS NOT NULL AS chat FROM report_deliveries
         WHERE id=$1 AND owner_sub=$2 AND issuer=$3 AND (dashboard_id IS NOT NULL OR chat_context IS NOT NULL)`,
        [job.target_id, job.person_sub, job.issuer],
      );
      if (route?.chat) {
        const enabled = () => env.CUBEBI_DELIVERIES === 'true' && currentProvider() === aiProvider;
        return chatDelivery(pool, job, signal, lookup, settings(), enabled);
      }
      const resolve = () =>
        lookup().catch(async (error: unknown) => {
          if (error instanceof DisabledOwnerError) await stopForNoAccess();
          throw error;
        });
      if (route) {
        const owner = await resolve();
        signal.throwIfAborted();
        if (route.inbox_reminder) {
          // Never hold a database lock while talking to the relay. Recheck the
          // saved view and schedule at publication, after the send completes.
          const wanted = await inTransaction(pool, (db) => checkDashboardDelivery(db, job, owner));
          if (
            !wanted ||
            !owner.email ||
            env.CUBEBI_DELIVERIES !== 'true' ||
            env.CUBEBI_MAIL_ENABLED !== 'true' ||
            !mailConfigured()
          )
            throw Error('Email unavailable');
          await sendInboxReminder(owner.email, origin, signal);
          const current = await resolve();
          signal.throwIfAborted();
          return dashboardPublisher(job, current);
        }
        return dashboardPublisher(job, owner);
      }
      const read = async () => {
        const owner = await resolve();
        const { role } = identityFor(owner);
        const context = deliveryContext(owner);
        const target = await inSnapshot(pool, async (db) => {
          const row = (
            await db.query<Target>(
              `
          SELECT d.email,d.prompt,d.ai_provider,r.id,r.folder_id,r.owner_sub,r.query_kind,r.query,r.version,
            d.prompt_condition,d.condition_state,(d.condition_context=$5::jsonb AND d.condition_version=r.version) AS condition_current
          FROM report_deliveries d JOIN reports r ON r.id=d.report_id
          JOIN schedules s ON s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
          WHERE d.id=$1 AND d.owner_sub=$2 AND d.issuer=$3 AND s.id=$4 AND s.kind='delivery' AND s.state='active'`,
              [job.target_id, job.person_sub, job.issuer, job.schedule_id, context],
            )
          ).rows[0];
          if (!row || row.query_kind !== 'json' || (row.prompt && role === 'viewer')) return;
          if (row.prompt_condition && (!row.condition_current || row.email || !row.prompt)) return;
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
      const fresh = async () => {
        const current = await read();
        if (
          context !== current.context ||
          target.version !== current.target.version ||
          target.id !== current.target.id ||
          target.email !== current.target.email ||
          target.ai_provider !== current.target.ai_provider ||
          target.prompt !== current.target.prompt ||
          JSON.stringify(target.prompt_condition) !== JSON.stringify(current.target.prompt_condition)
        )
          throw Error('Access changed');
        return current.owner;
      };
      if (target.prompt) {
        if (!aiProvider || aiProvider !== target.ai_provider) throw Error('AI unavailable');
        const check = target.prompt_condition ? await checkPrompt(target, owner, job, cube, signal) : null;
        if (check) {
          await fresh();
          if (!check.facts) return check.publish(null);
        }
        const answer = await scheduledSummary(
          pool,
          settings(),
          owner,
          target.query as Record<string, unknown>,
          target.prompt,
          signal,
          job.request_id,
          check?.facts ?? undefined,
        );
        recipient = (await fresh()).email;
        if (check) return check.publish(answer);
        const saved = await pool.query(
          `UPDATE report_deliveries d SET answer=$2,answer_context=$3,answer_version=$4,answered_at=now(),answer_run_id=$5
        FROM reports r WHERE d.id=$1 AND r.id=d.report_id AND r.version=$4`,
          [job.target_id, answer, context, target.version, job.id],
        );
        if (!saved.rowCount) throw Error('Report changed');
      }
      signal.throwIfAborted();
      if (target.email && recipient) await sendReportMail(recipient, origin + '/#/reports/' + target.id, signal);
      if (target.prompt) return answerPublisher(job, owner);
    },
  };
}
