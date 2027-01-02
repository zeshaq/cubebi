-- One review per immutable draft revision. The route also checks the draft's author.
CREATE TABLE public.model_reviews (
  name text NOT NULL,
  revision integer NOT NULL,
  status text NOT NULL CHECK (status IN ('submitted','approved','rejected','published')),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  submitted_by text NOT NULL,
  reviewed_by text,
  published_by text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  published_at timestamptz,
  PRIMARY KEY (name,revision),
  FOREIGN KEY (name,revision) REFERENCES public.model_drafts(name,revision),
  CHECK (reviewed_by IS NULL OR reviewed_by <> submitted_by),
  CHECK (
    (status = 'submitted' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR
    (status IN ('approved','rejected','published') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CHECK (
    (status = 'published' AND published_by IS NOT NULL AND published_at IS NOT NULL) OR
    (status <> 'published' AND published_by IS NULL AND published_at IS NULL)
  )
);

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended',
  'chart.create', 'chart.update', 'chart.delete',
  'report.create', 'report.update', 'delivery.save', 'delivery.delete', 'delivery.now', 'report.delete', 'report.move', 'report.grant', 'alert.create', 'alert.delete', 'alert.check', 'alert.schedule', 'alert.unschedule', 'ai.check', 'chat.delete-all',
  'folder.create', 'folder.update', 'folder.delete', 'folder.move', 'folder.grant',
  'dashboard.create', 'dashboard.update', 'dashboard.publish', 'dashboard.restore', 'report.download', 'dashboard.download', 'dashboard.delete', 'dashboard.move', 'dashboard.grant',
  'dashboard.item.add', 'dashboard.item.update', 'dashboard.item.remove',
  'dashboard.preset.save', 'dashboard.preset.delete', 'dashboard.order',
  'dashboard.delivery.save', 'dashboard.delivery.delete', 'dashboard.delivery.now', 'dashboard.delivery.leave',
  'chat.schedule.save', 'chat.schedule.delete', 'chat.schedule.now', 'model.draft.save',
  'model.review.submit', 'model.review.approve', 'model.review.reject', 'model.review.publish',
  'refused', 'view-as.start', 'view-as.stop'));
