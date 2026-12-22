import type { Channel, Filters, Journal, Metrics, Sold } from '../../shared/contracts'
import { exact, fifo } from '../../shared/fifo'

function empty(): Metrics {
  return { units: 0, cost: 0, profit: 0, expenses: 0, revenue: 0, byType: {} }
}
const fields = ['units', 'cost', 'profit', 'expenses', 'revenue'] as const
function add(metrics: Metrics, sale: Sold) {
  for (const { typeId, amount } of sale.items) {
    metrics.byType[typeId] = exact((metrics.byType[typeId] ?? 0) + amount)
  }
  for (const key of fields) {
    metrics[key] = exact(metrics[key] + (key === 'units' ? sale.quantity : sale[key]))
  }
}

export function overview(journal: Journal, { from, to, markets }: Filters = {}) {
  // Filter sales only after replaying all stock movements, including other channels.
  const result = fifo(journal, to)
  const totals = { ...empty(), stock: 0, value: 0 }
  const products = journal.products.map(product => {
    const lots = result.queues.get(product.id)!.lots
    let stock = 0, value = 0
    for (const lot of lots) {
      stock = exact(stock + lot.left)
      value = exact(value + exact(lot.left * lot.price))
    }
    totals.stock = exact(totals.stock + stock)
    totals.value = exact(totals.value + value)
    return { ...product, ...empty(), lots, stock, value }
  })
  const index = new Map(products.map(p => [p.id, p]))
  const channels = new Map<string, Channel>()
  for (const marketplace of markets ?? journal.markets) {
    channels.set(marketplace, { ...empty(), marketplace })
  }
  const sales = result.sales.filter(s => (!from || s.date >= from) && channels.has(s.marketplace))
  for (const sale of sales) {
    add(channels.get(sale.marketplace)!, sale)
    add(index.get(sale.productId)!, sale)
    add(totals, sale)
  }
  const receipts = journal.receipts.filter(r => (!from || r.date >= from) && (!to || r.date <= to))
  const dates = [...journal.receipts, ...journal.sales].map(line => line.date).sort()
  return {
    totals, products, sales, receipts, markets: journal.markets, expenseTypes: journal.expenseTypes,
    channels: [...channels.values()].sort((a, b) => b.revenue - a.revenue),
    first: dates[0] ?? '', last: dates.at(-1) ?? '',
  }
}
