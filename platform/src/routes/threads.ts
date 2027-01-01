import type { Express, Response } from 'express';
import { requireAiProvider } from './ai.js';
import type pg from 'pg';
import { actorOf } from '../audit.js';
import { readChatHistory } from '../chatHistory.js';
import { saveFeedback } from '../chatFeedback.js';
import { parseChatDashboard } from '../chatDashboard.js';
import { chatMenu } from '../chatMenu.js';
import { ChatQueue } from '../chatQueue.js';
import { clearThreads } from '../chatRetention.js';
import { chatIdentity, runChat } from '../chatRun.js';
import { appendMessage } from '../chatStore.js';
import type { Config } from '../config.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { canScheduleQuestion } from './chatSchedule.js';
import { sessionOf } from '../session.js';
import { onlyKeys, requireLabel, type Body } from '../validate.js';

interface Thread {
  id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}
interface ThreadDetail extends Thread {
  message_id: string | null;
  kind: string | null;
  payload: unknown;
  sent: Date | null;
  feedback: { vote: string; reason: string } | null;
}

const pageSize = 50;
const columns = 'id,title,created_at,updated_at';

function id(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
    throw new HttpError(400, 'Invalid thread id');
  return value;
}
function cursor(value: unknown = '0', max = 9223372036854775807n) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > max)
    throw new HttpError(400, 'Invalid page');
  return value;
}
function required<T>(row: T | null | undefined): T {
  if (!row) throw new HttpError(404, 'Thread not found');
  return row;
}
function field(value: unknown, key: string, max: number, extras: string[] = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected a JSON object');
  const body = value as Body;
  onlyKeys(body, [key, ...extras]);
  const text = requireLabel(body, key, max);

  if (/[\uD800-\uDFFF]/u.test(text)) throw new HttpError(400, 'Invalid text');
  if (key === 'text') {
    const original = body[key] as string;
    if (Array.from(original).length > max) throw new HttpError(400, 'Message is too long');
    return original;
  }
  return text;
}
export function registerThreads(app: Express, pool: pg.Pool, config: Config) {
  const queue = new ChatQueue();
  const aiProvider = config.aiProvider ?? 'anthropic';
  function owner(res: Response) {
    const session = sessionOf(res);
    if (!config.aiAgentSecret) throw new HttpError(503, 'AI is disabled');
    if (!session?.userSub) throw new HttpError(401, 'Not signed in');
    if (session.viewAs != null) throw new HttpError(409, 'End view as before accessing chats');
    return session.userSub;
  }
  app.get(PATHS.chatStatus, (_req, res) => {
    const enabled = !!config.aiAgentSecret && sessionOf(res)?.viewAs == null;
    res.json({
      enabled,
      aiProvider: enabled ? aiProvider : undefined,
      ...(canScheduleQuestion(config, sessionOf(res)) && { canScheduleQuestion: true }),
      retentionDays: config.chatRetentionDays ?? null,
      rowLimit: config.aiMaxRows ?? 100,
    });
  });
  app.get(
    PATHS.chatMenu,
    wrap(async (req, res) => {
      owner(res);
      onlyKeys(req.query, []);
      res.json(await chatMenu(res, config));
    }),
  );
  app.delete(
    PATHS.threads,
    wrap(async (req, res) => {
      const sub = owner(res);
      const body = req.body as Body | undefined;
      if (body?.confirm !== true) throw new HttpError(400, 'Confirmation required');
      onlyKeys(body, ['confirm']);
      await clearThreads(pool, sub, actorOf(res));
      res.status(204).end();
    }),
  );
  app.post(
    PATHS.threadRun,
    wrap(async (req, res) => {
      const sub = owner(res);
      requireAiProvider(req, aiProvider);
      const threadId = id(req.params.id).toLowerCase();
      const text = field(req.body, 'text', 16384, ['dashboard', 'skill']);
      const { skill, dashboard } = req.body as Body;
      const context = parseChatDashboard(dashboard);
      if (
        skill !== undefined &&
        (typeof skill !== 'string' ||
          !/^[a-z0-9-]+$/.test(skill) ||
          !(await chatMenu(res, config, true)).skills.some((s) => s.name === skill))
      )
        throw new HttpError(400, 'Unknown workflow');
      await runChat(queue, pool, config, res, sub, threadId, text, skill, context);
    }),
  );
  app.get(
    PATHS.threads,
    wrap(async (req, res) => {
      const sub = owner(res);
      onlyKeys(req.query, ['offset']);
      const offset = Number(cursor(req.query.offset, 2147483647n));
      const { rows } = await pool.query<Thread>(
        `SELECT ${columns} FROM chat_threads WHERE owner_sub=$1 ORDER BY updated_at DESC,id DESC LIMIT $2 OFFSET $3`,
        [sub, pageSize + 1, offset],
      );
      res.json({ items: rows.slice(0, pageSize), next: rows.length > pageSize ? offset + pageSize : null });
    }),
  );
  app.post(
    PATHS.threads,
    wrap(async (req, res) => {
      const sub = owner(res);
      const title = field(req.body, 'title', 200);
      const { rows } = await pool.query<Thread>(
        `INSERT INTO chat_threads(owner_sub,title) VALUES ($1,$2) RETURNING ${columns}`,
        [sub, title],
      );
      res.status(201).json(rows[0]);
    }),
  );
  app.put(
    PATHS.thread,
    wrap(async (req, res) => {
      const sub = owner(res);
      const title = field(req.body, 'title', 200);
      const { rows } = await pool.query<Thread>(
        `UPDATE chat_threads SET title=$3,updated_at=clock_timestamp() WHERE owner_sub=$1 AND id=$2 RETURNING ${columns}`,
        [sub, id(req.params.id), title],
      );
      res.json(required(rows[0]));
    }),
  );
  app.delete(
    PATHS.thread,
    wrap(async (req, res) => {
      const sub = owner(res);
      const { rowCount } = await pool.query('DELETE FROM chat_threads WHERE owner_sub=$1 AND id=$2', [
        sub,
        id(req.params.id),
      ]);
      required(rowCount);
      res.status(204).end();
    }),
  );
  app.get(
    PATHS.thread,
    wrap(async (req, res) => {
      const sub = owner(res);
      onlyKeys(req.query, ['after']);
      const { rows } = await pool.query<ThreadDetail>(
        `SELECT t.id,t.title,t.created_at,t.updated_at,
     m.id::text AS message_id,m.kind,m.payload,m.created_at AS sent,
     CASE WHEN f.message_id IS NOT NULL THEN json_build_object('vote',f.vote,'reason',f.reason) END AS feedback
     FROM chat_threads t LEFT JOIN chat_messages m ON m.thread_id=t.id AND m.id>$3
     LEFT JOIN chat_feedback f ON f.message_id=m.id
     WHERE t.owner_sub=$1 AND t.id=$2 AND (t.access_context IS NULL OR t.access_context=$5::jsonb) ORDER BY m.id LIMIT $4`,
        [sub, id(req.params.id), cursor(req.query.after), pageSize + 1, JSON.stringify(chatIdentity(res))],
      );
      const { id: threadId, title, created_at, updated_at } = required(rows[0]);
      const messages = rows
        .slice(0, pageSize)
        .filter((r) => r.message_id !== null)
        .map((r) => ({
          id: r.message_id,
          kind: r.kind,
          payload: r.payload,
          created_at: r.sent,
          ...(r.feedback && { feedback: r.feedback }),
        }));
      res.json({
        context:
          rows.length > pageSize
            ? undefined
            : (await readChatHistory(pool, threadId, sub, JSON.stringify(chatIdentity(res)))).meter(),
        thread: { id: threadId, title, created_at, updated_at },
        messages,
        next: rows.length > pageSize ? messages.at(-1)?.id : null,
      });
    }),
  );
  app.put(
    PATHS.chatFeedback,
    wrap(async (req, res) => {
      const sub = owner(res);
      await saveFeedback(
        pool,
        sub,
        id(req.params.id),
        cursor(req.params.messageId),
        JSON.stringify(chatIdentity(res)),
        req.body,
      );
      res.status(204).end();
    }),
  );
  app.post(
    PATHS.threadMessages,
    wrap(async (req, res) => {
      const sub = owner(res);
      const text = field(req.body, 'text', 16384);
      const message = await appendMessage(pool, sub, id(req.params.id), { kind: 'user', payload: { text } });
      res.status(201).json(required(message));
    }),
  );
}
