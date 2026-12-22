import type { Allocation, Input, Journal, Lot, Returned, Sale, Sold } from './contracts'

export class InsufficientStock extends Error {}
export class InvalidReturn extends Error {}
export function exact(n: number) {
  if (!Number.isSafeInteger(n)) throw new RangeError('Сумма выходит за пределы точного расчёта')
  return n
}

// Внутри дня сначала поступления, затем продажи, затем возвраты.
const rank = { receipt: 0, sale: 1, return: 2 }
export function order(a: Move, b: Move) {
  return a.date.localeCompare(b.date) || rank[a.kind] - rank[b.kind] || a.id - b.id
}
type Move = { date: string; kind: Input['kind']; id: number }

// Возвращаются единицы, списанные последними. Те, что вернули раньше, пропускаем.
function lastUnits(allocations: Allocation[], skip: number, need: number) {
  const parts: Allocation[] = []
  for (const part of [...allocations].reverse()) {
    const passed = Math.min(part.quantity, skip)
    skip -= passed
    const quantity = Math.min(part.quantity - passed, need)
    need -= quantity
    if (quantity) parts.push({ ...part, quantity })
  }
  return parts
}

// One queue per product. By default a shortage is an error. With `short` the sale is reported and skipped.
export function fifo(journal: Journal, until?: string, short?: (sale: Sale, available: number) => void) {
  const queues = new Map(journal.products.map(p => [p.id, { lots: [] as Lot[], head: 0, stock: 0 }]))
  const moves = [...journal.receipts, ...journal.sales, ...journal.returns].sort(order)
  const sales: Sold[] = []
  const returns: Returned[] = []
  const sold = new Map<number, Sold>()
  const skipped = new Set<number>()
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
    if (move.kind === 'return') {
      if (skipped.has(move.saleId)) continue
      const sale = sold.get(move.saleId)
      if (!sale) throw new InvalidReturn('Возврат не может быть раньше продажи №' + move.saleId + '.')
      if (sale.returned + move.quantity > sale.quantity) {
        throw new InvalidReturn('По продаже №' + sale.id + ' можно вернуть не больше ' + sale.quantity + ' шт. с учётом прежних возвратов.')
      }
      const allocations = lastUnits(sale.allocations, sale.returned, move.quantity)
      sale.returned += move.quantity
      let restored = 0
      // Годный товар возвращается в свою партию и по очереди FIFO уйдёт следующим. Брак остаётся в убытке.
      if (move.good) for (const part of allocations) {
        const index = lots.findIndex(lot => lot.id === part.receiptId)
        lots[index].left += part.quantity
        queue.head = Math.min(queue.head, index)
        queue.stock += part.quantity
        restored = exact(restored + exact(part.quantity * part.price))
      }
      const amounts = move.items.reduce((sum, i) => exact(sum + Math.abs(i.amount)), 0)
      totalIn = exact(totalIn + restored + amounts)
      totalOut = exact(totalOut - exact(move.revenue) + amounts)
      const cost = restored ? -restored : 0
      returns.push({ ...move, allocations, cost, profit: exact(move.revenue - cost - move.expenses) })
      continue
    }
    if (queue.stock < move.quantity) {
      if (short) {
        short(move, queue.stock)
        skipped.add(move.id)
        continue
      }
      const date = move.date.split('-').reverse().join('.')
      throw new InsufficientStock('На ' + date + ' для продажи «' + journal.products.find(p => p.id === move.productId)!.name + '» не хватает ' + (move.quantity - queue.stock) + ' шт. Проверьте дату и поступления.')
    }
    queue.stock -= move.quantity
    let need = move.quantity
    let cost = 0
    const allocations: Allocation[] = []
    while (need > 0) {
      const lot = lots[queue.head]
      const quantity = Math.min(lot.left, need)
      if (quantity) {
        cost = exact(cost + exact(quantity * lot.price))
        allocations.push({ receiptId: lot.id, date: lot.date, price: lot.price, quantity })
        lot.left -= quantity
        need -= quantity
      }
      if (!lot.left) queue.head++
    }
    totalIn = exact(totalIn + exact(move.revenue))
    totalOut = exact(totalOut + exact(move.expenses))
    const profit = exact(move.revenue - cost - move.expenses)
    const line = { ...move, allocations, cost, profit, returned: 0 }
    sales.push(line)
    sold.set(line.id, line)
  }
  return { sales, returns, queues }
}
export function profitOf(journal: Journal) {
  const { sales, returns } = fifo(journal)
  return [...sales, ...returns].reduce((sum, line) => exact(sum + line.profit), 0)
}
