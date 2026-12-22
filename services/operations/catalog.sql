-- Also runs on volumes created before the marketplace catalog existed.
BEGIN;
CREATE TABLE IF NOT EXISTS marketplaces (
  name text PRIMARY KEY CHECK (length(btrim(name)) > 0)
);
INSERT INTO marketplaces (name)
  SELECT DISTINCT marketplace FROM sales
  UNION SELECT 'Ozon'
  UNION SELECT 'WB'
  ON CONFLICT DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS marketplaces_name_ci ON marketplaces (lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS products_name_ci ON products (lower(name));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'sales'::regclass AND conname = 'sales_marketplace_fk'
  ) THEN
    ALTER TABLE sales ADD CONSTRAINT sales_marketplace_fk
      FOREIGN KEY (marketplace) REFERENCES marketplaces(name);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS expense_types (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  legacy_key text UNIQUE
);
CREATE UNIQUE INDEX IF NOT EXISTS expense_types_name_ci ON expense_types (lower(name));
CREATE TABLE IF NOT EXISTS sale_expenses (
  sale_id integer REFERENCES sales(id),
  type_id integer REFERENCES expense_types(id),
  amount integer NOT NULL CHECK (amount > 0),
  PRIMARY KEY (sale_id, type_id)
);

-- Import existing columns once. New sales and reports use sale_expenses only.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM expense_types WHERE legacy_key = 'commission') THEN
    INSERT INTO expense_types (name, legacy_key) VALUES
      ('Комиссия', 'commission'), ('Логистика', 'logistics'), ('Реклама', 'advertising');
    INSERT INTO sale_expenses (sale_id, type_id, amount)
      SELECT s.id, t.id, e.amount FROM sales s
      CROSS JOIN LATERAL (VALUES
        ('commission', s.commission), ('logistics', s.logistics), ('advertising', s.advertising)
      ) AS e(key, amount)
      JOIN expense_types t ON t.legacy_key = e.key
      WHERE e.amount > 0;
  END IF;
END $$;
COMMIT;
