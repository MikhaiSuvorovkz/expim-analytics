import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { ArrowLeftRight, CalendarDays, CheckCircle2, ChevronDown, CircleHelp,
  LayoutDashboard, Package, Plus, RefreshCw, Store } from 'lucide-react'
import { cn } from './lib/utils'
import type { Filters, Overview } from '../../shared/contracts'
import { Logo, pages, range, type Page, type Panel } from './common'
import { Dashboard } from './Dashboard'
import { Operations, Report } from './Tables'
import { Drawer } from './Drawer'
import './styles.css'
import './dialog.css'

const icons = [LayoutDashboard, Package, Store, ArrowLeftRight]

function App() {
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
    fetch('/api/analytics/overview?' + params, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error()
        return res.json()
      })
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

  const bounds = { from: filters.from || data?.first || '', to: filters.to || data?.last || '' }
  const view = data && { data, open }
  return <div className="shell">
    <aside>
      <Logo/>
      <nav aria-label="Разделы">
        {pages.map((name, i) => {
          const Icon = icons[i]
          return <button key={name} aria-current={page === name ? 'page' : undefined}
            onClick={() => { setPage(name); window.scrollTo(0,0) }}><Icon size={19}/>{name}</button>
        })}
      </nav>
      <div className="support">
        <button onClick={() => open('help')} disabled={!view || error}><CircleHelp size={18}/>Как считаем</button>
        <button onClick={() => refresh(n => n + 1)} disabled={loading} aria-label="Обновить данные" title="Обновить данные">
          <RefreshCw size={16} className={loading ? 'spin' : ''}/>{error || !time ? 'Обновить' : 'Обновлено в ' + time}
        </button>
      </div>
    </aside>
    <main>
      <header>
        <h1>{page}</h1>
        <div className="filters">
          <button className={cn('control', filters.from && 'selected')} disabled={!data}
            onClick={() => open('dates')}><CalendarDays size={17}/>{range(bounds.from, bounds.to)}<ChevronDown size={15}/></button>
          <div className="market-filter">
            <button className={cn('control', filters.markets && 'selected')} disabled={!data?.markets.length}
              title={filters.markets?.join(', ')} onClick={() => open('markets')}>
              <Store size={17}/><span>{!filters.markets ? 'Все площадки' : filters.markets.length === 1
                ? filters.markets[0] : 'Площадки · ' + filters.markets.length}</span><ChevronDown size={15}/>
            </button>
          </div>
        </div>
        <button className="primary" disabled={loading || error} onClick={() => open('new')}><Plus size={19}/>Операция</button>
      </header>
      {error ? <div className="card empty">Не удалось загрузить отчёт.
        <button className="link" onClick={() => refresh(n => n + 1)}>Повторить</button></div> :
        !view ? <div className="empty">Загружаем отчёт…</div> :
        <div className={cn('page', loading && 'loading')} aria-busy={loading}>
          {page === 'Дашборд' && <Dashboard {...view}/>}
          {page === 'Товары' && <Report {...view} catalog="products"/>}
          {page === 'Площадки' && <Report {...view} catalog="marketplaces"/>}
          {page === 'Операции' && <Operations {...view} revision={revision}/>}
        </div>}
      {view && stack.length > 0 && <Drawer {...view} bounds={bounds} productId={productId}
        initialDate={lastDate}
        selected={filters.markets} applyMarkets={markets => update({ ...filters, markets })}
        panel={stack.at(-1)!} close={close} back={stack.length > 1 ? () => setStack(s => s.slice(0,-1)) : undefined}
        apply={dates => { setLastDate(undefined); update({ markets: filters.markets, ...dates }) }}
        created={(catalog, { id, name }, nested) => {
          if (catalog === 'products') setProductId(id)
          if (nested) { refresh(n => n + 1); return }
          const next = { ...filters }
          if (catalog === 'marketplaces' && next.markets) next.markets = [...next.markets, name]
          setNotice(catalog === 'products' ? 'Товар добавлен' : 'Площадка добавлена')
          update(next)
        }}
        saved={entry => {
          setProductId(entry.productId)
          setLastDate(entry.date)
          const next = { ...filters }
          if ((next.from && entry.date < next.from) || (next.to && entry.date > next.to)) {
            delete next.from; delete next.to
          }
          if (entry.kind === 'sale' && next.markets && !next.markets.includes(entry.marketplace)) delete next.markets
          const changed = Object.keys(next).length < Object.keys(filters).length
          setNotice('Операция сохранена' + (changed ? ' · Фильтры расширены' : ''))
          update(next)
          refresh(n => n + 1)
        }}/>}
      {notice && <div className="notice" role="status"><CheckCircle2 size={18}/>{notice}</div>}
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
