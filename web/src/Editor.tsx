import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight, Plus, Trash2 } from 'lucide-react'
import { validDate, type Input, type Overview } from '../../shared/contracts'
import { date, money } from './common'
import type { Props, Saving } from './Drawer'
import { CatalogForm } from './CatalogForm'
import { Picker } from './Picker'

export type Step = { catalog: 'products' } | { catalog: 'expense-types'; row: number }
type EditorProps = Pick<Props, 'data'|'saved'|'bounds'|'initialDate'|'productId'|'created'> & Saving & {
  step?: Step
  setStep: (next?: Step) => void
}
type CostRow = { key: number; typeId: number; amount: string }
const emptyRow = (key: number): CostRow => ({ key, typeId: 0, amount: '' })

function kopecks(text: string) {
  if (!/^\d+([.,]\d{0,2})?$/.test(text)) return NaN
  const n = Math.round(Number(text.replace(',', '.')) * 100)
  return n <= 2147483647 ? n : NaN
}
function Amount({ value, change, label, name }: {
  value: string; change: (text: string) => void; label: string; name: string
}) {
  return <input name={name} aria-label={label} inputMode="decimal" placeholder="0,00" autoComplete="off"
    value={value} onChange={e => change(e.target.value.replace(/^0+(?=\d)/, ''))}/>
}

function Stock({ day, productId, quantity }: { day: string; productId: number; quantity: number }) {
  const [stock, setStock] = useState<number | null>()
  useEffect(() => {
    setStock(undefined)
    if (!validDate(day) || !productId) return
    const controller = new AbortController()
    fetch('/api/analytics/overview?to=' + day, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error()
        return res.json() as Promise<Overview>
      })
      .then(report => {
        if (!controller.signal.aborted) setStock(report.products.find(p => p.id === productId)?.stock ?? null)
      })
      .catch(() => { if (!controller.signal.aborted) setStock(null) })
    return () => controller.abort()
  }, [day, productId])
  if (!validDate(day) || !productId) return null
  return <div role="status" className={'stock-hint' + (stock != null && quantity > stock ? ' shortage' : '')}>
    {stock === null ? 'Не удалось проверить остаток' : stock === undefined ? 'Проверяем остаток…' :
      <>Остаток на {date(day)} · <b>{stock} шт.</b>{quantity > stock && ' · Не хватает ' + (quantity - stock) + ' шт.'}</>}
  </div>
}

