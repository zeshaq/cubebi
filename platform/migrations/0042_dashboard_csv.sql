-- Keep every existing attachment approval unchanged. A new CSV approval
-- additionally pins the chart IDs of the visible tabs in the saved view.
ALTER TABLE public.report_deliveries
  DROP CONSTRAINT delivery_file_check,
  ADD CONSTRAINT delivery_file_check CHECK (
    dashboard_file IS NULL OR (
      dashboard_id IS NOT NULL AND inbox_reminder AND NOT email
      AND jsonb_typeof(dashboard_file)='object'
      AND dashboard_file - 'format' - 'sources' - 'recipient' - 'tiles' = '{}'::jsonb
      AND (
        (dashboard_file->>'format' IN ('pdf','png') AND NOT (dashboard_file ? 'tiles'))
        OR (
          dashboard_file->>'format' = 'csv'
          AND jsonb_typeof(dashboard_file->'tiles')='array'
          AND jsonb_array_length(dashboard_file->'tiles') BETWEEN 1 AND jsonb_array_length(dashboard_file->'sources')
        )
      )
      AND jsonb_typeof(dashboard_file->'recipient')='string'
      AND dashboard_file->>'recipient' ~ '^[0-9a-f]{64}$'
      AND jsonb_typeof(dashboard_file->'sources')='array'
      AND jsonb_array_length(dashboard_file->'sources') BETWEEN 1 AND 40
      AND octet_length(dashboard_file::text) <= 16384
    ) IS TRUE
  );
