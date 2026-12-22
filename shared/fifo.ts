import type { Journal, Lot, Sale, Sold } from './contracts'

export class InsufficientStock extends Error {}
export function exact(n: number) {
  if (!Number.isSafeInteger(n)) throw new RangeError('Сумма выходит за пределы точного расчёта')
  return n
}

// A receipt is available before any sale on the same day.
export function order(a: Move, b: Move) {
  return a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.id - b.id
}
type Move = { date: string; kind: string; id: number }

// One queue per product. By default a shortage is an error. With `short` the sale is reported and skipped.
export function fifo(journal: Journal, until?: string, short?: (sale: Sale, available: number) => void) {
  const queues = new Map(journal.products.map(p => [p.id, { lots: [] as Lot[], head: 0, stock: 0 }]))
  const moves = [...journal.receipts, ...journal.sales].sort(order)
  const sales: Sold[] = []
  // Bound both sides separately so any subset of the journal fits in integer kopecks.
  let totalIn = 0, totalOut = 0
  for (const move of moves) {
    if (until && move.date > until) break
    const queue = queues.get(move.productId)
    if (!queue) throw new Error('Неизвестный товар')
    const { lots } = queue
    if (move.kind === 'receipt') {
      totalOut = exact(totalOut + exact(move.quantity * move.price))
      lots.push({ ...move, left: move.quantity })
      queue.stock = exact(queue.stock + move.quantity)
      continue
    }
    if (queue.stock < move.quantity) {
      if (short) {
        short(move, queue.stock)
        continue
      }
      const date = move.date.split('-').reverse().join('.')
      throw new InsufficientStock('На ' + date + ' для продажи «' + journal.products.find(p => p.id === move.productId)!.name + '» не хватает ' + (move.quantity - queue.stock) + ' шт. Проверьте дату и поступления.')
    }
    queue.stock -= move.quantity
    let need = move.quantity
    let cost = 0
    const allocations: Sold['allocations'] = []
    while (need > 0) {
      const lot = lots[queue.head]
      const quantity = Math.min(lot.left, need)
      cost = exact(cost + exact(quantity * lot.price))
      allocations.push({ receiptId: lot.id, date: lot.date, price: lot.price, quantity })
      lot.left -= quantity
      need -= quantity
      if (!lot.left) queue.head++
    }
    totalIn = exact(totalIn + exact(move.revenue))
    totalOut = exact(totalOut + exact(move.expenses))
    const profit = exact(move.revenue - cost - move.expenses)
    sales.push({ ...move, allocations, cost, profit })
  }
  return { sales, queues }
}
