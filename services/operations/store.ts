import { readFileSync } from 'node:fs'
import type pg from 'pg'
import { validDate, validName, type Affected, type Input, type Journal } from '../../shared/contracts'
import { fifo, InsufficientStock } from '../../shared/fifo'
import { LinkedSales, positive, Refusal } from './http'

export const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const sql = read('./journal.sql')
export async function journal(client: pg.Pool | pg.PoolClient) {
  return (await client.query<Journal>(sql)).rows[0]
}

function amount(x: number) {
  return x === 0 || positive(x)
}
export function valid(x: Input) {
  if (!x || !validDate(x.date) || !positive(x.quantity)) return false
  if (x.kind === 'return') {
    return positive(x.saleId) && typeof x.good === 'boolean' && validItems(x.items, n => positive(Math.abs(n)))
  }
  return positive(x.productId) && amount(x.price) && Number.isSafeInteger(x.price * x.quantity) &&
    (x.kind === 'receipt' || (x.kind === 'sale' && validName(x.marketplace, 'marketplaces') && validItems(x.items, positive)))
}
function validItems(items: unknown, check: (amount: number) => boolean) {
  return Array.isArray(items) && items.every(e => e && positive(e.typeId) && check(e.amount))
    && new Set(items.map(e => e.typeId)).size === items.length
}
// Одинаковая форма для сравнения и журнала исправлений.
export function snapshot(line: Input): Input {
  const { date, quantity } = line
  if (line.kind === 'receipt') {
    return { kind: line.kind, productId: line.productId, date, quantity, price: line.price }
  }
  const items = line.items.map(({ typeId, amount }) => ({ typeId, amount })).sort((a, b) => a.typeId - b.typeId)
  return line.kind === 'return' ? { kind: line.kind, saleId: line.saleId, date, quantity, good: line.good, items }
    : { kind: line.kind, productId: line.productId, date, quantity, price: line.price, marketplace: line.marketplace, items }
}
export const same = (a: Input, b: Input) => JSON.stringify(snapshot(a)) === JSON.stringify(snapshot(b))

export type Row = { kind: Input['kind']; id?: number; after: Input | null }
export const tables = { receipt: 'receipts', sale: 'sales', return: 'returns' } as const
const columns = {
  receipt: ['received_on', 'product_id', 'quantity', 'unit_cost'],
  sale: ['sold_on', 'product_id', 'quantity', 'unit_price', 'marketplace'],
  return: ['returned_on', 'sale_id', 'quantity', 'good'],
}
const costs = { sale: ['sale_expenses', 'sale_id'], return: ['return_expenses', 'return_id'] } as const
function values(x: Input): unknown[] {
  if (x.kind === 'return') return [x.date, x.saleId, x.quantity, x.good]
  return [x.date, x.productId, x.quantity, x.price, ...(x.kind === 'sale' ? [x.marketplace] : [])]
}

async function write(client: pg.PoolClient, { kind, id, after }: Row) {
  if (kind !== 'receipt' && id !== undefined) {
    const [table, key] = costs[kind]
    await client.query('DELETE FROM ' + table + ' WHERE ' + key + ' = $1', [id])
  }
  if (!after) {
    await client.query('DELETE FROM ' + tables[kind] + ' WHERE id = $1', [id])
    return id!
  }
  const fields = columns[kind], params = values(after)
  const saved = await client.query<{ id: number }>(id === undefined
    ? 'INSERT INTO ' + tables[kind] + ' (' + fields.join(', ') + ') VALUES (' + fields.map((_, i) => '$' + (i + 1)).join(', ') + ') RETURNING id'
    : 'UPDATE ' + tables[kind] + ' SET ' + fields.map((name, i) => name + ' = $' + (i + 2)).join(', ') + ' WHERE id = $1 RETURNING id',
  id === undefined ? params : [id, ...params])
  if (after.kind !== 'receipt') {
    const [table, key] = costs[after.kind]
    await client.query(
      'INSERT INTO ' + table + ' (' + key + ', type_id, amount) SELECT $1, * FROM unnest($2::int[], $3::int[])',
      [saved.rows[0].id, after.items.map(e => e.typeId), after.items.map(e => e.amount)])
  }
  return saved.rows[0].id
}

// Порядок блокировок всегда один: возвраты, поступления, продажи, товары.
async function lock(client: pg.PoolClient, rows: Row[]) {
  const products = rows.flatMap(({ after }) => after && after.kind !== 'return' ? [after.productId] : [])
  const linked = rows.flatMap(({ after }) => after?.kind === 'return' ? [after.saleId] : [])
  for (const kind of ['return', 'receipt', 'sale'] as const) {
    const ids = rows.filter(row => row.kind === kind && row.id !== undefined).map(row => row.id!)
    const locked = await client.query<{ id: number; owner: number }>(
      'SELECT id, ' + (kind === 'return' ? 'sale_id' : 'product_id') + ' AS owner FROM ' + tables[kind]
      + ' WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [kind === 'sale' ? [...ids, ...linked] : ids])
    const found = new Set(locked.rows.map(row => row.id))
    if (ids.some(id => !found.has(id))) throw new Refusal(404, 'Операция не найдена. Возможно, её уже удалили.')
    if (kind === 'sale' && linked.some(id => !found.has(id))) throw new Refusal(404, 'Продажа для возврата не найдена.')
    ;(kind === 'return' ? linked : products).push(...locked.rows.map(row => row.owner))
  }
  // Serialize concurrent changes for each affected SKU before reading its history.
  await client.query('SELECT id FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [products])
}

// Весь пакет применяется целиком или не применяется вовсе. Остатки проверяем один раз, по итогу всех правок.
export async function save(client: pg.PoolClient, rows: Row[], userId: number, source: string | null = null) {
  await lock(client, rows)
  const previous = await journal(client)
  const lines = { receipt: previous.receipts, sale: previous.sales, return: previous.returns }
  const written: number[] = []
  // Сначала удаляем возвраты: на них ссылаются продажи из того же пакета.
  const first = (row: Row) => row.kind === 'return' && !row.after ? 0 : 1
  for (const row of [...rows].sort((a, b) => first(a) - first(b))) {
    const { kind, id, after } = row
    if (after && after.kind !== 'return' && !previous.products.some(p => p.id === after.productId)) throw new Refusal(400, 'Товар не найден')
    const old = id === undefined ? undefined : lines[kind].find(line => line.id === id)!
    const index = rows.indexOf(row)
    if (old && after && same(old, after)) {
      written[index] = id!
      continue
    }
    written[index] = await write(client, row)
    await client.query(
      'INSERT INTO operation_changes (kind, operation_id, user_id, source, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
      [kind, written[index], userId, source, old ? snapshot(old) : null, after && snapshot(after)])
  }
  // A backdated or corrected operation must leave enough inventory for every later sale.
  const next = await journal(client)
  checkStock(next, rows)
  checkRefunds(next)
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
// Площадка не может вернуть по продаже больше, чем удержала.
function checkRefunds({ sales, returns }: Journal) {
  const left = new Map<string, number>()
  for (const { id, items } of sales) for (const { typeId, amount } of items) left.set(id + ':' + typeId, amount)
  for (const { saleId, items } of returns) for (const { typeId, amount } of items) {
    if (amount > 0) continue
    const key = saleId + ':' + typeId, rest = (left.get(key) ?? 0) + amount
    if (rest < 0) throw new Refusal(400, 'По продаже №' + saleId + ' нельзя вернуть удержаний больше, чем было.')
    left.set(key, rest)
  }
}
