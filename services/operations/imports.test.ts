import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Change, Compared, ImportReport, Imports, Input } from '../../shared/contracts'
import { fifo, profitOf } from '../../shared/fifo'
import { ozon } from './adapters'
import { addExamples } from './examples'
import { sandbox } from './sandbox'
import { snapshot } from './store'
import { start, type TestApp } from './testing'

it('refuses an incomplete report instead of importing a part of it', async () => {
  const full = sandbox(1)
  const broken = async (method: string, params: Record<string, number>) =>
    params.page > 1 ? { total: 3, accruals: [] } : full(method, params)
  await expect(ozon.load(broken)).rejects.toThrow('не все операции')
  expect(await ozon.load(full)).toHaveLength(3)
})

// Тесты идут по порядку и продолжают одну и ту же историю загрузок.
describe.skipIf(!process.env.PGHOST)('marketplace import', () => {
  let test: TestApp
  beforeAll(async () => { test = await start() }, 20000)
  afterAll(() => test?.stop())
  const url = '/api/operations/imports'
  const load = async () => (await test.call('manager', 'POST', url)).body as ImportReport
  const state = async () => (await test.call('manager', 'GET', url)).body as Imports
  const compared = async (marketplace: string) =>
    (await test.call('manager', 'GET', url + '/lines?marketplace=' + marketplace)).body as Compared[]
  const counts = ({ added, changed, repeated }: ImportReport) => [added, changed, repeated]
  const waiting = async () => (await state()).waiting.map(w => [w.externalId, w.status])
  const saleOf = async (externalId: string) => (await test.journal()).sales.find(s => s.externalId === externalId)!

  it('adds new sales once and holds back an unknown article', async () => {
    expect((await test.call(undefined, 'POST', url)).status).toBe(401)
    const report = await load()
    expect(counts(report)).toEqual([3, 0, 0])
    expect(report.profit).toEqual({ before: 161000, after: 161000 + 42000 + 30000 })
    expect(await waiting()).toEqual([['d42.r2b7e9', 'sku']])
    expect((await test.journal()).pending).toBe(1)
    const wb = await compared('WB')
    expect(wb.map(l => [l.externalId, !!l.ours, l.different])).toEqual([['d41.r8f3c1', true, []], ['d42.r2b7e9', false, []]])
    expect(wb[1].theirs).toMatchObject({ productId: null, price: 125000, payout: 106500 })
    expect((await test.call('manager', 'GET', url + '/lines?marketplace=Avito')).status).toBe(404)
    expect((await test.call(undefined, 'GET', url + '/lines?marketplace=WB')).status).toBe(401)
    expect(await saleOf('d41.r8f3c1')).toMatchObject({ productId: 1, marketplace: 'WB', price: 150000, expenses: 20000 })
  })

  it('links the article to a product and accounts for the waiting sale', async () => {
    const link = { marketplace: 'WB', sku: '218847301', productId: 2 }
    expect((await test.call('manager', 'POST', url + '/listings', link)).status).toBe(200)
    expect((await test.call('manager', 'POST', url + '/listings', link)).status).toBe(409)
    // У товара Б теперь разные артикулы на Ozon и WB, а склад общий.
    expect(await saleOf('d42.r2b7e9')).toMatchObject({ productId: 2, revenue: 125000, expenses: 18500 })
    expect(await waiting()).toEqual([])
    const { sources } = await state()
    expect(sources.map(s => s.ours)).toEqual(sources.map(s => s.theirs))
  })

  it('recalculates a sale changed by the marketplace and skips repeated operations', async () => {
    const report = await load()
    expect(counts(report)).toEqual([2, 1, 2])
    const changed = report.lines.find(l => l.externalId === 'd41.r8f3c1')!
    expect([changed.before, changed.after].map(x => (x as Extract<Input, { kind: 'sale' }>).items[0].amount)).toEqual([15000, 22500])
    const all = await test.journal()
    expect(all.sales.filter(s => s.externalId)).toHaveLength(4)
    expect(all.returns).toMatchObject([{ saleId: (await saleOf('0137-4410-1')).id, good: true, revenue: -120000, expenses: -4000 }])
    expect(report.profit.after - report.profit.before).toBe(-7500 + 42000 + (-120000 + 60000 + 4000))
    // Прежняя версия ответа площадки сохраняется.
    expect((await test.db.query("SELECT version FROM source_events WHERE external_id = 'd41.r8f3c1' ORDER BY version")).rows)
      .toEqual([{ version: 1 }, { version: 2 }])
    const [last] = (await test.call('admin', 'GET', '/api/operations/sale/' + changed.operationId + '/history')).body as Change[]
    expect(last).toMatchObject({ source: 'WB', user: 'Менеджер' })
  })

  it('imports the rest when one sale lacks stock and accounts for it right after a receipt', async () => {
    const report = await load()
    expect(counts(report)).toEqual([2, 0, 5])
    expect((await test.journal()).returns.at(-1)).toMatchObject({ good: false, marketplace: 'WB', revenue: -150000, expenses: -15500 })
    expect(await waiting()).toEqual([['0142-3056-1', 'stock']])
    expect((await state()).sources[0]).toMatchObject({ theirs: { count: 4 }, ours: { count: 3 } })

    await test.call('manager', 'POST', '/api/operations', { kind: 'receipt', date: '2026-12-12', productId: 1, quantity: 5, price: 90000 })
    expect(await waiting()).toEqual([])
    expect(counts(await load())).toEqual([0, 0, 7])
    const before = await test.journal()
    const again = await load()
    expect([counts(again), again.lines, again.profit.after]).toEqual([[0, 0, 7], [], again.profit.before])
    expect(await test.journal()).toEqual(before)
  })

  it('asks before overwriting an operation corrected by hand', async () => {
    const edited = await saleOf('d41.r8f3c1')
    const after = { ...snapshot(edited), price: 140000 } as Input
    await test.correct('admin', { kind: 'sale', id: edited.id, after })
    // Площадка прислала ещё одну версию.
    const stale = () => test.db.query("UPDATE source_operations SET digest = 'old' WHERE external_id = 'd41.r8f3c1'")
    await stale()
    await load()
    expect(await waiting()).toEqual([['d41.r8f3c1', 'manual']])
    expect((await saleOf('d41.r8f3c1')).price).toBe(140000)
    // В сверке видно, чем именно отличаются данные. Возврат берёт цену из продажи, поэтому расходится вместе с ней.
    const apart = (await compared('WB')).filter(l => l.different.length)
    expect(apart.map(l => [l.kind, l.different, l.theirs.price, l.ours!.price])).toEqual([
      ['sale', ['price'], 150000, 140000], ['return', ['price'], 150000, 140000],
    ])
    expect((await state()).sources.map(s => [s.marketplace, s.differences])).toEqual([['Ozon', 0], ['WB', 2]])
    const resolve = (marketplace: string, externalId: string, accept: boolean) =>
      test.call('admin', 'POST', url + '/resolve', { marketplace, externalId, accept })
    const choose = (accept: boolean) => resolve('WB', 'd41.r8f3c1', accept)
    expect((await test.call('manager', 'POST', url + '/resolve', {})).status).toBe(403)
    await choose(false)
    expect([await waiting(), (await saleOf('d41.r8f3c1')).price]).toEqual([[], 140000])
    await stale()
    await load()
    await choose(true)
    expect([await waiting(), (await saleOf('d41.r8f3c1')).price]).toEqual([[], 150000])

    // Удалённую по ошибке операцию можно вернуть прямо из сверки.
    await test.correct('admin', { kind: 'sale', id: (await saleOf('0139-1187-1')).id, after: null })
    const missing = async () => (await compared('Ozon')).filter(l => !l.ours).map(l => l.externalId)
    expect(await missing()).toEqual(['0139-1187-1'])
    await resolve('Ozon', '0139-1187-1', true)
    expect([await missing(), (await state()).sources.map(s => s.differences)]).toEqual([[], [0, 0]])
  })

  it('removes only imported operations on reset', async () => {
    expect((await test.call('manager', 'POST', url + '/reset')).status).toBe(403)
    expect((await test.call('admin', 'POST', url + '/reset')).status).toBe(200)
    const all = await test.journal()
    expect([all.sales.map(s => s.id), all.returns, all.receipts.length, all.pending]).toEqual([[1, 2, 3], [], 4, 0])
    expect([profitOf(all), fifo(all).queues.get(1)!.stock]).toEqual([161000, 6])
    expect(counts(await load())).toEqual([3, 0, 0])
  })

  it('accounts for a sale once when linking and loading run at the same time', async () => {
    const link = () => test.call('manager', 'POST', url + '/listings', { marketplace: 'WB', sku: '218847301', productId: 2 })
    for (let i = 0; i < 6; i++) {
      await test.call('admin', 'POST', url + '/reset')
      await load()
      await Promise.all([link(), load(), link()])
      expect((await test.journal()).sales.filter(s => s.date === '2026-12-09')).toHaveLength(1)
    }
  })
})

