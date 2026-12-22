import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { minPassword, permissions, type Account, type Permission, type Role } from '../../shared/contracts'
import { api, failure } from './api'
import { Arrow } from './common'
import { Modal } from './Modal'
import { Picker } from './Picker'

type Data = { users: Account[]; roles: Role[] }
type Editing = 'user' | 'role' | Account

function UserForm({ user, roles, done, busy, setBusy }: {
  user?: Account; roles: Role[]; done: () => void; busy: boolean; setBusy: (busy: boolean) => void
}) {
  const [error, setError] = useState('')
  const [roleId, setRole] = useState(user?.roleId ?? roles.find(r => !r.permissions.includes('users.manage'))?.id)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const body = { name: form.get('name'), login: form.get('login'), password: form.get('password'),
      roleId, active: form.get('active') === 'on' }
    setBusy(true)
    setError('')
    try {
      await api('/api/access/users' + (user ? '/' + user.id : ''), { method: user ? 'PUT' : 'POST', body })
      done()
    } catch (err) {
      setError(failure(err, 'Нет ответа сервера. Проверьте список перед повторной отправкой.'))
    } finally { setBusy(false) }
  }
  return <form onSubmit={submit} data-guard>
    <div className="fields">
      <label>Имя<input name="name" required maxLength={80} defaultValue={user?.name}/></label>
      <label>Логин<input name="login" required maxLength={40} defaultValue={user?.login} disabled={!!user} autoComplete="off" autoCapitalize="none"/></label>
      <div className="field">Роль<Picker label="Роль" options={roles} value={roleId} choose={setRole}/></div>
      <label>{user ? 'Новый пароль' : 'Пароль'}<input name="password" type="password" required={!user} minLength={minPassword}
        autoComplete="new-password" placeholder={user ? 'Оставить прежний' : 'Не короче ' + minPassword + ' символов'}/></label>
    </div>
    {user && <label className="check"><input type="checkbox" name="active" defaultChecked={user.active}/>Доступ открыт</label>}
    {user && <p>Если закрыть доступ или сменить пароль, пользователь сразу выйдет из системы. Его операции и история исправлений сохранятся.</p>}
    {error && <p role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Сохраняем…' : user ? 'Сохранить' : 'Добавить пользователя'}</button>
  </form>
}

function RoleForm({ done, busy, setBusy }: { done: () => void; busy: boolean; setBusy: (busy: boolean) => void }) {
  const [error, setError] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const name = new FormData(e.currentTarget).get('name')
    setBusy(true)
    setError('')
    try {
      await api('/api/access/roles', { method: 'POST', body: { name } })
      done()
    } catch (err) {
      setError(failure(err, 'Нет ответа сервера. Проверьте список перед повторной отправкой.'))
    } finally { setBusy(false) }
  }
  return <form onSubmit={submit}>
    <label>Название роли<input name="name" required maxLength={40} placeholder="Например, кладовщик"/></label>
    <p>Новая роль может только смотреть отчёты. Остальные права отметьте в таблице.</p>
    {error && <p role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Сохраняем…' : 'Добавить роль'}</button>
  </form>
}

export function Users({ me, changed }: { me: number; changed: () => void }) {
  const [data, setData] = useState<Data>()
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<Editing>()
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api<Data>('/api/access/users')
    .then(setData, err => setError(failure(err, 'Не удалось загрузить пользователей'))), [])
  useEffect(() => { void load() }, [load])

  // После правки обновляем и собственные права, они могли измениться.
  async function refresh() {
    setEditing(undefined)
    await load()
    changed()
  }
  async function toggle(role: Role, permission: Permission) {
    const next = role.permissions.includes(permission)
      ? role.permissions.filter(p => p !== permission) : [...role.permissions, permission]
    setBusy(true)
    setError('')
    try {
      await api('/api/access/roles/' + role.id, { method: 'PUT', body: { permissions: next } })
      await refresh()
    } catch (err) {
      setError(failure(err, 'Нет ответа сервера. Обновите страницу и проверьте права.'))
    } finally { setBusy(false) }
  }
  if (!data) return <div className="card empty">{error || 'Загружаем пользователей…'}</div>
  const { users, roles } = data
  const user = typeof editing === 'object' ? editing : undefined
  return <>
    <section className="card report">
      <div className="section-top"><h2>Пользователи</h2>
        <button className="primary" onClick={() => setEditing('user')}><Plus size={17}/>Добавить пользователя</button></div>
      <div className="scroll"><table className="people">
        <thead><tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Доступ</th><th/></tr></thead>
        <tbody>{users.map(u => <tr key={u.id} onClick={() => setEditing(u)}>
          <td><button>{u.name}{u.id === me && <span className="muted">это вы</span>}</button></td>
          <td>{u.login}</td><td>{roles.find(r => r.id === u.roleId)?.name}</td>
          <td><span className={'pill ' + (u.active ? 'green' : 'red')}>{u.active ? 'Открыт' : 'Закрыт'}</span></td><td><Arrow/></td>
        </tr>)}</tbody>
      </table></div>
    </section>
    <section className="card report">
      <div className="section-top"><h2>Права ролей</h2>
        <button className="control" onClick={() => setEditing('role')}><Plus size={17}/>Добавить роль</button></div>
      {error && <p role="alert" className="inset">{error}</p>}
      <div className="scroll"><table className="rights">
        <thead><tr><th>Что разрешено</th>{roles.map(r => <th key={r.id}>{r.name}</th>)}</tr></thead>
        <tbody>
          <tr><td>Смотреть отчёты и операции</td>{roles.map(r => <td key={r.id}>
            <input type="checkbox" checked disabled aria-label={r.name + ' · Смотреть отчёты и операции'}/></td>)}</tr>
          {(Object.keys(permissions) as Permission[]).map(p => <tr key={p}><td>{permissions[p]}</td>
            {roles.map(r => <td key={r.id}><input type="checkbox" checked={r.permissions.includes(p)} disabled={busy}
              aria-label={r.name + ' · ' + permissions[p]} onChange={() => void toggle(r, p)}/></td>)}</tr>)}
        </tbody>
      </table></div>
      <div className="table-note">Галочка действует сразу для всех пользователей с этой ролью. Права проверяет сервер.</div>
    </section>
    {editing && <Modal title={user ? user.name : editing === 'user' ? 'Новый пользователь' : 'Новая роль'} busy={busy}
      close={() => setEditing(undefined)}>
      {editing === 'role' ? <RoleForm done={() => void refresh()} busy={busy} setBusy={setBusy}/>
        : <UserForm user={user} roles={roles} done={() => void refresh()} busy={busy} setBusy={setBusy}/>}
    </Modal>}
  </>
}
