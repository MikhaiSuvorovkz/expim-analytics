import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import type { Catalog, Filters, Input, Market } from '../../shared/contracts'
import { MarketFilter } from './MarketFilter'
import { Editor, type Step } from './Editor'
import { CatalogForm } from './CatalogForm'
import { Logo, date, names, range, type Panel, type View } from './common'
import { Details } from './Details'

export type Props = View & {
  bounds: { from: string; to: string }
  apply: (dates: Pick<Filters,'from'|'to'>) => void
  initialDate?: string
  productId?: number
  selected?: Market[]
  applyMarkets: (markets?: Market[]) => void
  created: (catalog: Catalog, record: { id?: number; name: string }, nested?: boolean) => void
  saved: (line: Input) => void
  panel: Panel
  close: () => void
  back?: () => void
}
function title(panel: Panel) {
  if (typeof panel === 'string') {
    if (panel === 'new') return 'Новая операция'
    if (panel === 'products') return 'Новый товар'
    if (panel === 'marketplaces') return 'Новая площадка'
    if (panel === 'expense-types') return 'Новый вид расхода'
    if (panel === 'markets') return 'Выбор площадок'
    if (panel === 'help') return 'Как считаем'
    if (panel === 'dates') return 'Период отчёта'
    return names[panel]
  }
  if ('expenseType' in panel) return panel.expenseType.name
  if ('kind' in panel) return (panel.kind === 'sale' ? 'Продажа' : 'Поступление') + ' №' + panel.id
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
  const { panel, close, bounds } = props
  const [step, setStep] = useState<Step>()
  const back = step ? () => setStep(undefined) : props.back
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  const previous = useRef<Step>(undefined)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    const returning = previous.current
    previous.current = step
    if (returning && !step) {
      const target = returning.catalog === 'products' ? '.fields .picker-trigger'
        : '[data-row="' + returning.row + '"] input'
      ref.current?.querySelector<HTMLElement>(target)?.focus()
    } else {
      ref.current?.scrollTo(0,0)
      ref.current?.querySelector<HTMLElement>(step ? '[name=name]' : '#drawer-title')?.focus()
    }
  }, [panel, step])
  return <dialog ref={ref} aria-labelledby="drawer-title"
    onCancel={e => { e.preventDefault(); if (!busy) (back ?? close)() }}>
    <div className="dialog-bar">
      <Logo/>
      <button className="icon-button" aria-label="Закрыть" disabled={busy} onClick={close}><X size={20}/></button>
    </div>
    <div className="drawer-body">
      <div className="drawer-header">
        {back && <button className="icon-button" aria-label="Назад" disabled={busy} onClick={back}><ArrowLeft size={20}/></button>}
        <h2 id="drawer-title" tabIndex={-1}>{title(step?.catalog ?? panel)}</h2>
      </div>
      {panel === 'new' ? <Editor {...props} step={step} setStep={setStep} busy={busy} setBusy={setBusy}/> :
        panel === 'products' || panel === 'marketplaces' || panel === 'expense-types' ?
          <CatalogForm catalog={panel} onCreated={record => props.created(panel, record)} busy={busy} setBusy={setBusy}/> :
        panel === 'markets' ? <MarketFilter markets={props.data.markets} selected={props.selected} apply={props.applyMarkets}/> :
        panel === 'dates' ? <Period {...props}/> :
        panel === 'help' ? <>
          <h3>Прибыль</h3><p>Из выручки вычитаем себестоимость по FIFO и все указанные расходы. Каждый расход учитываем один раз за всю продажу.</p>
          <h3>Маржинальность</h3><p>Делим прибыль на выручку и умножаем на 100%. При нулевой выручке показываем прочерк.</p>
          <h3>Себестоимость FIFO</h3><p>Сначала списываем самые ранние закупки. В пределах дня сначала учитываем поступления, затем продажи в порядке регистрации. При вводе задним числом пересчитываем следующие списания.</p>
          <h3>Остатки на {date(bounds.to)}</h3><p>Склад общий для всех площадок. Фильтры ограничивают продажи в отчёте. Остатки учитывают всю историю до конца выбранного дня.</p>
        </> : <>
          <span className="muted">{range(bounds.from, bounds.to)}</span>
          <Details {...props} panel={panel}/>
        </>}
    </div>
  </dialog>
}
