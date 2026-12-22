-- Пользователи, роли, сессии и журнал исправлений. Запускается при каждом старте.
BEGIN;
CREATE TABLE IF NOT EXISTS roles (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  permissions text[] NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS roles_name_ci ON roles (lower(name));
CREATE TABLE IF NOT EXISTS users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  login text NOT NULL CHECK (length(btrim(login)) > 0),
  password text NOT NULL,
  role_id integer NOT NULL REFERENCES roles,
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS users_login_ci ON users (lower(login));
CREATE TABLE IF NOT EXISTS sessions (
  token text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  expires_at timestamptz NOT NULL
);
-- Полные снимки операции до и после. У новой операции пуст before, у удалённой — after.
CREATE TABLE IF NOT EXISTS operation_changes (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('receipt', 'sale')),
  operation_id integer NOT NULL,
  user_id integer NOT NULL REFERENCES users,
  changed_at timestamptz NOT NULL DEFAULT now(),
  before jsonb,
  after jsonb
);
CREATE INDEX IF NOT EXISTS operation_changes_target ON operation_changes (kind, operation_id, id);

-- Базы, созданные до появления удаления. Право один раз получают роли, которые управляют доступом.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'operation_changes'::regclass AND attname = 'after' AND attnotnull
  ) THEN
    ALTER TABLE operation_changes ALTER COLUMN after DROP NOT NULL;
    UPDATE roles SET permissions = array_append(permissions, 'operations.delete')
      WHERE 'users.manage' = ANY(permissions) AND NOT 'operations.delete' = ANY(permissions);
  END IF;
END $$;

INSERT INTO roles (name, permissions)
  SELECT name, permissions FROM (VALUES
    (1, 'Администратор', ARRAY['operations.create', 'operations.edit', 'operations.delete', 'catalog.create', 'users.manage']),
    (2, 'Менеджер', ARRAY['operations.create', 'catalog.create']),
    (3, 'Наблюдатель', ARRAY[]::text[])
  ) AS defaults(position, name, permissions)
  WHERE NOT EXISTS (SELECT 1 FROM roles)
  ORDER BY position;
COMMIT;
