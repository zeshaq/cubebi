-- Metadata for the BI tool itself: saved charts and dashboards.
CREATE TABLE charts (
  id          serial PRIMARY KEY,
  name        text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  query       jsonb       NOT NULL,
  viz         jsonb       NOT NULL DEFAULT '{"type":"table"}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dashboards (
  id          serial PRIMARY KEY,
  name        text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  date_range  text,                -- optional override applied to every tile
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dashboard_items (
  id           serial PRIMARY KEY,
  dashboard_id int  NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  chart_id     int  NOT NULL REFERENCES charts(id)     ON DELETE CASCADE,
  position     int  NOT NULL DEFAULT 0,
  width        int  NOT NULL DEFAULT 1 CHECK (width IN (1, 2))
);
CREATE INDEX ON dashboard_items (dashboard_id, position);
