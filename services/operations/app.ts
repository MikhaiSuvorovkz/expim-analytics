import Fastify from 'fastify'
import { readFileSync } from 'node:fs'
import type pg from 'pg'
import { validDate, validName, type Change, type Input, type Journal } from '../../shared/contracts'
import { fifo } from '../../shared/fifo'
import { access, seedUsers } from './access'
import { cleanName, handleErrors, positive, Refusal, transaction } from './http'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const sql = read('./journal.sql')
async function journal(client: pg.Pool | pg.PoolClient) {
  return (await client.query<Journal>(sql)).rows[0]
}

const catalogs = {
  products: ['products', 'id, name', 'Товар'],
  marketplaces: ['marketplaces', 'name', 'Площадка'],
  'expense-types': ['expense_types', 'id, name', 'Вид расхода'],
} as const

function amount(x: number) {
  return x === 0 || positive(x)
}
function valid(x: Input) {
  return x && validDate(x.date) && positive(x.productId) && positive(x.quantity) &&
    amount(x.price) && Number.isSafeInteger(x.price * x.quantity) &&
    (x.kind === 'receipt' || (x.kind === 'sale' && validName(x.marketplace, 'marketplaces')
      && Array.isArray(x.items) && x.items.every(e => e && positive(e.typeId) && positive(e.amount))
      && new Set(x.items.map(e => e.typeId)).size === x.items.length))
}
// Одинаковая форма для сравнения и журнала исправлений.
function snapshot(line: Input): Input {
  const { productId, date, quantity, price } = line
  const common = { productId, date, quantity, price }
  return line.kind === 'receipt' ? { kind: line.kind, ...common } : {
    kind: line.kind, ...common, marketplace: line.marketplace,
    items: line.items.map(({ typeId, amount }) => ({ typeId, amount })).sort((a, b) => a.typeId - b.typeId),
  }
}

async function save(client: pg.PoolClient, line: Input, userId: number, id?: number) {
  const receipt = line.kind === 'receipt'
  const products = [line.productId]
  if (id !== undefined) {
    const current = await client.query<{ product_id: number }>(
      'SELECT product_id FROM ' + (receipt ? 'receipts' : 'sales') + ' WHERE id = $1 FOR UPDATE', [id])
    if (!current.rowCount) throw new Refusal(404, 'Операция не найдена')
    products.push(current.rows[0].product_id)
  }
  // Serialize concurrent changes for each affected SKU before reading its history.
  await client.query('SELECT id FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [products])
  const previous = await journal(client)
  if (!previous.products.some(p => p.id === line.productId)) throw new Refusal(400, 'Товар не найден')
  const old = id === undefined ? undefined : (receipt ? previous.receipts : previous.sales).find(o => o.id === id)!
  const before = old ? snapshot(old) : null
  const after = snapshot(line)
  if (JSON.stringify(before) === JSON.stringify(after)) return id!

  const params: unknown[] = [line.date, line.productId, line.quantity, line.price]
  if (line.kind === 'sale') params.push(line.marketplace)
  const saved = await client.query<{ id: number }>(id === undefined
    ? receipt
      ? 'INSERT INTO receipts (received_on, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4) RETURNING id'
      : 'INSERT INTO sales (sold_on, product_id, quantity, unit_price, marketplace) VALUES ($1,$2,$3,$4,$5) RETURNING id'
    : receipt
      ? 'UPDATE receipts SET received_on=$1, product_id=$2, quantity=$3, unit_cost=$4 WHERE id=$5 RETURNING id'
      : 'UPDATE sales SET sold_on=$1, product_id=$2, quantity=$3, unit_price=$4, marketplace=$5 WHERE id=$6 RETURNING id',
  id === undefined ? params : [...params, id])
  const target = saved.rows[0].id
  if (line.kind === 'sale') {
    if (id !== undefined) await client.query('DELETE FROM sale_expenses WHERE sale_id = $1', [id])
    await client.query(
      'INSERT INTO sale_expenses (sale_id, type_id, amount) SELECT $1, * FROM unnest($2::int[], $3::int[])',
      [target, line.items.map(e => e.typeId), line.items.map(e => e.amount)])
  }
  await client.query(
    'INSERT INTO operation_changes (kind, operation_id, user_id, before, after) VALUES ($1,$2,$3,$4,$5)',
    [line.kind, target, userId, before, after])
  // A backdated or corrected operation must leave enough inventory for every later sale.
  fifo(await journal(client))
  return target
}

export async function build(db: pg.Pool, logger = true) {
  const app = Fastify({ logger })
  await db.query(read('./catalog.sql'))
  await db.query(read('./access.sql'))
  await seedUsers(db)
  handleErrors(app)
  access(app, db)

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
      const id = await transaction(db, client => save(client, body, user.id))
      return reply.code(201).send({ id })
    })

  type Target = { kind: string; id: string }
  function target({ kind, id }: Target) {
    if ((kind !== 'receipt' && kind !== 'sale') || !positive(Number(id))) throw new Refusal(404, 'Операция не найдена')
    return Number(id)
  }
  app.put<{ Params: Target; Body: Input }>('/api/operations/:kind/:id', { config: { permission: 'operations.edit' } },
    async ({ params, body, user }) => {
      const id = target(params)
      if (!valid(body) || body.kind !== params.kind) throw new Refusal(400, invalid)
      await transaction(db, client => save(client, body, user.id, id))
      return { id }
    })
  app.get<{ Params: Target }>('/api/operations/:kind/:id/history', async ({ params }) => {
    const { rows } = await db.query<Change>(
      `SELECT c.id, c.changed_at AS at, u.name AS user, c.before, c.after
       FROM operation_changes c JOIN users u ON u.id = c.user_id
       WHERE c.kind = $1 AND c.operation_id = $2 ORDER BY c.id DESC`, [params.kind, target(params)])
    return rows
  })
  return app
}
