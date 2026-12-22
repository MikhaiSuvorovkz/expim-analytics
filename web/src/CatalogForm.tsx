import { useState, type FormEvent } from 'react'
import { nameLimits, type Catalog } from '../../shared/contracts'
import { api, failure } from './api'
import type { Saving } from './Drawer'

export const texts: Record<Catalog, Record<'title' | 'label' | 'choose' | 'add' | 'field' | 'example' | 'note' | 'submit', string>> = {
  products: {
    title: 'Новый товар', label: 'Товар', choose: 'Выберите товар', add: 'Создать товар',
    field: 'Название товара', example: 'Например, термокружка', submit: 'Добавить товар',
    note: 'Товар появится на общем складе с нулевым остатком. Чтобы пополнить запас, добавьте поступление.',
  },
  marketplaces: {
    title: 'Новая площадка', label: 'Площадка', choose: 'Выберите площадку', add: 'Добавить площадку',
    field: 'Название площадки', example: 'Например, Авито', submit: 'Добавить площадку',
    note: 'Площадка появится в фильтре и в форме продажи. Операции вносятся вручную.',
  },
  'expense-types': {
    title: 'Новый вид расхода', label: 'Вид расхода', choose: 'Выберите вид', add: 'Новый вид расхода',
    field: 'Название вида расхода', example: 'Например, упаковка', submit: 'Добавить вид расхода',
    note: 'Новый вид будет доступен и в следующих продажах.',
  },
}
type Props = Saving & { catalog: Catalog; suggest?: string; onCreated: (record: { id?: number; name: string }) => void }

export function CatalogForm({ catalog, suggest = '', onCreated, busy, setBusy }: Props) {
  const text = texts[catalog]
  const [name, setName] = useState(suggest)
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation() // окно может быть открыто из другой формы, её отправлять нельзя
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
    <label>{text.field}
      <input name="name" data-autofocus required maxLength={nameLimits[catalog]} disabled={busy} value={name} placeholder={text.example}
        onChange={e => { setName(e.target.value); setError('') }}/>
    </label>
    <p>{text.note}</p>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Сохраняем…' : text.submit}</button>
  </form>
}
