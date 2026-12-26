-- Attach the HTTP request id to an immediate delivery until tick transfers it
-- to the durable run. Scheduled work gets a new id when claimed. These ids
-- carry no authority. Existing rows require no backfill.
ALTER TABLE public.report_deliveries ADD COLUMN pending_request_id uuid;
ALTER TABLE public.job_runs ADD COLUMN request_id uuid;
