import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronRight, TriangleAlert } from 'lucide-react'
import type { Compared, Market, Reconciled, Version } from '../../shared/contracts'
import { api, failure } from './api'
import { Arrow, Brand, date, kinds, money, plural, productOf, type View } from './common'
import { Decision, importsUrl, labels } from './Decision'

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

function label(field: Field, { kind }: Compared, data: View['data']) {
  const names: Partial<Record<Field, string>> = {
    date: 'Дата', productId: 'Товар', quantity: 'Количество', price: kind === 'sale' ? 'Цена' : 'Цена возврата', good: 'Состояние',
  }
  return names[field] ?? data.expenseTypes.find(t => t.key === field)?.name ?? 'Удержание'
}
function show(field: Field, version: Version, { title }: Compared, data: View['data']) {
  if (field === 'date') return date(version.date)
  if (field === 'productId') return version.productId ? productOf(data, version.productId).name : title
  if (field === 'quantity') return version.quantity + ' шт.'
  if (field === 'price') return money(version.price)
  if (field === 'good') return version.good ? 'Годен' : 'Брак'
  return money(version.items[field] ?? 0)
}
const reason = ({ status, operationId }: Compared) => operationId ? 'удалено вручную' : labels[status].toLowerCase()
// По дате и названию товара и так понятно, что изменилось.
const obvious = (field: Field) => field === 'date' || field === 'productId'

// Две версии операции рядом: что прислала площадка и что записано в учёте.
function Versions({ line, data }: { line: Compared; data: View['data'] }) {
  const { theirs, ours, different, kind } = line
  const all: Field[] = ['date', 'productId', 'quantity', 'price', ...(kind === 'return' ? ['good' as const] : []), ...Object.keys(theirs.items) as Field[]]
  const fields = ours ? different : all.filter(f => f !== 'date' && f !== 'productId')
  const same = ours ? all.filter(f => !different.includes(f)) : []
  return <>
    <div className="versions">
      <span/><b>На площадке</b><b>В учёте</b>
      {fields.map((field, i) => <div className="version" key={field}>
        <span>{label(field, line, data)}</span>
        <span className={ours ? 'changed' : undefined}>{show(field, theirs, line, data)}</span>
        {ours ? <span className="changed">{show(field, ours, line, data)}</span> : i === 0 && <span className="missing" style={{ gridRow: 'span ' + (fields.length + 1) }}>
          <b>Нет в учёте</b>{line.note || (line.operationId ? 'Операцию удалили вручную.' : 'Операция ещё не учтена.')}</span>}
      </div>)}
      <div className="version total"><span>К выплате</span><b>{money(theirs.payout)}</b>{ours && <b>{money(ours.payout)}</b>}</div>
    </div>
    {ours && kind === 'return' && different.includes('price') && <p>Цена возврата берётся из продажи. Когда сойдётся продажа, сойдётся и возврат.</p>}
    <p>Артикул {line.sku}, {line.title}.{same.length > 0 && <> Совпадает: {same.map(f => label(f, line, data).toLowerCase()).join(', ')}.</>}</p>
  </>
}

// Одно расхождение — одна строка. Подробности и кнопки открываются по нажатию.
function Apart({ line, ...view }: View & { line: Compared }) {
  const { data } = view
  const { theirs, ours, different, kind, status } = line
  const shown = different.slice(0, 3), gap = theirs.payout - (ours?.payout ?? 0)
  return <details className="apart-row">
    <summary>
      <ChevronRight size={16}/>
      <span className="what"><b>{kinds[kind]} · {show('productId', theirs, line, data)}</b>
        <small>{date(line.date)}{ours && (status === 'manual' || status === 'kept') && <em> · {labels[status].toLowerCase()}</em>}</small></span>
      <span className="differs">{ours ? shown.map(field => <span key={field}>{!obvious(field) && label(field, line, data) + ' '}<span className="pair">
        {show(field, theirs, line, data)} → <b>{show(field, ours, line, data)}</b></span></span>)
        : <span>Нет в учёте: <b>{reason(line)}</b></span>}
        {different.length > shown.length && <small>и ещё {different.length - shown.length}</small>}</span>
      <b className="gap">{gap ? money(gap) : '—'}</b>
    </summary>
    <div className="compared">
      <Versions line={line} data={data}/>
      <Decision {...view} line={line} restore={line.operationId !== null && !onlyParent(line)}/>
    </div>
  </details>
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
    {apart.length > 0 && <div className="apart-list">
      <div className="apart-head"><span>Операция</span><span>На площадке → в учёте</span><span>Разница</span></div>
      {apart.map(line => <Apart key={line.externalId} {...view} line={line}/>)}
    </div>}
    {apart.length > 0 && same.length > 0 && <details><summary>Сходится · {operations(same.length)}</summary><Matched lines={same} data={data} open={open}/></details>}
    {!apart.length && <Matched lines={same} data={data} open={open}/>}
    <p>Сравниваем выручку, возвраты и удержания площадки. Реклама, свои виды расходов и операции, внесённые вручную, в сверку не входят.</p>
  </>
}
