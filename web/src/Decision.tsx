import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { SourceLine, SourceStatus } from '../../shared/contracts'
import { api, failure } from './api'
import { Brand, date, kinds, money, type View } from './common'
import { CatalogPicker } from './Picker'

export const importsUrl = '/api/operations/imports'
const labels: Record<SourceStatus, string> = {
  applied: 'Учтено', kept: 'Оставлено как в учёте', sku: 'Неизвестный артикул', sale: 'Нет продажи',
  stock: 'Не хватает товара', manual: 'Исправлено вручную', error: 'Нельзя учесть',
}

// Запрос к загрузке. После успеха обновляются все отчёты.
export function useImportAction(changed: View['changed']) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function act(path: string, body: object = {}, done = 'Готово, отчёты пересчитаны') {
    setBusy(true)
    setError('')
    try {
      await api(importsUrl + path, { method: 'POST', body })
      changed(done)
    } catch (err) {
      setError(failure(err, 'Нет ответа сервера. Обновите страницу и проверьте историю загрузок.'))
    } finally { setBusy(false) }
  }
  return { busy, error, act }
}

// Операция площадки одной строкой. `state` заменяет статус, когда важнее показать другое.
export function SourceRow({ line: l, state }: { line: SourceLine; state?: string }) {
  return <span className="source"><b>{kinds[l.kind]}</b> <Brand market={l.marketplace}/> <span className={'pill ' + (l.status === 'applied' && !state ? 'green' : 'amber')}>{state ?? labels[l.status]}</span>
    <small>{date(l.date)} · {l.title}, артикул {l.sku} · {l.quantity} шт. · к выплате {money(l.payout)}</small></span>
}

// Что можно сделать с операцией площадки. Одинаково в списке ожидания и в сверке.
// `restore` разрешает заменить уже учтённую операцию данными площадки.
export function Decision({ line, restore = false, ...view }: View & { line: SourceLine; restore?: boolean }) {
  const { can, open, changed } = view
  const { marketplace, externalId, sku, status, title, date, productId } = line
  const { busy, error, act } = useImportAction(changed)
  const [chosen, setChosen] = useState(0)
  const controls = status === 'sku' && can('imports.run') ? <>
    <CatalogPicker catalog="products" view={view} label={'Товар для артикула ' + sku} placeholder="Какой это товар?" suggest={title}
      value={chosen} choose={setChosen} disabled={busy}/>
    <button className="primary" disabled={busy || !chosen} onClick={() => void act('/listings', { marketplace, sku, productId: chosen })}>Связать</button>
  </> : (status === 'manual' || restore) && can('operations.edit') ? <>
    {status === 'manual' && <button className="control" disabled={busy} onClick={() => void act('/resolve', { marketplace, externalId, accept: false })}>Оставить как есть</button>}
    <button className="primary" disabled={busy} onClick={() => void act('/resolve', { marketplace, externalId, accept: true })}>Взять с площадки</button>
  </> : status === 'stock' && productId && can('operations.create') ?
    <button className="control" onClick={() => open({ add: { productId, date } })}><Plus size={16}/>Добавить поступление</button> : null
  return <>
    {controls && <div className="actions">{controls}</div>}
    {error && <p role="alert">{error}</p>}
  </>
}
