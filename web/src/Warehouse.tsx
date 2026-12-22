import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, ArrowDownLeft, Boxes, ChevronLeft, ChevronRight, Hourglass, PackageCheck, TrendingDown } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { validDate, type StockDay, type StockItem, type Warehouse as Stock } from '../../shared/contracts'
import { api, failure } from './api'
import { Arrow, Brand, Empty, ProductName, Segments, date, kinds, money, percent, plural, productOf, short, type View } from './common'
import { icons } from './Tables'

type Props = View & {
  on: string
  from?: string
  current: string // дата, на которую склад показывается без фильтра
  revision: number
  setDay: (day: string) => void
}
const thresholds = [7, 14, 30]
const soon = 7
const color = '#008973'
const days = (n: number) => n + ' ' + plural(n, 'день', 'дня', 'дней')

// Между операциями остаток не меняется. Заполняем пропуски, чтобы навести курсор можно было на любой день.
function calendar(events: StockDay[], until: string) {
  const result: StockDay[] = []
  for (const event of events) {
    while (result.length && shift(result.at(-1)!.date, 1) < event.date) {
      const last = result.at(-1)!
      result.push({ ...last, date: shift(last.date, 1), received: 0, shipped: 0, returned: 0 })
    }
    result.push(event)
  }
  while (result.length && result.at(-1)!.date < until) {
    const last = result.at(-1)!
    result.push({ ...last, date: shift(last.date, 1), received: 0, shipped: 0, returned: 0 })
  }
  return result
}

function DayTip({ active, payload }: { active?: boolean; payload?: readonly { payload: StockDay }[] }) {
  if (!active || !payload?.length) return null
  const day = payload[0].payload
  return <div className="tip"><b>{date(day.date)}</b>
    <span>Остаток <b>{day.stock} шт. · {money(day.value)}</b></span>
    {day.received > 0 && <span>Поступило <b>+{day.received} шт.</b></span>}
    {day.returned > 0 && <span>Вернули <b>+{day.returned} шт.</b></span>}
    {day.shipped > 0 && <span>Отгружено <b>−{day.shipped} шт.</b></span>}
  </div>
}

function History({ stock, on, current, setDay }: Pick<Props, 'on' | 'current' | 'setDay'> & { stock: Stock }) {
  const [unit, setUnit] = useState(0)
  const points = useMemo(() => calendar(stock.days, on > current ? on : current), [stock.days, on, current])
  return <section className="card graph">
    <div className="section-top"><h2>Остаток по дням</h2>
      <Segments labels={['Штуки', 'Рубли']} value={unit} change={setUnit}/></div>
    {!points.length ? <Empty text="Операций пока нет"/> : <div className="plot">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={points} margin={{ left: 0, right: 24, bottom: 0, top: 12 }} style={{ cursor: 'pointer' }}
          onClick={state => { if (typeof state.activeLabel === 'string') setDay(state.activeLabel) }}>
          <CartesianGrid vertical={false} stroke="#e9e8e5" strokeDasharray="4 4"/>
          <XAxis dataKey="date" tickFormatter={short} tickLine={false} axisLine={false} tickMargin={9}
            tick={{ fontSize: 12, fill: '#777773' }} minTickGap={24}/>
          <YAxis width={64} allowDecimals={false} tickLine={false} axisLine={false} tickMargin={10}
            tick={{ fontSize: 12, fill: '#777773' }} tickFormatter={n => unit ? money(n) : String(n)}/>
          <Tooltip content={props => <DayTip active={props.active} payload={props.payload as never}/>}
            cursor={{ stroke: '#aaa8a5', strokeDasharray: '4 4' }}/>
          <ReferenceLine x={on} stroke="#d94705" strokeWidth={1.5}/>
          <Area dataKey={unit ? 'value' : 'stock'} type="stepAfter" stroke={color} strokeWidth={2} fill={color} fillOpacity={0.1}
            dot={false} activeDot={{ r: 5 }} isAnimationActive={false}/>
        </AreaChart>
      </ResponsiveContainer>
    </div>}
    <div className="footnote">Нажмите на день, чтобы увидеть склад на эту дату</div>
  </section>
}

