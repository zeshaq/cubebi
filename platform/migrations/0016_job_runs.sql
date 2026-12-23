-- 0016 job runs: the truth behind the worker's queue (plan 4.1 package 4, tasks 4.1.1 and 4.2.1).
-- Two tables in public: schedules and job_runs. The queue itself lives in the cubebi_jobs schema,
-- created by the pg-boss migration 0015; a queue entry holds a run id and nothing else.
-- Never edit this file once it has been applied anywhere: a correction is a new migration.

CREATE TABLE public.schedules (
  id          serial      PRIMARY KEY,
  kind        text        NOT NULL
                CONSTRAINT schedules_kind_check CHECK (kind IN ('report.run', 'alert', 'delivery')),
  target_id   int         NOT NULL,
  owner_sub   text        NOT NULL,
  issuer      text        NOT NULL,
  form        jsonb       NOT NULL CHECK (jsonb_typeof(form) = 'object'),
  next_run_at timestamptz NOT NULL,
  state       text        NOT NULL DEFAULT 'active'
                CONSTRAINT schedules_state_check CHECK (state IN ('active', 'paused', 'stopped')),
  reason      text        NOT NULL DEFAULT ''
                CONSTRAINT schedules_reason_check CHECK (reason IN (
                  '', 'role', 'no_access', 'target_gone', 'not_watchable', 'failures', 'bad_schedule', 'admin')),
  failures    int         NOT NULL DEFAULT 0 CHECK (failures >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schedules_kind_target_id_key UNIQUE (kind, target_id),
  CONSTRAINT schedules_state_reason_check CHECK (
    (state = 'active' AND reason = '')
    OR (state = 'paused' AND reason IN ('', 'admin'))
    OR (state = 'stopped' AND reason IN ('role', 'no_access', 'target_gone', 'not_watchable', 'failures', 'bad_schedule')))
);
CREATE INDEX schedules_next_run_at_idx ON public.schedules (next_run_at) WHERE state = 'active';

CREATE TABLE public.job_runs (
  id                 serial      PRIMARY KEY,
  schedule_id        int         CONSTRAINT job_runs_schedule_id_fkey REFERENCES public.schedules(id) ON DELETE SET NULL,
  parent_id          int         CONSTRAINT job_runs_parent_id_fkey REFERENCES public.job_runs(id) ON DELETE CASCADE,
  person_sub         text        NOT NULL,
  kind               text        NOT NULL
                       CONSTRAINT job_runs_kind_check CHECK (kind IN ('report.run', 'alert', 'delivery')),
  target_id          int         NOT NULL,
  planned_for        timestamptz NOT NULL,
  trigger            text        NOT NULL
                       CONSTRAINT job_runs_trigger_check CHECK (trigger IN ('schedule', 'now')),
  status             text        NOT NULL DEFAULT 'queued'
                       CONSTRAINT job_runs_status_check CHECK (status IN (
                         'queued', 'running', 'waiting', 'ok', 'failed', 'refused', 'held', 'missed')),
  reason             text
                       CONSTRAINT job_runs_reason_check CHECK (reason IS NULL OR reason IN (
                         'not_signed_in', 'role', 'no_access', 'target_gone', 'not_watchable', 'too_large',
                         'parts_held', 'parts_refused', 'still_running', 'downtime', 'interrupted',
                         'provider', 'platform', 'database', 'cube', 'render', 'sender', 'time', 'error')),
  missed_count       int         NOT NULL DEFAULT 0 CHECK (missed_count >= 0),
  attempt            int         NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  retry_at           timestamptz,
  check_requested_at timestamptz,
  held_since         timestamptz,
  row_count          int         CHECK (row_count IS NULL OR row_count >= 0),
  started_at         timestamptz,
  ended_at           timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_runs_not_own_parent_check CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX job_runs_parent_schedule_id_planned_for_idx
  ON public.job_runs (schedule_id, planned_for) WHERE parent_id IS NULL AND schedule_id IS NOT NULL;
CREATE UNIQUE INDEX job_runs_child_parent_id_person_sub_idx
  ON public.job_runs (parent_id, person_sub) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX job_runs_unfinished_parent_schedule_id_idx
  ON public.job_runs (schedule_id) WHERE parent_id IS NULL AND schedule_id IS NOT NULL
    AND status IN ('queued', 'running', 'waiting', 'held');
CREATE INDEX job_runs_person_sub_idx ON public.job_runs (person_sub);
CREATE INDEX job_runs_purge_idx ON public.job_runs (ended_at) WHERE ended_at IS NOT NULL;