describe.skipIf(!process.env.PGHOST)('reconciliation examples', () => {
  let test: TestApp
  beforeAll(async () => { test = await start() }, 20000)
  afterAll(() => test?.stop())
  const url = '/api/operations/imports'
  const load = async () => (await test.call('manager', 'POST', url)).body as ImportReport
  const add = () => addExamples(test.db, 1)

  it('shows every kind of difference and keeps earlier operations intact', async () => {
    await expect(add()).rejects.toThrow('Загрузить')
    await load()
    const before = await test.journal()
    expect(await add()).toBe(23)
    await expect(add()).rejects.toThrow('уже добавлены')

    const { sources } = (await test.call('manager', 'GET', url)).body as Imports
    // У WB ещё одна операция ждёт с первой загрузки: её артикул не связан с товаром.
    expect(sources.map(s => [s.marketplace, s.differences])).toEqual([['Ozon', 8], ['WB', 9]])
    const lines = (await Promise.all(['Ozon', 'WB'].map(m => test.call('manager', 'GET', url + '/lines?marketplace=' + m)))).flatMap(r => r.body as Compared[])
    expect([...new Set(lines.flatMap(l => l.different))].sort()).toEqual(
      ['commission', 'date', 'good', 'logistics', 'price', 'productId', 'quantity', 'return_logistics'])
    expect([...new Set(lines.map(l => l.status))].sort()).toEqual(['applied', 'kept', 'manual', 'sku', 'stock'])
    const early = (await test.journal()).sales.filter(s => s.date < '2026-12-12')
    expect(early).toEqual(before.sales)
  })

  it('continues the import scenario and disappears on reset', async () => {
    const report = await load()
    expect([report.added, report.changed, report.repeated]).toEqual([2, 1, 2])
    await test.call('admin', 'POST', url + '/reset')
    const all = await test.journal()
    expect([profitOf(all), all.sales.length, all.returns.length, all.receipts.length]).toEqual([161000, 3, 0, 5])
  })
})
