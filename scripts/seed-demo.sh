#!/bin/sh
# Creates a demo dashboard via the cubebi-platform API. Skips if any dashboard exists.
set -eu
B=${CUBEBI_URL:-http://127.0.0.1:18450}
if curl -fsS "$B/api/dashboards" | grep -q '"id"'; then echo "Dashboards already exist; nothing to do."; exit 0; fi

chart() { curl -fsS -X POST "$B/api/charts" -H 'Content-Type: application/json' -d "$1" | sed -E 's/^\{"id":([0-9]+).*/\1/'; }
L12='"dateRange":"last 12 months"'

k=$(chart '{"name":"Monthly headline","viz":{"type":"kpi"},"query":{"measures":["sales.revenue","sales.gross_margin","sales.units"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month",'"$L12"'}]}}')
l=$(chart '{"name":"Revenue by channel","viz":{"type":"line"},"query":{"measures":["sales.revenue"],"dimensions":["sales.channel"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month",'"$L12"'}]}}')
c=$(chart '{"name":"Revenue by category","viz":{"type":"hbar"},"query":{"measures":["sales.revenue"],"dimensions":["sales.category"],"timeDimensions":[{"dimension":"sales.ordered_at",'"$L12"'}],"order":{"sales.revenue":"desc"}}}')
p=$(chart '{"name":"Orders by channel","viz":{"type":"pie"},"query":{"measures":["orders_overview.count"],"dimensions":["orders_overview.channel"],"timeDimensions":[{"dimension":"orders_overview.created_at",'"$L12"'}]}}')
s=$(chart '{"name":"Quarterly revenue by segment","viz":{"type":"stacked"},"query":{"measures":["sales.revenue"],"dimensions":["sales.segment"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"quarter","dateRange":"last 24 months"}]}}')
r=$(chart '{"name":"Return rate by country","viz":{"type":"hbar"},"query":{"measures":["orders_overview.return_rate"],"dimensions":["orders_overview.country"],"timeDimensions":[{"dimension":"orders_overview.created_at",'"$L12"'}],"order":{"orders_overview.return_rate":"desc"}}}')
t=$(chart '{"name":"Top products","viz":{"type":"table"},"query":{"measures":["sales.revenue","sales.units","sales.gross_margin"],"dimensions":["sales.product","sales.category"],"timeDimensions":[{"dimension":"sales.ordered_at",'"$L12"'}],"order":{"sales.revenue":"desc"},"limit":15}}')

d=$(curl -fsS -X POST "$B/api/dashboards" -H 'Content-Type: application/json' \
  -d '{"name":"Sales overview","description":"Demo dashboard on the seeded retail data."}' | sed -E 's/^\{"id":([0-9]+).*/\1/')
add() { curl -fsS -o /dev/null -X POST "$B/api/dashboards/$d/items" -H 'Content-Type: application/json' -d "{\"chart_id\":$1,\"width\":$2}"; }
add "$k" 2; add "$l" 1; add "$c" 1; add "$s" 1; add "$p" 1; add "$r" 1; add "$t" 2
echo "Created dashboard $d: $B/#/dashboards/$d"
