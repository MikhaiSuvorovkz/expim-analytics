import Fastify from 'fastify'
import type pg from 'pg'
import { validName, type Change, type Correction, type Input } from '../../shared/contracts'
import { access, seedUsers } from './access'
import { cleanName, handleErrors, positive, Refusal, transaction } from './http'
import { imports, retry } from './imports'
import { journal, read, save, tables, valid } from './store'

const catalogs = {
  products: ['products', 'id, name', 'Товар'],
  marketplaces: ['marketplaces', 'name', 'Площадка'],
  'expense-types': ['expense_types', 'id, name', 'Вид расхода'],
} as const

export async function build(db: pg.Pool, logger = true) {
  // Адрес посетителя и HTTPS берём из заголовков только от прокси во внутренней сети.
  const app = Fastify({ logger, trustProxy: 'loopback, uniquelocal' })
  for (const file of ['./catalog.sql', './access.sql', './returns.sql', './imports.sql']) await db.query(read(file))
  await seedUsers(db)
  handleErrors(app)
  access(app, db)
  imports(app, db)

  app.get('/health', { config: { open: true } }, async () => {
    await db.query('SELECT 1 FROM sales LIMIT 1')
    return { ok: true }
  })
  app.get('/api/operations/journal', () => journal(db))

  for (const catalog of Object.keys(catalogs) as (keyof typeof catalogs)[]) {
    const [table, fields, title] = catalogs[catalog]
    const insert = 'INSERT INTO ' + table + ' (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING ' + fields
    app.post<{ Body: { name?: unknown } }>('/api/operations/' + catalog, { config: { permission: 'catalog.create' } },
      async ({ body }, reply) => {
        const name = cleanName(body?.name)
        if (!validName(name, catalog)) throw new Refusal(400, 'Проверьте название')
        const result = await db.query(insert, [name])
        if (!result.rowCount) throw new Refusal(409, title + ' с таким названием уже есть')
        return reply.code(201).send(result.rows[0])
      })
  }

  const invalid = 'Проверьте дату, товар, количество и суммы в копейках.'
  app.post<{ Body: Input }>('/api/operations', { config: { permission: 'operations.create' } },
    async ({ body, user }, reply) => {
      if (!valid(body)) throw new Refusal(400, invalid)
      const [id] = await transaction(db, client => save(client, [{ kind: body.kind, after: body }], user.id))
      await retry(app, db, user.id)
      return reply.code(201).send({ id })
    })

  // Исправление, удаление и правка связанных операций идут одним маршрутом, поэтому права проверяем по содержимому.
  app.post<{ Body: { changes?: Correction[] } }>('/api/operations/corrections', async ({ body, user }) => {
    const changes = body?.changes
    if (!Array.isArray(changes) || !changes.length || changes.length > 500 ||
        !changes.every(c => c && Object.hasOwn(tables, c.kind) && positive(c.id)
          && (c.after === null || (valid(c.after) && c.after.kind === c.kind))) ||
        new Set(changes.map(c => c.kind + c.id)).size !== changes.length) throw new Refusal(400, invalid)
    for (const [permission, needed] of [
      ['operations.edit', changes.some(c => c.after)], ['operations.delete', changes.some(c => !c.after)],
    ] as const) {
      if (needed && !user.permissions.includes(permission)) throw new Refusal(403, 'Недостаточно прав для этого действия')
    }
    await transaction(db, client => save(client, changes, user.id))
    await retry(app, db, user.id)
    return { ok: true }
  })

  const history = `SELECT c.id, c.kind, c.operation_id AS "operationId", c.changed_at AS at, u.name AS user, c.source, c.before, c.after
    FROM operation_changes c JOIN users u ON u.id = c.user_id`
  app.get('/api/operations/changes', async () =>
    (await db.query<Change>(history + ' ORDER BY c.id DESC LIMIT 100')).rows)
  app.get<{ Params: { kind: string; id: string } }>('/api/operations/:kind/:id/history', async ({ params: { kind, id } }) => {
    if (!Object.hasOwn(tables, kind) || !positive(Number(id))) throw new Refusal(404, 'Операция не найдена')
    return (await db.query<Change>(history + ' WHERE c.kind = $1 AND c.operation_id = $2 ORDER BY c.id DESC', [kind, Number(id)])).rows
  })
  return app
}
