import { useEffect, useState } from 'react'
import type { Change, Input } from '../../shared/contracts'
import { api } from './api'
import { Empty, date, money, productOf, type View } from './common'

type Data = View['data']
function fields(line: Input, data: Data) {
  return new Map<string, string>([
    ['Дата', date(line.date)], ['Товар', productOf(data, line.productId)?.name], ['Количество', line.quantity + ' шт.'],
    [line.kind === 'sale' ? 'Цена продажи' : 'Цена закупки', money(line.price)],
    ...(line.kind === 'sale' ? [['Площадка', line.marketplace] as const,
      ...line.items.map(i => [data.expenseTypes.find(t => t.id === i.typeId)?.name ?? 'Расход', money(i.amount)] as const)] : []),
  ])
}
function Entry({ change: { before, after, user, at, kind, operationId }, data, named }: {
  change: Change; data: Data; named?: boolean
}) {
  const old = before && fields(before, data), next = after && fields(after, data)
  // У новой и удалённой операции показываем все значения, у исправленной — только отличия.
  const rows = old && next
    ? [...new Set([...old.keys(), ...next.keys()])].filter(key => old.get(key) !== next.get(key))
      .map(key => <span key={key}>{key} <s>{old.get(key) ?? 'не было'}</s> → {next.get(key) ?? 'удалено'}</span>)
    : named || !after ? <span>{[...(old ?? next)!].map(([key, value]) => ['Дата', 'Товар', 'Площадка'].includes(key) ? value : key + ' ' + value).join(' · ')}</span> : null
  return <div className="change">
    <b>{!before ? 'Добавлено' : after ? 'Исправлено' : 'Удалено'}
      {named && ' · ' + (kind === 'sale' ? 'продажа' : 'поступление') + ' №' + operationId}</b>
    <time>{new Date(at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}</time>
    <span className="muted">{user}</span>
    {rows}
  </div>
}
function useChanges(url: string) {
  const [list, setList] = useState<Change[] | null>()
  useEffect(() => {
    const controller = new AbortController()
    api<Change[]>(url, { signal: controller.signal })
      .then(setList, () => { if (!controller.signal.aborted) setList(null) })
    return () => controller.abort()
  }, [url])
  return list
}

export function History({ kind, id, data }: { kind: Input['kind']; id: number; data: Data }) {
  const list = useChanges('/api/operations/' + kind + '/' + id + '/history')
  if (list?.length === 0) return null
  return <>
    <h3>История изменений</h3>
    {list === null && <p>Не удалось загрузить историю</p>}
    {list?.map(change => <Entry key={change.id} change={change} data={data}/>)}
  </>
}
export function ChangeLog({ data }: { data: Data }) {
  const list = useChanges('/api/operations/changes')
  if (list === null) return <p role="alert">Не удалось загрузить журнал</p>
  if (!list) return <Empty text="Загружаем журнал…"/>
  return <>
    <p>Последние 100 изменений, включая удалённые операции.</p>
    {!list.length && <Empty text="Изменений пока не было"/>}
    {list.map(change => <Entry key={change.id} change={change} data={data} named/>)}
  </>
}
