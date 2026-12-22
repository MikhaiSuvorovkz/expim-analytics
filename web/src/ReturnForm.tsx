import { useState, type FormEvent } from 'react'
import { PackageCheck, PackageX } from 'lucide-react'
import type { Affected, Correction, Expense, ExpenseKey, ReturnInput, Returned, Sold } from '../../shared/contracts'
import { api, failure } from './api'
import { Brand, date, money, productOf } from './common'
import type { Props, Saving } from './Drawer'
import { Amount, kopecks, rubles } from './Editor'
import { correct, Linked, linkedTo } from './Linked'

// Новый возврат открывается из карточки продажи. При исправлении продажа может быть вне выбранного периода.
export function ReturnForm({ data, can, saved, bounds, busy, setBusy, sale, operation }: Pick<Props, 'data' | 'can' | 'saved' | 'bounds'> & Saving & {
  sale?: Sold; operation?: Returned
}) {
  const line = (operation ?? sale)!
  const saleId = operation?.saleId ?? line.id
  const typeOf = (key: ExpenseKey) => data.expenseTypes.find(t => t.key === key)?.id
  const commission = typeOf('commission'), logistics = typeOf('return_logistics')
  const amountOf = (items: Expense[] | undefined, typeId?: number) => items?.find(i => i.typeId === typeId)?.amount ?? 0
  const left = sale && sale.quantity - sale.returned + (operation?.quantity ?? 0)
  // Обычно площадка возвращает комиссию пропорционально количеству.
  const share = (quantity: number) => sale && quantity > 0 ? Math.floor(amountOf(sale.items, commission) * Math.min(quantity, sale.quantity) / sale.quantity) : 0

  const [day, setDay] = useState(operation?.date ?? (bounds.to > line.date ? bounds.to : line.date))
  const [qty, setQty] = useState(String(operation?.quantity ?? 1))
  const [good, setGood] = useState(operation?.good ?? true)
  const [refund, setRefund] = useState(() => {
    const amount = operation ? -Math.min(0, amountOf(operation.items, commission)) : share(1)
    return amount ? rubles(amount) : ''
  })
  const [touched, setTouched] = useState(!!operation)
  const [delivery, setDelivery] = useState(() => {
    const amount = amountOf(operation?.items, logistics)
    return amount > 0 ? rubles(amount) : ''
  })
  const [error, setError] = useState('')
  const [linked, setLinked] = useState<{ change: Correction; affected: Affected[] }>()
  if (linked && operation) return <Linked data={data} can={can} before={operation} {...linked} busy={busy} setBusy={setBusy}
    cancel={() => setLinked(undefined)} done={() => saved(linked.change.after!, true)}/>

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const amounts = [refund || '0', delivery || '0'].map(kopecks)
    if (amounts.some(Number.isNaN)) return setError('Проверьте суммы. Укажите не больше двух знаков после запятой.')
    const own = [commission, logistics]
    const items = [
      { typeId: commission!, amount: -amounts[0] }, { typeId: logistics!, amount: amounts[1] },
      ...(operation?.items.filter(i => !own.includes(i.typeId)) ?? []),
    ].filter(i => i.typeId && i.amount)
    const entry: ReturnInput = { kind: 'return', saleId, date: day, quantity: Number(qty), good, items }
    const change = operation && { kind: 'return' as const, id: operation.id, after: entry }
    setBusy(true)
    setError('')
    try {
      if (change) await correct([change])
      else await api('/api/operations', { method: 'POST', body: entry })
      saved(entry, !!change)
    } catch (err) {
      const affected = linkedTo(err)
      if (change && affected) setLinked({ change, affected })
      else setError(failure(err, 'Нет ответа сервера. Проверьте журнал перед повторной отправкой.'))
    } finally { setBusy(false) }
  }
  return <form className="operation-form" onSubmit={submit} onChange={() => setError('')} data-guard>
    <fieldset disabled={busy}>
      <div className="line sum"><span>Продажа №{saleId} · {productOf(data, line.productId).name} <Brand market={line.marketplace}/></span>
        {sale ? <b>{sale.quantity} шт. × {money(sale.price)}</b> : <b>{money(line.price)} за шт.</b>}</div>
      <div className="fields">
        <label>Дата возврата<input name="date" type="date" min={sale?.date ?? '1000-01-01'} max="9999-12-31" required value={day}
          onChange={e => setDay(e.target.value)}/></label>
        <label>Количество, шт.<input name="quantity" type="number" min={1} max={left} step={1} required value={qty}
          onFocus={e => e.target.select()} onChange={e => {
            setQty(e.target.value)
            if (!touched) setRefund(rubles(share(Number(e.target.value))))
          }}/></label>
      </div>
      <div className="field">Состояние товара
        <div className="segments condition">
          <button type="button" aria-pressed={good} onClick={() => setGood(true)}><PackageCheck size={17}/>Годен, на склад</button>
          <button type="button" aria-pressed={!good} onClick={() => setGood(false)}><PackageX size={17}/>Брак, списать</button>
        </div>
      </div>
      <p>{good ? 'Товар вернётся в ту партию, из которой его списали, по той же закупочной цене.'
        : 'На склад товар не вернётся. Его закупочная цена останется в убытке.'}</p>
      <div className="fields">
        <label>Площадка вернула комиссию, ₽<Amount name="refund" label="Площадка вернула комиссию" value={refund}
          change={text => { setTouched(true); setRefund(text) }}/></label>
        <label>Обратная логистика, ₽<Amount name="delivery" label="Обратная логистика" value={delivery} change={setDelivery}/></label>
      </div>
      <div className="line sum">Вернули покупателю<b>{Number(qty) > 0 ? money(Number(qty) * line.price) : '—'}</b></div>
    </fieldset>
    <p>Выручка и прибыль уменьшатся в день возврата {day && date(day)}. Прошлые дни в отчёте не изменятся.</p>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={busy}>{busy ? 'Сохраняем…' : operation ? 'Сохранить исправление' : 'Оформить возврат'}</button>
  </form>
}
