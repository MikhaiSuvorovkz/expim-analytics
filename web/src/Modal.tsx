import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, X } from 'lucide-react'

type Props = {
  title: string
  busy?: boolean
  close: () => void
  back?: () => void
  nested?: boolean // «Назад» возвращает к той же форме, введённые данные сохраняются
  ref?: RefObject<HTMLDialogElement | null>
  children: ReactNode
}

// Окно по центру поверх затемнённой страницы. Закрывается крестиком, Esc или нажатием мимо окна.
export function Modal({ title, busy = false, close, back, nested, ref, children }: Props) {
  const own = useRef<HTMLDialogElement>(null)
  const dialog = ref ?? own
  const dirty = useRef(false)
  const pressed = useRef(false)
  const [leaving, setLeaving] = useState<() => void>()
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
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
  const goBack = back && (() => nested ? back() : leave(back))
  return <dialog ref={dialog} aria-labelledby="drawer-title"
    onCancel={e => { e.preventDefault(); if (!busy) (goBack ?? (() => leave(close)))() }}
    onPointerDown={e => { pressed.current = e.target === e.currentTarget && outside(e) }}
    onClick={e => { if (pressed.current && e.target === e.currentTarget && outside(e)) leave(close); pressed.current = false }}
    onChange={e => { if ((e.target as Element).closest('form[data-guard]')) dirty.current = true }}
    onClickCapture={e => { if ((e.target as Element).closest('form[data-guard] :is(.picker-options, .remove)')) dirty.current = true }}>
    <div className="drawer-header">
      {goBack && <button className="icon-button" aria-label="Назад" disabled={busy} onClick={goBack}><ArrowLeft size={20}/></button>}
      <h2 id="drawer-title" tabIndex={-1}>{title}</h2>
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
