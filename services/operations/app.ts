import Fastify from 'fastify'
import { readFileSync } from 'node:fs'
import type pg from 'pg'
import { validDate, validName, type Affected, type Change, type Correction, type Input, type Journal } from '../../shared/contracts'
import { fifo, InsufficientStock } from '../../shared/fifo'
import { access, seedUsers } from './access'
import { cleanName, handleErrors, LinkedSales, positive, Refusal, transaction } from './http'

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

type Row = { kind: Input['kind']; id?: number; after: Input | null }
const tables = { receipt: 'receipts', sale: 'sales' } as const

async function write(client: pg.PoolClient, { kind, id, after }: Row) {
  if (kind === 'sale' && id !== undefined) await client.query('DELETE FROM sale_expenses WHERE sale_id = $1', [id])
  if (!after) {
    await client.query('DELETE FROM ' + tables[kind] + ' WHERE id = $1', [id])
    return id!
  }
  const params: unknown[] = [after.date, after.productId, after.quantity, after.price]
  if (after.kind === 'sale') params.push(after.marketplace)
  if (id !== undefined) params.push(id)
  const saved = await client.query<{ id: number }>(id === undefined
    ? kind === 'receipt'
      ? 'INSERT INTO receipts (received_on, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4) RETURNING id'
      : 'INSERT INTO sales (sold_on, product_id, quantity, unit_price, marketplace) VALUES ($1,$2,$3,$4,$5) RETURNING id'
    : kind === 'receipt'
      ? 'UPDATE receipts SET received_on=$1, product_id=$2, quantity=$3, unit_cost=$4 WHERE id=$5 RETURNING id'
      : 'UPDATE sales SET sold_on=$1, product_id=$2, quantity=$3, unit_price=$4, marketplace=$5 WHERE id=$6 RETURNING id',
  params)
  if (after.kind === 'sale') {
    await client.query(
      'INSERT INTO sale_expenses (sale_id, type_id, amount) SELECT $1, * FROM unnest($2::int[], $3::int[])',
      [saved.rows[0].id, after.items.map(e => e.typeId), after.items.map(e => e.amount)])
  }
  return saved.rows[0].id
}

// Весь пакет применяется целиком или не применяется вовсе. Остатки проверяем один раз, по итогу всех правок.
async function save(client: pg.PoolClient, rows: Row[], userId: number) {
  const products = rows.flatMap(row => row.after ? [row.after.productId] : [])
  for (const kind of ['receipt', 'sale'] as const) {
    const ids = rows.filter(row => row.kind === kind && row.id !== undefined).map(row => row.id)
    const locked = await client.query<{ product_id: number }>(
      'SELECT product_id FROM ' + tables[kind] + ' WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [ids])
    if (locked.rowCount !== ids.length) throw new Refusal(404, 'Операция не найдена. Возможно, её уже удалили.')
    products.push(...locked.rows.map(row => row.product_id))
  }
  // Serialize concurrent changes for each affected SKU before reading its history.
  await client.query('SELECT id FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [products])
  const previous = await journal(client)
  const written: number[] = []
  for (const row of rows) {
    if (row.after && !previous.products.some(p => p.id === row.after!.productId)) throw new Refusal(400, 'Товар не найден')
    const old = row.id === undefined ? undefined
      : (row.kind === 'receipt' ? previous.receipts : previous.sales).find(o => o.id === row.id)!
    const before = old ? snapshot(old) : null
    const after = row.after && snapshot(row.after)
    if (before && JSON.stringify(before) === JSON.stringify(after)) {
      written.push(row.id!)
      continue
    }
    const id = await write(client, row)
    written.push(id)
    await client.query(
      'INSERT INTO operation_changes (kind, operation_id, user_id, before, after) VALUES ($1,$2,$3,$4,$5)',
      [row.kind, id, userId, before, after])
  }
  // A backdated or corrected operation must leave enough inventory for every later sale.
  checkStock(await journal(client), rows)
  return written
}

function checkStock(next: Journal, rows: Row[]) {
  try {
    fifo(next)
  } catch (err) {
    if (!(err instanceof InsufficientStock) || rows.some(row => row.id === undefined)) throw err
    const affected: Affected[] = []
    fifo(next, undefined, (sale, available) =>
      affected.push({ id: sale.id, sale: snapshot(sale) as Affected['sale'], available }))
    // Если товара не хватает самой исправленной продаже, менять нужно её, а не остальные.
    if (affected.some(({ id }) => rows.some(row => row.kind === 'sale' && row.id === id))) throw err
    throw new LinkedSales(err.message, affected)
  }
}

export async function build(db: pg.Pool, logger = true) {
  // Адрес посетителя и HTTPS берём из заголовков только от прокси во внутренней сети.
  const app = Fastify({ logger, trustProxy: 'loopback, uniquelocal' })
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
      const [id] = await transaction(db, client => save(client, [{ kind: body.kind, after: body }], user.id))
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
    return { ok: true }
  })

  const history = `SELECT c.id, c.kind, c.operation_id AS "operationId", c.changed_at AS at, u.name AS user, c.before, c.after
    FROM operation_changes c JOIN users u ON u.id = c.user_id`
  app.get('/api/operations/changes', async () =>
    (await db.query<Change>(history + ' ORDER BY c.id DESC LIMIT 100')).rows)
  app.get<{ Params: { kind: string; id: string } }>('/api/operations/:kind/:id/history', async ({ params: { kind, id } }) => {
    if (!Object.hasOwn(tables, kind) || !positive(Number(id))) throw new Refusal(404, 'Операция не найдена')
    return (await db.query<Change>(history + ' WHERE c.kind = $1 AND c.operation_id = $2 ORDER BY c.id DESC', [kind, Number(id)])).rows
  })
  return app
}
