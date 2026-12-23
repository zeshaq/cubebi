-- Dashboard format v1. Keep the existing tile ids and FKs (including repeated reports).
-- The dashboard's grants do not grant access to the reports named in its document.
ALTER TABLE public.reports ADD COLUMN uid uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE public.dashboards ADD COLUMN document jsonb;

-- The legacy fields remain writable by older clients. Keep them in sync even on a
-- fresh install where the demo dashboards are inserted by the SQL seed.
CREATE FUNCTION public.dashboard_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.document := coalesce(NEW.document, '{"widgets":[]}'::jsonb) || jsonb_build_object(
    'formatVersion', 1, 'title', NEW.name, 'description', NEW.description,
    'settings', jsonb_build_object('timeZone', NULL, 'crossFilter', false)
      || coalesce(NEW.document->'settings', '{}'::jsonb)
      || jsonb_build_object('dateRange', nullif(NEW.date_range, '')));
  RETURN NEW;
END
$$;
CREATE TRIGGER dashboard_metadata BEFORE INSERT OR UPDATE OF name, description, date_range
  ON public.dashboards FOR EACH ROW EXECUTE FUNCTION public.dashboard_metadata();

-- Pair adjacent half-width tiles. On an edited canvas append below the lowest
-- widget unless the bottom row has space beside a half-width tile.
CREATE FUNCTION public.append_dashboard_tile(widgets jsonb, item int, uid uuid, width int)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  bottom_y int;
  left_x int := 0;
BEGIN
  SELECT coalesce(max((p->>'y')::int + (p->>'h')::int), 0) INTO bottom_y
    FROM (SELECT value->'position' p FROM jsonb_array_elements(widgets)) positions;
  IF width = 1 AND bottom_y >= 4 AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(widgets) w
    WHERE (w->'position'->>'y')::int + (w->'position'->>'h')::int > bottom_y - 4
      AND (w->'position'->>'x')::int + (w->'position'->>'w')::int > 6
  ) THEN
    left_x := 6;
    bottom_y := bottom_y - 4;
  END IF;
  RETURN widgets || jsonb_build_object('id', 'tile-' || item, 'type', 'chart', 'report', uid,
    'position', jsonb_build_object('x', left_x, 'y', bottom_y, 'w', width * 6, 'h', 4));
END
$$;

DO $$
DECLARE
  d record;
  tile record;
  widgets jsonb;
BEGIN
  FOR d IN SELECT id FROM public.dashboards LOOP
    widgets := '[]'::jsonb;
    FOR tile IN SELECT i.id, i.width, r.uid FROM public.dashboard_items i
      JOIN public.reports r ON r.id = i.report_id WHERE i.dashboard_id = d.id ORDER BY i.position, i.id
    LOOP
      widgets := public.append_dashboard_tile(widgets, tile.id, tile.uid, tile.width);
    END LOOP;
    -- Fire the metadata trigger without changing updated_at.
    UPDATE public.dashboards SET name = name, document = jsonb_build_object('widgets', widgets) WHERE id = d.id;
  END LOOP;
END
$$;
ALTER TABLE public.dashboards ALTER COLUMN document SET NOT NULL;

CREATE FUNCTION public.dashboard_add_tile() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.dashboards d SET document = jsonb_set(d.document, '{widgets}',
    public.append_dashboard_tile(d.document->'widgets', NEW.id, r.uid, NEW.width))
    FROM public.reports r WHERE d.id = NEW.dashboard_id AND r.id = NEW.report_id;
  RETURN NEW;
END
$$;
CREATE TRIGGER dashboard_add_tile AFTER INSERT ON public.dashboard_items
  FOR EACH ROW EXECUTE FUNCTION public.dashboard_add_tile();
