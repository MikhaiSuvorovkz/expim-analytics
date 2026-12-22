import type { ReactNode } from 'react'
import { Pencil, Trash2, Undo2 } from 'lucide-react'
import type { Catalog, ExpenseType, Lot, Metrics, Operation, Receipt, Returned, Sold } from '../../shared/contracts'
import { History } from './History'
import { order } from '../../shared/fifo'
import { Arrow, Brand, Empty, date, margin, money, names, percent,
  productOf, type Metric, type Panel, type View } from './common'

function Row({ label, children, total = false }: { label: ReactNode; children: ReactNode; total?: boolean }) {
  return <div className={total ? 'line sum' : 'line'}><span>{label}</span><b>{children}</b></div>
}

function Result({ metrics: m }: { metrics: Metrics }) {
  return <div className="calc">
    <Row label="Выручка">{money(m.revenue)}</Row>
    <Row label="− Себестоимость FIFO">{money(m.cost)}</Row>
    <Row label="− Расходы">{money(m.expenses)}</Row>
    <Row label="Прибыль" total>{money(m.profit)}</Row>
    <Row label="Маржинальность">{margin(m)}</Row>
  </div>
}

function Lots({ lots, open }: { lots: Lot[]; open: View['open'] }) {
  return <>{!lots.length && <Empty text="Поступлений пока нет"/>}
    {lots.map(lot => <button className="entry" key={lot.id} onClick={() => open(lot)}>
      <span>Партия от {date(lot.date)}<small>Осталось {lot.left} из {lot.quantity} шт. × {money(lot.price)}</small></span>
      <b>{money(lot.price * lot.left)}</b><Arrow/>
    </button>)}</>
}

function Sales({ sales, returns, field, data, open }: View & { sales: Sold[]; returns: Returned[]; field: Exclude<Metric,'value'> | ExpenseType }) {
  const lines = [...sales, ...returns].sort(order)
  const label = typeof field === 'string' ? names[field] : field.name
  const amount = (line: Sold | Returned) => typeof field === 'string' ? line[field]
    : line.items.find(i => i.typeId === field.id)?.amount ?? 0
  return <>
    <h3>Продажи{returns.length > 0 && ' и возвраты'} · {label.toLowerCase()}</h3>
    {!lines.length && <Empty/>}
    {lines.map(line => <button key={line.kind + line.id} className="entry" onClick={() => open(line)}>
      <span>{productOf(data,line.productId).name} <Brand market={line.marketplace}/>
        <small>{line.kind === 'return' && <em>Возврат · </em>}{date(line.date)} · {line.quantity} шт. × {money(line.price)}</small>
      </span><b>{money(amount(line))}</b><Arrow/>
    </button>)}
  </>
}

function Heading({ line, children, can, open }: Pick<View, 'can'|'open'> & { line: Operation; children: ReactNode }) {
  return <div className="operation-heading"><h3>{children}</h3>
    {can('operations.edit') && <button className="control" onClick={() => open({ edit: line })}><Pencil size={15}/>Исправить</button>}
    {can('operations.delete') && <button className="control remove" aria-label="Удалить операцию" title="Удалить операцию"
      onClick={() => open({ remove: line })}><Trash2 size={16}/></button>}
  </div>
}

