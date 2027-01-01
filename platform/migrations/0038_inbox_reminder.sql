-- A dashboard reminder links to the Inbox. Preserve the report-only email
-- column, including the prohibition on sending dashboard content.
ALTER TABLE public.report_deliveries
  ADD COLUMN inbox_reminder boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT reminder_dashboard_only CHECK (NOT inbox_reminder OR dashboard_id IS NOT NULL);
