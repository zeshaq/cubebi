-- Sample retail warehouse: ~2 years of orders ending on the anchor date.
-- The psql variable `anchor` is passed by 01-roles-and-dbs.sh (SEED_ANCHOR_DATE, default: today).
-- With a fixed anchor and the pinned Postgres image the data is identical on every rebuild.
SELECT setseed(0.42);

CREATE SCHEMA sales;

CREATE TABLE sales.customers (
  id          int PRIMARY KEY,
  name        text NOT NULL,
  segment     text NOT NULL,
  country     text NOT NULL,
  city        text NOT NULL,
  signup_date date NOT NULL
);

CREATE TABLE sales.products (
  id         int PRIMARY KEY,
  name       text NOT NULL,
  category   text NOT NULL,
  brand      text NOT NULL,
  list_price numeric(10,2) NOT NULL,
  unit_cost  numeric(10,2) NOT NULL
);

CREATE TABLE sales.orders (
  id          int PRIMARY KEY,
  customer_id int NOT NULL REFERENCES sales.customers(id),
  created_at  timestamp NOT NULL,
  status      text NOT NULL,
  channel     text NOT NULL
);

CREATE TABLE sales.order_items (
  id         bigint PRIMARY KEY,
  order_id   int NOT NULL REFERENCES sales.orders(id),
  product_id int NOT NULL REFERENCES sales.products(id),
  quantity   int NOT NULL,
  unit_price numeric(10,2) NOT NULL,
  discount   numeric(4,2) NOT NULL
);

-- Lookups --------------------------------------------------------------------
CREATE TEMP TABLE geo(country text, city text, w int);
INSERT INTO geo VALUES
  ('United Arab Emirates','Dubai',14), ('United Arab Emirates','Abu Dhabi',8),
  ('Saudi Arabia','Riyadh',12), ('Saudi Arabia','Jeddah',7),
  ('Qatar','Doha',6), ('Kuwait','Kuwait City',5), ('Oman','Muscat',4),
  ('Bahrain','Manama',3), ('Egypt','Cairo',9), ('Jordan','Amman',4),
  ('United Kingdom','London',10), ('Germany','Berlin',6),
  ('France','Paris',5), ('United States','New York',7);
CREATE TEMP TABLE geo_pick AS
  SELECT country, city, sum(w) OVER (ORDER BY country, city) - w AS lo,
         sum(w) OVER (ORDER BY country, city) AS hi FROM geo;

CREATE TEMP TABLE cat(category text, brands text[], lo numeric, hi numeric, margin numeric);
INSERT INTO cat VALUES
  ('Electronics', '{Voltra,Nexis,Aurum}',      80, 1400, 0.22),
  ('Home',        '{Casa,Lumen,Oakline}',      15,  450, 0.38),
  ('Apparel',     '{Northwind,Sable,Tidal}',   12,  220, 0.55),
  ('Beauty',      '{Velour,Petal,Kindred}',     6,  120, 0.60),
  ('Sports',      '{Stride,Peakform,Ridge}',   10,  600, 0.40),
  ('Grocery',     '{FreshCo,Harvest,Daily}',    2,   40, 0.25),
  ('Books',       '{Folio,Inkwell,Margin}',     5,   60, 0.45),
  ('Toys',        '{Kiddo,Brickly,Whimsy}',     8,  180, 0.48);

-- Customers ------------------------------------------------------------------
INSERT INTO sales.customers
SELECT g,
       (ARRAY['Aisha','Omar','Lina','Yusuf','Sara','Khalid','Maya','Ali','Noor','Hassan',
              'Emma','James','Sofia','Lucas','Mia','Noah','Zara','Adam','Layla','Rami'])[1+floor(random()*20)::int]
         || ' ' ||
       (ARRAY['Haddad','Rahman','Saleh','Nasser','Khan','Mansour','Farouk','Aziz','Hamdan','Qasim',
              'Smith','Brown','Weber','Martin','Rossi','Garcia','Ibrahim','Yousef','Karim','Said'])[1+floor(random()*20)::int],
       CASE WHEN r < 0.62 THEN 'Consumer' WHEN r < 0.88 THEN 'Small Business' ELSE 'Enterprise' END,
       gp.country, gp.city,
       (:'anchor'::date - 760) + floor(random()*730)::int
