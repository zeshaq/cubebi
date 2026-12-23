-- Dashboard addresses referenced by model links. Old dashboards remain unnamed.
ALTER TABLE public.dashboards
  ADD COLUMN slug text,
  ADD CONSTRAINT dashboards_slug_key UNIQUE (slug),
  ADD CONSTRAINT dashboards_slug_check CHECK (
    length(slug) <= 64 AND slug COLLATE "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  );
