import { useState } from 'react'
import { ArrowUpRight, Boxes, CloudAlert, ChartNoAxesCombined, ReceiptText, Sparkles, Wallet } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Metrics, Returned, Sold } from '../../shared/contracts'
import { Arrow, Empty, date, margin, money, names, percent, plural, short, type View } from './common'
import { Report } from './Tables'

const cards = [
  ['profit', ChartNoAxesCombined], ['revenue', Wallet], ['expenses', ReceiptText], ['value', Boxes],
] as const
const colors = { revenue: '#f45b19', profit: '#008973' }

function Summary({ data: { totals: t }, open }: View) {
  const sub = {
    profit: <>Маржинальность <strong>{margin(t)}</strong></>,
    revenue: <>Продано <b>{t.units} шт.</b>{t.returned > 0 && ', вернули ' + t.returned}</>,
    expenses: <><b>{percent(t.expenses, t.revenue)}</b> от выручки</>,
    value: <><b>{t.stock} шт.</b> на складе</>,
  }
  return <div className="metrics">{cards.map(([key, Icon]) =>
    <button key={key} className={'card metric ' + key} onClick={() => open(key)}>
      <span className="metric-label"><span className="badge-icon"><Icon size={17}/></span>{names[key]}<ArrowUpRight size={17}/></span>
      <strong className={'amount' + (money(t[key]).length > 10 ? ' long' : '')}>{money(t[key])}</strong>
      <span className="caption">{sub[key]}</span>
    </button>)}</div>
}

