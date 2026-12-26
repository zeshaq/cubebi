-- Immutable revisions for reviewed standalone model changes. Only the operator
-- can deploy a revision through the model repository and image build.
CREATE TABLE public.model_drafts (
  name text NOT NULL CHECK (name IN ('sales','orders_overview')),
  revision integer NOT NULL CHECK (revision > 0),
  source text NOT NULL CHECK (octet_length(source) <= 65536),
  author_sub text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name,revision)
);

CREATE TABLE public.report_deliveries (
  id serial PRIMARY KEY,
  report_id integer NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  owner_sub text NOT NULL,
  issuer text NOT NULL,
  email boolean NOT NULL,
  prompt text NOT NULL CHECK (length(prompt)<=1000),
  run_now boolean NOT NULL DEFAULT false,
  answer text,
  answer_context jsonb,
  answer_version integer,
  answered_at timestamptz,
  CHECK (email OR length(prompt)>0),
  UNIQUE(report_id, owner_sub, issuer)
);

CREATE FUNCTION public.remove_delivery_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.schedules WHERE kind='delivery' AND target_id=OLD.id
    AND owner_sub=OLD.owner_sub AND issuer=OLD.issuer;
  RETURN OLD;
END
$$;
CREATE TRIGGER cleanup_delivery AFTER DELETE ON public.report_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.remove_delivery_schedule();
ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'delivery.save', 'delivery.delete', 'delivery.now', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete', 'alert.check', 'ai.check', 'chat.delete-all',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'refused', 'view-as.start', 'view-as.stop'));
