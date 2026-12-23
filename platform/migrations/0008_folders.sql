-- 0008 folders: people file reports and dashboards in folders (plan 1.6 package 2, task 1.6.2; ADR 0040).
-- A new table, folders. Each folder points to its parent; null means the root (Home), which has no row of its own:
--   name        a label, not blank, at most 200 characters; two folders may have the same one;
--   parent_id   the folder it is in. That a branch is not moved into itself, and the limit of 10 levels, are the
--               platform's to keep (platform/src/routes/folders.ts, under a table lock); the check here refuses only a
--               folder that is its own parent;
--   owner_sub   the subject of the person who created it. Recorded, not enforced.
-- reports and dashboards gain folder_id, the folder each is in, null for every existing row: they start at Home.
-- The three references are ON DELETE RESTRICT, so a folder that holds anything cannot be deleted, and nothing is moved or
-- deleted with one. Each referencing column has an index.
-- The audit log's two checks are replaced by ones that also list folder.create, folder.update, folder.delete and the
-- object type folder. Every earlier value stays: rows that hold them are kept forever. The append-only trigger is not
-- touched, and no row of any table is changed or deleted.
-- Going back to a version before this one is not a rollback: the earlier runner refuses a database that holds 0008
-- ("migrated by newer code"), so the way back is an owner-decided restore of bi_app from the backup taken before the
-- deploy (docs/runbooks/rebuild.md).
-- The three tables this file changes are locked first, in the order the platform's requests take them (adding a tile locks
-- dashboards, then reports, then writes its record): the version before this one still serves while this file runs, and with
-- another order one such request and this file could each wait for the other.
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

LOCK TABLE public.dashboards, public.reports, public.audit_log IN ACCESS EXCLUSIVE MODE;

CREATE TABLE public.folders (
  id         serial      PRIMARY KEY,
  name       text        NOT NULL
               CONSTRAINT folders_name_not_blank_check CHECK (name ~ '\S')
               CONSTRAINT folders_name_length_check CHECK (char_length(name) <= 200),
  parent_id  int         CONSTRAINT folders_parent_id_fkey REFERENCES public.folders(id) ON DELETE RESTRICT,
  owner_sub  text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT folders_not_own_parent_check CHECK (parent_id <> id)
);
CREATE INDEX folders_parent_id_idx ON public.folders (parent_id);

ALTER TABLE public.reports ADD COLUMN folder_id int
  CONSTRAINT reports_folder_id_fkey REFERENCES public.folders(id) ON DELETE RESTRICT;
CREATE INDEX reports_folder_id_idx ON public.reports (folder_id);

ALTER TABLE public.dashboards ADD COLUMN folder_id int
  CONSTRAINT dashboards_folder_id_fkey REFERENCES public.folders(id) ON DELETE RESTRICT;
CREATE INDEX dashboards_folder_id_idx ON public.dashboards (folder_id);

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete',
  'folder.create', 'folder.update', 'folder.delete',
  'dashboard.create', 'dashboard.update', 'dashboard.delete',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_object_type_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_object_type_check CHECK (object_type IN (
  'chart', 'report', 'folder', 'dashboard', 'dashboard_item', 'route'));
