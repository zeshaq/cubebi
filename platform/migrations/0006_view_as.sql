-- 0006 view as: a session may hold a "view as" context (plan 1.4 package 8, task 1.4.6; ADR 0036). An admin starts and
-- stops it through the platform's own routes, each in one transaction with its audit record; the platform reads it only
-- through its validator (platform/src/viewAs.ts) and applies it only while the session's real role is admin.
-- sessions gains view_as, nullable with no default (null is "none"), and a check that a value is a JSON object. The
-- audit log's action check is replaced by one that also lists view-as.start and view-as.stop; the append-only trigger
-- is not touched, and no row of either table is changed or deleted, so existing sessions stay.
-- Going back to a version before this one is not a rollback: the earlier runner refuses a database that holds 0006
-- ("migrated by newer code"), so the way back is an owner-decided restore of bi_app from the backup taken before the
-- deploy (docs/runbooks/rebuild.md).
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

ALTER TABLE public.sessions ADD COLUMN view_as jsonb
  CONSTRAINT sessions_view_as_check CHECK (view_as IS NULL OR jsonb_typeof(view_as) = 'object');

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'dashboard.create', 'dashboard.update', 'dashboard.delete',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
