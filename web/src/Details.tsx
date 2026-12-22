import { useEffect, useState, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import type { Catalog, Change, ExpenseType, Input, Lot, Metrics, Operation, Receipt, Sold } from '../../shared/contracts'
import { api } from './api'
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

function Sales({ lines, field, data, open }: View & { lines: Sold[]; field: Exclude<Metric,'value'> | ExpenseType }) {
  const label = typeof field === 'string' ? names[field] : field.name
  const amount = (line: Sold) => typeof field === 'string' ? line[field]
    : line.items.find(i => i.typeId === field.id)?.amount ?? 0
  return <>
    <h3>Продажи · {label.toLowerCase()}</h3>
    {!lines.length && <Empty/>}
    {lines.map(line => <button key={line.id} className="entry" onClick={() => open(line)}>
      <span>{productOf(data,line.productId).name} <Brand market={line.marketplace}/>
        <small>{date(line.date)} · {line.quantity} шт. × {money(line.price)}</small>
      </span><b>{money(amount(line))}</b><Arrow/>
    </button>)}
  </>
}

function changes({ before, after }: Change, data: View['data']) {
  const fields = (line: Input) => new Map<string, string>([
    ['Дата', date(line.date)], ['Товар', productOf(data, line.productId)?.name], ['Количество', line.quantity + ' шт.'],
    [line.kind === 'sale' ? 'Цена продажи' : 'Цена закупки', money(line.price)],
    ...(line.kind === 'sale' ? [['Площадка', line.marketplace] as const,
      ...line.items.map(i => [data.expenseTypes.find(t => t.id === i.typeId)?.name ?? 'Расход', money(i.amount)] as const)] : []),
  ])
  if (!before) return []
  const old = fields(before), next = fields(after)
  return [...new Set([...old.keys(), ...next.keys()])].filter(key => old.get(key) !== next.get(key))
    .map(key => [key, old.get(key) ?? 'не было', next.get(key) ?? 'удалено'])
}
function History({ line, data }: { line: Operation; data: View['data'] }) {
  const [list, setList] = useState<Change[] | null>()
  useEffect(() => {
    const controller = new AbortController()
    api<Change[]>('/api/operations/' + line.kind + '/' + line.id + '/history', { signal: controller.signal })
      .then(setList, () => { if (!controller.signal.aborted) setList(null) })
    return () => controller.abort()
  }, [line.kind, line.id])
  if (list?.length === 0) return null
  return <>
    <h3>История изменений</h3>
    {list === null && <p>Не удалось загрузить историю</p>}
    {list?.map(change => <div className="change" key={change.id}>
      <b>{change.before ? 'Исправлено' : 'Добавлено'} · {change.user}</b>
      <time>{new Date(change.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}</time>
      {changes(change, data).map(([label, from, to]) => <span key={label}>{label} <s>{from}</s> → {to}</span>)}
    </div>)}
  </>
}
function Heading({ line, children, can, open }: Pick<View, 'can'|'open'> & { line: Operation; children: ReactNode }) {
  return <div className="operation-heading"><h3>{children}</h3>
    {can('operations.edit') && <button className="control" onClick={() => open({ edit: line })}><Pencil size={15}/>Исправить</button>}
  </div>
}

function SaleDetail({ sale: s, data, open, can }: View & { sale: Sold }) {
  const item = productOf(data,s.productId)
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
    <History line={s} data={data}/>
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
    <History line={line} data={data}/>
  </>
}

export function Details({ panel, ...view }: View & { panel: Exclude<Panel,Catalog|'help'|'dates'|'markets'|'new'|{ edit: Operation }> }) {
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
      <Sales {...view} lines={data.sales} field={panel}/>
    </>
  }
  if ('expenseType' in panel) {
    const { expenseType } = panel
    const lines = data.sales.filter(s => s.items.some(i => i.typeId === expenseType.id))
    return <>
      <Row label={expenseType.name} total>{money(data.totals.byType[expenseType.id])}</Row>
      <Sales {...view} lines={lines} field={expenseType}/>
    </>
  }
  if ('kind' in panel) return panel.kind === 'sale' ? <SaleDetail {...view} sale={panel}/> :
    <ReceiptDetail {...view} line={panel}/>
  const lines = data.sales.filter(s => 'id' in panel ? s.productId === panel.id : s.marketplace === panel.marketplace)
  return <>
    <Row label="Продано">{panel.units} шт.</Row>
    <Result metrics={panel}/>
    {panel.expenses > 0 && <details>
      <summary>Расходы по статьям</summary>
      {data.expenseTypes.filter(t => panel.byType[t.id]).map(t =>
        <Row label={t.name} key={t.id}>{money(panel.byType[t.id])}</Row>)}
    </details>}
    {'id' in panel && <>
      <h3>Закупочные партии · общий склад</h3>
      <Lots lots={panel.lots} open={open}/>
      <Row total label={'Остаток · ' + panel.stock + ' шт.'}>{money(panel.value)}</Row>
    </>}
    <Sales {...view} lines={lines} field="profit"/>
  </>
}
