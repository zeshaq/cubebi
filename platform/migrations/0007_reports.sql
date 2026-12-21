-- 0007 reports: the saved chart becomes the report, the central object of content (plan 1.6 package 1, task 1.6.1; ADR
-- 0039). One rename in place, nothing copied and nothing dropped: the table charts is renamed to reports, with its id
-- sequence (which keeps its last value, so no id is ever issued again) and its primary key; every row keeps its id, name,
-- description, query, viz and times. A report gains
--   query_kind  how its query is written: 'json' (a Cube query, every existing row) or 'sql' ({"sql": "…"}, Semantic SQL);
--   owner_sub   the subject of the person who created it, null for a report from before this file. Recorded, not enforced;
--   version     a counter, 1 for a new report and one more at every update. Stored, not compared.
-- A dashboard's tile points at a report: dashboard_items.chart_id is renamed to report_id, with its foreign key.
-- The audit log's two checks are replaced by ones that also list report.create, report.update, report.delete and the
-- object type report. Every chart.* value stays: rows that hold them are kept forever. The append-only trigger is not
-- touched, and no audit row is changed or deleted.
-- Going back to a version before this one is not a rollback: the earlier runner refuses a database that holds 0007
-- ("migrated by newer code"), so the way back is an owner-decided restore of bi_app from the backup taken before the
-- deploy (docs/runbooks/rebuild.md).
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

ALTER TABLE public.charts RENAME TO reports;
ALTER SEQUENCE public.charts_id_seq RENAME TO reports_id_seq;
ALTER TABLE public.reports RENAME CONSTRAINT charts_pkey TO reports_pkey;

ALTER TABLE public.reports
  ADD COLUMN query_kind text NOT NULL DEFAULT 'json'
    CONSTRAINT reports_query_kind_check CHECK (query_kind IN ('json', 'sql')),
  ADD COLUMN owner_sub text,
  ADD COLUMN version int NOT NULL DEFAULT 1;

ALTER TABLE public.dashboard_items RENAME COLUMN chart_id TO report_id;
ALTER TABLE public.dashboard_items RENAME CONSTRAINT dashboard_items_chart_id_fkey TO dashboard_items_report_id_fkey;

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete',
  'dashboard.create', 'dashboard.update', 'dashboard.delete',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_object_type_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_object_type_check CHECK (object_type IN (
  'chart', 'report', 'dashboard', 'dashboard_item', 'route'));
