-- 0009 content permissions: who may view, edit or fully manage a report, a dashboard or a folder (plan 1.6 packages 3 and 4,
-- task 1.6.3; ADR 0041).
-- A new table, content_grants. One row gives one principal one level on one object:
--   folder_id, report_id, dashboard_id   exactly one is set, the object. A deleted object takes its grants with it;
--   principal_type, principal            a person (their subject), a group (its name), or everyone (an empty principal);
--   level                                view, edit or full;
--   created_by                           the subject of the person whose change wrote the row first, null for the rows written here.
-- One grant per object and principal. How grants are combined is the platform's to decide (platform/src/contentAccess.ts).
-- dashboards gains owner_sub, the subject of the person who created it, as reports and folders have: null for every
-- existing row, set for new ones.
-- Everybody keeps the access they had: everyone gets full on every top-level folder and on every report and dashboard that is
-- in no folder; what is in a folder inherits it. The three inserts at the end pass over an object that has a grant, so
-- running them again changes nothing. docs/runbooks/rebuild.md gives the same three as a repair.
-- The audit log's action check is replaced by one that also lists the moves and the grants; its object type check stays
-- as it was. Every earlier value stays: rows that hold them are kept forever. The append-only trigger is not touched,
-- and no audit row is changed or deleted. A partial index finds the newest sign-in under a username.
-- Going back to a version before this one is not a rollback: the earlier runner refuses a database that holds 0009
-- ("migrated by newer code"), so the way back is an owner-decided restore of bi_app from the backup taken before the
-- deploy (docs/runbooks/rebuild.md).
-- The tables this file changes or refers to are locked first, in the order in which the version before this one takes them when it adds a
-- tile or files something: dashboards, reports, folders, then the record. Only its delete of a folder goes the other way;
-- if one meets this file, Postgres ends one of the two, whole.
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

LOCK TABLE public.dashboards, public.reports, public.folders, public.audit_log IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.dashboards ADD COLUMN owner_sub text;

CREATE TABLE public.content_grants (
  id             serial      PRIMARY KEY,
  folder_id      int         CONSTRAINT content_grants_folder_id_fkey REFERENCES public.folders(id) ON DELETE CASCADE,
  report_id      int         CONSTRAINT content_grants_report_id_fkey REFERENCES public.reports(id) ON DELETE CASCADE,
  dashboard_id   int         CONSTRAINT content_grants_dashboard_id_fkey REFERENCES public.dashboards(id) ON DELETE CASCADE,
  principal_type text        NOT NULL
                   CONSTRAINT content_grants_principal_type_check CHECK (principal_type IN ('user', 'group', 'everyone')),
  principal      text        NOT NULL,
  level          text        NOT NULL CONSTRAINT content_grants_level_check CHECK (level IN ('view', 'edit', 'full')),
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_grants_one_object_check CHECK (num_nonnulls(folder_id, report_id, dashboard_id) = 1),
  CONSTRAINT content_grants_principal_check CHECK ((principal = '') = (principal_type = 'everyone')),
  CONSTRAINT content_grants_object_principal_key
    UNIQUE NULLS NOT DISTINCT (folder_id, report_id, dashboard_id, principal_type, principal)
);
CREATE INDEX content_grants_folder_id_idx ON public.content_grants (folder_id);
CREATE INDEX content_grants_report_id_idx ON public.content_grants (report_id);
CREATE INDEX content_grants_dashboard_id_idx ON public.content_grants (dashboard_id);
CREATE INDEX content_grants_principal_idx ON public.content_grants (principal_type, principal);

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete', 'report.move', 'report.grant',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
CREATE INDEX audit_log_sign_in_name_idx ON public.audit_log (actor_name) WHERE action = 'sign-in';

INSERT INTO public.content_grants (folder_id, principal_type, principal, level)
  SELECT o.id, 'everyone', '', 'full' FROM public.folders o
  WHERE o.parent_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.folder_id = o.id);
INSERT INTO public.content_grants (report_id, principal_type, principal, level)
  SELECT o.id, 'everyone', '', 'full' FROM public.reports o
  WHERE o.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.report_id = o.id);
INSERT INTO public.content_grants (dashboard_id, principal_type, principal, level)
  SELECT o.id, 'everyone', '', 'full' FROM public.dashboards o
  WHERE o.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.dashboard_id = o.id);
