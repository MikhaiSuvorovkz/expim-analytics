import type { StockItem } from './contracts'

export function shift(day: string, by: number) {
  return new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10)
}

export type Order = {
  item: StockItem
  by: string // последний день, когда ещё можно заказать без перерыва в продажах
  late: boolean // даже срочный заказ приедет после того, как товар закончится
  quantity: number
  total: number // по цене последней закупки
}
// Заказ должен приехать к моменту, когда товар закончится, и дать запас ещё на `reserve` дней продаж.
export function plan(items: StockItem[], on: string, lead: number, reserve: number): Order[] {
  return items.filter(item => item.perDay > 0).map(item => {
    const spare = Math.floor(item.stock / item.perDay) - lead
    const wait = Math.max(0, spare)
    // Небольшая поправка убирает лишнюю штуку из-за двоичной дроби.
    const quantity = Math.max(1, Math.ceil(item.perDay * (wait + lead + reserve) - item.stock - 1e-9))
    return { item, by: shift(on, wait), late: spare < 0, quantity, total: quantity * (item.lastPrice ?? 0) }
  }).sort((a, b) => a.by.localeCompare(b.by) || Number(b.late) - Number(a.late) || b.total - a.total)
}
