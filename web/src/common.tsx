import { ChevronRight, Package } from 'lucide-react'
import type { Catalog, Channel, ExpenseType, Market, Metrics, Overview, Product, Receipt, Sold } from '../../shared/contracts'

export const pages = ['Дашборд', 'Товары', 'Площадки', 'Операции'] as const
export type Page = typeof pages[number]
export const names = {
  profit: 'Прибыль', revenue: 'Выручка', expenses: 'Расходы', value: 'Стоимость остатков',
  cost: 'Себестоимость',
}
export type Metric = keyof typeof names
export type Panel = 'new' | 'help' | 'dates' | 'markets' | { expenseType: ExpenseType } | Catalog | Metric | Product | Channel | Sold | Receipt
export type View = { data: Overview; open: (panel: Panel) => void }
export function Logo() {
  return <div className="logo"><img alt="EXPIM" src="/expim.png"/></div>
}
const currency = new Intl.NumberFormat('ru-RU')
export function money(n: number) {
  const whole = Math.trunc(Math.abs(n) / 100)
  const cents = Math.abs(n) % 100
  return (n < 0 ? '−' : '') + currency.format(whole) + (cents ? ',' + String(cents).padStart(2, '0') : '') + ' ₽'
}
export const percent = (n: number, base: number) => base
  ? (n / base * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%' : '—'
export const margin = (m: Metrics) => percent(m.profit, m.revenue)
export const date = (d: string) => d.split('-').reverse().join('.')
const month = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
export const short = (d: string) => Number(d.slice(8)) + ' ' + month[Number(d.slice(5,7)) - 1]
export function range(a: string, b: string) {
  if (!a || !b) return 'Весь период'
  if (a === b) return short(a) + ' ' + a.slice(0,4)
  if (a.slice(0,4) !== b.slice(0,4)) return date(a) + ' – ' + date(b)
  const first = a.slice(0,7) === b.slice(0,7) ? Number(a.slice(8)) : short(a)
  return first + ' – ' + short(b) + ' ' + b.slice(0,4)
}
export const productOf = (data: Overview, id: number) => data.products.find(p => p.id === id)!
export function Brand({ market }: { market: Market }) {
  const style = market === 'Ozon' || market === 'WB' ? market : 'other-market'
  return <span className={'brand ' + style} title={market}>{market}</span>
}
export function ProductName({ item }: { item: Product }) {
  return <span className="product-name"><span className={'product-icon p' + item.id}><Package size={17}/></span><span title={item.name}>{item.name}</span></span>
}
export function Arrow() {
  return <ChevronRight className="arrow" size={16}/>
}
export function Empty({ text = 'За этот период нет продаж' }: { text?: string }) {
  return <div className="empty">{text}</div>
}
