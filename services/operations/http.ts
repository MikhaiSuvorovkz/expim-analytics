import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import type { Affected } from '../../shared/contracts'
import { InsufficientStock, InvalidReturn } from '../../shared/fifo'

export class Refusal extends Error {
  constructor(readonly statusCode: number, message: string) { super(message) }
}
// Вместе с отказом отдаём продажи, которые можно исправить в том же запросе.
export class LinkedSales extends InsufficientStock {
  constructor(message: string, readonly affected: Affected[]) { super(message) }
}
const constraints: Record<string, string> = {
  sales_marketplace_fk: 'Сначала добавьте площадку в разделе «Площадки».',
  sale_expenses_type_id_fkey: 'Проверьте вид расхода.',
  return_expenses_type_id_fkey: 'Проверьте вид расхода.',
  returns_sale_id_fkey: 'По этой продаже есть возврат. Сначала удалите его.',
  users_role_id_fkey: 'Выберите роль.',
}

export function handleErrors(app: FastifyInstance) {
  app.setErrorHandler((err: Error & { statusCode?: number }, _request, reply) => {
    if (err instanceof Refusal) return reply.code(err.statusCode).send({ error: err.message })
    if (err instanceof LinkedSales) return reply.code(409).send({ error: err.message, affected: err.affected })
    if (err instanceof InsufficientStock || err instanceof InvalidReturn) return reply.code(409).send({ error: err.message })
    if (err instanceof RangeError) return reply.code(400).send({ error: err.message })
    const known = err instanceof pg.DatabaseError && err.constraint && constraints[err.constraint]
    if (known) return reply.code(400).send({ error: known })
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'Проверьте запрос' })
    app.log.error(err)
    return reply.code(500).send({ error: 'Сервис операций недоступен' })
  })
}

export async function transaction<T>(db: pg.Pool, work: (client: pg.PoolClient) => Promise<T>) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export function cleanName(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').normalize() : ''
}
export function positive(x: unknown): x is number {
  return Number.isInteger(x) && Number(x) > 0 && Number(x) <= 2147483647
}
