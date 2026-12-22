BEGIN;
CREATE TABLE products (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE receipts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  received_on date NOT NULL,
  product_id integer NOT NULL REFERENCES products,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_cost integer NOT NULL CHECK (unit_cost >= 0)
);
CREATE TABLE sales (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sold_on date NOT NULL,
  marketplace text NOT NULL,
  product_id integer NOT NULL REFERENCES products,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price integer NOT NULL CHECK (unit_price >= 0),
  commission integer NOT NULL DEFAULT 0 CHECK (commission >= 0),
  logistics integer NOT NULL DEFAULT 0 CHECK (logistics >= 0),
  advertising integer NOT NULL DEFAULT 0 CHECK (advertising >= 0)
);
-- Все суммы в копейках. Для демонстрационных дат выбран 2026 год.
INSERT INTO products (name) VALUES ('Товар А'), ('Товар Б');
INSERT INTO receipts (received_on, product_id, quantity, unit_cost) VALUES
  ('2026-12-01', 1, 1, 80000),
  ('2026-12-03', 1, 3, 100000),
  ('2026-12-04', 2, 5, 60000);
INSERT INTO sales (sold_on, marketplace, product_id, quantity, unit_price, commission, logistics, advertising) VALUES
  ('2026-12-05', 'Ozon', 1, 2, 150000, 30000, 10000, 15000),
  ('2026-12-06', 'WB',   1, 1, 150000, 15000,  5000, 10000),
  ('2026-12-07', 'Ozon', 2, 2, 120000, 24000, 12000,  8000);
COMMIT;
