#!/usr/bin/env bash
# Creates the demo dashboard "Sales overview" with its seven reports and seven tiles. Skips if any dashboard exists.
#
#   ./scripts/seed-demo.sh                                   # the stack on http://127.0.0.1:18450 (containers cubebi-…)
#   CUBEBI_URL=http://127.0.0.1:18550 ./scripts/seed-demo.sh # a throwaway copy (containers cubebi-rb-…)
#
# The rows are written with SQL, not through the platform's API (plan 1.3 package 3, D-1.3-f): from package 4 on every
# route of the API needs a signed-in session, and this script signs in nowhere. The SQL goes on stdin to
# `docker exec -i <prefix>-db psql -U bi_app -d bi_app` (the container's local socket, so no password is sent or on a
# command line), as bi_app, the owner of the tables, in one transaction: it locks the dashboards table against other
# writers, checks that no dashboard exists (otherwise it writes nothing and says so), and inserts the same rows the
# API used to make (reports with an empty description, the dashboard without a date range, the tiles at positions 0 to
# 6), so an install seeded either way holds the same content apart from ids and times. Each report gets its own creation
# time, rising in insertion order, so the Reports list shows them in the order the API seed gave. Everyone gets full access
# to the seven reports and the dashboard, as to everything that the app creates (ADR 0041). It never changes or deletes a row.
#
# The container prefix comes from CUBEBI_URL as scripts/test-api.sh chooses it: http://127.0.0.1:1855x (one optional
# trailing slash) is a copy (cubebi-rb), http://127.0.0.1:18450 is the stack itself (cubebi; the default), anything
# else is refused. A CUBEBI_PREFIX that disagrees with that choice is refused too. In slot N (plan 1.1 package 8,
# CUBEBI_SLOT and the slot binding of scripts/slots.sh) the copy is that slot's only: 18550+10N to 18559+10N, prefix
# cubebi-rbN; another slot's ports or prefix are refused. The stack itself (18450, also the default) is refused unless
# the script lies in the main checkout: from a slot worktree or a copy folder only a copy is seeded.
# Exit status: 0 created or skipped; 1 the write failed (nothing is kept: one transaction); 2 refused.
# Needs: bash, docker.
set -euo pipefail

refuse() { printf 'seed-demo: %s\n' "$*" >&2; exit 2; }

# shellcheck source=scripts/slots.sh
. "$(dirname "$0")/slots.sh"
slot_bind "$(cd "$(dirname "$0")/.." && pwd -P)" seed-demo.sh || exit 2
url="${CUBEBI_URL:-http://127.0.0.1:18450}"
url="${url%/}"
prefix="$(slot_url_prefix "$url" "$SLOT")" ||
  refuse "refusing CUBEBI_URL=$url: in slot $SLOT only http://127.0.0.1:18450 (the stack) or http://127.0.0.1:$(slot_port4 "$SLOT")x (its copy) is accepted."
if [ -n "${CUBEBI_PREFIX:-}" ] && [ "$CUBEBI_PREFIX" != "$prefix" ]; then
  refuse "CUBEBI_PREFIX=$CUBEBI_PREFIX does not match $url (container prefix $prefix)."
fi
# The live stack is seeded only from the main checkout: from a slot worktree or a copy folder its default target would
# otherwise be the live stack (G1 pass 1 of package 8, notes; as seed-users.sh --live and the runbook test refuse).
if [ "$prefix" = cubebi ] && [ "$SLOT_KIND" != main ]; then
  refuse "refusing the live stack ($url) from $SLOT_TREE, which is not the main checkout ($SLOT_KIND): the live stack is seeded only from the main checkout. Set CUBEBI_URL to the slot's copy (http://127.0.0.1:$(slot_port4 "$SLOT")0)."
fi

