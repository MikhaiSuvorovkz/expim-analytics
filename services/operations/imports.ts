import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import type { Compared, ImportLine, ImportReport, Imports, Input, Journal, Reconciled, SourceLine, SourceStatus } from '../../shared/contracts'
import { InsufficientStock, InvalidReturn, profitOf } from '../../shared/fifo'
import { ozon, wildberries, type Incoming, type Loaded } from './adapters'
import { positive, Refusal, transaction } from './http'
import { compare, matches, payout } from './reconcile'
import { days, idle, known, sandbox } from './sandbox'
import { journal, same, save, snapshot, valid, type Row } from './store'

type Client = pg.Pool | pg.PoolClient
type Stored = {
  marketplace: string; externalId: string; kind: 'sale' | 'return'; data: Incoming
  status: SourceStatus | 'new'; note: string; operationId: number | null; applied: Input | null; productId: number | null
}
const adapters = [ozon, wildberries]
const select = `SELECT marketplace, external_id AS "externalId", kind, data, status, note, operation_id AS "operationId", applied,
  (SELECT product_id FROM listings l WHERE l.marketplace = s.marketplace AND l.sku = s.data->>'sku') AS "productId"
  FROM source_operations s`
// Продажи раньше возвратов, старые раньше новых.
const ordered = " ORDER BY data->>'date', kind DESC, external_id"
const settled: readonly string[] = ['applied', 'kept']

function describe({ marketplace, externalId, kind, data, status, note, productId }: Stored): SourceLine {
  const { sku, title, date, quantity } = data
  return { marketplace, externalId, kind, sku, title, date, quantity, payout: payout(kind, data), status: status as SourceStatus, note, productId }
}
export function find(all: Journal, { kind, operationId }: Pick<Stored, 'kind' | 'operationId'>) {
  return (kind === 'sale' ? all.sales : all.returns).find(line => line.id === operationId)
}

class Waiting extends Error {
  constructor(readonly status: SourceStatus, message: string) { super(message) }
}

async function toInput(client: Client, { marketplace, data, productId }: Stored): Promise<Input> {
  const { date, quantity } = data
  const types = (await client.query<{ id: number; key: string }>(
    'SELECT id, legacy_key AS key FROM expense_types WHERE legacy_key = ANY($1)', [Object.keys(data.items)])).rows
  const items = types.map(({ id, key }) => ({ typeId: id, amount: data.items[key as keyof typeof data.items]! }))
  if (!productId) throw new Waiting('sku', 'Свяжите артикул ' + data.sku + ' с товаром.')
  if (data.kind === 'sale') {
    return { kind: 'sale', productId, date, quantity, price: data.price, marketplace, items }
  }
  const [parent] = (await client.query<Stored>(select + ' WHERE marketplace = $1 AND external_id = $2', [marketplace, data.saleId])).rows
  if (!parent?.operationId) throw new Waiting('sale', 'Сначала нужно учесть продажу ' + data.saleId + '.')
  return { kind: 'return', saleId: parent.operationId, date, quantity, good: data.good, items }
}

// Одна операция площадки. Если учесть её нельзя, остальные всё равно пройдут, а эта останется ждать.
async function apply(client: pg.PoolClient, stored: Stored, userId: number, force = false): Promise<ImportLine> {
  const { marketplace, externalId, kind } = stored
  let status: SourceStatus = 'applied', note = '', before: Input | null = null, after: Input | null = null
  let { operationId } = stored
  await client.query('SAVEPOINT operation')
  try {
    if (operationId) {
      const line = find(await journal(client), stored)
      if (!line && !force) throw new Waiting('manual', 'Операцию удалили в учёте, а площадка прислала новую версию.')
      if (line && !force && !same(line, stored.applied!)) {
        throw new Waiting('manual', 'Операцию исправили вручную, а площадка прислала другую версию.')
      }
      before = line ? snapshot(line) : null
      if (!line) operationId = null
    }
    after = snapshot(await toInput(client, stored))
    if (!valid(after)) throw new Waiting('error', 'Площадка прислала неверное количество или сумму.')
    const row: Row = { kind, id: operationId ?? undefined, after }
    ;[operationId] = await save(client, [row], userId, marketplace)
    await client.query('RELEASE SAVEPOINT operation')
  } catch (err) {
    await client.query('ROLLBACK TO SAVEPOINT operation')
    if (err instanceof Waiting) status = err.status
    else if (err instanceof InsufficientStock) status = 'stock'
    else if (err instanceof InvalidReturn || err instanceof Refusal) status = 'error'
    else throw err
    note = err.message
    operationId = stored.operationId
  }
  await client.query(
    `UPDATE source_operations SET status = $3, note = $4, operation_id = $5, applied = COALESCE($6, applied)
     WHERE marketplace = $1 AND external_id = $2`,
    [marketplace, externalId, status, note, operationId, status === 'applied' ? after : null])
  return { ...describe({ ...stored, status, note }), operationId, before, after }
}

