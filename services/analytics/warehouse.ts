import type { Journal, StockDay, StockItem, Warehouse } from '../../shared/contracts'
import { exact, fifo, order } from '../../shared/fifo'

const window = 30
function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000)
}

// Состояние склада на конец дня `on` и движения с `from` по `on`.
export function warehouse(journal: Journal, on: string, from = ''): Warehouse {
  // Поздние операции не меняют себестоимость ранних, поэтому история графика и срез согласованы.
  // Брак на склад не возвращается, поэтому среди движений его нет.
  const { sales, returns } = fifo(journal)
  const history = [...journal.receipts, ...sales, ...returns.filter(r => r.good)].sort(order)
  const { queues } = fifo(journal, on)
  const totals = {
    stock: 0, value: 0, opening: 0, received: 0, receivedValue: 0, receipts: 0, shipped: 0, shippedCost: 0, sales: 0,
    returned: 0, returnedCost: 0, returns: 0,
  }
  const items = new Map(journal.products.map(({ id, name }) => [id, {
    id, name, stock: 0, value: 0, opening: 0, received: 0, shipped: 0, returned: 0,
    totalIn: 0, totalOut: 0, recent: 0, first: '', since: '', lastSale: '', lastPrice: null as number | null,
  }]))
  const running = new Map(journal.products.map(({ id }) => [id, { stock: 0, value: 0 }]))
  const days: StockDay[] = []
  const moves: Warehouse['moves'] = []
  let stock = 0, value = 0

  for (const move of history) {
    const receipt = move.kind === 'receipt'
    const field = receipt ? 'received' : move.kind === 'sale' ? 'shipped' : 'returned'
    const sign = field === 'shipped' ? -1 : 1
    const amount = receipt ? exact(move.quantity * move.price) : Math.abs(move.cost)
    const balance = running.get(move.productId)!
    const appeared = balance.stock === 0
    balance.stock = exact(balance.stock + sign * move.quantity)
    balance.value = exact(balance.value + sign * amount)
    stock = exact(stock + sign * move.quantity)
    value = exact(value + sign * amount)

    if (days.at(-1)?.date !== move.date) days.push({ date: move.date, received: 0, shipped: 0, returned: 0, stock, value })
    const day = days.at(-1)!
    day[field] += move.quantity
    Object.assign(day, { stock, value })
    if (move.date > on) continue

    const item = items.get(move.productId)!
    Object.assign(item, balance)
    if (receipt) {
      item.totalIn += move.quantity
      item.first ||= move.date
      item.lastPrice = move.price
    } else {
      item.totalOut -= sign * move.quantity
      if (daysBetween(move.date, on) < window) item.recent -= sign * move.quantity
    }
    if (move.kind === 'sale') item.lastSale = move.date
    else if (appeared) item.since = move.date
    if (move.date < from) {
      item.opening = balance.stock
      continue
    }
    moves.push({ ...move, balance: balance.stock, balanceValue: balance.value })
    item[field] += move.quantity
    totals[receipt ? 'receipts' : field === 'shipped' ? 'sales' : 'returns']++
    totals[receipt ? 'receivedValue' : field === 'shipped' ? 'shippedCost' : 'returnedCost'] += amount
  }

  const rows = [...items.values()].map((item): StockItem => {
    for (const key of ['stock', 'value', 'opening', 'received', 'shipped', 'returned'] as const) totals[key] += item[key]
    const oldest = queues.get(item.id)!.lots.find(lot => lot.left > 0)?.date ?? null
    // Простой считаем с последней продажи либо с момента, когда товар снова появился.
    const active = item.lastSale > item.since ? item.lastSale : item.since
    const recent = { units: Math.max(0, item.recent), days: item.first ? Math.min(window, daysBetween(item.first, on) + 1) : 0 }
    const perDay = recent.days ? recent.units / recent.days : 0
    return {
      id: item.id, name: item.name, stock: item.stock, value: item.value,
      opening: item.opening, received: item.received, shipped: item.shipped, returned: item.returned,
      lastSale: item.lastSale || null, oldest,
      age: oldest ? daysBetween(oldest, on) : null,
      idle: item.stock ? daysBetween(active, on) : null,
      sold: item.totalIn ? item.totalOut / item.totalIn : null,
      recent, perDay, cover: recent.units ? item.stock * recent.days / recent.units : null, lastPrice: item.lastPrice,
    }
  })
  return { on, totals, days, moves, items: rows }
}