# The same reports (then charts) as the API-based seed before plan 1.3 package 3, in the same order. Each JSON text is
# dollar-quoted, so nothing in it needs escaping. Each report's created_at and updated_at are one clock_timestamp() taken just before
# its insert: the column default now() is constant inside the transaction, and the Reports list (GET /api/reports, ORDER
# BY updated_at DESC, no tie-break) would then show the seven in no set order. With rising times it lists them newest
# first, as after the API seed (G1 finding S1 of package 3).
SEED_SQL=$(cat <<'SQL'
BEGIN;
LOCK TABLE public.dashboards IN SHARE ROW EXCLUSIVE MODE;
DO $seed$
DECLARE
  k int; l int; c int; p int; s int; r int; t int; d int;
  ts timestamptz;
BEGIN
  IF EXISTS (SELECT 1 FROM public.dashboards) THEN
    PERFORM set_config('cubebi.seed_demo', 'skipped', true);
    RETURN;
  END IF;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Monthly headline', '',
    $j${"measures":["sales.revenue","sales.gross_margin","sales.units"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month","dateRange":"last 12 months"}]}$j$::jsonb,
    $j${"type":"kpi"}$j$::jsonb, ts, ts) RETURNING id INTO k;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Revenue by channel', '',
    $j${"measures":["sales.revenue"],"dimensions":["sales.channel"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month","dateRange":"last 12 months"}]}$j$::jsonb,
    $j${"type":"line"}$j$::jsonb, ts, ts) RETURNING id INTO l;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Revenue by category', '',
    $j${"measures":["sales.revenue"],"dimensions":["sales.category"],"timeDimensions":[{"dimension":"sales.ordered_at","dateRange":"last 12 months"}],"order":{"sales.revenue":"desc"}}$j$::jsonb,
    $j${"type":"hbar"}$j$::jsonb, ts, ts) RETURNING id INTO c;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Orders by channel', '',
    $j${"measures":["orders_overview.count"],"dimensions":["orders_overview.channel"],"timeDimensions":[{"dimension":"orders_overview.created_at","dateRange":"last 12 months"}]}$j$::jsonb,
    $j${"type":"pie"}$j$::jsonb, ts, ts) RETURNING id INTO p;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Quarterly revenue by segment', '',
    $j${"measures":["sales.revenue"],"dimensions":["sales.segment"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"quarter","dateRange":"last 24 months"}]}$j$::jsonb,
    $j${"type":"stacked"}$j$::jsonb, ts, ts) RETURNING id INTO s;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Return rate by country', '',
    $j${"measures":["orders_overview.return_rate"],"dimensions":["orders_overview.country"],"timeDimensions":[{"dimension":"orders_overview.created_at","dateRange":"last 12 months"}],"order":{"orders_overview.return_rate":"desc"}}$j$::jsonb,
    $j${"type":"hbar"}$j$::jsonb, ts, ts) RETURNING id INTO r;
  ts := clock_timestamp();
  INSERT INTO public.reports (name, description, query, viz, created_at, updated_at) VALUES ('Top products', '',
    $j${"measures":["sales.revenue","sales.units","sales.gross_margin"],"dimensions":["sales.product","sales.category"],"timeDimensions":[{"dimension":"sales.ordered_at","dateRange":"last 12 months"}],"order":{"sales.revenue":"desc"},"limit":15}$j$::jsonb,
    $j${"type":"table"}$j$::jsonb, ts, ts) RETURNING id INTO t;
  INSERT INTO public.dashboards (name, description, slug)
    VALUES ('Sales overview', 'Demo dashboard on the seeded retail data.', 'category-detail') RETURNING id INTO d;
  -- The tiles in the order the API seed added them: a wide headline, five narrow ones, a wide table.
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, k, 2, 0);
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, l, 1, 1);
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, c, 1, 2);
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, s, 1, 3);
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, p, 1, 4);
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, r, 1, 5);
  INSERT INTO public.dashboard_items (dashboard_id, report_id, width, position) VALUES (d, t, 2, 6);
  -- Let readers use the demo as a cross-filter and drill-through example.
  UPDATE public.dashboards SET document = jsonb_set(document, '{settings,crossFilter}', 'true') WHERE id = d;
  -- Without a grant only Admins would see them.
  INSERT INTO public.content_grants (report_id, principal_type, principal, level)
    SELECT id, 'everyone', '', 'full' FROM unnest(ARRAY[k, l, c, p, s, r, t]) AS id;
  INSERT INTO public.content_grants (dashboard_id, principal_type, principal, level) VALUES (d, 'everyone', '', 'full');
  PERFORM set_config('cubebi.seed_demo', d::text, true);
END
$seed$;
SELECT current_setting('cubebi.seed_demo', true);
COMMIT;
SQL
)

out="$(printf '%s\n' "$SEED_SQL" |
  docker exec -i "$prefix-db" psql -X -q -At -v ON_ERROR_STOP=1 -U bi_app -d bi_app 2>&1)" || {
  printf 'seed-demo: writing the demo dashboard through %s-db failed; nothing was kept (one transaction):\n%s\n' \
    "$prefix" "$out" >&2
  exit 1
}
result="$(printf '%s\n' "$out" | tail -n 1)"
case "$result" in
  skipped) echo "Dashboards already exist; nothing to do." ;;
  [1-9]*) [[ "$result" =~ ^[0-9]+$ ]] || { echo "seed-demo: unexpected answer from psql: $result" >&2; exit 1; }
    echo "Created dashboard $result: $url/#/dashboards/$result" ;;
  *) echo "seed-demo: unexpected answer from psql: $result" >&2; exit 1 ;;
esac
