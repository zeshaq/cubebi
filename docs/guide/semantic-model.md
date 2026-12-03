# Semantic model

The model lives in `cube/model/` as YAML. It is the single place where business logic is defined.

## Cubes (internal, `public: false`)

| Cube | Source | Highlights |
|---|---|---|
| `line_items` | `sales.order_items` joined to orders (order date) and products (unit cost) | `revenue` (net of discount), `units`, `cost`, `gross_profit`, `gross_margin` |
| `orders` | `sales.orders` | `count`, `completed_count`, `returned_count`, `return_rate`, `customers_count` |
| `customers` | `sales.customers` | segment, country, city, signup date |
| `products` | `sales.products` | name, category, brand, list price |

Joins: `line_items → orders → customers`, `line_items → products`.

## Views (what users and the app see)

- **`sales`**: order-line grain. Revenue, units, cost, profit and margin, by category, brand, product, channel,
  status, country, city and segment.
- **`orders_overview`**: order grain. Order counts, return rate and buying customers, by channel, status and
  customer attributes.

## Pre-aggregation

`line_items.revenue_by_day` is a daily rollup of revenue, units, line count and cost. It is split by category,
brand, channel, status, country and segment, partitioned by month, and refreshed hourly. In Explore, queries that
hit it show a ⚡ badge.

## Changing the model

Edit the YAML, then run `docker compose up -d --build`: the model and `cube/cube.js` are built into the image
`cubebi-cube:local`, so the rebuild is what brings a change to both Cube containers, which it recreates
([ADR 0024](/decisions/0024-cube-configuration-in-an-image)). Cube runs in production mode and does not watch model
files: it compiles the model when it starts. (File watching exists only in development mode, which
disables authentication and is never used here.) Write a `description` on views and members: the app shows it, and future AI features will depend on it.
