import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { ArrowLeftRight, CalendarDays, CheckCircle2, ChevronDown, CircleHelp, CloudDownload,
  LayoutDashboard, LogOut, Package, Plus, RefreshCw, Store, UsersRound, Warehouse as WarehouseIcon } from 'lucide-react'
import { cn } from './lib/utils'
import type { Catalog, Filters, Overview, Permission, User } from '../../shared/contracts'
import { api, ApiError, signedOut } from './api'
import { Logo, pages, range, type Page, type Panel } from './common'
import { Dashboard } from './Dashboard'
import { Operations, Report } from './Tables'
import { Drawer } from './Drawer'
import { Imports } from './Imports'
import { Login } from './Login'
import { Users } from './Users'
import { Warehouse } from './Warehouse'
import './styles.css'
import './dialog.css'

const icons = [LayoutDashboard, Package, WarehouseIcon, Store, ArrowLeftRight, CloudDownload, UsersRound]
const today = () => new Date().toLocaleDateString('sv-SE')

function App({ user, reload, leave }: { user: User; reload: () => void; leave: () => void }) {
  const [page, setPage] = useState<Page>(pages[0])
  const [filters, setFilters] = useState<Filters>({})
  const [data, setData] = useState<Overview>()
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [time, setTime] = useState('')
  const [revision, refresh] = useState(0)
  const [stack, setStack] = useState<Panel[]>([])
  const [lastDate, setLastDate] = useState<string>()
  const [productId, setProductId] = useState<number>()
  const [notice, setNotice] = useState('')
  const open = (panel: Panel) => setStack(s => [...s, panel])
  const close = () => setStack([])
  const update = (next: Filters) => { close(); setLoading(true); setFilters(next) }

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(false)
    const { markets, ...dates } = filters
    const params = new URLSearchParams(dates)
    markets?.forEach(m => params.append('market', m))
    api<Overview>('/api/analytics/overview?' + params, { signal: controller.signal })
      .then(report => {
        if (controller.signal.aborted) return
        setData(report)
        setTime(new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }))
      })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [filters, revision])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice, revision])

  const can = (permission: Permission) => user.permissions.includes(permission)
  const section = page === 'Пользователи' && !can('users.manage') ? pages[0] : page
  // Без фильтра склад показываем на сегодня, а если есть будущие операции — на последнюю из них.
  const current = data && data.last > today() ? data.last : today()
  const on = filters.to ?? current
  const warehouse = section === 'Склад'
  function showDay(day: string) {
    const next: Filters = { ...filters, to: day }
    if (day === current) delete next.to
    if (next.from && next.from > day) delete next.from
    update(next)
  }
  const bounds = { from: filters.from || data?.first || '', to: filters.to || (warehouse ? current : data?.last) || '' }
  const view = data && {
    data, open, can, revision,
    added: (catalog: Catalog, { id }: { id?: number }) => {
      if (catalog === 'products') setProductId(id)
      refresh(n => n + 1)
    },
    changed: (message: string) => { setNotice(message); refresh(n => n + 1) },
  }
  const go = (next: Page) => { setPage(next); window.scrollTo(0,0) }
  return <div className="shell">
    <aside>
      <Logo/>
      <nav aria-label="Разделы">
        {pages.map((name, i) => {
          const Icon = icons[i]
          if (name === 'Пользователи' && !can('users.manage')) return null
          return <button key={name} aria-current={section === name ? 'page' : undefined}
            onClick={() => go(name)}><Icon size={19}/>{name}
            {name === 'Загрузка' && data && data.pending > 0 && <em aria-label={'Ждут решения: ' + data.pending}>{data.pending}</em>}</button>
        })}
      </nav>
      <div className="support">
        <button onClick={() => open('help')} disabled={!view || error}><CircleHelp size={18}/>Как считаем</button>
        <button onClick={() => refresh(n => n + 1)} disabled={loading} aria-label="Обновить данные" title="Обновить данные">
          <RefreshCw size={16} className={loading ? 'spin' : ''}/>{error || !time ? 'Обновить' : 'Обновлено в ' + time}
        </button>
      </div>
      <div className="account"><span><b title={user.name}>{user.name}</b><small>{user.role}</small></span>
        <button onClick={leave} aria-label="Выйти" title="Выйти"><LogOut size={17}/></button></div>
    </aside>
    <main>
      <header>
        <h1>{section}</h1>
        {section !== 'Пользователи' && <>
        {section !== 'Загрузка' && <div className="filters">
          <button className={cn('control', (filters.from || filters.to) && 'selected')} disabled={!data}
            onClick={() => open('dates')}><CalendarDays size={17}/>{range(bounds.from, bounds.to)}<ChevronDown size={15}/></button>
          {!warehouse && <div className="market-filter">
            <button className={cn('control', filters.markets && 'selected')} disabled={!data?.markets.length}
              title={filters.markets?.join(', ')} onClick={() => open('markets')}>
              <Store size={17}/><span>{!filters.markets ? 'Все площадки' : filters.markets.length === 1
                ? filters.markets[0] : 'Площадки · ' + filters.markets.length}</span><ChevronDown size={15}/>
            </button>
          </div>}
        </div>}
        {can('operations.create') && <button className="primary" disabled={loading || error} onClick={() => open('new')}><Plus size={19}/>Операция</button>}
        </>}
      </header>
      {section === 'Пользователи' ? <div className="page"><Users me={user.id} changed={reload}/></div> : error ? <div className="card empty">Не удалось загрузить отчёт.
        <button className="link" onClick={() => refresh(n => n + 1)}>Повторить</button></div> :
        !view ? <div className="empty">Загружаем отчёт…</div> :
        <div className={cn('page', loading && 'loading')} aria-busy={loading}>
          {section === 'Дашборд' && <Dashboard {...view} review={() => go('Загрузка')}/>}
          {section === 'Товары' && <Report {...view} catalog="products"/>}
          {warehouse && <Warehouse {...view} on={on} from={filters.from} current={current}
            setDay={showDay}/>}
          {section === 'Площадки' && <Report {...view} catalog="marketplaces"/>}
          {section === 'Операции' && <Operations {...view}/>}
          {section === 'Загрузка' && <Imports {...view}/>}
        </div>}
      {view && stack.length > 0 && <Drawer {...view} bounds={bounds} productId={productId}
        initialDate={lastDate}
        selected={filters.markets} applyMarkets={markets => update({ ...filters, markets })}
        panel={stack.at(-1)!} close={close} back={stack.length > 1 ? () => setStack(s => s.slice(0,-1)) : undefined}
        apply={dates => { setLastDate(undefined); update({ markets: filters.markets, ...dates }) }}
        created={(catalog, { id, name }) => {
          if (catalog === 'products') setProductId(id)
          const next = { ...filters }
          if (catalog === 'marketplaces' && next.markets) next.markets = [...next.markets, name]
          setNotice(catalog === 'products' ? 'Товар добавлен' : 'Площадка добавлена')
          update(next)
        }}
        removed={() => { setNotice('Операция удалена'); update({ ...filters }); refresh(n => n + 1) }}
        saved={(entry, corrected) => {
          if (entry.kind !== 'return') setProductId(entry.productId)
          setLastDate(entry.date)
          const next = { ...filters }
          if ((next.from && entry.date < next.from) || (next.to && entry.date > next.to)) {
            delete next.from; delete next.to
          }
          if (entry.kind === 'sale' && next.markets && !next.markets.includes(entry.marketplace)) delete next.markets
          const changed = Object.keys(next).length < Object.keys(filters).length
          setNotice((corrected ? 'Операция исправлена' : 'Операция сохранена') + (changed ? ' · Фильтры расширены' : ''))
          update(next)
          refresh(n => n + 1)
        }}/>}
      {notice && <div className="notice" role="status"><CheckCircle2 size={18}/>{notice}</div>}
    </main>
  </div>
}

function Root() {
  const [user, setUser] = useState<User | null | 'error'>()
  const load = () => api<User>('/api/access/me')
    .then(setUser, err => setUser(err instanceof ApiError && err.status === 401 ? null : 'error'))
  useEffect(() => {
    const out = () => setUser(null)
    window.addEventListener(signedOut, out)
    void load()
    return () => window.removeEventListener(signedOut, out)
  }, [])
  if (user === undefined) return null
  if (user === 'error') return <div className="empty">Сервис недоступен.
    <button className="link" onClick={() => void load()}>Повторить</button></div>
  if (!user) return <Login entered={() => void load()}/>
  return <App user={user} reload={() => void load()}
    leave={() => void api('/api/access/logout', { method: 'POST' }).then(() => setUser(null), () => setUser('error'))}/>
}
createRoot(document.getElementById('root')!).render(<Root/>)
