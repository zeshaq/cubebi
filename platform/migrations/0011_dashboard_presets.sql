-- 0011 dashboard presets: a named view of a dashboard, private to its owner or shared with everyone who may
-- open the dashboard (plan 2.3 package 8, task 2.3.6; D-2.3-h, D-2.3-i).
-- A new table, dashboard_presets:
--   dashboard_id   the dashboard the preset belongs to. Deleting the dashboard deletes its presets;
--   owner_sub      the subject of the person who saved it, even for a shared one;
--   shared         false for a private preset, true for one shared with everyone who may open the dashboard;
--   name           1 to 100 characters. Unique by dashboard and name among shared presets, and by dashboard,
--                  owner and name among private ones, so two people may use the same name, and a private and a
--                  shared preset may share one;
--   view           the query of an address as formatView writes it, at most 8,000 characters and only the
--                  characters [A-Za-z0-9._~!*'()%=&-]. The server does not interpret it; the check here is
--                  the same limit and character set, kept as a second line.
-- The audit log's action check is replaced by one that also lists dashboard.preset.save and
-- dashboard.preset.delete, for shared presets only. Every earlier value stays: rows that hold them are kept
-- forever. The append-only trigger is not touched, and no row is changed or deleted.
-- Going back to a version before this one is not a rollback: the earlier runner refuses a database that holds
-- 0011 ("migrated by newer code"), so the way back is an owner-decided restore of bi_app from the backup taken
-- before the deploy (docs/runbooks/rebuild.md).
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit
-- this file once it has been applied anywhere: a correction is a new migration.

CREATE TABLE public.dashboard_presets (
  id           serial      PRIMARY KEY,
  dashboard_id int         NOT NULL CONSTRAINT dashboard_presets_dashboard_id_fkey REFERENCES public.dashboards(id) ON DELETE CASCADE,
  owner_sub    text        NOT NULL,
  shared       boolean     NOT NULL DEFAULT false,
  name         text        NOT NULL
                 CONSTRAINT dashboard_presets_name_length_check CHECK (char_length(name) BETWEEN 1 AND 100),
  view         text        NOT NULL
                 CONSTRAINT dashboard_presets_view_length_check CHECK (char_length(view) <= 8000)
                 CONSTRAINT dashboard_presets_view_characters_check CHECK (view ~ '^[A-Za-z0-9._~!''*()%=&-]*$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dashboard_presets_dashboard_id_idx ON public.dashboard_presets (dashboard_id);
CREATE UNIQUE INDEX dashboard_presets_shared_dashboard_id_name_idx
  ON public.dashboard_presets (dashboard_id, name) WHERE shared;
CREATE UNIQUE INDEX dashboard_presets_private_dashboard_id_owner_sub_name_idx
  ON public.dashboard_presets (dashboard_id, owner_sub, name) WHERE NOT shared;


-- Retain every earlier audit event. Only writes to shared presets are audited.
ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete', 'report.move', 'report.grant',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_object_type_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_object_type_check CHECK (object_type IN (
  'chart', 'report', 'folder', 'dashboard', 'dashboard_item', 'dashboard_preset', 'route'));