function byDay(lines: (Sold | Returned)[]) {
  const days = new Map<string, { day: string; revenue: number; profit: number }>()
  for (const line of lines) {
    const point = days.get(line.date) ?? { day: line.date, revenue: 0, profit: 0 }
    point.revenue += line.revenue
    point.profit += line.profit
    days.set(point.day, point)
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

function Trend({ data }: View) {
  const [hidden, hide] = useState<keyof typeof colors>()
  const points = byDay([...data.sales, ...data.returns])
  const series = (Object.keys(colors) as (keyof typeof colors)[])
  return <section className="card graph">
    <div className="section-top"><h2>Динамика продаж</h2>
      <div className="legend">{series.map(key =>
        <button key={key} aria-pressed={hidden !== key} onClick={() => hide(hidden === key ? undefined : key)}>
          <i style={{ background: colors[key] }}/>{names[key]}
        </button>)}</div>
    </div>
    {!points.length ? <Empty/> : <div className="plot">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={points} margin={{ left: 0, right: 24, bottom: 0, top: 12 }}>
          <defs>{series.map(key => <linearGradient key={key} id={key} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={colors[key]} stopOpacity={0.21}/>
            <stop offset="100%" stopColor={colors[key]} stopOpacity={0.015}/>
          </linearGradient>)}</defs>
          <CartesianGrid vertical={false} stroke="#e9e8e5" strokeDasharray="4 4"/>
          <XAxis dataKey="day" tickFormatter={short} tickLine={false} axisLine={false} tickMargin={9}
            tick={{ fontSize: 12, fill: '#777773' }} minTickGap={24}/>
          <YAxis width={64} allowDecimals={false} tickLine={false} axisLine={false} tickMargin={10}
            tick={{ fontSize: 12, fill: '#777773' }}
            tickFormatter={n => Math.abs(n) >= 1000000 ? new Intl.NumberFormat('ru', { notation: 'compact' }).format(n / 100) : money(n)}/>
          <Tooltip cursor={{ stroke: '#aaa8a5', strokeDasharray: '4 4' }}
            labelFormatter={label => date(String(label))} formatter={value => money(Number(value))}
            contentStyle={{ borderRadius: 12, border: '1px solid #ecebe8', boxShadow: '0 6px 22px #261e1712' }}/>
          {series.map(key => <Area key={key} dataKey={key} name={names[key]} type="monotone" hide={hidden === key}
            stroke={colors[key]} strokeWidth={2.75} fill={'url(#' + key + ')'}
            dot={{ r: 4, strokeWidth: 2, fill: colors[key], stroke: '#fff' }}
            activeDot={{ r: 6 }} isAnimationActive={false}/>)}
        </AreaChart>
      </ResponsiveContainer>
    </div>}
    <div className="footnote">Только дни с продажами{data.returns.length > 0 && ' и возвратами'}</div>
  </section>
}

function Expenses({ data: { totals, expenseTypes }, open }: View) {
  const palette = ['#ff601e', '#353536', '#ffb443', '#159983', '#5189c7']
  const types = expenseTypes.filter(t => totals.byType[t.id])
  const color = (id: number) => palette[id - 1] ?? 'hsl(' + (id * 137.5 % 360) + ' 57% 49%)'
  // Если площадка вернула комиссии больше, чем удержала за период, на диаграмме этого вида нет, он есть в списке.
  const drawn = types.filter(t => totals.byType[t.id] > 0)
  const sum = drawn.reduce((n, t) => n + totals.byType[t.id], 0)
  let offset = 0
  const slices = drawn.flatMap(({ id }) => {
    const size = 360 * totals.byType[id] / sum
    const start = offset
    offset += size
    const gap = size === 360 ? 0 : Math.min(size / 4, 2.5)
    return [color(id) + ' ' + start + 'deg ' + (offset - gap) + 'deg', 'white ' + (offset - gap) + 'deg ' + offset + 'deg']
  })
  return <section className="card breakdown">
    <div className="section-top"><h2>Структура расходов</h2>
      <button className="icon-button" aria-label="Расчёт расходов" onClick={() => open('expenses')}><ArrowUpRight size={18}/></button>
    </div>
    <div className="distribution">
      <button className="donut" style={{ background: slices.length ? 'conic-gradient(' + slices.join(',') + ')' : '#eeedea' }}
        onClick={() => open('expenses')}><span>Всего<strong>{money(totals.expenses)}</strong></span></button>
      <div className="slices">
        {!types.length && <span className="muted">Нет расходов за период</span>}
        {types.map(t => <button key={t.id} onClick={() => open({ expenseType: t })}>
          <i style={{ background: color(t.id) }}/><span title={t.name}>{t.name}</span>
          <b>{money(totals.byType[t.id])}</b><small>{percent(totals.byType[t.id], totals.expenses)}</small>
        </button>)}
      </div>
    </div>
  </section>
}

function Insight({ data, open }: View) {
  const rate = (m: Metrics) => m.profit / m.revenue
  const ranked = data.products.filter(p => p.revenue > 0).sort((a,b) => rate(b) - rate(a))
  const best = ranked[0], worst = ranked.at(-1)
  if (!best || !worst) return null
  const lead = best !== worst && rate(best) > rate(worst)
  return <button className="insight" onClick={() => open(best)}>
    <Sparkles size={19}/><span>{lead
      ? <>Маржинальность выше у «{best.name}» — <b>{margin(best)}</b> против {margin(worst)} у «{worst.name}».
        {worst.profit > best.profit && <> При этом «{worst.name}» приносит на <b>{money(worst.profit - best.profit)}</b> больше прибыли.</>}</>
      : <><b>{best.name}</b> · Продано {best.units} шт. Прибыль {money(best.profit)}, маржинальность {margin(best)}.</>}
    </span><Arrow/>
  </button>
}

export function Dashboard({ review, ...view }: View & { review: () => void }) {
  const { pending } = view.data
  return <>
    {pending > 0 && <button className="insight" onClick={review}><CloudAlert size={19}/>
      <span><b>{pending} {plural(pending, 'операция', 'операции', 'операций')} с площадок ещё не {plural(pending, 'учтена', 'учтены', 'учтены')}.</b> Отчёт
        неполный. Посмотрите, что с {plural(pending, 'ней', 'ними', 'ними')} сделать.</span><Arrow/></button>}
    <Summary {...view}/>
    <div className="charts"><Trend {...view}/><Expenses {...view}/></div>
    <Insight {...view}/>
    <Report {...view}/>
  </>
}