// Загрузка, связь артикула и разбор конфликта идут строго по очереди: параллельно они учли бы одну операцию дважды.
export function exclusive<T>(db: pg.Pool, work: (client: pg.PoolClient) => Promise<T>) {
  return transaction(db, async client => {
    await client.query('LOCK TABLE imports IN EXCLUSIVE MODE')
    return work(client)
  })
}

export async function settle(client: pg.PoolClient, userId: number) {
  const lines: ImportLine[] = []
  const queue = (await client.query<Stored>(select + " WHERE status NOT IN ('applied', 'kept', 'manual')" + ordered)).rows
  for (const stored of queue) lines.push(await apply(client, stored, userId))
  return lines
}

// Сохраняет ответ площадки. Повтор без изменений ничего не меняет, изменённая операция получает новую версию.
export async function receive(client: pg.PoolClient, importId: number, marketplace: string, { incoming, raw }: Loaded) {
  const digest = createHash('sha256').update(JSON.stringify(incoming)).digest('hex')
  const key = [marketplace, incoming.externalId]
  const last = (await client.query<{ version: number; digest: string }>(
    `SELECT version, digest FROM source_operations WHERE marketplace = $1 AND external_id = $2`, key)).rows[0]
  if (last?.digest === digest) return 'repeated'
  const version = (last?.version ?? 0) + 1
  await client.query('INSERT INTO listings (marketplace, sku, title) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [marketplace, incoming.sku, incoming.title])
  await client.query('INSERT INTO source_events (marketplace, external_id, version, import_id, raw) VALUES ($1, $2, $3, $4, $5)',
    [...key, version, importId, JSON.stringify(raw)])
  await client.query(
    `INSERT INTO source_operations (marketplace, external_id, kind, version, digest, data, status) VALUES ($1, $2, $3, $4, $5, $6, 'new')
     ON CONFLICT (marketplace, external_id) DO UPDATE SET version = $4, digest = $5, data = $6, status = 'new'`,
    [...key, incoming.kind, version, digest, incoming])
  return last ? 'changed' : 'added'
}

async function load(client: pg.PoolClient, userId: number): Promise<ImportReport> {
  const day = (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM imports')).rows[0].n
  const before = profitOf(await journal(client))
  const { id, at } = (await client.query<{ id: number; at: string }>(
    'INSERT INTO imports (user_id) VALUES ($1) RETURNING id, created_at AS at', [userId])).rows[0]
  if (!day) for (const { marketplace, sku, title, product } of known) {
    await client.query(`INSERT INTO listings (marketplace, sku, title, product_id)
      VALUES ($1, $2, $3, (SELECT id FROM products WHERE name = $4)) ON CONFLICT DO NOTHING`, [marketplace, sku, title, product])
  }
  const counts = { added: 0, changed: 0, repeated: 0 }
  for (const { marketplace, load } of adapters) {
    for (const loaded of await load(sandbox(day))) counts[await receive(client, id, marketplace, loaded)]++
  }
  const lines = await settle(client, userId)
  const report = { ...counts, lines, profit: { before, after: profitOf(await journal(client)) } }
  await client.query('UPDATE imports SET report = $2 WHERE id = $1', [id, report])
  return { id, at, user: '', ...report }
}

// Сверяем с тем, что на самом деле лежит в учёте, поэтому ручные правки тоже видны.
function reconcile(all: Journal, stored: Stored[]): (Reconciled & { lines: Compared[] })[] {
  return adapters.map(({ marketplace }) => {
    const lines = stored.filter(row => row.marketplace === marketplace).map(row => {
      const { date, quantity, price, good, items } = row.data
      return compare({ ...describe(row), operationId: row.operationId }, { productId: row.productId, date, quantity, price, good, items }, all)
    })
    const total = (side: 'theirs' | 'ours') => lines.reduce((sum, line) => {
      const version = line[side]
      return version ? { count: sum.count + 1, payout: sum.payout + version.payout } : sum
    }, { count: 0, payout: 0 })
    return { marketplace, theirs: total('theirs'), ours: total('ours'), differences: lines.filter(l => !matches(l)).length, lines }
  })
}

async function state(db: pg.Pool): Promise<Imports> {
  const [all, stored, log] = await Promise.all([
    journal(db),
    db.query<Stored>(select + ordered),
    db.query<ImportReport>(`SELECT i.id, i.created_at AS at, u.name AS user, i.report->'added' AS added, i.report->'changed' AS changed,
      i.report->'repeated' AS repeated, i.report->'profit' AS profit, i.report->'lines' AS lines
      FROM imports i JOIN users u ON u.id = i.user_id ORDER BY i.id DESC LIMIT 20`),
  ])
  const total = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM imports')).rows[0].n
  return {
    next: days[total] ?? idle,
    waiting: stored.rows.filter(row => !settled.includes(row.status)).map(describe),
    sources: reconcile(all, stored.rows).map(({ lines, ...totals }) => totals),
    log: log.rows,
  }
}

// После правки в учёте ждущей операции может хватить товара. Правка уже сохранена, поэтому сбой здесь её не отменяет.
export async function retry(app: FastifyInstance, db: pg.Pool, userId: number) {
  try {
    const { rowCount } = await db.query("SELECT 1 FROM source_operations WHERE status IN ('stock', 'sale', 'error') LIMIT 1")
    if (rowCount) await exclusive(db, client => settle(client, userId))
  } catch (err) {
    app.log.error(err, 'Не удалось повторно учесть ждущие операции')
  }
}

export function imports(app: FastifyInstance, db: pg.Pool) {
  const config = { permission: 'imports.run' as const }
  app.get('/api/operations/imports', () => state(db))
  app.get<{ Querystring: { marketplace?: string } }>('/api/operations/imports/lines', async ({ query }) => {
    const [all, stored] = await Promise.all([journal(db), db.query<Stored>(select + ordered)])
    const source = reconcile(all, stored.rows).find(s => s.marketplace === query.marketplace)
    if (!source) throw new Refusal(404, 'Эта площадка не загружается.')
    return source.lines
  })
  app.post('/api/operations/imports', { config }, ({ user }) =>
    exclusive(db, async client => ({ ...await load(client, user.id), user: user.name })))

  type Link = { marketplace?: unknown; sku?: unknown; productId?: unknown }
  app.post<{ Body: Link }>('/api/operations/imports/listings', { config }, async ({ body, user }) => {
    if (typeof body?.marketplace !== 'string' || typeof body.sku !== 'string' || !positive(body.productId)) {
      throw new Refusal(400, 'Выберите товар для артикула.')
    }
    return exclusive(db, async client => {
      const linked = await client.query(
        `UPDATE listings SET product_id = p.id FROM products p
         WHERE p.id = $3 AND marketplace = $1 AND sku = $2 AND product_id IS NULL`, [body.marketplace, body.sku, body.productId])
      if (!linked.rowCount) throw new Refusal(409, 'Артикул уже связан с товаром или не найден.')
      return { lines: await settle(client, user.id) }
    })
  })

  // Данные площадки и учёта разошлись из-за ручной правки. Что оставить, решает человек.
  type Choice = { marketplace?: unknown; externalId?: unknown; accept?: unknown }
  app.post<{ Body: Choice }>('/api/operations/imports/resolve', { config: { permission: 'operations.edit' } }, async ({ body, user }) =>
    exclusive(db, async client => {
      const { rows: [stored] } = await client.query<Stored>(
        select + " WHERE marketplace = $1 AND external_id = $2 AND status IN ('manual', 'applied', 'kept') FOR UPDATE", [body?.marketplace, body?.externalId])
      if (!stored) throw new Refusal(404, 'Операция не найдена или ещё не учтена.')
      // После исправленной продажи может пройти и возврат, который из-за неё ждал.
      if (body.accept) return { lines: [await apply(client, stored, user.id, true), ...await settle(client, user.id)] }
      await client.query("UPDATE source_operations SET status = 'kept', note = '' WHERE marketplace = $1 AND external_id = $2",
        [stored.marketplace, stored.externalId])
      return { lines: [] }
    }))

  // Возвращает учёт к состоянию до первой загрузки. Нужно только для показа на имитации.
  app.post('/api/operations/imports/reset', { config: { permission: 'operations.delete' } }, async ({ user }) => {
    await exclusive(db, async client => {
      const all = await journal(client)
      const sales = all.sales.filter(line => line.externalId)
      const returns = all.returns.filter(line => line.externalId || sales.some(sale => sale.id === line.saleId))
      await save(client, [...returns, ...sales].map(({ kind, id }): Row => ({ kind, id, after: null })), user.id, 'Сброс загрузки')
      await client.query('DELETE FROM source_events')
      await client.query('DELETE FROM source_operations')
      await client.query('DELETE FROM listings')
      await client.query('DELETE FROM imports')
    })
    return { ok: true }
  })
}
