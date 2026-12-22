import type { StockItem } from './contracts'

export function shift(day: string, by: number) {
  return new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10)
}

export type Order = {
  item: StockItem
  on: string; lead: number; reserve: number // условия расчёта: день, срок доставки и запас
  lasts: number // на сколько полных дней хватит остатка
  wait: number // сколько дней ещё можно не заказывать
  by: string // последний день, когда ещё можно заказать без перерыва в продажах
  late: boolean // даже срочный заказ приедет после того, как товар закончится
  need: number // сколько продадим до заказа, за время доставки и за дни запаса
  quantity: number
  total: number // по цене последней закупки
}
// Заказ должен приехать к моменту, когда товар закончится, и дать запас ещё на `reserve` дней продаж.
export function plan(items: StockItem[], on: string, lead: number, reserve: number): Order[] {
  return items.filter(item => item.recent.units > 0).map(item => {
    // Делим целые числа в конце, чтобы дробь «продаж в день» не добавила лишнюю штуку.
    const { units, days } = item.recent
    const lasts = Math.floor(item.cover!)
    const wait = Math.max(0, lasts - lead)
    const need = Math.ceil(units * (wait + lead + reserve) / days)
    const quantity = need - item.stock
    return { item, on, lead, reserve, lasts, wait, by: shift(on, wait), late: lasts < lead, need, quantity, total: quantity * (item.lastPrice ?? 0) }
  }).sort((a, b) => a.by.localeCompare(b.by) || Number(b.late) - Number(a.late) || b.total - a.total)
}
