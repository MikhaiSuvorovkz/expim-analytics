export type Market = string
export type Filters = { from?: string; to?: string; markets?: Market[] }
export type Catalog = 'products' | 'marketplaces' | 'expense-types'
export type ExpenseType = { id: number; name: string }
export type Expense = { typeId: number; amount: number }
export const nameLimits = { products: 80, marketplaces: 40, 'expense-types': 60 }
export function validName(name: unknown, catalog: Catalog): name is string {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= nameLimits[catalog]
    && !/\p{Cc}/u.test(name)
}

type Line = { id: number; productId: number; date: string; quantity: number; price: number }
export type Receipt = Line & { kind: 'receipt' }
export type Sale = Line & {
  kind: 'sale'
  marketplace: Market
  items: Expense[]
}
export type Input = Omit<Receipt, 'id'> | Omit<Sale, 'id'>
export type Journal = {
  expenseTypes: ExpenseType[]
  markets: Market[]
  products: { id: number; name: string }[]
  receipts: Receipt[]
  sales: (Sale & { revenue: number; expenses: number })[]
}
export type Lot = Receipt & { left: number }
export type Allocation = { receiptId: number; date: string; quantity: number; price: number }
export type Sold = Journal['sales'][number] & { cost: number; profit: number; allocations: Allocation[] }
export type Metrics = {
  units: number; revenue: number; expenses: number; cost: number; profit: number
  byType: Record<number, number>
}
export type Product = Metrics & {
  id: number; name: string; lots: Lot[]; stock: number; value: number
}
export type Channel = Metrics & { marketplace: Market }
export type Overview = {
  expenseTypes: ExpenseType[]
  markets: Market[]
  channels: Channel[]
  products: Product[]
  totals: Metrics & { value: number; stock: number }
  sales: Sold[]
  receipts: Receipt[]
  first: string
  last: string
}

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
