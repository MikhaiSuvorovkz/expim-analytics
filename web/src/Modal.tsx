import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, X } from 'lucide-react'

type Props = {
  title: string
  busy?: boolean
  close: () => void
  back?: () => void
  size?: 'small' | 'wide'
  ref?: RefObject<HTMLDialogElement | null>
  children: ReactNode
}

// Окно по центру поверх размытой страницы. Закрывается крестиком, Esc или нажатием мимо окна.
export function Modal({ title, busy = false, close, back, size, ref, children }: Props) {
  const heading = useId()
  const own = useRef<HTMLDialogElement>(null)
  const dialog = ref ?? own
  const dirty = useRef(false)
  const pressed = useRef(false)
  const [leaving, setLeaving] = useState<() => void>()
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    const field = element.querySelector<HTMLInputElement>('[data-autofocus]')
    field?.focus()
    field?.select()
    return () => element.close()
  }, [dialog])

  function leave(action: () => void) {
    if (busy) return
    if (dirty.current) setLeaving(() => action)
    else action()
  }
  function outside(e: { clientX: number; clientY: number }) {
    const box = dialog.current!.getBoundingClientRect()
    return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom
  }
  const goBack = back && (() => leave(back))
  const dismiss = () => goBack ? goBack() : leave(close)
  return <dialog ref={dialog} data-size={size} aria-labelledby={heading}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); dismiss() }}
    onClose={e => {
      // Второй Esc подряд браузер не даёт отменить и закрывает окно сам. Возвращаем его и решаем по обычным правилам.
      e.stopPropagation()
      if (e.target !== e.currentTarget) return
      dialog.current?.showModal()
      dismiss()
    }}
    onPointerDown={e => { pressed.current = e.target === e.currentTarget && outside(e) }}
    onClick={e => { if (pressed.current && e.target === e.currentTarget && outside(e)) leave(close); pressed.current = false }}
    onChange={e => { if ((e.target as Element).closest('form[data-guard]')) dirty.current = true }}
    onClickCapture={e => { if ((e.target as Element).closest('form[data-guard] :is(.picker-options, .remove)')) dirty.current = true }}>
    <div className="drawer-header">
      {goBack && <button className="icon-button" aria-label="Назад" disabled={busy} onClick={goBack}><ArrowLeft size={20}/></button>}
      <h2 id={heading} tabIndex={-1}>{title}</h2>
      <button className="icon-button close" aria-label="Закрыть" disabled={busy} onClick={() => leave(close)}><X size={20}/></button>
    </div>
    <div className="drawer-body">{children}</div>
    {leaving && <div className="leave" role="alertdialog" aria-label="Несохранённые изменения">
      <span>Изменения не сохранены</span>
      <button type="button" className="control" autoFocus onClick={() => setLeaving(undefined)}>Продолжить</button>
      <button type="button" className="primary" onClick={() => { dirty.current = false; setLeaving(undefined); leaving() }}>Закрыть без сохранения</button>
    </div>}
  </dialog>
}
