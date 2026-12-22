import { useState } from 'react'
import type { Affected, Correction, Operation } from '../../shared/contracts'
import { api, ApiError, failure } from './api'
import { Brand, date, money, plural, productOf, type View } from './common'
import type { Saving } from './Drawer'

export function correct(changes: Correction[]) {
  return api('/api/operations/corrections', { method: 'POST', body: { changes } })
}
export const linkedTo = (err: unknown) => err instanceof ApiError && err.affected?.length ? err.affected : undefined
const noAnswer = 'Нет ответа сервера. Проверьте журнал перед повторной отправкой.'

type Option = { key: string; label: string; after: Correction['after'] }
function optionsFor({ sale }: Affected, available: number, before: Operation, { after }: Correction, { data, can }: Pick<View, 'data' | 'can'>) {
  const list: Option[] = []
  if (after && after.kind !== 'return' && can('operations.edit')) {
    // Чаще всего ошиблись товаром в закупке, и те же продажи тоже записаны не на тот товар.
    if (after.productId !== before.productId && sale.productId === before.productId) {
      list.push({ key: 'move', label: 'Перенести на «' + productOf(data, after.productId).name + '»', after: { ...sale, productId: after.productId } })
    }
    if (after.kind === 'receipt' && after.productId === sale.productId && after.date > sale.date) {
      list.push({ key: 'date', label: 'Сдвинуть на ' + date(after.date), after: { ...sale, date: after.date } })
    }
  }
  if (available > 0 && can('operations.edit')) {
    list.push({ key: 'reduce', label: 'Уменьшить до ' + available + ' шт.', after: { ...sale, quantity: available } })
  }
  if (can('operations.delete')) list.push({ key: 'delete', label: 'Удалить продажу', after: null })
  return list
}

// Правка закупки и продаж, которые от неё зависят. Сервер сохраняет их вместе или не сохраняет ничего.
export function Linked({ before, change, affected, data, can, busy, setBusy, cancel, done }: Pick<View, 'data' | 'can'> & Saving & {
  before: Operation; change: Correction; affected: Affected[]; cancel: () => void; done: () => void
}) {
  const [list, setList] = useState(affected)
  const [chosen, setChosen] = useState<Record<number, string>>({})
  const [error, setError] = useState('')
  // Остаток делим по очереди: что оставили ранней продаже, поздней уже не достанется.
  const taken = new Map<number, number>()
  const rows = list.map(item => {
    const { productId } = item.sale
    const options = optionsFor(item, item.available - (taken.get(productId) ?? 0), before, change, { data, can })
    const option = options.find(o => o.key === chosen[item.id]) ?? options[0]
    if (option?.key === 'reduce') taken.set(productId, (taken.get(productId) ?? 0) + option.after!.quantity)
    return { item, options, option }
  })
  const blocked = rows.some(row => !row.option)
  async function submit() {
    setBusy(true)
    setError('')
    try {
      await correct([change, ...rows.map(({ item, option }): Correction => ({ kind: 'sale', id: item.id, after: option.after }))])
      done()
    } catch (err) {
      const more = linkedTo(err)
      // После первых решений могла открыться нехватка у следующих продаж.
      if (more) setList([...list, ...more].sort((a, b) => a.sale.date.localeCompare(b.sale.date) || a.id - b.id))
      setError(more ? 'Товара не хватает ещё на ' + more.length + ' ' + plural(more.length, 'продажу', 'продажи', 'продаж') + '. Добавили в список.'
        : failure(err, noAnswer))
    } finally { setBusy(false) }
  }
  return <div className="linked">
    <p>{change.after ? 'После этой правки' : 'Без этой операции'} товара не хватит на {list.length} {plural(list.length, 'продажу', 'продажи', 'продаж')}.
      Выберите, что с ними сделать. Всё сохранится вместе.</p>
    {rows.map(({ item: { id, sale }, options, option }) => <div className="linked-row" key={id}>
      <span><b>Продажа №{id}</b> <Brand market={sale.marketplace}/>
        <small>{date(sale.date)} · {productOf(data, sale.productId).name} · {sale.quantity} шт. × {money(sale.price)}</small></span>
      {option ? <select className={option.after ? undefined : 'deleting'} aria-label={'Что сделать с продажей №' + id} value={option.key} disabled={busy}
        onChange={e => { setChosen({ ...chosen, [id]: e.target.value }); setError('') }}>
        {options.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select> : <span className="muted">Нужно право удалять операции</span>}
    </div>)}
    <p>Расходы у оставшихся продаж не меняются.</p>
    {error && <p role="alert">{error}</p>}
    <div className="actions">
      <button type="button" className="control" disabled={busy} onClick={cancel}>Назад</button>
      <button type="button" className={change.after ? 'primary' : 'primary danger'} disabled={busy || blocked} onClick={() => void submit()}>
        {busy ? 'Сохраняем…' : change.after ? 'Сохранить всё вместе' : 'Удалить и сохранить'}</button>
    </div>
  </div>
}

export function Remove({ line, removed, busy, setBusy, ...view }: View & Saving & { line: Operation; removed: () => void }) {
  const [error, setError] = useState('')
  const [affected, setAffected] = useState<Affected[]>()
  const change: Correction = { kind: line.kind, id: line.id, after: null }
  if (affected) return <Linked {...view} before={line} change={change} affected={affected} busy={busy} setBusy={setBusy}
    cancel={() => setAffected(undefined)} done={removed}/>
  async function submit() {
    setBusy(true)
    setError('')
    try {
      await correct([change])
      removed()
    } catch (err) {
      const linked = linkedTo(err)
      if (linked) setAffected(linked)
      else setError(failure(err, noAnswer))
    } finally { setBusy(false) }
  }
  return <>
    <div className="line sum"><span>{productOf(view.data, line.productId).name} · {date(line.date)} · {line.quantity} шт.</span>
      <b>{money(line.quantity * line.price)}</b></div>
    <p>{line.kind === 'sale' ? 'Товар вернётся в остаток, а выручка и расходы этой продажи уйдут из отчётов.'
      : line.kind === 'return' ? 'Продажа снова будет считаться полной. Если товар вернули на склад, он спишется обратно.'
      : 'Партия исчезнет со склада, себестоимость следующих продаж пересчитается.'} Восстановить операцию кнопкой нельзя,
      но её данные останутся в журнале изменений.</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="primary danger wide" disabled={busy} onClick={() => void submit()}>
      {busy ? 'Удаляем…' : 'Удалить операцию'}</button>
  </>
}
