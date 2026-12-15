-- 0004 audit_log: CubeBI's own audit trail (plan 1.7 package 1, task 1.7.1; ADR 0032). One row per event with a known
-- person: sign-in, a failed sign-in after Keycloak vouched for the person, sign-out, sign-out everywhere, a session ended
-- by Keycloak, every content change and every refusal by role. A row holds who (the subject and the username at the
-- time), what, when, the outcome, and the object's type and id; never a token, cookie, code, password, session id, IP
-- address, query text or value of the warehouse (rule 2). The rows are kept forever (owner decision D-1.7-a) and are
-- append-only: the platform only inserts and selects them (platform/src/audit.ts), and the trigger below refuses every
-- UPDATE, DELETE and TRUNCATE. A new action needs a new migration that widens audit_log_action_check.
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

CREATE TABLE public.audit_log (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_sub   text        NOT NULL,          -- the subject, as the session stores it
  actor_name  text        NOT NULL,          -- the username at the time, at most 255 characters (empty without one)
  action      text        NOT NULL CONSTRAINT audit_log_action_check CHECK (action IN (
                'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
                'chart.create', 'chart.update', 'chart.delete',
                'dashboard.create', 'dashboard.update', 'dashboard.delete',
                'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove', 'dashboard.order',
                'refused')),
  outcome     text        NOT NULL CONSTRAINT audit_log_outcome_check CHECK (outcome IN ('ok', 'refused', 'failed')),
  object_type text        CONSTRAINT audit_log_object_type_check
                CHECK (object_type IN ('chart', 'dashboard', 'dashboard_item', 'route')),
  object_id   text,                          -- a numeric id, or for route the permission table entry's name
  detail      jsonb       NOT NULL DEFAULT '{}' -- only the keys the writer names per action, each a fixed code or a number
);
CREATE INDEX audit_log_at_idx ON public.audit_log (at);
CREATE INDEX audit_log_actor_sub_at_idx ON public.audit_log (actor_sub, at);

-- Append-only: every UPDATE, DELETE and TRUNCATE of the table fails with this fixed text, before it changes anything.
-- scripts/verify.sh checks the trigger (enabled, BEFORE, per statement, exactly these three events, no WHEN condition,
-- no column list) and this function's source by its SHA-256 on every run.
CREATE FUNCTION public.audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END
$$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_log_append_only();