FROM (SELECT g, random() AS r, random()*100 AS pick FROM generate_series(1, 6000) g) c
JOIN geo_pick gp ON c.pick >= gp.lo AND c.pick < gp.hi;

-- Products -------------------------------------------------------------------
INSERT INTO sales.products
SELECT row_number() OVER (ORDER BY category, n),
       brand || ' ' || (ARRAY['Pro','Lite','Max','Mini','Classic','Plus','Air','Go','One','X'])[1+floor(random()*10)::int] || ' ' || n,
       category, brand,
       round((lo + (hi-lo) * power(random(), 2))::numeric, 2), 0
FROM (SELECT c.*, n, c.brands[1+floor(random()*3)::int] AS brand
      FROM cat c, generate_series(1, 30) n) x;
UPDATE sales.products p
SET unit_cost = round((p.list_price * (1 - c.margin) * (0.9 + random()*0.2))::numeric, 2)
FROM cat c WHERE c.category = p.category;

-- Orders: growth trend + weekly and year-end seasonality ----------------------
INSERT INTO sales.orders
SELECT row_number() OVER (ORDER BY ts),
       cust.id, ts,
       CASE WHEN s < 0.86 THEN 'completed' WHEN s < 0.93 THEN 'shipped'
            WHEN s < 0.97 THEN 'returned' ELSE 'cancelled' END,
       CASE WHEN ch < 0.48 THEN 'Web' WHEN ch < 0.80 THEN 'Mobile app'
            WHEN ch < 0.93 THEN 'Marketplace' ELSE 'Store' END
FROM (
  SELECT d + make_interval(secs => floor(random()*86400)::int) AS ts,
         random() AS s, random() AS ch, 1 + floor(random()*6000)::int AS cid
  FROM generate_series(:'anchor'::date - 729, :'anchor'::date, interval '1 day') d,
       LATERAL generate_series(1,
         greatest(1, round(
           60 * (1 + 0.8 * (d::date - (:'anchor'::date - 729)) / 729.0)            -- growth
              * (CASE WHEN extract(isodow FROM d) IN (5,6) THEN 1.25 ELSE 1 END) -- weekend
              * (CASE WHEN extract(month FROM d) IN (11,12) THEN 1.5 ELSE 1 END) -- year-end
              * (0.85 + random()*0.3))::int)) k
) o
JOIN sales.customers cust ON cust.id = o.cid;

-- Order items ----------------------------------------------------------------
INSERT INTO sales.order_items
SELECT row_number() OVER (ORDER BY li.order_id, li.k), li.order_id, p.id,
       li.qty, p.list_price, li.discount
FROM (
  SELECT o.id AS order_id, k,
         1 + floor(random()*240)::int AS pid,
         CASE WHEN random() < 0.75 THEN 1 ELSE 1 + floor(random()*4)::int END AS qty,
         CASE WHEN random() < 0.7 THEN 0
              ELSE (ARRAY[0.05,0.10,0.15,0.20])[1+floor(random()*4)::int] END AS discount
  FROM sales.orders o
  CROSS JOIN LATERAL generate_series(1, 1 + floor(random()*4)::int + o.id*0) k
) li
JOIN sales.products p ON p.id = li.pid;

CREATE INDEX ON sales.orders (created_at);
CREATE INDEX ON sales.orders (customer_id);
CREATE INDEX ON sales.order_items (order_id);
CREATE INDEX ON sales.order_items (product_id);
ANALYZE;

-- Read-only access for Cube ----------------------------------------------------
GRANT USAGE ON SCHEMA sales TO cube_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA sales TO cube_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales GRANT SELECT ON TABLES TO cube_reader;
