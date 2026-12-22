import { useState, type FormEvent } from 'react'
import { api, failure } from './api'
import { Logo } from './common'

export function Login({ entered }: { entered: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api('/api/access/login', { method: 'POST', body: Object.fromEntries(form) })
      entered()
    } catch (err) {
      setError(failure(err, 'Нет ответа сервера'))
    } finally { setBusy(false) }
  }
  return <div className="login">
    <Logo/>
    <form className="card" onSubmit={submit}>
      <h1>Вход</h1>
      <label>Логин<input name="login" required autoFocus autoComplete="username" autoCapitalize="none"/></label>
      <label>Пароль<input name="password" type="password" required autoComplete="current-password"/></label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Входим…' : 'Войти'}</button>
      <p>Учётные записи для знакомства с прототипом указаны в README.</p>
    </form>
  </div>
}
