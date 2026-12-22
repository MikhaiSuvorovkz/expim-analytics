import { expect, it } from 'vitest'
import { overview } from './overview'
import { fifo, InvalidReturn } from '../../shared/fifo'
import type { Journal } from '../../shared/contracts'

function costs(...values: number[]) {
  return values.map((amount, i) => ({ typeId: i + 1, amount }))
}

const journal: Journal = {
  expenseTypes: [{ id: 1, name: 'Комиссия' }, { id: 2, name: 'Логистика' }, { id: 3, name: 'Реклама' }],
  markets: ['Ozon', 'WB'],
  products: [{ id: 1, name: 'Товар А' }, { id: 2, name: 'Товар Б' }],
  receipts: [
    { id: 1, kind: 'receipt', productId: 1, date: '2026-12-01', quantity: 1, price: 80000 },
    { id: 2, kind: 'receipt', productId: 1, date: '2026-12-03', quantity: 3, price: 100000 },
    { id: 3, kind: 'receipt', productId: 2, date: '2026-12-04', quantity: 5, price: 60000 },
  ],
  sales: [
    { id: 1, kind: 'sale', productId: 1, date: '2026-12-05', marketplace: 'Ozon', quantity: 2, price: 150000,
      revenue: 300000, expenses: 55000, items: costs(30000, 10000, 15000) },
    { id: 2, kind: 'sale', productId: 1, date: '2026-12-06', marketplace: 'WB', quantity: 1, price: 150000,
      revenue: 150000, expenses: 30000, items: costs(15000, 5000, 10000) },
    { id: 3, kind: 'sale', productId: 2, date: '2026-12-07', marketplace: 'Ozon', quantity: 2, price: 120000,
      revenue: 240000, expenses: 44000, items: costs(24000, 12000, 8000) },
  ],
  returns: [],
  pending: 0,
}
// Возврат по первой продаже: площадка вернула 150 ₽ комиссии и взяла 80 ₽ за обратную доставку.
function back(fields: Partial<Journal['returns'][number]> = {}): Journal['returns'][number] {
  return { id: 1, kind: 'return', saleId: 1, productId: 1, date: '2026-12-08', marketplace: 'Ozon', quantity: 1, price: 150000,
    good: true, revenue: -150000, expenses: -7000, items: [{ typeId: 1, amount: -15000 }, { typeId: 4, amount: 8000 }], ...fields }
}

it('splits the first sale over two lots and deducts expenses only once', () => {
  const { sales, totals, products } = overview(journal)
  expect(sales[0].allocations.map(a => a.price)).toEqual([80000, 100000])
  expect(sales[0].profit).toBe(65000)
  expect(totals).toMatchObject({ units: 5, revenue: 690000, expenses: 129000, cost: 400000,
    profit: 161000, stock: 4, value: 280000 })
  expect(totals.byType).toEqual({ 1: 69000, 2: 27000, 3: 33000 })
  expect(products.map(p => p.profit)).toEqual([85000, 76000])
})

it('replays prior Ozon sales for WB and excludes future stock movements', () => {
  const day = overview(journal, { from: '2026-12-06', to: '2026-12-06', markets: ['WB'] })
  expect(day.receipts).toHaveLength(0)
  expect(day.totals).toMatchObject({ cost: 100000, profit: 20000, stock: 6, value: 400000 })
  expect(overview(journal, { to: '2026-11-30' }).totals.stock).toBe(0)
})

it('combines selected marketplaces and keeps empty entries without changing shared stock', () => {
  const expanded = {
    ...journal, markets: [...journal.markets, 'Авито', 'Новая'],
    sales: [...journal.sales, { ...journal.sales[1], id: 4, date: '2026-12-08', marketplace: 'Авито' }],
  }
  const all = overview(expanded)
  expect(all.channels.at(-1)).toMatchObject({ marketplace: 'Новая', units: 0, profit: 0 })
  const report = overview(expanded, { markets: ['WB', 'Авито'] })
  expect(report.markets).toEqual(expanded.markets)
  expect(report.channels.map(c => c.marketplace)).toEqual(['WB', 'Авито'])
  expect(report.products.map(p => p.units)).toEqual([2, 0])
  expect(report.totals).toMatchObject({ units: 2, revenue: 300000, cost: 200000, expenses: 60000,
    profit: 40000, stock: all.totals.stock, value: all.totals.value })
})

