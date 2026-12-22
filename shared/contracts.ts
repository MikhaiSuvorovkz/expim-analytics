export type Market = string
export type Filters = { from?: string; to?: string; markets?: Market[] }
export type Catalog = 'products' | 'marketplaces' | 'expense-types'
// key есть у видов расходов, с которыми работают возвраты и загрузка с площадок.
export type ExpenseKey = 'commission' | 'logistics' | 'advertising' | 'return_logistics'
export type ExpenseType = { id: number; name: string; key?: ExpenseKey | null }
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
  externalId?: string | null // номер операции на площадке, если она загружена
}
// Товар, цена и площадка возврата берутся из продажи. Отрицательная сумма в items — площадка вернула удержанное.
export type Return = Line & {
  kind: 'return'
  saleId: number
  marketplace: Market
  good: boolean // годный товар возвращается на склад, брак списывается
  items: Expense[]
  externalId?: string | null
}
export type ReturnInput = Pick<Return, 'kind' | 'saleId' | 'date' | 'quantity' | 'good' | 'items'>
export type Input = Omit<Receipt, 'id'> | Omit<Sale, 'id'> | ReturnInput
export type Operation = Receipt | Sold | Returned
export type Journal = {
  expenseTypes: ExpenseType[]
  markets: Market[]
  products: { id: number; name: string }[]
  receipts: Receipt[]
  sales: (Sale & { revenue: number; expenses: number })[]
  returns: (Return & { revenue: number; expenses: number })[]
  pending: number // сколько операций с площадок ещё не учтено
}
export type Lot = Receipt & { left: number }
export type Allocation = { receiptId: number; date: string; quantity: number; price: number }
type Result = { cost: number; profit: number; allocations: Allocation[] }
export type Sold = Journal['sales'][number] & Result & { returned: number } // returned — сколько штук уже вернули
// Выручка и себестоимость возврата отрицательные, поэтому продажи и возвраты просто складываются.
export type Returned = Journal['returns'][number] & Result
export type Metrics = {
  units: number; returned: number; revenue: number; expenses: number; cost: number; profit: number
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
  returns: Returned[]
  receipts: Receipt[]
  first: string
  last: string
  pending: number
}

// Склад общий, поэтому этот отчёт не зависит от выбранных площадок.
export type Movement = Operation & { balance: number; balanceValue: number }
export type StockDay = { date: string; received: number; shipped: number; returned: number; stock: number; value: number }
export type StockItem = {
  id: number; name: string; stock: number; value: number
  opening: number; received: number; shipped: number; returned: number
  lastSale: string | null
  oldest: string | null // дата самой старой партии, которая ещё не распродана
  age: number | null // сколько дней она лежит
  idle: number | null // сколько дней товар в наличии, но не продаётся
  sold: number | null // доля проданного от всего поступившего
  recent: { units: number; days: number } // продано за последние 30 дней или с первого поступления, если оно было позже
  perDay: number // средние продажи в день за эти дни
  cover: number | null // на сколько дней хватит остатка
  lastPrice: number | null // цена последней закупки
}
export type Warehouse = {
  on: string
  items: StockItem[]
  days: StockDay[]
  moves: Movement[]
  totals: {
    stock: number; value: number; opening: number
    received: number; receivedValue: number; receipts: number
    shipped: number; shippedCost: number; sales: number
    returned: number; returnedCost: number; returns: number
  }
}

export const permissions = {
  'operations.create': 'Добавлять операции',
  'operations.edit': 'Исправлять операции',
  'operations.delete': 'Удалять операции',
  'imports.run': 'Загружать операции с площадок',
  'catalog.create': 'Добавлять товары, площадки и виды расходов',
  'users.manage': 'Управлять пользователями и ролями',
} as const
export type Permission = keyof typeof permissions
export type Role = { id: number; name: string; permissions: Permission[] }
export type Account = { id: number; name: string; login: string; roleId: number; active: boolean }
export type User = { id: number; name: string; login: string; role: string; permissions: Permission[] }
// before пуст у новой операции, after — у удалённой.
export type Change = {
  id: number; kind: Input['kind']; operationId: number
  at: string; user: string; source: string | null; before: Input | null; after: Input | null
}
// Одна правка из пакета. after: null удаляет операцию.
export type Correction = { kind: Input['kind']; id: number; after: Input | null }
// Продажа, которой после правки не хватает товара. available — сколько штук ей доступно.
export type Affected = { id: number; sale: Omit<Sale, 'id'>; available: number }

// Состояние операции площадки. Всё, кроме applied и kept, ещё не учтено и ждёт решения.
export type SourceStatus = 'applied' | 'kept' | 'sku' | 'sale' | 'stock' | 'manual' | 'error'
export type SourceLine = {
  marketplace: Market; externalId: string; kind: 'sale' | 'return'
  sku: string; title: string; date: string; quantity: number
  payout: number // к выплате: выручка минус удержания
  productId?: number | null // товар, с которым связан артикул
  status: SourceStatus; note: string
}
export type ImportLine = SourceLine & { operationId: number | null; before: Input | null; after: Input | null }
export type ImportReport = {
  id: number; at: string; user: string
  added: number; changed: number; repeated: number
  profit: { before: number; after: number }
  lines: ImportLine[]
}
type Side = { count: number; payout: number }
export type Version = {
  productId: number | null; date: string; quantity: number; price: number; good: boolean
  items: Partial<Record<ExpenseKey, number>>
  payout: number
}
// Операция по данным площадки и по данным учёта. `ours` пусто, если в учёте её нет.
export type Compared = SourceLine & {
  operationId: number | null
  theirs: Version
  ours: Version | null
  different: (Exclude<keyof Version, 'items' | 'payout'> | ExpenseKey)[]
}
export type Reconciled = { marketplace: Market; theirs: Side; ours: Side; differences: number }
export type Imports = {
  next: string // что пришлёт площадка при следующей загрузке
  waiting: SourceLine[]
  sources: Reconciled[]
  log: ImportReport[]
}
export const minPassword = 8

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
