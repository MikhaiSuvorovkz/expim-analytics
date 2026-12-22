import { useState, type ReactNode } from 'react'
import { ChevronRight, Package } from 'lucide-react'
import type { Catalog, Channel, ExpenseType, Input, Market, Metrics, Operation, Overview, Permission, Product, Sold, StockItem } from '../../shared/contracts'
import type { Order } from '../../shared/plan'

export const pages = ['Дашборд', 'Товары', 'Склад', 'Площадки', 'Операции', 'Загрузка', 'Пользователи'] as const
export type Page = typeof pages[number]
export const names = {
  profit: 'Прибыль', revenue: 'Выручка', expenses: 'Расходы', value: 'Стоимость остатков',
  cost: 'Себестоимость',
}
export type Metric = keyof typeof names
export const kinds: Record<Input['kind'], string> = { receipt: 'Поступление', sale: 'Продажа', return: 'Возврат' }
export type Panel = 'new' | { add: { productId?: number; date: string } } | { compare: Market } | { order: Order } | 'changes' | 'help' | 'dates' | 'markets' | { expenseType: ExpenseType } | Catalog | Metric | Product | Channel | Operation | { edit: Operation } | { remove: Operation } | { returnFor: Sold }
export type View = {
  data: Overview
  open: (panel: Panel) => void
  can: (permission: Permission) => boolean
  revision: number // растёт после каждого изменения данных
  added: (catalog: Catalog, record: { id?: number; name: string }) => void // запись справочника создана из списка
  changed: (message: string) => void
}
export function Logo() {
  return <div className="logo"><img alt="EXPIM" src="/expim.png"/></div>
}
const currency = new Intl.NumberFormat('ru-RU')
export function money(n: number) {
  const whole = Math.trunc(Math.abs(n) / 100)
  const cents = Math.abs(n) % 100
  return (n < 0 ? '−' : '') + currency.format(whole) + (cents ? ',' + String(cents).padStart(2, '0') : '') + '\u00a0₽'
}
// Если возвратов за период больше, чем продаж, доля не имеет смысла.
export const percent = (n: number, base: number) => base > 0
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
export function plural(n: number, one: string, few: string, many: string) {
  const form = new Intl.PluralRules('ru').select(n)
  return form === 'one' ? one : form === 'few' ? few : many
}
export function Segments({ labels, value, change }: { labels: ReactNode[]; value: number; change: (n: number) => void }) {
  return <div className="segments">{labels.map((label, i) =>
    <button key={i} type="button" aria-pressed={value === i} onClick={() => change(i)}>{label}</button>)}</div>
}
// Число дней: любое вручную или одно из частых одним нажатием.
const most = 365
export function Days({ label, presets, value, change }: { label: string; presets: number[]; value: number; change: (n: number) => void }) {
  const [draft, setDraft] = useState<string>() // пока поле заполняют, оно может быть пустым
  function type(text: string) {
    const n = Math.min(most, Number(text.replace(/\D/g, '')))
    if (n) change(n)
    setDraft(n ? String(n) : '')
  }
  return <div className="limit"><label className="days">{label}
    <input inputMode="numeric" autoComplete="off" value={draft ?? value} onFocus={e => e.target.select()}
      onChange={e => type(e.target.value)} onBlur={() => setDraft(undefined)}/> дн.</label>
    <Segments labels={presets} value={presets.indexOf(value)} change={i => change(presets[i])}/></div>
}
// Выбор остаётся в браузере, чтобы свой срок не вводить каждый раз.
export function useDays(name: string, initial: number) {
  const [value, set] = useState(() => Number(localStorage.getItem(name)) || initial)
  return [value, (n: number) => { localStorage.setItem(name, String(n)); set(n) }] as const
}
export const days = (n: number) => n + ' ' + plural(n, 'день', 'дня', 'дней')
export const rate = (item: StockItem) => item.perDay.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' шт. в день'
export const productOf = (data: Overview, id: number) => data.products.find(p => p.id === id)!
export function Brand({ market }: { market: Market }) {
  const style = market === 'Ozon' || market === 'WB' ? market : 'other-market'
  return <span className={'brand ' + style} title={market}>{market}</span>
}
export function ProductName({ item }: { item: Pick<Product, 'id' | 'name'> }) {
  return <span className="product-name"><span className={'product-icon p' + item.id}><Package size={17}/></span><span title={item.name}>{item.name}</span></span>
}
export function Arrow() {
  return <ChevronRight className="arrow" size={16}/>
}
export function Empty({ text = 'За этот период нет продаж' }: { text?: string }) {
  return <div className="empty">{text}</div>
}
