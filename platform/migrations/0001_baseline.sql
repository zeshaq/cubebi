-- 0001 baseline: the schema of bi_app as it stood before versioned migrations (task 1.1.2). Until then the first
-- three tables came from db/init/sql/app.sql on first start and query_log from the platform service at start-up.
-- Every statement is IF NOT EXISTS, so on an install made before this file it changes nothing (and the index names
-- are exactly the existing ones; the tile index was created without a name and is
-- dashboard_items_dashboard_id_position_idx), and on a fresh database it creates everything.
-- Applied by platform/src/migrate.ts as bi_app, in one transaction with its schema_migrations row. Never edit this
-- file once it has been applied anywhere: a correction is a new migration.

-- Saved charts and dashboards.
CREATE TABLE IF NOT EXISTS public.charts (
  id          serial PRIMARY KEY,
  name        text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  query       jsonb       NOT NULL,
  viz         jsonb       NOT NULL DEFAULT '{"type":"table"}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dashboards (
  id          serial PRIMARY KEY,
  name        text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  date_range  text,                -- optional override applied to every tile
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dashboard_items (
  id           serial PRIMARY KEY,
  dashboard_id int  NOT NULL REFERENCES public.dashboards(id) ON DELETE CASCADE,
  chart_id     int  NOT NULL REFERENCES public.charts(id)     ON DELETE CASCADE,
  position     int  NOT NULL DEFAULT 0,
  width        int  NOT NULL DEFAULT 1 CHECK (width IN (1, 2))
);
CREATE INDEX IF NOT EXISTS dashboard_items_dashboard_id_position_idx ON public.dashboard_items (dashboard_id, position);

-- The query log, written by the receiver behind Cube's logger hook.
CREATE TABLE IF NOT EXISTS public.query_log (
  id                    bigserial PRIMARY KEY,
  at                    timestamptz NOT NULL DEFAULT now(),
  request_id            text,
  status                text NOT NULL,
  event                 text NOT NULL,
  api_type              text,
  user_sub              text,
  query                 jsonb,
  sql                   text,
  duration_ms           integer,
  used_pre_aggregations boolean NOT NULL DEFAULT false,
  db_type               text,
  error                 text
);
CREATE INDEX IF NOT EXISTS query_log_at_idx ON public.query_log (at DESC);
CREATE INDEX IF NOT EXISTS query_log_status_idx ON public.query_log (status, at DESC);
