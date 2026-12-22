-- Возвраты. Запускается при каждом старте и не меняет уже внесённые операции.
BEGIN;
CREATE TABLE IF NOT EXISTS returns (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id integer NOT NULL REFERENCES sales,
  returned_on date NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  good boolean NOT NULL
);
CREATE INDEX IF NOT EXISTS returns_sale ON returns (sale_id);
-- Отрицательная сумма означает, что площадка вернула удержанное, например комиссию.
CREATE TABLE IF NOT EXISTS return_expenses (
  return_id integer REFERENCES returns,
  type_id integer REFERENCES expense_types,
  amount integer NOT NULL CHECK (amount <> 0),
  PRIMARY KEY (return_id, type_id)
);
-- Если вид расхода с таким названием уже завели вручную, используем его.
INSERT INTO expense_types (name, legacy_key)
  SELECT 'Обратная логистика', 'return_logistics'
  WHERE NOT EXISTS (SELECT 1 FROM expense_types WHERE legacy_key = 'return_logistics')
  ON CONFLICT (lower(name)) DO UPDATE SET legacy_key = EXCLUDED.legacy_key;

ALTER TABLE operation_changes DROP CONSTRAINT IF EXISTS operation_changes_kind_check;
ALTER TABLE operation_changes ADD CONSTRAINT operation_changes_kind_check CHECK (kind IN ('receipt', 'sale', 'return'));
COMMIT;
