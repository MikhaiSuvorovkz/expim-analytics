import { useState, type FormEvent } from 'react'
import { nameLimits, type Catalog } from '../../shared/contracts'
import { api, failure } from './api'
import type { Saving } from './Drawer'

type Props = Saving & { catalog: Catalog; onCreated: (record: { id?: number; name: string }) => void }

export function CatalogForm({ catalog, onCreated, busy, setBusy }: Props) {
  const expense = catalog === 'expense-types'
  const product = catalog === 'products'
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      onCreated(await api('/api/operations/' + catalog, { method: 'POST', body: { name } }))
    } catch (err) {
      setError(failure(err, 'Нет ответа сервера. Проверьте список перед повторной отправкой.'))
    } finally { setBusy(false) }
  }
  return <form onSubmit={submit}>
    <label>{expense ? 'Название вида расхода' : product ? 'Название товара' : 'Название площадки'}
      <input name="name" required maxLength={nameLimits[catalog]} disabled={busy} value={name}
        placeholder={expense ? 'Например, упаковка' : product ? 'Например, термокружка' : 'Например, Авито'}
        onChange={e => { setName(e.target.value); setError('') }}/>
    </label>
    <p>{expense ? 'Новый вид будет доступен и в следующих продажах.' : product ? 'Товар появится на общем складе с нулевым остатком. Чтобы пополнить запас, добавьте поступление.'
      : 'Площадка появится в фильтре и в форме продажи. Операции вносятся вручную.'}</p>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={busy || !name.trim()}>
      {busy ? 'Сохраняем…' : expense ? 'Добавить вид расхода' : product ? 'Добавить товар' : 'Добавить площадку'}
    </button>
  </form>
}
