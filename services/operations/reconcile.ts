import type { Compared, ExpenseKey, Journal, SourceLine, Version } from '../../shared/contracts'

// Удержания площадки. Реклама и свои виды расходов в сумму к выплате не входят, поэтому в сверке их нет.
const withheld: ExpenseKey[] = ['commission', 'logistics', 'return_logistics']
type Facts = Omit<Version, 'payout'>

export function payout(kind: 'sale' | 'return', { quantity, price, items }: Pick<Facts, 'quantity' | 'price' | 'items'>) {
  return (kind === 'sale' ? 1 : -1) * quantity * price - withheld.reduce((sum, key) => sum + (items[key] ?? 0), 0)
}

// Одна и та же операция глазами площадки и учёта.
export function compare(source: SourceLine & { operationId: number | null }, facts: Facts, all: Journal): Compared {
  const { kind, operationId } = source
  const line = operationId === null ? undefined : (kind === 'sale' ? all.sales : all.returns).find(l => l.id === operationId)
  const theirs = { ...facts, payout: payout(kind, facts) }
  if (!line) return { ...source, theirs, ours: null, different: [] }
  const items: Version['items'] = {}
  for (const { typeId, amount } of line.items) {
    const key = all.expenseTypes.find(t => t.id === typeId)?.key
    if (key && withheld.includes(key)) items[key] = amount
  }
  const { productId, date, quantity, price } = line
  const own: Facts = { productId, date, quantity, price, good: line.kind === 'return' ? line.good : true, items }
  const ours = { ...own, payout: payout(kind, own) }
  const different: Compared['different'] = [
    ...(['date', 'productId', 'quantity', 'price', 'good'] as const).filter(key => theirs[key] !== ours[key]),
    ...withheld.filter(key => (theirs.items[key] ?? 0) !== (ours.items[key] ?? 0)),
  ]
  return { ...source, theirs, ours, different }
}
export const matches = ({ ours, different }: Compared) => !!ours && !different.length