export function Editor({ data, saved, busy, setBusy, bounds, initialDate, productId: initial, created, step, setStep }: EditorProps) {
  const [kind, setKind] = useState<Input['kind']>('receipt')
  const [error, setError] = useState('')
  const [day, setDay] = useState(initialDate ?? bounds.to)
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState('')
  const [products, setProducts] = useState(() => data.products.map(({ id, name }) => ({ id, name })))
  const [productId, setProduct] = useState(initial ?? 0)
  const [marketplace, setMarket] = useState(data.channels.length < data.markets.length
    ? data.channels[0]?.marketplace : data.markets[0])
  const [types, setTypes] = useState(data.expenseTypes)
  const [rows, setRows] = useState([emptyRow(0)])
  const nextKey = useRef(1)
  const sale = kind === 'sale'
  const total = kopecks(price) * Number(qty)
  const costs = rows.reduce((sum, r) => sum + (kopecks(r.amount) || 0), 0)

  function edit(key: number, fields: Partial<CostRow>) {
    setRows(list => list.map(row => row.key === key ? { ...row, ...fields } : row))
    setError('')
  }
  if (step) return <CatalogForm catalog={step.catalog} busy={busy} setBusy={setBusy}
    onCreated={({ id, name }) => {
      if (!id) return
      if (step.catalog === 'products') {
        setProducts(list => [...list, { id, name }])
        setProduct(id)
      } else {
        setTypes(list => [...list, { id, name }])
        edit(step.row, { typeId: id })
      }
      created(step.catalog, { id, name }, true)
      setError('')
      setStep()
    }}/>

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    if (!productId) return setError('Выберите товар или создайте новый.')
    if (!price) return setError('Укажите цену за единицу товара.')
    if (!Number.isSafeInteger(total)) return setError('Проверьте цену и количество. Укажите не больше двух знаков после запятой.')
    const items = rows.filter(r => r.typeId || r.amount).map(r => ({ typeId: r.typeId, amount: kopecks(r.amount) }))
    if (sale && items.some(i => !i.typeId || !(i.amount > 0))) {
      return setError('Укажите вид и сумму каждого расхода больше нуля или удалите лишнюю строку.')
    }
    const common = { productId, quantity: Number(qty), price: kopecks(price), date: day }
    const entry: Input = kind === 'receipt' ? { ...common, kind } : { ...common, kind, marketplace, items }
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/operations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry)
      })
      if (res.ok) saved(entry)
      else setError(res.status >= 500 ? 'Сервис операций недоступен' : (await res.json()).error)
    } catch {
      setError('Нет ответа сервера. Проверьте журнал перед повторной отправкой.')
    } finally { setBusy(false) }
  }

  return <form className="operation-form" onSubmit={submit} onChange={() => setError('')}>
    <fieldset disabled={busy}>
      <div className="segments">
        <button type="button" aria-pressed={!sale} onClick={() => { setKind('receipt'); setError('') }}>
          <ArrowDownLeft size={17}/>Поступление</button>
        <button type="button" aria-pressed={sale} onClick={() => { setKind('sale'); setError('') }}>
          <ArrowUpRight size={17}/>Продажа</button>
      </div>
      <div className="fields">
        <label>Дата<input name="date" type="date" min="1000-01-01" max="9999-12-31" required value={day}
          onChange={e => setDay(e.target.value)}/></label>
        <div className="field">Товар
          <Picker label="Товар" options={products} value={productId} placeholder="Выберите товар"
            choose={id => { setProduct(id); setError('') }} create={() => setStep({ catalog: 'products' })} action="Создать товар"/>
        </div>
        <label>Количество, шт.<input name="quantity" type="number" min={1} max={2147483647} step={1} required value={qty}
          onFocus={e => e.target.select()} onChange={e => setQty(e.target.value)}/></label>
        <label>{sale ? 'Цена продажи' : 'Цена закупки'} за шт., ₽
          <Amount name="price" label={sale ? 'Цена продажи' : 'Цена закупки'} value={price} change={setPrice}/></label>
      </div>
      {sale && <>
        <Stock day={day} productId={productId} quantity={Number(qty)}/>
        <label>Площадка<select name="marketplace" required value={marketplace} onChange={e => setMarket(e.target.value)}>
          {data.markets.map(m => <option key={m}>{m}</option>)}
        </select></label>
        <section className="costs">
          <h3>Расходы на всю продажу <span>{money(costs)}</span></h3>
          {!!rows.length && <div className="cost-grid cost-heading"><span>Вид расхода</span><span>Сумма, ₽</span></div>}
          {rows.map((row, index) => <div className="cost-grid cost-row" key={row.key} data-row={row.key}>
            <Picker label={'Вид расхода ' + (index + 1)} options={types} value={row.typeId} used={rows.map(r => r.typeId)}
              placeholder="Выберите вид" choose={typeId => edit(row.key, { typeId })}
              create={() => setStep({ catalog: 'expense-types', row: row.key })} action="Новый вид расхода"/>
            <Amount name="expense" label={'Сумма расхода ' + (index + 1)} value={row.amount} change={amount => edit(row.key, { amount })}/>
            <button type="button" className="icon-button remove" aria-label={'Удалить расход ' + (index + 1)}
              onClick={() => { setRows(rows.filter(r => r !== row)); setError('') }}><Trash2 size={17}/></button>
          </div>)}
          <button type="button" className="link" onClick={() => setRows([...rows, emptyRow(nextKey.current++)])}>
            <Plus size={17}/>Добавить расход</button>
        </section>
      </>}
      <div className="line sum">{sale ? 'Выручка' : 'Сумма закупки'}
        <b>{Number.isSafeInteger(total) ? money(total) : '—'}</b>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить операцию'}</button>
  </form>
}