it('sells a same-day receipt and includes custom expenses exactly once', () => {
  const sale = { ...journal.sales[1], date: '2026-12-01', expenses: 12500,
    items: [{ typeId: 1, amount: 10000 }, { typeId: 4, amount: 2500 }] }
  const result = overview({ ...journal, sales: [sale],
    expenseTypes: [...journal.expenseTypes, { id: 4, name: 'Упаковка' }] })
  expect(result.sales[0]).toMatchObject({ cost: 80000, profit: 57500 })
  for (const row of [result.totals, result.channels[0], result.products[0]]) {
    expect(row.byType).toEqual({ 1: 10000, 4: 2500 })
    expect(row.expenses).toBe(12500)
  }
  expect(result.products[1].byType).toEqual({})
})

it('reprices later sales for a backdated receipt and blocks a future deficit', () => {
  const early = { ...journal.receipts[0], id: 4, date: '2026-11-30', price: 50000 }
  const revised = overview({ ...journal, receipts: [...journal.receipts, early] })
  expect(revised.sales[0].cost).toBe(130000)
  expect(revised.totals.profit).toBe(211000)
  const extra = { ...journal.sales[0], id: 4, date: '2026-12-03' }
  expect(() => overview({ ...journal, sales: [...journal.sales, extra] })).toThrow('06.12.2026')
})

it('reports every sale without stock and lets later smaller sales use what is left', () => {
  const extra = { ...journal.sales[1], id: 4, date: '2026-12-05', quantity: 9 }
  const short: [number, number][] = []
  const { sales } = fifo({ ...journal, sales: [...journal.sales, extra] }, undefined, (sale, left) => short.push([sale.id, left]))
  expect(short).toEqual([[4, 2]])
  expect(sales.map(s => s.id)).toEqual([1, 2, 3])
})

it('returns a good item to its own lot and cancels its revenue and cost', () => {
  const { totals, returns, sales, products } = overview({ ...journal, returns: [back()] })
  // Из партий по 800 и 1 000 ₽ возвращается единица, списанная последней.
  expect(returns[0]).toMatchObject({ cost: -100000, profit: -43000, allocations: [{ receiptId: 2, quantity: 1 }] })
  expect(sales[0].returned).toBe(1)
  expect(totals).toMatchObject({ units: 5, returned: 1, revenue: 540000, cost: 300000, expenses: 122000,
    profit: 118000, stock: 5, value: 380000 })
  expect(totals.byType).toEqual({ 1: 54000, 2: 27000, 3: 33000, 4: 8000 })
  expect(products[0].lots.map(l => l.left)).toEqual([0, 2])
})

it('keeps the cost of a defective item as a loss and does not restock it', () => {
  const { totals, returns } = overview({ ...journal, returns: [back({ good: false })] })
  expect(returns[0]).toMatchObject({ cost: 0, profit: -143000 })
  expect(totals).toMatchObject({ cost: 400000, profit: 18000, stock: 4, value: 280000 })
})

it('reports a return on its own date and marketplace without changing earlier days', () => {
  const data = { ...journal, returns: [back()] }
  expect(overview(data, { to: '2026-12-07' }).totals).toEqual(overview(journal, { to: '2026-12-07' }).totals)
  expect(overview(data, { from: '2026-12-08' }).totals).toMatchObject({ units: 0, returned: 1, revenue: -150000, profit: -43000 })
  expect(overview(data, { from: '2026-12-08', markets: ['WB'] }).totals).toMatchObject({ returned: 0, revenue: 0, stock: 5 })
})

it('sells returned units first and restores different lots in turn', () => {
  const next = { ...journal.sales[0], id: 4, date: '2026-12-10', quantity: 2, revenue: 300000 }
  const { sales, returns } = fifo({ ...journal, sales: [...journal.sales, next],
    returns: [back(), back({ id: 2, date: '2026-12-09' })] })
  expect(returns.map(r => r.cost)).toEqual([-100000, -80000])
  expect(sales.at(-1)!.allocations.map(a => [a.receiptId, a.quantity])).toEqual([[1, 1], [2, 1]])
})

it('rejects a return before its sale or above the sold quantity', () => {
  expect(() => fifo({ ...journal, returns: [back({ date: '2026-12-04' })] })).toThrow(InvalidReturn)
  expect(() => fifo({ ...journal, returns: [back({ quantity: 2 }), back({ id: 2 })] })).toThrow('не больше 2 шт.')
  // В день продажи возврат разрешён.
  expect(fifo({ ...journal, returns: [back({ date: '2026-12-05' })] }).returns).toHaveLength(1)
})