function Attention({ items, pick }: { items: StockItem[]; pick: (id: number) => void }) {
  const held = items.filter(i => i.stock > 0)
  const top = (rank: (i: StockItem) => number) => [...held].sort((a, b) => rank(b) - rank(a) || b.value - a.value)[0]
  const oldest = top(i => i.age ?? 0)
  const slowest = top(i => -(i.sold ?? 0))
  const ending = held.filter(i => i.cover !== null && i.cover <= soon).sort((a, b) => a.cover! - b.cover!)[0]
  const rows = [
    oldest && { Icon: Hourglass, label: 'Дольше всех лежит', item: oldest,
      value: days(oldest.age!), note: 'Партия от ' + date(oldest.oldest!) },
    slowest && { Icon: TrendingDown, label: 'Хуже всего продаётся', item: slowest,
      value: percent(slowest.sold!, 1), note: 'Продано от всего поступившего' },
    ending && { Icon: PackageCheck, label: 'Скоро закончится', item: ending,
      value: ending.cover! < 1 ? 'меньше дня' : '≈ ' + days(Math.round(ending.cover!)), note: 'При темпе ' + rate(ending) },
  ].filter(row => !!row)
  return <section className="card breakdown">
    <div className="section-top"><h2>На что обратить внимание</h2></div>
    {!rows.length && <Empty text="На складе нет товаров"/>}
    <div className="attention">{rows.map(({ Icon, label, item, value, note }) =>
      <button key={label} onClick={() => pick(item.id)}>
        <span className="badge-icon"><Icon size={17}/></span>
        <span><small>{label}</small><b title={item.name}>{item.name}</b><small>{note}</small></span>
        <strong>{value}</strong>
      </button>)}</div>
  </section>
}
const rate = (item: StockItem) => item.perDay.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' шт. в день'

function state(item: StockItem, limit: number): [string, string] {
  if (!item.stock) return ['Нет в наличии', '']
  if (item.idle! >= limit) return ['Залежался', 'red']
  if (item.cover !== null && item.cover <= soon) return ['Заканчивается', 'amber']
  return ['В обороте', 'green']
}

function DayPicker({ on, current, setDay }: Pick<Props, 'on' | 'current' | 'setDay'>) {
  const [draft, setDraft] = useState(on)
  const [shown, setShown] = useState(on)
  if (shown !== on) { setShown(on); setDraft(on) }
  return <div className="day-picker">
    <button className="icon-button" aria-label="Предыдущий день" onClick={() => setDay(shift(on, -1))}><ChevronLeft size={18}/></button>
    <input type="date" aria-label="Склад на дату" value={draft} min="1000-01-01" max="9999-12-31"
      onChange={e => { setDraft(e.target.value); if (validDate(e.target.value)) setDay(e.target.value) }}/>
    <button className="icon-button" aria-label="Следующий день" onClick={() => setDay(shift(on, 1))}><ChevronRight size={18}/></button>
    <button className="link" disabled={on === current} onClick={() => setDay(current)}>Сейчас</button>
  </div>
}

