-- Personal dashboard mail is still a reminder until its owner explicitly
-- approves a specific format, set of reports and destination.
ALTER TABLE public.report_deliveries
  ADD COLUMN dashboard_file jsonb,
  ADD CONSTRAINT delivery_file_check CHECK (
    dashboard_file IS NULL OR (
      dashboard_id IS NOT NULL AND inbox_reminder AND NOT email
      AND jsonb_typeof(dashboard_file)='object'
      AND dashboard_file - 'format' - 'sources' - 'recipient' = '{}'::jsonb
      AND dashboard_file->>'format' IN ('pdf','png')
      AND jsonb_typeof(dashboard_file->'recipient')='string'
      AND dashboard_file->>'recipient' ~ '^[0-9a-f]{64}$'
      AND jsonb_typeof(dashboard_file->'sources')='array'
      AND jsonb_array_length(dashboard_file->'sources') BETWEEN 1 AND 40
      AND octet_length(dashboard_file::text) <= 16384
    ) IS TRUE
  );
