-- An unpublished draft is private to editors. Keep the published projection and
-- all pre-existing item ids unchanged. Zero indicates a never-published draft.
ALTER TABLE public.dashboards
  ADD COLUMN draft jsonb CHECK (draft IS NULL OR jsonb_typeof(draft) = 'object'),
  ADD COLUMN revision int NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN published_version int NOT NULL DEFAULT 1 CHECK (published_version >= 0);

CREATE TABLE public.dashboard_versions (
  dashboard_id int NOT NULL REFERENCES public.dashboards(id) ON DELETE CASCADE,
  number int NOT NULL CHECK (number > 0),
  document jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by_name text,
  PRIMARY KEY (dashboard_id,number)
);

INSERT INTO public.dashboard_versions(dashboard_id,number,document,published_at)
SELECT id,1,document,updated_at FROM public.dashboards;

-- Earlier clients write directly to the published document. A changed document
-- becomes a new version. Leave draft content intact during report deletion.
CREATE FUNCTION public.dashboard_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('cubebi.publishing',true) = 'yes' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.document IS NOT DISTINCT FROM NEW.document THEN RETURN NEW; END IF;
    NEW.revision := OLD.revision + 1;
    NEW.published_version := OLD.published_version + 1;
  END IF;
  IF NEW.published_version > 0 THEN
    INSERT INTO public.dashboard_versions(dashboard_id,number,document)
    VALUES(NEW.id,NEW.published_version,NEW.document);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER dashboard_initial_version AFTER INSERT ON public.dashboards
  FOR EACH ROW EXECUTE FUNCTION public.dashboard_version();
-- Fires after dashboard_metadata in name order.
CREATE TRIGGER dashboard_version BEFORE UPDATE ON public.dashboards
  FOR EACH ROW EXECUTE FUNCTION public.dashboard_version();

-- Publish projects the entire document into dashboard_items atomically. The
-- append trigger is needed only when legacy clients add individual tiles.
DROP TRIGGER dashboard_add_tile ON public.dashboard_items;
CREATE TRIGGER dashboard_add_tile AFTER INSERT ON public.dashboard_items
  FOR EACH ROW WHEN (current_setting('cubebi.publishing',true) IS DISTINCT FROM 'yes')
  EXECUTE FUNCTION public.dashboard_add_tile();

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'report.delete', 'report.move', 'report.grant',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
