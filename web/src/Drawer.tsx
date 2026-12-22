import { useEffect, useRef, useState } from 'react'
import type { Catalog, Filters, Input, Market, Operation } from '../../shared/contracts'
import { MarketFilter } from './MarketFilter'
import { Editor } from './Editor'
import { OrderDetail } from './Plan'
import { Reconciliation } from './Reconciliation'
import { ReturnForm } from './ReturnForm'
import { ChangeLog } from './History'
import { Remove } from './Linked'
import { CatalogForm, texts } from './CatalogForm'
import { Modal } from './Modal'
import { date, kinds, names, range, type Panel, type View } from './common'
import { Details, type DetailPanel } from './Details'

export type Props = View & {
  bounds: { from: string; to: string }
  apply: (dates: Pick<Filters,'from'|'to'>) => void
  initialDate?: string
  productId?: number
  selected?: Market[]
  applyMarkets: (markets?: Market[]) => void
  created: (catalog: Catalog, record: { id?: number; name: string }) => void // из отдельной кнопки «Добавить»
  saved: (line: Input, corrected: boolean) => void
  removed: () => void
  panel: Panel
  close: () => void
  back?: () => void
}
const label = ({ kind, id }: Operation) => kinds[kind].toLowerCase() + ' №' + id
function title(panel: Panel) {
  if (typeof panel === 'string') {
    if (panel === 'new') return 'Новая операция'
    if (panel === 'products' || panel === 'marketplaces' || panel === 'expense-types') return texts[panel].title
    if (panel === 'markets') return 'Выбор площадок'
    if (panel === 'changes') return 'Журнал изменений'
    if (panel === 'help') return 'Как считаем'
    if (panel === 'dates') return 'Период отчёта'
    return names[panel]
  }
  if ('add' in panel) return 'Новая операция'
  if ('compare' in panel) return 'Сверка · ' + panel.compare
  if ('order' in panel) return 'План закупок · ' + panel.order.item.name
  if ('expenseType' in panel) return panel.expenseType.name
  if ('edit' in panel) return 'Исправление · ' + label(panel.edit)
  if ('remove' in panel) return 'Удаление · ' + label(panel.remove)
  if ('returnFor' in panel) return 'Новый возврат'
  if ('kind' in panel) return kinds[panel.kind] + ' №' + panel.id
  return 'name' in panel ? panel.name : panel.marketplace
}

function Period({ bounds, apply }: Pick<Props,'bounds'|'apply'>) {
  const [from, start] = useState(bounds.from)
  const [to, end] = useState(bounds.to)
  return <form onSubmit={e => { e.preventDefault(); apply({ from, to }) }}>
    <div className="fields">
      <label>С<input required type="date" value={from} onChange={e => start(e.target.value)} min="1000-01-01" max="9999-12-31"/></label>
      <label>По<input required type="date" value={to} onChange={e => end(e.target.value)} min="1000-01-01" max="9999-12-31"/></label>
    </div>
    {to && from > to ? <p role="alert">Конец периода раньше начала</p> :
      <p>Обе даты включены. Остатки покажем на конец периода.</p>}
    <div className="actions"><button type="button" className="link" onClick={() => apply({})}>Весь период</button>
      <button className="primary" disabled={from > to}>Применить</button></div>
  </form>
}

export type Saving = { busy: boolean; setBusy: (v: boolean) => void }

export function Drawer(props: Props) {
  const { panel, close, back, bounds } = props
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.scrollTo(0,0)
    ref.current?.querySelector<HTMLElement>('[data-autofocus], .drawer-header h2')?.focus()
  }, [panel])
  const operation = typeof panel === 'object' && 'edit' in panel ? panel.edit : undefined
  const add = typeof panel === 'object' && 'add' in panel ? panel.add : undefined
  const compare = typeof panel === 'object' && 'compare' in panel ? panel.compare : undefined
  return <Modal ref={ref} title={title(panel)} size={compare ? 'wide' : undefined} busy={busy} close={close} back={back}>
      {compare ? <Reconciliation {...props} marketplace={compare}/> :
        typeof panel === 'object' && 'order' in panel ? <OrderDetail {...props} order={panel.order}/> :
        typeof panel === 'object' && 'returnFor' in panel ? <ReturnForm {...props} sale={panel.returnFor} busy={busy} setBusy={setBusy}/> :
        operation?.kind === 'return' ? <ReturnForm {...props} operation={operation} sale={props.data.sales.find(s => s.id === operation.saleId)}
          busy={busy} setBusy={setBusy}/> :
        panel === 'new' || add || operation ? <Editor {...props} operation={operation} productId={add?.productId ?? props.productId}
          initialDate={add?.date ?? props.initialDate} busy={busy} setBusy={setBusy}/> :
        panel === 'products' || panel === 'marketplaces' || panel === 'expense-types' ?
          <CatalogForm catalog={panel} onCreated={record => props.created(panel, record)} busy={busy} setBusy={setBusy}/> :
        panel === 'markets' ? <MarketFilter markets={props.data.markets} selected={props.selected} apply={props.applyMarkets}/> :
        panel === 'changes' ? <ChangeLog data={props.data}/> :
        typeof panel === 'object' && 'remove' in panel ? <Remove {...props} line={panel.remove} busy={busy} setBusy={setBusy}/> :
        panel === 'dates' ? <Period {...props}/> :
        panel === 'help' ? <>
          <h3>Прибыль</h3><p>Из выручки вычитаем себестоимость по FIFO и все указанные расходы. Каждый расход учитываем один раз за всю продажу.</p>
          <h3>Маржинальность</h3><p>Делим прибыль на выручку и умножаем на 100%. При нулевой выручке показываем прочерк.</p>
          <h3>Себестоимость FIFO</h3><p>Сначала списываем самые ранние закупки. В пределах дня сначала учитываем поступления, затем продажи в порядке регистрации, в конце — возвраты. При вводе задним числом пересчитываем следующие списания.</p>
          <h3>Возвраты</h3><p>Выручку и прибыль уменьшаем в день возврата, прошлые дни не меняем. Годный товар возвращается в свою партию по закупочной цене и продаётся первым. Себестоимость брака остаётся в убытке.</p>
          <h3>Остатки на {date(bounds.to)}</h3><p>Склад общий для всех площадок. Фильтры ограничивают продажи в отчёте. Остатки учитывают всю историю до конца выбранного дня.</p>
        </> : <>
          <span className="muted">{range(bounds.from, bounds.to)}</span>
          <Details {...props} panel={panel as DetailPanel}/>
        </>}
  </Modal>
}
