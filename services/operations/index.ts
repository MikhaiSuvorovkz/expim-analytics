import Fastify from 'fastify'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { validDate, validName, type Input, type Journal } from '../../shared/contracts'
import { fifo, InsufficientStock } from '../../shared/fifo'

const app = Fastify({ logger: true })
const db = new pg.Pool({ max: 5, connectionTimeoutMillis: 2000, statement_timeout: 3000 })
db.on('error', err => app.log.error(err))
app.addHook('onClose', () => db.end())
const sql = readFileSync(new URL('./journal.sql', import.meta.url), 'utf8')
await db.query(readFileSync(new URL('./catalog.sql', import.meta.url), 'utf8'))
async function journal(client: pg.Pool | pg.PoolClient) {
  return (await client.query<Journal>(sql)).rows[0]
}
app.get('/health', async () => {
  await db.query('SELECT 1 FROM sales LIMIT 1')
  return { ok: true }
})
app.get('/api/operations/journal', () => journal(db))

const catalogs = {
  products: ['products', 'id, name', 'Товар'],
  marketplaces: ['marketplaces', 'name', 'Площадка'],
  'expense-types': ['expense_types', 'id, name', 'Вид расхода'],
} as const
for (const catalog of Object.keys(catalogs) as (keyof typeof catalogs)[]) {
  const [table, fields, title] = catalogs[catalog]
  const insert = 'INSERT INTO ' + table + ' (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING ' + fields
  app.post<{ Body: { name?: unknown } }>('/api/operations/' + catalog, async ({ body }, reply) => {
    const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ').normalize() : ''
    if (!validName(name, catalog)) return reply.code(400).send({ error: 'Проверьте название' })
    const result = await db.query(insert, [name])
    if (!result.rowCount) {
      const error = title + ' с таким названием уже есть'
      return reply.code(409).send({ error })
    }
    return reply.code(201).send(result.rows[0])
  })
}

function positive(x: number) {
  return Number.isInteger(x) && x > 0 && x <= 2147483647
}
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

app.post<{ Body: Input }>('/api/operations', async ({ body: line }, reply) => {
  if (!valid(line)) return reply.code(400).send({ error: 'Проверьте дату, товар, количество и суммы в копейках.' })
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    // Serialize concurrent sales for one SKU before reading its history.
    const product = await client.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [line.productId])
    if (!product.rowCount) {
      await client.query('ROLLBACK')
      return reply.code(400).send({ error: 'Товар не найден' })
    }
    const params = [line.date, line.productId, line.quantity, line.price]
    const inserted = line.kind === 'receipt'
      ? await client.query('INSERT INTO receipts (received_on, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4) RETURNING id', params)
      : await client.query(
        'INSERT INTO sales (sold_on, product_id, quantity, unit_price, marketplace) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [...params, line.marketplace])
    if (line.kind === 'sale' && line.items.length) {
      await client.query(
        'INSERT INTO sale_expenses (sale_id, type_id, amount) SELECT $1, * FROM unnest($2::int[], $3::int[])',
        [inserted.rows[0].id, line.items.map(e => e.typeId), line.items.map(e => e.amount)])
    }
    // A backdated sale must also leave enough inventory for every later sale.
    fifo(await journal(client))
    await client.query('COMMIT')
    return reply.code(201).send({ id: inserted.rows[0].id })
  } catch (err) {
    await client.query('ROLLBACK')
    if (err instanceof InsufficientStock) return reply.code(409).send({ error: err.message })
    if (err instanceof RangeError) return reply.code(400).send({ error: err.message })
    if (err instanceof pg.DatabaseError && err.constraint === 'sales_marketplace_fk') {
      return reply.code(400).send({ error: 'Сначала добавьте площадку в разделе «Площадки».' })
    }
    if (err instanceof pg.DatabaseError && err.constraint === 'sale_expenses_type_id_fkey') {
      return reply.code(400).send({ error: 'Проверьте вид расхода.' })
    }
    throw err
  } finally {
    client.release()
  }
})
await app.listen({ host: '0.0.0.0', port: 3000 })
