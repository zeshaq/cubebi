-- Workbooks are report-only folders. NULL denotes an ordinary folder.
-- The array is an ordering preference only. Membership and permissions
-- always come from reports.folder_id and the existing grant tree.
ALTER TABLE public.folders ADD COLUMN workbook_tabs integer[];
