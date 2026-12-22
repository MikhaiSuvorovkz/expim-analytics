-- Загрузка с площадок. Запускается при каждом старте.
BEGIN;
-- Право один раз получают роли, которые и так добавляют операции. Снятая вручную галочка не вернётся.
DO $$
BEGIN
  IF to_regclass('imports') IS NULL THEN
    UPDATE roles SET permissions = array_append(permissions, 'imports.run')
      WHERE 'operations.create' = ANY(permissions) AND NOT 'imports.run' = ANY(permissions);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS imports (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  report jsonb
);
-- Артикул площадки и товар в учёте. Пока товар не выбран, операции с этим артикулом ждут.
CREATE TABLE IF NOT EXISTS listings (
  marketplace text NOT NULL REFERENCES marketplaces,
  sku text NOT NULL,
  title text NOT NULL,
  product_id integer REFERENCES products,
  PRIMARY KEY (marketplace, sku)
);
-- Ответы площадки без изменений. Новая версия не заменяет прежнюю.
CREATE TABLE IF NOT EXISTS source_events (
  marketplace text NOT NULL REFERENCES marketplaces,
  external_id text NOT NULL,
  version integer NOT NULL,
  import_id integer NOT NULL REFERENCES imports,
  raw jsonb NOT NULL,
  PRIMARY KEY (marketplace, external_id, version)
);
-- Текущая версия каждой операции площадки и связь с записью в учёте.
CREATE TABLE IF NOT EXISTS source_operations (
  marketplace text NOT NULL REFERENCES marketplaces,
  external_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sale', 'return')),
  version integer NOT NULL,
  digest text NOT NULL, -- по нему видно, что операция пришла повторно без изменений
  data jsonb NOT NULL,
  status text NOT NULL,
  note text NOT NULL DEFAULT '',
  operation_id integer,
  applied jsonb,
  PRIMARY KEY (marketplace, external_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS source_operations_target ON source_operations (kind, operation_id);
-- Откуда пришло изменение: площадка или пусто, если его внёс человек.
ALTER TABLE operation_changes ADD COLUMN IF NOT EXISTS source text;
COMMIT;