function SaleDetail({ sale: s, data, open, can }: View & { sale: Sold }) {
  const item = productOf(data,s.productId)
  const returns = data.returns.filter(r => r.saleId === s.id)
  return <>
    <Heading line={s} can={can} open={open}>{item.name} · {date(s.date)} <Brand market={s.marketplace}/></Heading>
    <Row label={s.quantity + ' шт. × ' + money(s.price)} total>{money(s.revenue)}</Row>
    <h3>Списание по FIFO</h3>
    {s.allocations.map(a => <button className="entry" key={a.receiptId}
      onClick={() => open(item.lots.find(lot => lot.id === a.receiptId)!)}>
      <span>Партия от {date(a.date)}<small>{a.quantity} шт. × {money(a.price)}</small></span>
      <b>{money(a.quantity * a.price)}</b><Arrow/></button>)}
    <Row label="Себестоимость" total>{money(s.cost)}</Row>
    <h3>Расходы на продажу</h3>
    {s.items.map(i => <Row label={data.expenseTypes.find(t => t.id === i.typeId)?.name}
      key={i.typeId}>{money(i.amount)}</Row>)}
    <Row label="Всего расходов" total>{money(s.expenses)}</Row>
    <h3>Прибыль</h3>
    <Row label={money(s.revenue) + ' − ' + money(s.cost) + ' − ' + money(s.expenses)} total>{money(s.profit)}</Row>
    <Row label="Маржинальность">{percent(s.profit,s.revenue)}</Row>
    {s.externalId && <Row label={'Номер на ' + s.marketplace}>{s.externalId}</Row>}
    {returns.length > 0 && <>
      <h3>Возвраты</h3>
      {returns.map(r => <button className="entry" key={r.id} onClick={() => open(r)}>
        <span>{r.good ? 'Годный товар' : 'Брак'} · {r.quantity} шт.<small>{date(r.date)}</small></span><b>{money(r.profit)}</b><Arrow/></button>)}
      <Row label="Прибыль с учётом возвратов" total>{money(returns.reduce((sum, r) => sum + r.profit, s.profit))}</Row>
    </>}
    {can('operations.create') && s.returned < s.quantity && <button className="control wide" onClick={() => open({ returnFor: s })}>
      <Undo2 size={17}/>Оформить возврат</button>}
    <History kind={s.kind} id={s.id} data={data}/>
  </>
}

function ReceiptDetail({ line, data, open, can }: View & { line: Receipt }) {
  const item = productOf(data,line.productId)
  const lot = item.lots.find(l => l.id === line.id)!
  return <>
    <Heading line={line} can={can} open={open}>{item.name} · {date(line.date)}</Heading>
    <Row label="Поступило">{line.quantity} шт.</Row>
    <Row label="Закупочная цена">{money(line.price)}</Row>
    <Row total label="Сумма поступления">{money(line.quantity * line.price)}</Row>
    <h3>На конец периода · все площадки</h3>
    <Row label="Списано">{lot.quantity - lot.left} шт.</Row>
    <Row label="Осталось">{lot.left} шт.</Row>
    <Row total label="Стоимость остатка">{money(lot.left * lot.price)}</Row>
    <History kind={line.kind} id={line.id} data={data}/>
  </>
}

function ReturnDetail({ line: r, data, open, can }: View & { line: Returned }) {
  const item = productOf(data, r.productId)
  const sale = data.sales.find(s => s.id === r.saleId)
  return <>
    <Heading line={r} can={can} open={open}>{item.name} · {date(r.date)} <Brand market={r.marketplace}/></Heading>
    <Row label={'Вернули покупателю · ' + r.quantity + ' шт. × ' + money(r.price)} total>{money(r.revenue)}</Row>
    {sale && <button className="entry" onClick={() => open(sale)}><span>Продажа №{sale.id}<small>{date(sale.date)} · {sale.quantity} шт.</small></span>
      <b>{money(sale.revenue)}</b><Arrow/></button>}
    <h3>{r.good ? 'Вернулось на склад' : 'Брак, на склад не вернулся'}</h3>
    {r.allocations.map(a => <button className="entry" key={a.receiptId} onClick={() => open(item.lots.find(lot => lot.id === a.receiptId)!)}>
      <span>Партия от {date(a.date)}<small>{a.quantity} шт. × {money(a.price)}</small></span><b>{money(a.quantity * a.price)}</b><Arrow/></button>)}
    <Row label={r.good ? 'Себестоимость уменьшилась' : 'Себестоимость осталась в убытке'} total>
      {money(r.good ? r.cost : r.allocations.reduce((sum, a) => sum + a.quantity * a.price, 0))}</Row>
    <h3>Удержания площадки</h3>
    {!r.items.length && <p>Не указаны</p>}
    {r.items.map(i => <Row key={i.typeId} label={data.expenseTypes.find(t => t.id === i.typeId)?.name + (i.amount < 0 ? ' · вернули' : '')}>{money(i.amount)}</Row>)}
    <h3>Влияние на прибыль</h3>
    <Row label={money(r.revenue) + (r.cost ? ' + ' + money(-r.cost) : '') + (r.expenses ? (r.expenses < 0 ? ' + ' : ' − ') + money(Math.abs(r.expenses)) : '')} total>{money(r.profit)}</Row>
    {r.externalId && <Row label={'Номер на ' + r.marketplace}>{r.externalId.split(':')[0]}</Row>}
    <History kind={r.kind} id={r.id} data={data}/>
  </>
}

