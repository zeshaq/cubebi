// The audit log's writer (src/audit.ts; plan 1.7 package 1, steps 2 and 3, and its acceptance list): every field of a
// record against hostile input, every action's detail keys, the refusal of an unknown action, an extra key and a long
// string; the after-the-fact writer that never throws; the bound of refusal records; and the content routes, through
// the whole app, with a stand-in client: each change and its record in one transaction, and a client whose audit insert
// rejects, or stores no row, sends ROLLBACK, never COMMIT, and answers 500 with errorAnswer's fixed body. Every value is
// made up.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  ACTION_SPEC,
  ACTOR_NAME_MAX,
  AUDIT_ACTIONS,
  AUDIT_OBJECT_TYPES,
  AUDIT_SQL,
  auditLog,
  auditRecord,
  AuditNotStored,
  AuditRecordRefused,
  RefusalLimiter,
  refusalRecorder,
  REFUSAL_LIMITS,
  routeEntryNames,
  writeAudit,
  writeRecord,
  type AuditInput,
  type AuditRecord,
} from '../src/audit.js';
import { isAllowedAuthLine } from '../src/authLog.js';
import { loadConfig } from '../src/config.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import type { Oidc } from '../src/oidc.js';
import { CUBE_PERMISSIONS, DECIDED_IN_PROXY, ROUTE_TABLE } from '../src/permissions.js';
import { DASHBOARD_SQL } from '../src/routes/dashboards.js';
import { FOLDER_SQL } from '../src/routes/folders.js';
import { REPORT_SQL } from '../src/routes/reports.js';
import { Sealer } from '../src/seal.js';
import type { SessionRow } from '../src/sessionStore.js';
import { failingPool, RecordingAudit } from './helpers/audit.js';
import { World } from './helpers/content.js';
import { FakeClock, MemoryStore, settle } from './helpers/memory.js';

const ACTOR = { sub: 'made-up-sub', name: 'made-up-user' };
const MIGRATION = new URL('../migrations/0004_audit_log.sql', import.meta.url);
/** The action check before presets. */
const ACTIONS_MIGRATION = new URL('../migrations/0009_content_permissions.sql', import.meta.url);
/** The object type check before presets. */
const TYPES_MIGRATION = new URL('../migrations/0008_folders.sql', import.meta.url);
/** A valid detail of a move, and of a grant. */
const MOVED = { from_folder_id: null, to_folder_id: 4 };
const GRANTED = { principal_type: 'group', principal: 'made-up group', level: 'full', previous_level: null };
const MODEL_REVISION = { view: 'sales', revision: 17 };
const MODEL_ACTIONS = [
  'model.draft.save',
  'model.review.submit',
  'model.review.approve',
  'model.review.reject',
  'model.review.publish',
] as const;

/** A valid input for each action. */
const VALID: Record<(typeof AUDIT_ACTIONS)[number], AuditInput> = {
  'sign-in': { actor: ACTOR, action: 'sign-in' },
  'sign-in-failed': { actor: ACTOR, action: 'sign-in-failed', detail: { reason: 'no_sid' } },
  'sign-out': { actor: ACTOR, action: 'sign-out' },
  'sign-out-everywhere': { actor: ACTOR, action: 'sign-out-everywhere' },
  'session-ended': { actor: ACTOR, action: 'session-ended', detail: { reason: 'invalid_grant' } },
  'chart.create': { actor: ACTOR, action: 'chart.create', objectId: 7 },
  'chart.update': { actor: ACTOR, action: 'chart.update', objectId: 7 },
  'chart.delete': { actor: ACTOR, action: 'chart.delete', objectId: 7, detail: { cascaded_items: 0 } },
  'report.create': { actor: ACTOR, action: 'report.create', objectId: 7 },
  'report.update': { actor: ACTOR, action: 'report.update', objectId: 7 },
  'delivery.save': { actor: ACTOR, action: 'delivery.save', objectId: 7 },
  'delivery.delete': { actor: ACTOR, action: 'delivery.delete', objectId: 7 },
  'delivery.now': { actor: ACTOR, action: 'delivery.now', objectId: 7 },
  'dashboard.delivery.save': { actor: ACTOR, action: 'dashboard.delivery.save', objectId: 7 },
  'dashboard.delivery.delete': { actor: ACTOR, action: 'dashboard.delivery.delete', objectId: 7 },
  'dashboard.delivery.now': { actor: ACTOR, action: 'dashboard.delivery.now', objectId: 7 },
  'dashboard.delivery.leave': { actor: ACTOR, action: 'dashboard.delivery.leave', objectId: 7 },
  'report.delete': { actor: ACTOR, action: 'report.delete', objectId: 7, detail: { cascaded_items: 0 } },
  'report.move': { actor: ACTOR, action: 'report.move', objectId: 7, detail: MOVED },
  'report.grant': { actor: ACTOR, action: 'report.grant', objectId: 7, detail: GRANTED },
  'alert.create': { actor: ACTOR, action: 'alert.create', objectId: 7, detail: { alert_id: 8 } },
  'alert.delete': { actor: ACTOR, action: 'alert.delete', objectId: 7, detail: { alert_id: 8 } },
  'alert.check': { actor: ACTOR, action: 'alert.check', objectId: 7, detail: { alert_id: 8 } },
  'alert.schedule': { actor: ACTOR, action: 'alert.schedule', objectId: 7, detail: { alert_id: 8 } },
  'alert.unschedule': { actor: ACTOR, action: 'alert.unschedule', objectId: 7, detail: { alert_id: 8 } },
  'chat.schedule.save': { actor: ACTOR, action: 'chat.schedule.save' },
  'chat.schedule.delete': { actor: ACTOR, action: 'chat.schedule.delete' },
  'chat.schedule.now': { actor: ACTOR, action: 'chat.schedule.now' },
  'model.draft.save': { actor: ACTOR, action: 'model.draft.save', detail: MODEL_REVISION },
  'model.review.submit': { actor: ACTOR, action: 'model.review.submit', detail: MODEL_REVISION },
  'model.review.approve': { actor: ACTOR, action: 'model.review.approve', detail: MODEL_REVISION },
  'model.review.reject': { actor: ACTOR, action: 'model.review.reject', detail: MODEL_REVISION },
  'model.review.publish': { actor: ACTOR, action: 'model.review.publish', detail: MODEL_REVISION },
  'chat.delete-all': { actor: ACTOR, action: 'chat.delete-all', detail: { count: 0 } },
  'ai.check': { actor: ACTOR, action: 'ai.check', detail: {} },
  'folder.create': { actor: ACTOR, action: 'folder.create', objectId: 5 },
  'folder.update': { actor: ACTOR, action: 'folder.update', objectId: 5 },
  'folder.delete': { actor: ACTOR, action: 'folder.delete', objectId: 5 },
  'folder.move': { actor: ACTOR, action: 'folder.move', objectId: 5, detail: MOVED },
  'folder.grant': { actor: ACTOR, action: 'folder.grant', objectId: 5, detail: GRANTED },
  'dashboard.create': { actor: ACTOR, action: 'dashboard.create', objectId: 3 },
  'dashboard.update': { actor: ACTOR, action: 'dashboard.update', objectId: 3 },
  'dashboard.publish': { actor: ACTOR, action: 'dashboard.publish', objectId: 3 },
  'dashboard.download': { actor: ACTOR, action: 'dashboard.download', objectId: 3 },
  'report.download': { actor: ACTOR, action: 'report.download', objectId: 3 },
  'dashboard.restore': { actor: ACTOR, action: 'dashboard.restore', objectId: 3 },
  'dashboard.delete': { actor: ACTOR, action: 'dashboard.delete', objectId: 3, detail: { cascaded_items: 2 } },
  'dashboard.move': { actor: ACTOR, action: 'dashboard.move', objectId: 3, detail: MOVED },
  'dashboard.grant': { actor: ACTOR, action: 'dashboard.grant', objectId: 3, detail: GRANTED },
  'dashboard.item.add': { actor: ACTOR, action: 'dashboard.item.add', objectId: 9, detail: { dashboard_id: 3 } },
  'dashboard.item.update': {
    actor: ACTOR,
    action: 'dashboard.item.update',
    objectId: 9,
    detail: { dashboard_id: 3 },
  },
  'dashboard.item.remove': {
    actor: ACTOR,
    action: 'dashboard.item.remove',
    objectId: 9,
    detail: { dashboard_id: 3 },
  },
  'dashboard.preset.save': {
    actor: ACTOR,
    action: 'dashboard.preset.save',
    objectId: 11,
    detail: { dashboard_id: 3 },
  },
  'dashboard.preset.delete': {
    actor: ACTOR,
    action: 'dashboard.preset.delete',
    objectId: 11,
    detail: { dashboard_id: 3 },
  },
  'dashboard.order': { actor: ACTOR, action: 'dashboard.order', objectId: 3, detail: { dashboard_id: 3 } },
  refused: { actor: ACTOR, action: 'refused', objectId: 'POST /api/reports', detail: { role: 'viewer' } },
  'view-as.start': {
    actor: ACTOR,
    action: 'view-as.start',
    detail: { role: 'viewer', groups: ['finance', 'made-up group'], country: 'Germany' },
  },
  'view-as.stop': { actor: ACTOR, action: 'view-as.stop', detail: { reason: 'stopped' } },
};

