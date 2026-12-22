import { useEffect, useState } from 'react'
import { CheckCircle2, TriangleAlert } from 'lucide-react'
import type { Compared, Market, Reconciled, Version } from '../../shared/contracts'
import { api, failure } from './api'
import { Arrow, Brand, date, kinds, money, plural, productOf, type View } from './common'
import { Decision, importsUrl, SourceRow } from './Decision'

const operations = (n: number) => n + ' ' + plural(n, 'операция', 'операции', 'операций')

// Список площадок. Нажатие открывает подробную сверку.
export function Sources({ sources, open }: { sources: Reconciled[]; open: View['open'] }) {
  return <div className="sources">{sources.map(({ marketplace, theirs, ours, differences }) =>
    <button key={marketplace} className="source-card" onClick={() => open({ compare: marketplace })}>
      <Brand market={marketplace}/>
      <span className={'pill ' + (differences ? 'red' : 'green')}>{differences ? <TriangleAlert size={14}/> : <CheckCircle2 size={14}/>}
        {differences ? 'Расхождений: ' + differences : 'Сходится'}</span>
      <span className="figure"><small>По отчёту площадки</small><b>{money(theirs.payout)}</b></span>
      <span className="figure"><small>В учёте</small><b>{money(ours.payout)}</b></span>
      <Arrow/>
    </button>)}</div>
}

type Field = Compared['different'][number]
// Возврат берёт цену из продажи: исправлять нужно её, а не возврат.
const onlyParent = ({ kind, different }: Compared) => kind === 'return' && different.length === 1 && different[0] === 'price'
function Versions({ line, data }: { line: Compared; data: View['data'] }) {
  const { theirs, ours, different, title, kind } = line
  const expense = (key: Field) => data.expenseTypes.find(t => t.key === key)?.name ?? 'Удержание'
  const show = (field: Field, version: Version) => {
    if (field === 'date') return date(version.date)
    if (field === 'productId') return version.productId ? productOf(data, version.productId).name : title
    if (field === 'quantity') return version.quantity + ' шт.'
    if (field === 'price') return money(version.price)
    if (field === 'good') return version.good ? 'Годен' : 'Брак'
    return money(version.items[field] ?? 0)
  }
  const names: Partial<Record<Field, string>> = {
    date: 'Дата', productId: 'Товар', quantity: 'Количество', price: kind === 'sale' ? 'Цена продажи' : 'Вернули покупателю за шт.', good: 'Состояние',
  }
  const all: Field[] = ['date', 'productId', 'quantity', 'price', ...(kind === 'return' ? ['good' as const] : []), ...Object.keys(theirs.items) as Field[]]
  const fields = ours ? different : all.filter(f => f !== 'date' && f !== 'productId')
  const same = ours ? all.filter(f => !different.includes(f)) : []
  return <>
    <div className="versions">
      <span/><b>На площадке</b><b>В учёте</b>
      {fields.map((field, i) => <div className="version" key={field}>
        <span>{names[field] ?? expense(field)}</span>
        <span className={ours ? 'changed' : undefined}>{show(field, theirs)}</span>
        {ours ? <span className="changed">{show(field, ours)}</span> : i === 0 && <span className="missing" style={{ gridRow: 'span ' + (fields.length + 1) }}>
          <b>Нет в учёте</b>{line.note || (line.operationId ? 'Операцию удалили вручную.' : 'Операция ещё не учтена.')}</span>}
      </div>)}
      <div className="version total"><span>К выплате</span><b>{money(theirs.payout)}</b>{ours && <b>{money(ours.payout)}</b>}</div>
    </div>
    {ours && kind === 'return' && different.includes('price') && <p>Цена возврата берётся из продажи. Когда сойдётся продажа, сойдётся и возврат.</p>}
    {same.length > 0 && <p>Совпадает: {same.map(f => (names[f] ?? expense(f)).toLowerCase()).join(', ')}.</p>}
  </>
}

function Matched({ lines, data, open }: { lines: Compared[] } & Pick<View, 'data' | 'open'>) {
  return <>{lines.map(l => {
    const saved = (l.kind === 'sale' ? data.sales : data.returns).find(o => o.id === l.operationId)
    const text = <><span>{kinds[l.kind]} №{l.operationId}<small>{date(l.date)} · {productOf(data, l.ours!.productId!).name} · {l.quantity} шт.</small></span><b>{money(l.payout)}</b></>
    // Операция может не попасть в период, выбранный в отчётах.
    return saved ? <button className="entry" key={l.externalId} onClick={() => open(saved)}>{text}<Arrow/></button>
      : <div className="entry" key={l.externalId}>{text}</div>
  })}</>
}

// Если всё сходится, хватает одного списка. Два столбца нужны только там, где данные отличаются.
export function Reconciliation({ marketplace, ...view }: View & { marketplace: Market }) {
  const { data, open, revision } = view
  const [lines, setLines] = useState<Compared[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api<Compared[]>(importsUrl + '/lines?' + new URLSearchParams({ marketplace }), { signal: controller.signal })
      .then(setLines, err => { if (!controller.signal.aborted) setError(failure(err, 'Не удалось загрузить сверку')) })
    return () => controller.abort()
  }, [marketplace, revision])
  if (!lines) return error ? <p role="alert">{error}</p> : <div className="empty">Загружаем…</div>
  const apart = lines.filter(l => !l.ours || l.different.length), same = lines.filter(l => !apart.includes(l))
  const theirs = lines.reduce((sum, l) => sum + l.theirs.payout, 0), ours = lines.reduce((sum, l) => sum + (l.ours?.payout ?? 0), 0)
  return <>
    <div className={'verdict ' + (apart.length ? 'apart' : 'same')}>{apart.length ? <TriangleAlert size={20}/> : <CheckCircle2 size={20}/>}
      <span><b>{apart.length ? 'Расхождений: ' + apart.length : 'Всё сходится'}</b>
        {apart.length ? <>По отчёту площадки {money(theirs)}, в учёте {money(ours)}</> : <>{operations(lines.length)} на {money(ours)} к выплате</>}</span>
      {theirs !== ours && <strong><small>Разница</small>{money(theirs - ours)}</strong>}</div>
    {apart.map(line => <section className="compared" key={line.externalId}>
      <SourceRow line={line} state={line.ours && line.status !== 'manual' && line.status !== 'kept' ? 'Отличается' : !line.ours && line.operationId ? 'Нет в учёте' : undefined}/>
      <Versions line={line} data={data}/>
      <Decision {...view} line={line} restore={line.operationId !== null && !onlyParent(line)}/>
    </section>)}
    {apart.length > 0 && same.length > 0 && <details><summary>Сходится · {operations(same.length)}</summary><Matched lines={same} data={data} open={open}/></details>}
    {!apart.length && <Matched lines={same} data={data} open={open}/>}
    <p>Сравниваем выручку, возвраты и удержания площадки. Реклама, свои виды расходов и операции, внесённые вручную, в сверку не входят.</p>
  </>
}
