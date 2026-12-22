import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'

type Props = {
  label: string
  options: { id: number; name: string }[]
  value: number
  choose: (id: number) => void
  create?: () => void
  action: string
  placeholder: string
  used?: number[]
}

export function Picker({ label, options, value, choose, create, action, placeholder, used }: Props) {
  const [side, setSide] = useState<'above'|'below'>()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const name = options.find(o => o.id === value)?.name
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
    const box = trigger.current!.closest('dialog')!.getBoundingClientRect()
    setSide(side ? undefined : box.bottom - rect.bottom < 270 && rect.top - box.top > 320 ? 'above' : 'below')
  }
  function dismiss() {
    setSide(undefined)
    trigger.current?.focus()
  }
  return <div className="picker" ref={root}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setSide(undefined) }}
    onKeyDown={e => {
      if (e.key === 'Escape' && side) { e.preventDefault(); dismiss() }
    }}>
    <button className="picker-trigger" type="button" aria-label={label + ' · ' + (name ?? placeholder)}
      aria-expanded={!!side} onClick={toggle} ref={trigger}>
      <span title={name} className={!name ? 'muted' : undefined}>{name ?? placeholder}</span><ChevronDown size={16}/>
    </button>
    {side && <div className={'picker-menu ' + side} ref={menu}>
      <div className="picker-options">
        {options.map(o => <button key={o.id} type="button" aria-pressed={value === o.id}
          disabled={used?.includes(o.id) && value !== o.id}
          onClick={() => { choose(o.id); dismiss() }}>
          {o.name}{value === o.id && <Check size={16}/>}
        </button>)}
      </div>
      {create && <button type="button" className="picker-add" onClick={() => { dismiss(); create() }}><Plus size={16}/>{action}</button>}
    </div>}
  </div>
}