const refusedFor = (input: AuditInput): string => {
  try {
    auditRecord(input);
    return 'accepted';
  } catch (e) {
    expect(e).toBeInstanceOf(AuditRecordRefused);
    return (e as Error).message;
  }
};

it.each(MODEL_ACTIONS)('%s records only the view and revision', (action) => {
  const input = VALID[action];
  expect(() => auditRecord({ ...input, objectId: 1 })).toThrow(AuditRecordRefused);
  for (const view of ['sales', 'orders_overview'])
    expect(auditRecord({ ...input, detail: { view, revision: 1 } }).detail).toEqual({ view, revision: 1 });
  for (const detail of [
    { view: 'arbitrary', revision: 1 },
    { view: 'sales', revision: 0 },
    { view: 'sales', revision: '1' },
    { view: 'sales', revision: 1, yaml: 'private text' },
    { view: 'sales', revision: 1, fingerprint: 'a'.repeat(64) },
    { view: 'sales', revision: 1, reviewed_by: 'made-up-sub' },
    { view: 'sales' },
    { revision: 1 },
  ]) {
    expect(() => auditRecord({ ...input, detail })).toThrow(AuditRecordRefused);
  }
});

describe('the lists', () => {
  it('the actions and object types match 0045 and retain those of earlier migrations', async () => {
    const { readFile } = await import('node:fs/promises');
    const sql = await readFile(MIGRATION, 'utf8');
    const now = await readFile(ACTIONS_MIGRATION, 'utf8');
    const check = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(now)?.[1] ?? '';
    const latest = await readFile(new URL('../migrations/0045_model_reviews.sql', import.meta.url), 'utf8');
    const draftIndex = AUDIT_ACTIONS.indexOf('model.draft.save');
    expect(AUDIT_ACTIONS.slice(draftIndex, draftIndex + MODEL_ACTIONS.length)).toEqual(MODEL_ACTIONS);
    const drafts = await readFile(new URL('../migrations/0044_model_draft_audit.sql', import.meta.url), 'utf8');
    const draftActions = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(drafts)?.[1] ?? '';
    const beforeReviews = AUDIT_ACTIONS.filter((a) => !a.startsWith('model.review.'));
    expect([...draftActions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(beforeReviews);
    const readers = await readFile(new URL('../migrations/0043_dashboard_readers.sql', import.meta.url), 'utf8');
    const readerActions = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(readers)?.[1] ?? '';
    const beforeHistory = beforeReviews.filter((a) => a !== 'model.draft.save');
    expect([...readerActions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(beforeHistory);
    const chat = await readFile(new URL('../migrations/0039_chat_schedule.sql', import.meta.url), 'utf8');
    const chatActions = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(chat)?.[1] ?? '';
    const beforeReaders = beforeHistory.filter((a) => a !== 'dashboard.delivery.leave');
    expect([...chatActions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(beforeReaders);
    const beforeChat = beforeReaders.filter((a) => !a.startsWith('chat.schedule.'));
    const dashboard = await readFile(new URL('../migrations/0035_dashboard_deliveries.sql', import.meta.url), 'utf8');
    const dashboardActions =
      /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(dashboard)?.[1] ?? '';
    expect([...dashboardActions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(beforeChat);
    const previous = await readFile(new URL('../migrations/0034_alert_schedules.sql', import.meta.url), 'utf8');
    const previousActions =
      /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(previous)?.[1] ?? '';
    expect([...previousActions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(
      beforeChat.filter((a) => !a.startsWith('dashboard.delivery.')),
    );
    const prior = await readFile(new URL('../migrations/0030_standalone.sql', import.meta.url), 'utf8');
    const priorActions = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(prior)?.[1] ?? '';
    expect([...priorActions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(
      beforeChat.filter(
        (a) => !a.startsWith('dashboard.delivery.') && !['alert.schedule', 'alert.unschedule'].includes(a),
      ),
    );
    const eleven = await readFile(new URL('../migrations/0011_dashboard_presets.sql', import.meta.url), 'utf8');
    const actions = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(latest)?.[1] ?? '';
    const objects =
      /CONSTRAINT audit_log_object_type_check CHECK \(object_type IN \(([^)]*)\)\)/s.exec(eleven)?.[1] ?? '';
    expect([...actions.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual([...AUDIT_ACTIONS]);
    expect([...objects.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual([...AUDIT_OBJECT_TYPES]);
    const presets = AUDIT_ACTIONS.filter((a) => a.startsWith('dashboard.preset.'));
    expect(presets).toEqual(['dashboard.preset.save', 'dashboard.preset.delete']);
    expect([...check.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(
      beforeHistory.filter(
        (a) =>
          a !== 'ai.check' &&
          a !== 'chat.delete-all' &&
          !a.startsWith('chat.schedule.') &&
          !a.startsWith('alert.') &&
          !a.startsWith('delivery.') &&
          !a.startsWith('dashboard.delivery.') &&
          !a.startsWith('dashboard.preset.') &&
          !['dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download'].includes(a),
      ),
    );
    // 0008's list is the same without the moves and grants, 0007's also without the folder actions, and 0004's also
    // without the report actions (0007) and the two view-as actions (0006): nothing went.
    const types8 = await readFile(TYPES_MIGRATION, 'utf8');
    const eighth = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(types8)?.[1] ?? '';
    const old = beforeHistory.filter(
      (a) =>
        !/\.(move|grant)$/.test(a) &&
        a !== 'ai.check' &&
        a !== 'chat.delete-all' &&
        !a.startsWith('chat.schedule.') &&
        !a.startsWith('alert.') &&
        !a.startsWith('delivery.') &&
        !a.startsWith('dashboard.delivery.') &&
        !a.startsWith('dashboard.preset.') &&
        !['dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download'].includes(a),
    );
    expect([...eighth.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(old);
    const before = await readFile(new URL('../migrations/0007_reports.sql', import.meta.url), 'utf8');
    const seventh = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(before)?.[1] ?? '';
    expect([...seventh.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(old.filter((a) => !a.startsWith('folder.')));
    const first = /CONSTRAINT audit_log_action_check CHECK \(action IN \(([^)]*)\)\)/s.exec(sql)?.[1] ?? '';
    expect([...first.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(
      old.filter((a) => !/^(view-as|report|folder)\./.test(a)),
    );
    expect(Object.keys(ACTION_SPEC)).toEqual([...AUDIT_ACTIONS]);
    expect(sql).toContain("CHECK (outcome IN ('ok', 'refused', 'failed'))");
    const types =
      /CONSTRAINT audit_log_object_type_check CHECK \(object_type IN \(([^)]*)\)\)/s.exec(types8)?.[1] ?? '';
    expect(now).not.toContain('CONSTRAINT audit_log_object_type_check');
    expect([...AUDIT_OBJECT_TYPES].filter((t) => t !== 'dashboard_preset')).toEqual(
      [...types.matchAll(/'([^']+)'/g)].map((m) => m[1]),
    );
    expect([...AUDIT_OBJECT_TYPES]).toContain('dashboard_preset');
  });

  it('the one statement inserts, and nothing in the module updates, deletes or truncates', () => {
    expect(Object.values(AUDIT_SQL)).toEqual([
      'INSERT INTO public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id, detail) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7)',
    ]);
  });

  it('the route names are the permission table entries that name a permission, and the Cube entries', () => {
    const names = routeEntryNames();
    for (const e of ROUTE_TABLE) {
      expect(names.has(`${e.method} ${e.path}`), `${e.method} ${e.path}`).toBe(e.permission !== DECIDED_IN_PROXY);
    }
    for (const p of CUBE_PERMISSIONS.keys()) expect(names.has(`cube ${p}`)).toBe(true);
    expect(names.size).toBe(
      ROUTE_TABLE.filter((e) => e.permission !== DECIDED_IN_PROXY).length + CUBE_PERMISSIONS.size,
    );
  });
});

describe('auditRecord: every action and its detail keys', () => {
  it.each(AUDIT_ACTIONS)('%s: a valid input is accepted, with the fixed outcome and object type', (action) => {
    const r = auditRecord(VALID[action]);
    expect(r.action).toBe(action);
    expect(r.outcome).toBe(ACTION_SPEC[action].outcome);
    expect(r.objectType).toBe(ACTION_SPEC[action].objectType);
    expect(Object.keys(r.detail).sort()).toEqual(Object.keys(ACTION_SPEC[action].detail).sort());
    expect(Object.isFrozen(r)).toBe(true);
  });

  it('the outcome and object type per action, as plan 1.7 step 2 names them', () => {
    const short = Object.fromEntries(
      AUDIT_ACTIONS.map((a) => [
        a,
        `${ACTION_SPEC[a].outcome} ${ACTION_SPEC[a].objectType ?? '-'} ${Object.keys(ACTION_SPEC[a].detail).join(',')}`,
      ]),
    );
    expect(short).toEqual({
      'sign-in': 'ok - ',
      'sign-in-failed': 'failed - reason',
      'sign-out': 'ok - ',
      'sign-out-everywhere': 'ok - ',
      'session-ended': 'ok - reason',
      'chart.create': 'ok chart ',
      'chart.update': 'ok chart ',
      'chart.delete': 'ok chart cascaded_items',
      'report.create': 'ok report ',
      'report.update': 'ok report ',
      'delivery.save': 'ok report ',
      'delivery.delete': 'ok report ',
      'delivery.now': 'ok report ',
      'dashboard.delivery.save': 'ok dashboard ',
      'dashboard.delivery.delete': 'ok dashboard ',
      'dashboard.delivery.now': 'ok dashboard ',
      'dashboard.delivery.leave': 'ok dashboard ',
      'report.delete': 'ok report cascaded_items',
      'report.move': 'ok report from_folder_id,to_folder_id',
      'report.grant': 'ok report principal_type,principal,level,previous_level',
      'alert.create': 'ok report alert_id',
      'alert.delete': 'ok report alert_id',
      'alert.check': 'ok report alert_id',
      'alert.schedule': 'ok report alert_id',
      'alert.unschedule': 'ok report alert_id',
      'ai.check': 'ok - ',
      'chat.schedule.save': 'ok - ',
      'chat.schedule.delete': 'ok - ',
      'chat.schedule.now': 'ok - ',
      'model.draft.save': 'ok - view,revision',
      'model.review.submit': 'ok - view,revision',
      'model.review.approve': 'ok - view,revision',
      'model.review.reject': 'ok - view,revision',
      'model.review.publish': 'ok - view,revision',
      'chat.delete-all': 'ok - count',
      'folder.create': 'ok folder ',
      'folder.update': 'ok folder ',
      'folder.delete': 'ok folder ',
      'folder.move': 'ok folder from_folder_id,to_folder_id',
      'folder.grant': 'ok folder principal_type,principal,level,previous_level',
      'dashboard.create': 'ok dashboard ',
      'dashboard.update': 'ok dashboard ',
      'dashboard.publish': 'ok dashboard ',
      'dashboard.restore': 'ok dashboard ',
      'report.download': 'ok report ',
      'dashboard.download': 'ok dashboard ',
      'dashboard.delete': 'ok dashboard cascaded_items',
      'dashboard.move': 'ok dashboard from_folder_id,to_folder_id',
      'dashboard.grant': 'ok dashboard principal_type,principal,level,previous_level',
      'dashboard.item.add': 'ok dashboard_item dashboard_id',
      'dashboard.item.update': 'ok dashboard_item dashboard_id',
      'dashboard.item.remove': 'ok dashboard_item dashboard_id',
      'dashboard.preset.save': 'ok dashboard_preset dashboard_id',
      'dashboard.preset.delete': 'ok dashboard_preset dashboard_id',
      'dashboard.order': 'ok dashboard dashboard_id',
      refused: 'refused route role',
      'view-as.start': 'ok - role,groups,country',
      'view-as.stop': 'ok - reason',
    });
  });

  it.each(AUDIT_ACTIONS)('%s: an extra detail key is refused, and so is a missing one', (action) => {
    const v = VALID[action];
    const detail = { ...((v.detail as Record<string, unknown> | undefined) ?? {}) };
    expect(refusedFor({ ...v, detail: { ...detail, extra: 1 } })).toMatch(/^audit record refused: detail/);
    expect(refusedFor({ ...v, detail: { ...detail, token: 'made-up-token' } })).toMatch(
      /^audit record refused: detail/,
    );
    for (const key of Object.keys(detail)) {
      const less = { ...detail };
      delete less[key];
      expect(refusedFor({ ...v, detail: less })).toMatch(/^audit record refused: detail/);
    }
  });
});

describe('auditRecord: every field against hostile input', () => {
  it('the subject: any non-empty string; empty or not a string is refused', () => {
    for (const sub of ['x', '0', ' ', 'made-up-sub-with spaces/and;"quotes\'', 'é', '‮']) {
      expect(auditRecord({ ...VALID['sign-in'], actor: { sub, name: 'u' } }).actorSub).toBe(sub);
    }
    for (const sub of ['', 5, null, undefined, {}, ['x'], true]) {
      expect(refusedFor({ ...VALID['sign-in'], actor: { sub, name: 'u' } })).toBe('audit record refused: actor_sub');
    }
    for (const actor of [null, undefined, 'made-up-sub', 7]) {
      expect(refusedFor({ action: 'sign-in', actor } as unknown as AuditInput)).toBe('audit record refused: actor');
    }
  });

  it('the username: a string, empty allowed, cut to 255 characters (whole code points); not a string is refused', () => {
    expect(auditRecord({ ...VALID['sign-in'], actor: { sub: 's', name: '' } }).actorName).toBe('');
    expect(auditRecord({ ...VALID['sign-in'], actor: { sub: 's', name: 'a'.repeat(255) } }).actorName).toHaveLength(
      255,
    );
    expect(auditRecord({ ...VALID['sign-in'], actor: { sub: 's', name: 'a'.repeat(10_000) } }).actorName).toBe(
      'a'.repeat(ACTOR_NAME_MAX),
    );
    const emoji = auditRecord({ ...VALID['sign-in'], actor: { sub: 's', name: '\u{1F600}'.repeat(300) } }).actorName;
    expect(Array.from(emoji)).toHaveLength(255);
    expect(emoji).toBe('\u{1F600}'.repeat(255));
    for (const name of [null, undefined, 5, {}, ['u']]) {
      expect(refusedFor({ ...VALID['sign-in'], actor: { sub: 's', name } })).toBe('audit record refused: actor_name');
    }
  });

  it('the action: only one of the list, exactly', () => {
    for (const action of [
      'report.read',
      'SIGN-IN',
      ' sign-in',
      'sign-in ',
      'token.create',
      '__proto__',
      'constructor',
      'toString',
      '',
      null,
      undefined,
      7,
      ['sign-in'],
      'x'.repeat(100_000),
    ]) {
      expect(refusedFor({ actor: ACTOR, action })).toBe('audit record refused: action');
    }
  });

  it('the object id: none for actions without an object; a positive integer for content; nothing else', () => {
    expect(refusedFor({ ...VALID['sign-in'], objectId: 5 })).toBe('audit record refused: object_id');
    expect(refusedFor({ ...VALID['sign-out'], objectId: 'x' })).toBe('audit record refused: object_id');
    expect(auditRecord({ ...VALID['sign-in'], objectId: null }).objectId).toBeNull();
    expect(auditRecord({ ...VALID['report.create'], objectId: 12 }).objectId).toBe('12');
    expect(auditRecord({ ...VALID['report.create'], objectId: '12' }).objectId).toBe('12');
    expect(auditRecord({ ...VALID['report.create'], objectId: Number.MAX_SAFE_INTEGER }).objectId).toBe(
      String(Number.MAX_SAFE_INTEGER),
    );
    for (const objectId of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2 ** 53,
      '0',
      '012',
      '1e3',
      ' 1',
      '1 ',
      '0x10',
      '12; DROP TABLE reports',
      '/api/reports/12',
      '9'.repeat(17),
      null,
      undefined,
      true,
      [1],
      {},
    ]) {
      expect(refusedFor({ ...VALID['report.create'], objectId }), JSON.stringify(objectId) ?? 'undefined').toBe(
        'audit record refused: object_id',
      );
    }
  });

  it('the object id of a refusal: only a permission table entry name, never a raw path', () => {
    for (const name of [
      'POST /api/reports',
      'PUT /api/dashboards/:id/order',
      'HEAD /api/me',
      'cube sql',
      'cube meta',
    ]) {
      expect(auditRecord({ ...VALID.refused, objectId: name }).objectId).toBe(name);
    }
    for (const objectId of [
      '/api/reports',
      'POST /api/reports/12',
      'POST /api/reports?x=1',
      'GET /api/health',
      'GET /api/auth/callback',
      'ALL /cubejs-api/v1/:a',
      'cube context',
      'cube sql?query=x',
      'cube /cubejs-api/v1/sql',
      'post /api/reports',
      'POST  /api/reports',
      'x'.repeat(10_000),
      7,
      null,
    ]) {
      expect(refusedFor({ ...VALID.refused, objectId }), String(objectId)).toBe('audit record refused: object_id');
    }
  });

  it('detail values: only the codes of their lists and numbers of their kind; a long string is refused', () => {
    for (const reason of ['no_state', 'no_cookie', 'expired', 'denied', 'NO_SID', 'no_sid ', 'x'.repeat(10_000), 1]) {
      expect(refusedFor({ ...VALID['sign-in-failed'], detail: { reason } })).toBe(
        'audit record refused: detail.reason',
      );
    }
    for (const reason of ['no_sid', 'no_refresh_token', 'auth_time', 'store']) {
      expect(auditRecord({ ...VALID['sign-in-failed'], detail: { reason } }).detail).toEqual({ reason });
    }
    for (const reason of ['invalid_grant', 'sub_changed', 'no_id_token', 'unreadable']) {
      expect(auditRecord({ ...VALID['session-ended'], detail: { reason } }).detail).toEqual({ reason });
    }
    for (const reason of ['row_gone', 'timeout', 'no_sid']) {
      expect(refusedFor({ ...VALID['session-ended'], detail: { reason } })).toBe('audit record refused: detail.reason');
    }
    for (const role of ['superuser', 'Admin', '', 'none', null]) {
      expect(refusedFor({ ...VALID.refused, detail: { role } })).toBe('audit record refused: detail.role');
    }
    for (const dashboard_id of ['3', 0, -3, 1.5, null]) {
      expect(refusedFor({ ...VALID['dashboard.item.add'], detail: { dashboard_id } })).toBe(
        'audit record refused: detail.dashboard_id',
      );
      for (const action of ['dashboard.preset.save', 'dashboard.preset.delete'] as const) {
        expect(refusedFor({ ...VALID[action], detail: { dashboard_id } })).toBe(
          'audit record refused: detail.dashboard_id',
        );
      }
    }
    for (const action of ['dashboard.preset.save', 'dashboard.preset.delete'] as const) {
      const r = auditRecord(VALID[action]);
      expect(r.objectType).toBe('dashboard_preset');
      expect(r.objectId).toBe('11');
      for (const extra of [{ view: 'made-up-view' }, { name: 'made-up-name' }, { view: null, name: null }])
        expect(refusedFor({ ...VALID[action], detail: { dashboard_id: 3, ...extra } })).toMatch(
          /^audit record refused: detail/,
        );
    }
    for (const cascaded_items of ['2', -1, 0.5, null]) {
      expect(refusedFor({ ...VALID['report.delete'], detail: { cascaded_items } })).toBe(
        'audit record refused: detail.cascaded_items',
      );
    }
    expect(auditRecord({ ...VALID['report.delete'], detail: { cascaded_items: 0 } }).detail).toEqual({
      cascaded_items: 0,
    });
  });

  it("a move: each folder is an id or null, never an id's text or another number", () => {
    for (const key of ['from_folder_id', 'to_folder_id']) {
      const move = (v: unknown): AuditInput => ({ ...VALID['report.move'], detail: { ...MOVED, [key]: v } });
      for (const v of [null, 1, 2147483647]) expect(auditRecord(move(v)).detail[key]).toBe(v);
      for (const v of ['4', 0, -1, 1.5, true, [4], {}, undefined])
        expect(refusedFor(move(v))).toBe(`audit record refused: detail.${key}`);
    }
  });

  it('a grant: the levels, the kind of principal, and a principal that fits its kind', () => {
    const grant = (over: Record<string, unknown>): AuditInput => ({
      ...VALID['report.grant'],
      detail: { ...GRANTED, ...over },
    });
    for (const key of ['level', 'previous_level']) {
      for (const v of ['view', 'edit', 'full', null]) expect(auditRecord(grant({ [key]: v })).detail[key]).toBe(v);
      for (const v of ['FULL', 'none', '', 3, true, ['full'], undefined])
        expect(refusedFor(grant({ [key]: v }))).toBe(`audit record refused: detail.${key}`);
    }
    for (const v of ['users', 'Everyone', '', null, 1])
      expect(refusedFor(grant({ principal_type: v }))).toBe('audit record refused: detail.principal_type');
    const fits = (type: string, principal: unknown): string =>
      refusedFor(grant({ principal_type: type, principal: principal }));
    const refused = 'audit record refused: detail.principal';
    expect(fits('everyone', null)).toBe('accepted');
    for (const v of ['', 'everyone', 'x']) expect(fits('everyone', v)).toBe(refused);
    for (const v of ['sales', 'made-up group', 'a'.repeat(64)]) expect(fits('group', v)).toBe('accepted');
    for (const v of [null, '', ' sales', 'a'.repeat(65), 'a/b', '<b>x</b>', 'caf\u00e9', 'eyJa.eyJb.c'])
      expect(fits('group', v), String(v)).toBe(refused);
    for (const v of ['made-up-sub', 'x', 'auth0|made up', '\u00e9', 'a'.repeat(255)])
      expect(fits('user', v)).toBe('accepted');
    for (const v of [null, '', 'a'.repeat(256), 'a\nb', 'a\0', '\u0085'])
      expect(fits('user', v), JSON.stringify(v)).toBe(refused);
    for (const v of [5, {}, ['x'], undefined]) expect(fits('user', v)).toBe(refused);
  });

  it('detail itself: a plain object only (no array, no null prototype, no __proto__ key)', () => {
    for (const detail of [
      [],
      'x',
      5,
      null,
      Object.create(null) as object,
      JSON.parse('{"__proto__":{"role":"admin"}}'),
    ]) {
      const r = refusedFor({ ...VALID['sign-in'], detail: detail as unknown });
      if (detail === null)
        expect(r).toBe('accepted'); // null is "no detail", as undefined
      else expect(r).toMatch(/^audit record refused: detail/);
    }
    expect(
      refusedFor({ ...VALID.refused, detail: JSON.parse('{"role":"viewer","__proto__":{"x":1}}') as unknown }),
    ).toBe('audit record refused: detail');
  });
});

describe('writeAudit and the after-the-fact writer', () => {
  /**
   * A client that records its queries; `fail` makes them reject. `rowCount` is what a query that succeeds answers (0:
   * the insert stored nothing, as with a DO INSTEAD NOTHING rule or a BEFORE trigger that returns NULL).
   */
  const client = (
    fail = false,
    rowCount: number | null = 1,
  ): { db: pg.Pool; seen: { text: string; values?: unknown[] }[] } => {
    const seen: { text: string; values?: unknown[] }[] = [];
    const db = {
      query: (text: string, values?: unknown[]) => {
        seen.push({ text, values });
        return fail
          ? Promise.reject(
              Object.assign(new Error('made-up failure, Failing row contains (made-up-sub)'), { code: '23514' }),
            )
          : Promise.resolve({ rows: [], rowCount });
      },
    } as unknown as pg.Pool;
    return { db, seen };
  };

  it('inserts a record with the given client: the seven values, detail as JSON', async () => {
    const { db, seen } = client();
    await writeAudit(db, auditRecord(VALID['dashboard.item.add']));
    expect(seen).toEqual([
      {
        text: AUDIT_SQL.insert,
        values: [
          'made-up-sub',
          'made-up-user',
          'dashboard.item.add',
          'ok',
          'dashboard_item',
          '9',
          '{"dashboard_id":3}',
        ],
      },
    ]);
  });

  it('refuses a record auditRecord did not build (a look-alike object), and queries nothing', async () => {
    const { db, seen } = client();
    const forged = { ...auditRecord(VALID['sign-in']), action: 'sign-in' } as AuditRecord;
    await expect(writeAudit(db, forged)).rejects.toBeInstanceOf(AuditRecordRefused);
    expect(seen).toEqual([]);
  });

  it('writeRecord throws only the failure code, never the database message (it can hold the failing row)', async () => {
    const { db } = client(true);
    const e = await writeRecord(db, VALID['report.create']).catch((x: unknown) => x);
    expect(e).toMatchObject({ name: 'AuditWriteFailed', code: '23514', message: 'audit write failed: 23514' });
    const refused = await writeRecord(db, { ...VALID['report.create'], objectId: 'x' }).catch((x: unknown) => x);
    expect(refused).toMatchObject({ name: 'AuditWriteFailed', code: 'record_refused' });
  });

  it('an insert that stores no row, or more than one, without an error fails with not_stored (G1 pass 1 S1)', async () => {
    for (const rows of [0, 2, null]) {
      const { db, seen } = client(false, rows);
      const e = await writeAudit(db, auditRecord(VALID['sign-in'])).catch((x: unknown) => x);
      expect(e, `rowCount ${String(rows)}`).toBeInstanceOf(AuditNotStored);
      expect(e).toMatchObject({ code: 'not_stored', message: 'audit record not stored' });
      expect(seen.map((q) => q.text)).toEqual([AUDIT_SQL.insert]);
    }
    const thrown = await writeRecord(client(false, 0).db, VALID['report.create']).catch((x: unknown) => x);
    expect(thrown).toMatchObject({
      name: 'AuditWriteFailed',
      code: 'not_stored',
      message: 'audit write failed: not_stored',
    });
    const lines: string[] = [];
    await expect(auditLog(client(false, 0).db, (l) => lines.push(l)).after(VALID['sign-out'])).resolves.toBeUndefined();
    expect(lines).toEqual(['audit write failed: not_stored']);
    expect(isAllowedAuthLine(lines[0] ?? '')).toBe(true);
  });

  it('after(): never rejects; a failed write and a refused record are logged by their code only', async () => {
    const lines: string[] = [];
    const log = (l: string): number => lines.push(l);
    await expect(auditLog(failingPool(), log).after(VALID['sign-out'])).resolves.toBeUndefined();
    await expect(
      auditLog(client().db, log).after({ ...VALID['sign-out'], detail: { token: 'made-up' } }),
    ).resolves.toBeUndefined();
    await expect(auditLog(client(true).db, log).after(VALID['sign-out'])).resolves.toBeUndefined();
    expect(lines).toEqual([
      'audit write failed: 57P01',
      'audit write failed: record_refused',
      'audit write failed: 23514',
    ]);
    for (const l of lines) expect(isAllowedAuthLine(l)).toBe(true);
    const thrown = {
      query: () => {
        throw new Error('made-up synchronous failure');
      },
    } as unknown as pg.Pool;
    await expect(auditLog(thrown, log).after(VALID['sign-out'])).resolves.toBeUndefined();
    expect(lines.at(-1)).toBe('audit write failed: unknown');
  });
});

describe('the bound of refusal records (rule 4)', () => {
  it('once per session and entry within 60 s of that pair last record; other pairs are their own', () => {
    let now = 1_000_000;
    const l = new RefusalLimiter({ now: () => now });
    expect(REFUSAL_LIMITS).toEqual({ windowMs: 60_000, maxPairs: 10_000 });
    expect(l.take('s1', 'POST /api/reports')).toBe(true);
    expect(l.take('s1', 'POST /api/reports')).toBe(false);
    expect(l.take('s1', 'cube sql')).toBe(true);
    expect(l.take('s2', 'POST /api/reports')).toBe(true);
    now += 59_999;
    expect(l.take('s1', 'POST /api/reports')).toBe(false);
    now += 1;
    expect(l.take('s1', 'POST /api/reports')).toBe(true);
    // The window counts from the last record, not from the last refusal.
    now += 30_000;
    expect(l.take('s1', 'POST /api/reports')).toBe(false);
    now += 30_000;
    expect(l.take('s1', 'POST /api/reports')).toBe(true);
  });

  it('keeps at most maxPairs pairs, dropping the one whose last record is oldest', () => {
    let now = 0;
    const l = new RefusalLimiter({ now: () => now, maxPairs: 3 });
    for (const e of ['a', 'b', 'c']) {
      now += 1;
      expect(l.take('s', e)).toBe(true);
    }
    expect(l.take('s', 'a')).toBe(false); // inside its window: kept, not moved
    now += 1;
    expect(l.take('s', 'd')).toBe(true); // full: a, the oldest, is dropped
    expect(l.size).toBe(3);
    expect(l.take('s', 'b')).toBe(false); // b is kept, inside its window
    expect(l.take('s', 'a')).toBe(true); // a was dropped, so it is recorded again (and b, now the oldest, goes)
    expect(l.take('s', 'c')).toBe(false); // c is kept
    expect(l.take('s', 'b')).toBe(true); // b was dropped
    expect(l.size).toBe(3);
    const big = new RefusalLimiter({ now: () => 0 });
    for (let i = 0; i < 10_050; i++) big.take(`s${i}`, 'cube sql');
    expect(big.size).toBe(10_000);
    expect(big.take('s0', 'cube sql')).toBe(true); // the first pairs were dropped
    expect(big.take('s10049', 'cube sql')).toBe(false);
  });

  it('refusalRecorder: a refused record of the session person, with the entry and role, bounded', async () => {
    const audit = new RecordingAudit();
    let now = 0;
    const hook = refusalRecorder(audit, new RefusalLimiter({ now: () => now }));
    const row = { idHash: randomBytes(32), userSub: 'made-up-sub', username: 'made-up-user' } as SessionRow;
    hook(row, 'viewer', 'POST /api/reports');
    hook(row, 'viewer', 'POST /api/reports');
    hook(row, 'explorer', 'cube sql');
    now += 60_000;
    hook(row, 'viewer', 'POST /api/reports');
    await settle();
    expect(audit.short()).toEqual([
      'refused made-up-sub made-up-user POST /api/reports {"role":"viewer"}',
      'refused made-up-sub made-up-user cube sql {"role":"explorer"}',
      'refused made-up-sub made-up-user POST /api/reports {"role":"viewer"}',
    ]);
  });
});

// ---- The content routes through the app, with a stand-in client ------------------------------------------------------
describe('the content routes: each change and its record in one transaction (rule 3)', () => {
  const PUBLIC = 'http://127.0.0.1:18550';
  const SESSION_KEY = randomBytes(32);
  const sealer = new Sealer(SESSION_KEY);
  let server: http.Server;
  let port: number;
  let clock: FakeClock;
  let store: MemoryStore;
  /** What the stand-in client is asked, in order, and how it answers. */
  let seen: { text: string; values?: unknown[] }[] = [];
  let failAudit = false;
  /** The row count the audit insert answers when it does not fail (0: a silenced table, G1 pass 1 S1). */
  let auditRows = 1;
  /** The rows the stand-in answers: found decides whether a lock or an update finds its row. */
  let found = true;
  let released: unknown[] = [];
  let world: World;

  const answer = (text: string, values?: unknown[]): Promise<unknown> => {
    if (text === AUDIT_SQL.insert && failAudit) {
      return Promise.reject(
        Object.assign(
          new Error('new row for relation "audit_log" violates check constraint; Failing row contains (made-up-sub)'),
          {
            code: '23514',
          },
        ),
      );
    }
    if (text === AUDIT_SQL.insert) return Promise.resolve({ rows: [], rowCount: auditRows });
    const row = [REPORT_SQL.lock, FOLDER_SQL.one, DASHBOARD_SQL.lock];
    if (!found && row.some((t) => t === text)) return Promise.resolve({ rows: [], rowCount: 0 });
    return Promise.resolve(world.answer(text, values) ?? { rows: [], rowCount: 0 });
  };
  const db = {
    query: (text: string, values?: unknown[]) => {
      seen.push({ text, values });
      return answer(text, values);
    },
    on: () => {},
    off: () => {},
    release: (broken?: unknown) => released.push(broken),
  };
  const pool = {
    query: (text: string, values?: unknown[]) => {
      seen.push({ text: `pool: ${text}`, values });
      return answer(text, values);
    },
    connect: () => Promise.resolve(db),
  } as unknown as pg.Pool;

  beforeAll(async () => {
    const config = loadConfig({
      CUBEJS_API_SECRET: 'made-up-cube-secret-for-audit-tests',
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
      store: new Proxy({} as MemoryStore, {
        get: (_t, p: string) => {
          const v = (store as unknown as Record<string, unknown>)[p];
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(store) : v;
        },
      }),
      sealer,
      clock: { now: () => clock.now(), sleep: (ms) => clock.sleep(ms) },
      log: () => {},
      audit: new RecordingAudit(),
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  beforeEach(() => {
    clock = new FakeClock();
    store = new MemoryStore(clock);
    seen = [];
    released = [];
    failAudit = false;
    auditRows = 1;
    found = true;
    // Folder 6, dashboard 5 with tile 41, and one object of each kind with id 41: all open to everyone.
    world = World.open().folder(6).dashboard(5).grant('folder', 6, 'everyone', 'full');
    world.grant('dashboard', 5, 'everyone', 'full');
    world.tiles = [{ id: 41, dashboard_id: 5, report_id: 41, position: 0, width: 1 }];
  });

  async function explorer(): Promise<{ value: string; csrf: string }> {
    const value = newToken();
    const csrf = newToken();
    const hash = sessionIdHash(value);
    await store.createExclusive(
      {
        idHash: hash,
        userSub: 'made-up-sub-explorer',
        idpSid: 'made-up-idp-session',
        username: 'made-up-explorer',
        displayName: 'Made Up',
        email: 'made-up@example.invalid',
        claims: { groups: [], roles: ['explorer'], country: null },
        csrfToken: csrf,
        refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
        authTime: new Date(clock.now()),
      },
      null,
    );
    return { value, csrf };
  }

  function send(s: { value: string; csrf: string }, method: string, path: string, body?: unknown) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: {
            host: '127.0.0.1:18550',
            cookie: `cubebi_session=${s.value}`,
            'x-csrf-token': s.csrf,
            origin: PUBLIC,
            ...(text === undefined
              ? {}
              : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)) }),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (c: Buffer) => (data += c.toString()));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
        },
      );
      req.on('error', reject);
      req.end(text);
    });
  }

  const REPORT = { name: 'apitest-unit-report', query_kind: 'json', query: { measures: ['sales.revenue'] } };
  const OPENED = '{"principal_type":"everyone","principal":null,"level":"full","previous_level":null}';
  const MOVE = '{"from_folder_id":null,"to_folder_id":6}';
  // method, path, body, the answer when it succeeds, and the values after the actor of its last record: action, outcome,
  // object type, object id, detail. A create opened to everyone writes its create record, then the grant's.
  const CASES: Array<[string, string, unknown, number, unknown[]]> = [
    ['POST', '/api/reports', { ...REPORT, everyone: 'full' }, 201, ['report.grant', 'ok', 'report', '41', OPENED]],
    ['PUT', '/api/reports/41', REPORT, 200, ['report.update', 'ok', 'report', '41', '{}']],
    ['DELETE', '/api/reports/41', undefined, 204, ['report.delete', 'ok', 'report', '41', '{"cascaded_items":2}']],
    ['PUT', '/api/reports/41', { folder_id: 6 }, 200, ['report.move', 'ok', 'report', '41', MOVE]],
    [
      'POST',
      '/api/folders',
      { name: 'apitest-unit-f', everyone: 'full' },
      201,
      ['folder.grant', 'ok', 'folder', '41', OPENED],
    ],
    ['POST', '/api/folders', { name: 'x', parent_id: 6 }, 201, ['folder.create', 'ok', 'folder', '41', '{}']],
    ['PUT', '/api/folders/41', { parent_id: 6 }, 200, ['folder.move', 'ok', 'folder', '41', MOVE]],
    ['PUT', '/api/folders/41', { name: 'apitest-unit-f' }, 200, ['folder.update', 'ok', 'folder', '41', '{}']],
    ['DELETE', '/api/folders/41', undefined, 204, ['folder.delete', 'ok', 'folder', '41', '{}']],
    ['PUT', '/api/dashboards/41', { folder_id: null }, 200, ['dashboard.update', 'ok', 'dashboard', '41', '{}']],
    [
      'POST',
      '/api/dashboards',
      { name: 'apitest-unit-d', everyone: 'full' },
      201,
      ['dashboard.grant', 'ok', 'dashboard', '41', OPENED],
    ],
    ['PUT', '/api/dashboards/41', { folder_id: 6 }, 200, ['dashboard.move', 'ok', 'dashboard', '41', MOVE]],
    ['PUT', '/api/dashboards/41', { name: 'apitest-unit-d' }, 200, ['dashboard.update', 'ok', 'dashboard', '41', '{}']],
    [
      'DELETE',
      '/api/dashboards/41',
      undefined,
      204,
      ['dashboard.delete', 'ok', 'dashboard', '41', '{"cascaded_items":2}'],
    ],
    [
      'POST',
      '/api/dashboards/5/items',
      { report_id: 41 },
      201,
      ['dashboard.item.add', 'ok', 'dashboard_item', '41', '{"dashboard_id":5}'],
    ],
    [
      'PUT',
      '/api/dashboards/5/items/41',
      { width: 2 },
      200,
      ['dashboard.item.update', 'ok', 'dashboard_item', '41', '{"dashboard_id":5}'],
    ],
    [
      'DELETE',
      '/api/dashboards/5/items/41',
      undefined,
      204,
      ['dashboard.item.remove', 'ok', 'dashboard_item', '41', '{"dashboard_id":5}'],
    ],
    [
      'PUT',
      '/api/dashboards/5/order',
      { itemIds: [41] },
      204,
      ['dashboard.order', 'ok', 'dashboard', '5', '{"dashboard_id":5}'],
    ],
  ];

  it.each(CASES)(
    '%s %s: the change, then its record (a create at the top level: two), then COMMIT, on one client; nothing on the pool',
    async (method, path, body, status, values) => {
      const s = await explorer();
      const a = await send(s, method, path, body);
      expect(a.status).toBe(status);
      const texts = seen.map((q) => q.text);
      expect(texts[0]).toBe('BEGIN');
      expect(texts.at(-2)).toBe(AUDIT_SQL.insert);
      expect(texts.at(-1)).toBe('COMMIT');
      const create = String(values[0]).endsWith('.grant');
      const written = seen.filter((q) => q.text === AUDIT_SQL.insert).map((q) => q.values?.[2]);
      expect(written).toEqual(create ? [String(values[0]).replace('grant', 'create'), values[0]] : [values[0]]);
      expect(texts.some((t) => t.startsWith('pool: '))).toBe(false);
      expect(seen.at(-2)?.values).toEqual(['made-up-sub-explorer', 'made-up-explorer', ...values]);
      expect(released).toEqual([false]);
    },
  );

  it.each(CASES)(
    '%s %s: an audit insert that rejects sends ROLLBACK, never COMMIT, and answers 500 with the fixed body',
    async (method, path, body) => {
      failAudit = true;
      const s = await explorer();
      const a = await send(s, method, path, body);
      expect([a.status, a.body]).toEqual([500, '{"error":"Internal error"}']);
      const texts = seen.map((q) => q.text);
      expect(texts.at(-2)).toBe(AUDIT_SQL.insert);
      expect(texts.at(-1)).toBe('ROLLBACK');
      expect(texts).not.toContain('COMMIT');
      expect(a.body).not.toContain('made-up');
    },
  );

  it.each(CASES)(
    '%s %s: an audit insert that stores no row sends ROLLBACK, never COMMIT, and answers 500 (G1 pass 1 S1)',
    async (method, path, body) => {
      auditRows = 0;
      const s = await explorer();
      const a = await send(s, method, path, body);
      expect([a.status, a.body]).toEqual([500, '{"error":"Internal error"}']);
      const texts = seen.map((q) => q.text);
      expect(texts.at(-2)).toBe(AUDIT_SQL.insert);
      expect(texts.at(-1)).toBe('ROLLBACK');
      expect(texts).not.toContain('COMMIT');
    },
  );

  it('a change that finds nothing writes no record: PUT 404, DELETE 204 (report, folder, dashboard, tile)', async () => {
    found = false;
    const s = await explorer();
    for (const [method, path, body, want] of [
      ['PUT', '/api/reports/41', REPORT, 404],
      ['DELETE', '/api/reports/41', undefined, 204],
      ['PUT', '/api/reports/41', { folder_id: 6 }, 404],
      ['PUT', '/api/folders/41', { name: 'apitest-unit-f' }, 404],
      ['DELETE', '/api/folders/41', undefined, 204],
      ['PUT', '/api/dashboards/41', { name: 'apitest-unit-d' }, 404],
      ['PUT', '/api/dashboards/41', { folder_id: null }, 404],
      ['DELETE', '/api/dashboards/41', undefined, 204],
      ['PUT', '/api/dashboards/5/items/41', { width: 2 }, 404],
      ['DELETE', '/api/dashboards/5/items/41', undefined, 204],
      ['PUT', '/api/dashboards/5/order', { itemIds: [41] }, 404],
    ] as Array<[string, string, unknown, number]>) {
      seen = [];
      expect((await send(s, method, path, body)).status, `${method} ${path}`).toBe(want);
      expect(
        seen.map((q) => q.text),
        `${method} ${path}`,
      ).not.toContain(AUDIT_SQL.insert);
    }
  });

  it('a body refused with 400 opens no transaction and writes no record', async () => {
    const s = await explorer();
    expect((await send(s, 'POST', '/api/reports', { name: '' })).status).toBe(400);
    expect((await send(s, 'PUT', '/api/dashboards/5/order', { itemIds: 'x' })).status).toBe(400);
    expect((await send(s, 'POST', '/api/folders', { name: ' ' })).status).toBe(400);
    expect((await send(s, 'PUT', '/api/reports/5', { folder_id: '6' })).status).toBe(400);
    expect(seen).toEqual([]);
  });
});
