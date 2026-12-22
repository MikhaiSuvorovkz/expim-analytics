import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus } from 'lucide-react'
import type { Catalog } from '../../shared/contracts'
import { CatalogForm, texts } from './CatalogForm'
import { cn } from './lib/utils'
import { Modal } from './Modal'
import type { View } from './common'

type Id = number | string
type Option<T extends Id> = { id: T; name: string; danger?: boolean }
type Look<T extends Id> = {
  value?: T
  choose: (id: T) => void
  label?: string
  placeholder?: string
  used?: T[] // уже выбраны в соседних строках, второй раз выбрать нельзя
  filter?: boolean // вид кнопки над таблицей, а не поля формы
  disabled?: boolean
}
type Props<T extends Id> = Look<T> & { label: string; options: Option<T>[]; add?: { label: string; run: () => void } }

// Единственный выпадающий список в приложении. Отличия между местами задаются флагами.
export function Picker<T extends Id>({ label, options, value, choose, add, placeholder = 'Выберите', used, filter, disabled }: Props<T>) {
  const [side, setSide] = useState<string>()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const chosen = options.find(o => o.id === value)
  useEffect(() => {
    if (!side) return
    menu.current?.scrollIntoView({ block: 'nearest' })
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setSide(undefined)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [side])

  function toggle() {
    const rect = trigger.current!.getBoundingClientRect()
    const box = trigger.current!.closest('dialog')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight, right: innerWidth }
    const above = box.bottom - rect.bottom < 270 && rect.top - box.top > 320
    setSide(side ? undefined : cn(above ? 'above' : 'below', rect.left + 230 > box.right && 'end'))
  }
  function dismiss() {
    setSide(undefined)
    trigger.current?.focus()
  }
  return <div className={cn('picker', filter && 'filter')} ref={root}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setSide(undefined) }}
    onKeyDown={e => {
      if (e.key === 'Escape' && side) { e.preventDefault(); dismiss() }
    }}>
    <button className={cn('picker-trigger', chosen?.danger && 'deleting')} type="button" aria-label={label + ' · ' + (chosen?.name ?? placeholder)}
      aria-expanded={!!side} disabled={disabled} onClick={toggle} ref={trigger}>
      <span title={chosen?.name} className={!chosen ? 'muted' : undefined}>{chosen?.name ?? placeholder}</span><ChevronDown size={16}/>
    </button>
    {side && <div className={'picker-menu ' + side} ref={menu}>
      <div className="picker-options">
        {options.map(o => <button key={o.id} type="button" aria-pressed={value === o.id} className={o.danger ? 'deleting' : undefined}
          disabled={used?.includes(o.id) && value !== o.id}
          onClick={() => { choose(o.id); dismiss() }}>
          {o.name}{value === o.id && <Check size={16}/>}
        </button>)}
      </div>
      {add && <button type="button" className="picker-add" onClick={() => { dismiss(); add.run() }}><Plus size={16}/>{add.label}</button>}
    </div>}
  </div>
}

type IdOf<C extends Catalog> = C extends 'marketplaces' ? string : number
type CatalogProps<C extends Catalog> = Look<IdOf<C>> & {
  catalog: C
  view: Pick<View, 'data' | 'can' | 'added'>
  creatable?: boolean // можно ли создать запись прямо из списка
  suggest?: string // подсказка названия для новой записи
  all?: string // первый пункт «без ограничения» для фильтров
}
// Выбор товара, площадки или вида расхода. Новую запись по умолчанию можно создать здесь же, если хватает прав.
export function CatalogPicker<C extends Catalog>({ catalog, view: { data, can, added }, creatable = true, suggest, all, ...look }: CatalogProps<C>) {
  const [creating, setCreating] = useState(false)
  const [fresh, setFresh] = useState<Option<Id>[]>([]) // созданные только что, пока отчёт не обновился
  const text = texts[catalog]
  const saved: Option<Id>[] = catalog === 'marketplaces' ? data.markets.map(m => ({ id: m, name: m }))
    : catalog === 'products' ? data.products : data.expenseTypes
  const options = [...(all ? [{ id: 0, name: all }] : []), ...saved, ...fresh.filter(f => !saved.some(s => s.id === f.id))]
  return <>
    <Picker {...look} label={look.label ?? text.label} placeholder={look.placeholder ?? text.choose} options={options as Option<IdOf<C>>[]}
      add={creatable && can('catalog.create') ? { label: text.add, run: () => setCreating(true) } : undefined}/>
    {creating && createPortal(<CatalogModal catalog={catalog} suggest={suggest} close={() => setCreating(false)} created={record => {
      const id = record.id ?? record.name
      setFresh(list => [...list, { id, name: record.name }])
      look.choose(id as IdOf<C>)
      added(catalog, record)
      setCreating(false)
    }}/>, document.body)}
  </>
}
function CatalogModal({ catalog, suggest, close, created }: {
  catalog: Catalog; suggest?: string; close: () => void; created: (record: { id?: number; name: string }) => void
}) {
  const [busy, setBusy] = useState(false)
  return <Modal title={texts[catalog].title} size="small" busy={busy} close={close}>
    <CatalogForm catalog={catalog} suggest={suggest} onCreated={created} busy={busy} setBusy={setBusy}/>
  </Modal>
}