// Окна, которые только показывают данные. Формы и журнал выбирает Drawer.
export type DetailPanel = Exclude<Panel, Catalog | 'help' | 'dates' | 'markets' | 'new' | 'changes'
  | { edit: unknown } | { remove: unknown } | { returnFor: unknown } | { add: unknown } | { compare: unknown } | { order: unknown }>
export function Details({ panel, ...view }: View & { panel: DetailPanel }) {
  const { data, open } = view
  if (typeof panel === 'string') {
    if (panel === 'value') return <>
      <Row label={'Общий склад · ' + data.totals.stock + ' шт.'} total>{money(data.totals.value)}</Row>
      <p>На конец периода по всем площадкам. Остаток каждой партии умножаем на цену закупки.</p>
      {data.products.map(item => <div key={item.id}><h3>{item.name} · {money(item.value)}</h3>
        <Lots lots={item.lots} open={open}/></div>)}
    </>
    return <>
      {panel === 'profit' ? <Result metrics={data.totals}/> :
        <Row label={names[panel]} total>{money(data.totals[panel])}</Row>}
      {panel === 'expenses' && data.expenseTypes.filter(t => data.totals.byType[t.id]).map(t =>
        <button key={t.id} className="entry" onClick={() => open({ expenseType: t })}>
          <span>{t.name}</span><b>{money(data.totals.byType[t.id])}</b><Arrow/></button>)}
      <Sales {...view} sales={data.sales} returns={data.returns} field={panel}/>
    </>
  }
  if ('expenseType' in panel) {
    const { expenseType } = panel
    const has = (line: Sold | Returned) => line.items.some(i => i.typeId === expenseType.id)
    return <>
      <Row label={expenseType.name} total>{money(data.totals.byType[expenseType.id])}</Row>
      <Sales {...view} sales={data.sales.filter(has)} returns={data.returns.filter(has)} field={expenseType}/>
    </>
  }
  if ('kind' in panel) return panel.kind === 'sale' ? <SaleDetail {...view} sale={panel}/> :
    panel.kind === 'return' ? <ReturnDetail {...view} line={panel}/> :
    <ReceiptDetail {...view} line={panel}/>
  const own = (line: Sold | Returned) => 'id' in panel ? line.productId === panel.id : line.marketplace === panel.marketplace
  return <>
    <Row label="Продано">{panel.units} шт.</Row>
    {panel.returned > 0 && <Row label="Возвращено">{panel.returned} шт.</Row>}
    <Result metrics={panel}/>
    {Object.values(panel.byType).some(Boolean) && <details>
      <summary>Расходы по статьям</summary>
      {data.expenseTypes.filter(t => panel.byType[t.id]).map(t =>
        <Row label={t.name} key={t.id}>{money(panel.byType[t.id])}</Row>)}
    </details>}
    {'id' in panel && <>
      <h3>Закупочные партии · общий склад</h3>
      <Lots lots={panel.lots} open={open}/>
      <Row total label={'Остаток · ' + panel.stock + ' шт.'}>{money(panel.value)}</Row>
    </>}
    <Sales {...view} sales={data.sales.filter(own)} returns={data.returns.filter(own)} field="profit"/>
  </>
}
