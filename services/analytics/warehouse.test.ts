import { expect, it } from 'vitest'
import { warehouse } from './warehouse'
import { overview } from './overview'
import { plan } from '../../shared/plan'
import type { Journal } from '../../shared/contracts'

const receipt = (id: number, productId: number, date: string, quantity: number, price: number) =>
  ({ id, kind: 'receipt' as const, productId, date, quantity, price })
const sale = (id: number, productId: number, date: string, quantity: number, marketplace = 'Ozon') =>
  ({ id, kind: 'sale' as const, productId, date, quantity, price: 150000, marketplace,
    revenue: quantity * 150000, expenses: 0, items: [] })
const journal: Journal = {
  expenseTypes: [], markets: ['Ozon', 'WB'],
  products: [{ id: 1, name: 'Товар А' }, { id: 2, name: 'Товар Б' }, { id: 3, name: 'Товар В' }],
  receipts: [receipt(1, 1, '2026-12-01', 1, 80000), receipt(2, 1, '2026-12-03', 3, 100000), receipt(3, 2, '2026-12-04', 5, 60000)],
  sales: [sale(1, 1, '2026-12-05', 2), sale(2, 1, '2026-12-06', 1, 'WB'), sale(3, 2, '2026-12-07', 2)],
  returns: [], pending: 0,
}
const back = (id: number, date: string, good: boolean) => ({ id, kind: 'return' as const, saleId: 3, productId: 2, date, good,
  quantity: 1, price: 150000, marketplace: 'Ozon', revenue: -150000, expenses: 0, items: [] })

it('shows the stock on a past date and the balance after every movement', () => {
  const day = warehouse(journal, '2026-12-05')
  expect(day.totals).toMatchObject({ stock: 7, value: 500000, received: 9, receipts: 3, shipped: 2, sales: 1, shippedCost: 180000 })
  expect(day.moves.filter(m => m.productId === 1).map(m => [m.balance, m.balanceValue]))
    .toEqual([[1, 80000], [4, 380000], [2, 200000]])
  // График хранит всю историю, чтобы с него можно было перейти на любую дату.
  expect(day.days.map(d => d.stock)).toEqual([1, 4, 9, 7, 6, 4])
})

it('balances opening stock, receipts and shipments with the financial report', () => {
  const report = warehouse(journal, '2026-12-07', '2026-12-05')
  const { opening, received, shipped, stock, value } = report.totals
  expect([opening, received, shipped, stock]).toEqual([9, 0, 5, 4])
  expect(opening + received - shipped).toBe(stock)
  expect({ stock, value }).toEqual({ stock: overview(journal).totals.stock, value: overview(journal).totals.value })
  expect(report.moves).toHaveLength(3)
})

it('measures idle time, sell-through and days of cover', () => {
  const [a, b, c] = warehouse(journal, '2026-12-22').items
  expect(a).toMatchObject({ stock: 1, lastSale: '2026-12-06', idle: 16, oldest: '2026-12-03', age: 19, sold: 0.75 })
  expect(b).toMatchObject({ stock: 3, idle: 15, age: 18, sold: 0.4 })
  expect(b.perDay).toBeCloseTo(2 / 19)
  expect(b.cover).toBeCloseTo(28.5)
  expect(c).toMatchObject({ stock: 0, idle: null, age: null, sold: null, cover: null, lastSale: null })
})

it('counts idle days from the restock when the product was sold out before it', () => {
  const restocked = { ...journal, products: [journal.products[0]],
    receipts: [receipt(1, 1, '2026-10-01', 1, 80000), receipt(2, 1, '2026-12-20', 5, 90000)],
    sales: [sale(1, 1, '2026-10-02', 1)] }
  expect(warehouse(restocked, '2026-12-22').items[0]).toMatchObject({ idle: 2, age: 2, perDay: 0, cover: null })
})

it('restocks a good return and leaves a defective one out of the movements', () => {
  const report = warehouse({ ...journal, returns: [back(1, '2026-12-08', true), back(2, '2026-12-09', false)] }, '2026-12-22', '2026-12-08')
  expect(report.totals).toMatchObject({ opening: 4, received: 0, shipped: 0, returned: 1, returnedCost: 60000, returns: 1, stock: 5, value: 340000 })
  expect(report.moves.map(m => [m.kind, m.balance, m.balanceValue])).toEqual([['return', 4, 240000]])
  expect(report.items[1]).toMatchObject({ sold: 0.2, lastSale: '2026-12-07' })
  expect(report.items[1].perDay).toBeCloseTo(1 / 19)
})

it('plans the next order from the sales pace, delivery time and last purchase price', () => {
  const { items } = warehouse(journal, '2026-12-22')
  // Товар А: 3 продажи за 22 дня, остаток 1 шт. на 7 дней. Товар Б: 2 за 19 дней, 3 шт. на 28 дней.
  const [a, b, ...rest] = plan(items, '2026-12-22', 14, 30)
  expect(a).toMatchObject({ by: '2026-12-22', late: true, quantity: 5, total: 500000 })
  expect(b).toMatchObject({ by: '2027-01-05', late: false, quantity: 4, total: 240000 })
  expect(rest).toEqual([])
  // Срок поставки 7 дней: заказать нужно сегодня, но перерыва в продажах ещё не будет.
  expect(plan(items, '2026-12-22', 7, 30)[0]).toMatchObject({ by: '2026-12-22', late: false })
  // Числа для объяснения. Сроки можно задать любые: 3 продажи за 22 дня, на 21 + 45 дней нужно ровно 9 шт.
  expect(a).toMatchObject({ lasts: 7, wait: 0, need: 6 })
  expect(b).toMatchObject({ lasts: 28, wait: 14, need: 7 })
  expect(plan(items, '2026-12-22', 21, 45)[0]).toMatchObject({ need: 9, quantity: 8 })
  // Даже при самом маленьком запасе план не предлагает заказать ноль.
  expect(plan(items, '2026-12-22', 1, 1).map(o => o.quantity)).toEqual([1, 1])
})