function shift(day: string, by: number) {
  return new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10)
}
export function Warehouse(props: Props) {
  const { data, open, on, from, current, revision, setDay } = props
  const [stock, setStock] = useState<Stock>()
  const [error, setError] = useState('')
  const [limit, setLimit] = useState(1)
  const [type, setType] = useState(0)
  const [productId, setProduct] = useState(0)
  const log = useRef<HTMLElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    const params = new URLSearchParams({ to: on, ...(from && { from }) })
    api<Stock>('/api/analytics/warehouse?' + params, { signal: controller.signal })
      .then(setStock)
      .catch(err => { if (!controller.signal.aborted) setError(failure(err, 'Не удалось загрузить склад')) })
    return () => controller.abort()
  }, [on, from, revision])
  if (error) return <div className="card empty">{error}</div>
  if (!stock) return <div className="empty">Загружаем склад…</div>

  const { totals: t, items } = stock
  const stale = items.filter(i => i.stock > 0 && i.idle! >= thresholds[limit])
  const pick = (id: number) => open(productOf(data, id))
  const show = (next: number) => { setType(next); setProduct(0); log.current?.scrollIntoView({ behavior: 'smooth' }) }
  const moves = stock.moves.filter(m => (!type || m.kind === (['receipt', 'sale', 'return'] as const)[type - 1]) && (!productId || m.productId === productId)).reverse()
  const operations = (n: number) => n + ' ' + plural(n, 'операция', 'операции', 'операций')
  return <>
    <div className="metrics">
      <button className="card metric value" onClick={() => open('value')}>
        <span className="metric-label"><span className="badge-icon"><Boxes size={17}/></span>На складе<ArrowUpRight size={17}/></span>
        <strong className="amount">{money(t.value)}</strong><span className="caption"><b>{t.stock} шт.</b> на {date(stock.on)}</span>
      </button>
      <button className="card metric profit" onClick={() => show(1)}>
        <span className="metric-label"><span className="badge-icon"><ArrowDownLeft size={17}/></span>Поступило</span>
        <strong className="amount">{t.received} шт.</strong><span className="caption"><b>{operations(t.receipts)}</b> на {money(t.receivedValue)}{t.returned > 0 && ', вернули ' + t.returned}</span>
      </button>
      <button className="card metric" onClick={() => show(2)}>
        <span className="metric-label"><span className="badge-icon"><ArrowUpRight size={17}/></span>Отгружено</span>
        <strong className="amount">{t.shipped} шт.</strong><span className="caption"><b>{operations(t.sales)}</b> · себест. {money(t.shippedCost)}</span>
      </button>
      <div className="card metric expenses">
        <span className="metric-label"><span className="badge-icon"><Hourglass size={17}/></span>Залежалось</span>
        <strong className="amount">{money(stale.reduce((sum, i) => sum + i.value, 0))}</strong>
        <span className="caption"><b>{stale.length} {plural(stale.length, 'товар', 'товара', 'товаров')}</b> без продаж от {thresholds[limit]} дней</span>
      </div>
    </div>
    <div className="charts"><History stock={stock} {...{ on, current, setDay }}/><Attention items={items} pick={pick}/></div>
    <section className="card report">
      <div className="section-top"><h2>Склад на дату</h2><DayPicker {...{ on, current, setDay }}/>
        <div className="limit"><span className="muted">Залежался, если нет продаж</span>
          <Segments labels={thresholds.map(n => n + ' дн.')} value={limit} change={setLimit}/></div></div>
      <div className="scroll"><table className="warehouse">
        <thead><tr><th>Товар</th>{from && <th>На начало</th>}<th>Поступило</th><th>Отгружено</th><th>Остаток</th><th>Продано</th>
          <th>Без продаж</th><th>Хватит на</th><th>Состояние</th><th/></tr></thead>
        <tbody>{items.map(item => {
          const [label, tone] = state(item, thresholds[limit])
          return <tr key={item.id} onClick={() => pick(item.id)}>
            <td><button><ProductName item={item}/></button></td>
            {from && <td>{item.opening} шт.</td>}
            <td>{item.received ? '+' + item.received : '0'} шт.{item.returned > 0 && <small>вернули +{item.returned}</small>}</td><td>{item.shipped ? '−' + item.shipped : '0'} шт.</td>
            <td><b>{item.stock} шт.</b><small>{money(item.value)}</small></td>
            <td>{item.sold === null ? '—' : percent(item.sold, 1)}</td>
            <td>{item.idle === null ? '—' : days(item.idle)}{item.stock > 0 && <small>{item.lastSale ? 'продажа ' + short(item.lastSale) : 'продаж не было'}</small>}</td>
            <td title={item.perDay ? rate(item) : undefined}>{item.cover === null || !item.stock ? '—' : item.cover < 1 ? 'меньше дня' : '≈ ' + days(Math.round(item.cover))}</td>
            <td><span className={'pill ' + tone}>{label}</span></td><td><Arrow/></td>
          </tr>
        })}</tbody>
      </table></div>
      <div className="table-note">Склад общий для всех площадок. «Продано» — доля от всего поступившего. «Хватит на» считаем по средним продажам за последние 30 дней.</div>
    </section>
    <section className="card report" ref={log}>
      <div className="section-top"><h2>Движения товара</h2>
        <div className="limit"><Segments labels={['Все', 'Поступления', 'Отгрузки', 'Возвраты']} value={type} change={setType}/>
          <select className="control" value={productId} aria-label="Товар" onChange={e => setProduct(Number(e.target.value))}>
            <option value={0}>Все товары</option>{items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select></div></div>
      <div className="scroll"><table className="moves">
        <thead><tr><th>Движение</th><th>Дата</th><th>Товар</th><th>Площадка</th><th>Количество</th><th>Себестоимость</th><th>Остаток после</th><th/></tr></thead>
        <tbody>{moves.map(move => {
          const sale = move.kind === 'sale'
          const market = move.kind === 'receipt' ? undefined : move.marketplace
          const Icon = icons[move.kind]
          return <tr key={move.kind + move.id} onClick={() => open(move)}>
            <td><button className={'type ' + move.kind}><Icon size={17}/>
              <span>{sale ? 'Отгрузка' : kinds[move.kind]}<small>{date(move.date)}{market && ' · ' + market}</small></span></button></td>
            <td>{date(move.date)}</td><td className="journal-name">{productOf(data, move.productId).name}</td>
            <td>{market ? <Brand market={market}/> : '—'}</td>
            <td className={sale ? '' : 'gain'}>{sale ? '−' : '+'}{move.quantity} шт.</td>
            <td>{money(move.kind === 'receipt' ? move.quantity * move.price : Math.abs(move.cost))}</td>
            <td><b>{move.balance} шт.</b><small>{money(move.balanceValue)}</small></td><td><Arrow/></td>
          </tr>
        })}</tbody>
      </table></div>
      {!moves.length && <Empty text="За этот период движений нет"/>}
      <div className="table-note">Остаток и его стоимость указаны по товару сразу после операции. Возвращённого брака здесь нет: на склад он не попадает.</div>
    </section>
  </>
}
