-- Per-person inbox, including tombstones for content no longer there.
CREATE TABLE public.notices (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_sub text NOT NULL CHECK (person_sub <> ''),
  kind text NOT NULL CONSTRAINT notices_kind_check CHECK (kind = 'shared'),
  report_id integer REFERENCES public.reports(id) ON DELETE SET NULL,
  dashboard_id integer REFERENCES public.dashboards(id) ON DELETE SET NULL,
  folder_id integer REFERENCES public.folders(id) ON DELETE SET NULL,
  CONSTRAINT notices_reference_check CHECK (num_nonnulls(report_id, dashboard_id, folder_id) <= 1),
  detail jsonb NOT NULL DEFAULT '{}' CONSTRAINT notices_detail_check CHECK (detail = '{}'::jsonb),
  count integer NOT NULL DEFAULT 1 CHECK (count > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX notices_person_id ON public.notices(person_sub, id DESC);
CREATE UNIQUE INDEX notices_unread_report ON public.notices(person_sub, kind, report_id)
  WHERE read_at IS NULL AND report_id IS NOT NULL;
CREATE UNIQUE INDEX notices_unread_dashboard ON public.notices(person_sub, kind, dashboard_id)
  WHERE read_at IS NULL AND dashboard_id IS NOT NULL;
CREATE UNIQUE INDEX notices_unread_folder ON public.notices(person_sub, kind, folder_id)
  WHERE read_at IS NULL AND folder_id IS NOT NULL;
CREATE INDEX notices_unread_person_sub_id_idx ON public.notices (person_sub, id DESC) WHERE read_at IS NULL;
CREATE INDEX notices_report_id_idx ON public.notices (report_id);
CREATE INDEX notices_dashboard_id_idx ON public.notices (dashboard_id);
CREATE INDEX notices_folder_id_idx ON public.notices (folder_id);
