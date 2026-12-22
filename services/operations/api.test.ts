import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Account, Affected, Change, ReturnInput, Role } from '../../shared/contracts'
import { start, type TestApp } from './testing'

describe.skipIf(!process.env.PGHOST)('operations API', () => {
  let test: TestApp
  beforeAll(async () => { test = await start() }, 20000)
  afterAll(() => test?.stop())
  const call: TestApp['call'] = (...args) => test.call(...args)
  const login: TestApp['login'] = (...args) => test.login(...args)
  const correct: TestApp['correct'] = (...args) => test.correct(...args)
  const journal = () => test.journal()

  const sale = { kind: 'sale' as const, date: '2026-12-05', productId: 1, quantity: 1, price: 150000, marketplace: 'Ozon',
    items: [{ typeId: 2, amount: 7000 }, { typeId: 1, amount: 30000 }] }

  it('closes every route without a session and rejects a wrong password', async () => {
    expect((await call(undefined, 'GET', '/api/operations/journal')).status).toBe(401)
    expect((await correct(undefined, { kind: 'sale', id: 1, after: sale })).status).toBe(401)
    expect((await login('admin', 'wrong-password')).status).toBe(401)
    expect((await login('nobody', 'admin-for-tests')).status).toBe(401)
  })

  it('pauses login after ten failures from one address and marks the cookie secure over HTTPS', async () => {
    const attempt = (password: string, ip: string) => test.app.inject({
      method: 'POST', url: '/api/access/login', payload: { login: 'admin', password },
      headers: { 'x-forwarded-for': ip, 'x-forwarded-proto': 'https' },
    })
    const failed = await Promise.all(Array.from({ length: 12 }, () => attempt('wrong-password', '203.0.113.5')))
    expect(failed.map(r => r.statusCode).sort()).toEqual([...Array(10).fill(401), 429, 429])
    expect((await attempt('admin-for-tests', '203.0.113.5')).statusCode).toBe(429)
    // Поддельный адрес перед настоящим не помогает обойти паузу.
    expect((await attempt('admin-for-tests', '198.51.100.1, 203.0.113.5')).statusCode).toBe(429)
    const other = await attempt('admin-for-tests', '203.0.113.6')
    expect(other.statusCode).toBe(200)
    expect(other.headers['set-cookie']).toContain('; Secure')
  })

  it('lets a manager add but not correct, delete or manage access', async () => {
    const receipt = { kind: 'receipt', date: '2026-12-08', productId: 2, quantity: 1, price: 50000 }
    expect((await call('manager', 'POST', '/api/operations', receipt)).status).toBe(201)
    expect((await correct('manager', { kind: 'sale', id: 1, after: sale })).status).toBe(403)
    expect((await correct('manager', { kind: 'sale', id: 1, after: null })).status).toBe(403)
    expect((await call('manager', 'GET', '/api/access/users')).status).toBe(403)
    expect((await journal()).sales[0]).toMatchObject({ quantity: 2, expenses: 55000 })
  })

  it('corrects a sale with its expenses and keeps who changed what', async () => {
    expect((await correct('admin', { kind: 'sale', id: 1, after: sale })).status).toBe(200)
    expect((await journal()).sales[0]).toMatchObject({ quantity: 1, revenue: 150000, expenses: 37000 })
    // Повтор без изменений не засоряет историю.
    await correct('admin', { kind: 'sale', id: 1, after: { ...sale, items: [...sale.items].reverse() } })
    const history = (await call('manager', 'GET', '/api/operations/sale/1/history')).body as Change[]
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ user: 'Администратор', before: { quantity: 2 }, after: { quantity: 1 } })
  })

  // Поступление №2 относится к товару А и закрывает продажу №2 от 6 декабря.
  const receipt = { kind: 'receipt' as const, date: '2026-12-03', productId: 1, quantity: 3, price: 100000 }

  it('rolls back a correction and names the later sales left without stock', async () => {
    const before = await journal()
    expect((await correct('admin', { kind: 'receipt', id: 2, after: { ...receipt, quantity: 0 } })).status).toBe(400)
    for (const after of [{ ...receipt, productId: 2 }, null]) {
      const { status, body } = await correct('admin', { kind: 'receipt', id: 2, after })
      expect(status).toBe(409)
      expect(body.error).toContain('06.12.2026')
      expect((body.affected as Affected[]).map(a => [a.id, a.sale.marketplace, a.available])).toEqual([[2, 'WB', 0]])
    }
    expect(await journal()).toEqual(before)
    expect((await call('admin', 'GET', '/api/operations/receipt/2/history')).body).toEqual([])
  })

  it('moves a receipt and its linked sale to another product in one step', async () => {
    const { items, marketplace, price, date, quantity } = (await journal()).sales.find(s => s.id === 2)!
    const linked = { kind: 'sale' as const, items, marketplace, price, date, quantity, productId: 2 }
    expect((await correct('admin', { kind: 'receipt', id: 2, after: { ...receipt, productId: 2 } },
      { kind: 'sale', id: 2, after: linked })).status).toBe(200)
    const after = await journal()
    expect(after.receipts.find(r => r.id === 2)!.productId).toBe(2)
    expect(after.sales.find(s => s.id === 2)).toMatchObject({ productId: 2, expenses: 30000 })
  })

  it('deletes a sale with its expenses and keeps the snapshot in the log', async () => {
    expect((await correct('admin', { kind: 'sale', id: 2, after: null })).status).toBe(200)
    expect((await journal()).sales.some(s => s.id === 2)).toBe(false)
    expect((await test.db.query('SELECT 1 FROM sale_expenses WHERE sale_id = 2')).rowCount).toBe(0)
    const [last] = (await call('admin', 'GET', '/api/operations/changes')).body as Change[]
    expect(last).toMatchObject({ kind: 'sale', operationId: 2, after: null, before: { quantity: 1, marketplace: 'WB' } })
    expect((await correct('admin', { kind: 'sale', id: 2, after: null })).status).toBe(404)
  })

  it('accepts returns within the sold quantity and keeps the sale while a return exists', async () => {
    const back: ReturnInput = { kind: 'return', saleId: 3, date: '2026-12-09', quantity: 1, good: true,
      items: [{ typeId: 1, amount: -12000 }, { typeId: 2, amount: 8000 }] }
    const add = (fields: Partial<ReturnInput> = {}) => call('manager', 'POST', '/api/operations', { ...back, ...fields })
    for (const [fields, status] of [[{ date: '2026-12-06' }, 409], [{ quantity: 3 }, 409], [{ saleId: 99 }, 404], [{ good: 1 }, 400],
      [{ items: [{ typeId: 1, amount: -24001 }] }, 400], [{ items: [{ typeId: 1, amount: 0 }] }, 400]] as const) {
      expect((await add(fields as Partial<ReturnInput>)).status, JSON.stringify(fields)).toBe(status)
    }
    const { status, body } = await add()
    expect(status).toBe(201)
    // Вторая компенсация вместе с первой превысила бы удержанную комиссию.
    expect((await add({ items: [{ typeId: 1, amount: -12001 }] })).status).toBe(400)
    expect((await journal()).returns).toMatchObject([{ productId: 2, marketplace: 'Ozon', price: 120000, revenue: -120000, expenses: -4000 }])

    expect((await correct('manager', { kind: 'return', id: body.id, after: { ...back, good: false } })).status).toBe(403)
    expect((await correct('admin', { kind: 'return', id: body.id, after: { ...back, good: false } })).status).toBe(200)
    expect((await correct('admin', { kind: 'sale', id: 3, after: null })).body.error).toContain('есть возврат')
    const history = (await call('admin', 'GET', '/api/operations/return/' + body.id + '/history')).body as Change[]
    expect(history.map(h => (h.after as ReturnInput).good)).toEqual([false, true])
    // Продажу и её возврат можно удалить одним пакетом в любом порядке.
    expect((await correct('admin', { kind: 'sale', id: 3, after: null }, { kind: 'return', id: body.id, after: null })).status).toBe(200)
    expect((await journal()).returns).toEqual([])
  })

  it('grants deletion to managers of access once when an older database is upgraded', async () => {
    await test.db.query("UPDATE roles SET permissions = array_remove(permissions, 'operations.delete')")
    await test.db.query('DELETE FROM operation_changes WHERE after IS NULL')
    await test.db.query('ALTER TABLE operation_changes ALTER COLUMN after SET NOT NULL')
    const upgrade = readFileSync(new URL('./access.sql', import.meta.url), 'utf8')
    const allowed = async () => (await test.db.query("SELECT name FROM roles WHERE 'operations.delete' = ANY(permissions)")).rows
    await test.db.query(upgrade)
    expect(await allowed()).toEqual([{ name: 'Администратор' }])
    // Снятая вручную галочка не возвращается при следующем запуске.
    await test.db.query("UPDATE roles SET permissions = array_remove(permissions, 'operations.delete')")
    await test.db.query(upgrade)
    expect(await allowed()).toEqual([])
  })

  it('applies role changes at once and never locks everyone out', async () => {
    const { users, roles } = (await call('admin', 'GET', '/api/access/users')).body as { users: Account[]; roles: Role[] }
    const managerRole = roles.find(r => r.name === 'Менеджер')!
    await call('admin', 'PUT', '/api/access/roles/' + managerRole.id, { permissions: ['operations.edit'] })
    expect((await correct('manager', { kind: 'sale', id: 1, after: { ...sale, price: 160000 } })).status).toBe(200)
    expect((await call('manager', 'POST', '/api/operations', sale)).status).toBe(403)

    const adminRole = roles.find(r => r.name === 'Администратор')!
    expect((await call('admin', 'PUT', '/api/access/roles/' + adminRole.id, { permissions: [] })).status).toBe(409)
    const [admin, manager] = users
    expect((await call('admin', 'PUT', '/api/access/users/' + admin.id, { ...admin, active: false })).status).toBe(409)
    expect((await call('admin', 'PUT', '/api/access/users/' + manager.id, { ...manager, active: false })).status).toBe(200)
    expect((await call('manager', 'GET', '/api/access/me')).status).toBe(401)
    expect((await login('manager', 'manager-for-tests')).status).toBe(401)
  })
})
