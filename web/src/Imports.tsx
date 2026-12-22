import { useEffect, useState } from 'react'
import { CheckCircle2, CloudDownload, RotateCcw, TriangleAlert } from 'lucide-react'
import type { ImportLine, ImportReport, Imports as State, SourceLine, SourceStatus } from '../../shared/contracts'
import { api, failure } from './api'
import { Brand, Empty, date, kinds, money, plural, type View } from './common'
import { Diff } from './History'
import { Modal } from './Modal'

const url = '/api/operations/imports'
const labels: Record<SourceStatus, string> = {
  applied: 'Учтено', kept: 'Оставлено как в учёте', sku: 'Неизвестный артикул', sale: 'Нет продажи',
  stock: 'Не хватает товара', manual: 'Исправлено вручную', error: 'Нельзя учесть',
}
type Act = (path: string, body?: object) => Promise<void>

function Line({ line: l }: { line: SourceLine }) {
  return <span className="source"><b>{kinds[l.kind]}</b> <Brand market={l.marketplace}/> <span className={'pill ' + (l.status === 'applied' ? 'green' : 'amber')}>{labels[l.status]}</span>
    <small>{date(l.date)} · {l.title}, артикул {l.sku} · {l.quantity} шт. · к выплате {money(l.payout)}</small></span>
}

function Decision({ line, data, can, busy, act }: Pick<View, 'data' | 'can'> & { line: SourceLine; busy: boolean; act: Act }) {
  const [productId, setProduct] = useState(0)
  const { marketplace, externalId, sku, status } = line
  return <div className="decision">
    <span><Line line={line}/>{status !== 'sku' && <small className="note">{line.note}</small>}</span>
    {status === 'sku' && can('imports.run') && <div className="actions">
      <select className="control" aria-label={'Товар для артикула ' + sku} value={productId} onChange={e => setProduct(Number(e.target.value))}>
        <option value={0}>Какой это товар?</option>{data.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <button className="primary" disabled={busy || !productId} onClick={() => void act('/listings', { marketplace, sku, productId })}>Связать</button>
    </div>}
    {status === 'manual' && can('operations.edit') && <div className="actions">
      <button className="control" disabled={busy} onClick={() => void act('/resolve', { marketplace, externalId, accept: false })}>Оставить как есть</button>
      <button className="primary" disabled={busy} onClick={() => void act('/resolve', { marketplace, externalId, accept: true })}>Взять с площадки</button>
    </div>}
    {status === 'stock' && <small className="note">Добавьте поступление и повторите загрузку.</small>}
  </div>
}

function Change({ line: l, data }: { line: ImportLine; data: View['data'] }) {
  return <div className="change">
    <Line line={l}/>
    <time>{l.operationId ? '№' + l.operationId : ''}</time>
    {l.before && l.after && l.status === 'applied' && <Diff before={l.before} after={l.after} data={data}/>}
    {l.status !== 'applied' && <span>{l.note}</span>}
  </div>
}
function Report({ report: r, data, open }: { report: ImportReport; data: View['data']; open: boolean }) {
  const difference = r.profit.after - r.profit.before
  return <details className="load" open={open}>
    <summary><b>{new Date(r.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}</b><span className="muted">{r.user}</span>
      <span className="counts"><span>Новых <b>{r.added}</b></span><span>Изменено <b>{r.changed}</b></span><span>Повторов <b>{r.repeated}</b></span></span></summary>
    <div className="line sum"><span>Прибыль за всё время {difference !== 0 && <>· было {money(r.profit.before)}</>}</span>
      <b>{money(r.profit.after)}{difference !== 0 && <small className={difference > 0 ? 'gain' : 'loss'}> {difference > 0 && '+'}{money(difference)}</small>}</b></div>
    {!r.lines.length && <p>Все операции уже есть в учёте. Ничего не задвоилось и не изменилось.</p>}
    {r.lines.map(line => <Change key={line.marketplace + line.externalId} line={line} data={data}/>)}
  </details>
}

// Загрузка операций с площадок: повторы, изменения задним числом, неизвестные артикулы и сверка.
export function Imports({ data, can, revision, changed }: Pick<View, 'data' | 'can'> & { revision: number; changed: (message: string) => void }) {
  const [state, setState] = useState<State>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [asking, ask] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    api<State>(url, { signal: controller.signal })
      .then(setState)
      .catch(err => { if (!controller.signal.aborted) setError(failure(err, 'Не удалось получить данные загрузок')) })
    return () => controller.abort()
  }, [revision])

  async function act(path: string, body?: object, done = 'Готово, отчёты пересчитаны') {
    setBusy(true)
    setError('')
    try {
      await api(url + path, { method: 'POST', body: body ?? {} })
      ask(false)
      changed(done)
    } catch (err) {
      ask(false)
      setError(failure(err, 'Нет ответа сервера. Обновите страницу и проверьте историю загрузок.'))
    } finally { setBusy(false) }
  }
  if (!state) return error ? <div className="card empty">{error}</div> : <div className="empty">Загружаем…</div>
  const { waiting, sources, log } = state
  return <>
    <section className="card load-card">
      <div className="section-top"><h2>Ozon и Wildberries</h2><span className="pill amber">Имитация кабинетов</span></div>
      <p>Каждая загрузка показывает следующий день на площадках. Отчёты за разные дни перекрываются, поэтому старые операции приходят снова.
        Система узнаёт их по номеру и не задваивает.</p>
      <div className="next"><span><small>При следующей загрузке</small>{state.next}</span>
        {can('imports.run') && <button className="primary" disabled={busy} onClick={() => void act('', undefined, 'Загрузка завершена')}>
          <CloudDownload size={18}/>{busy ? 'Загружаем…' : 'Загрузить'}</button>}</div>
      {error && <p role="alert">{error}</p>}
    </section>
    {waiting.length > 0 && <section className="card load-card">
      <div className="section-top"><h2>Ждут решения · {waiting.length}</h2></div>
      <p>Пока {plural(waiting.length, 'эта операция не учтена', 'эти операции не учтены', 'эти операции не учтены')}, прибыль и остатки неполные.</p>
      {waiting.map(line => <Decision key={line.marketplace + line.externalId} {...{ line, data, can, busy }} act={act}/>)}
    </section>}
    {log.length > 0 && <section className="card load-card">
      <div className="section-top"><h2>Сверка с площадками</h2></div>
      <div className="sources">{sources.map(({ marketplace, theirs, ours }) => {
        const matched = theirs.count === ours.count && theirs.payout === ours.payout
        return <div key={marketplace}>
          <span className="source-name"><Brand market={marketplace}/>
            <span className={'pill ' + (matched ? 'green' : 'red')}>{matched ? <CheckCircle2 size={14}/> : <TriangleAlert size={14}/>}
              {matched ? 'Сходится' : 'Расхождение ' + money(theirs.payout - ours.payout)}</span></span>
          <div className="line"><span>По отчёту площадки · {theirs.count} {plural(theirs.count, 'операция', 'операции', 'операций')}</span><b>{money(theirs.payout)}</b></div>
          <div className="line"><span>В учёте · {ours.count} {plural(ours.count, 'операция', 'операции', 'операций')}</span><b>{money(ours.payout)}</b></div>
        </div>
      })}</div>
      <p>Сравниваем сумму к выплате: выручка минус возвраты и удержания. Рекламу и операции, внесённые вручную, не учитываем.</p>
    </section>}
    <section className="card load-card">
      <div className="section-top"><h2>История загрузок</h2>
        {log.length > 0 && can('operations.delete') && <button className="control" disabled={busy} onClick={() => ask(true)}><RotateCcw size={16}/>Начать заново</button>}</div>
      {!log.length && <Empty text="Загрузок пока не было"/>}
      {log.map((report, i) => <Report key={report.id} report={report} data={data} open={!i}/>)}
    </section>
    {asking && <Modal title="Начать заново" busy={busy} close={() => ask(false)}>
      <p>Все операции, загруженные с площадок, и возвраты по ним удалятся. Записи, внесённые вручную, останутся.
        Следующая загрузка снова начнётся с первого дня.</p>
      <button className="primary danger wide" disabled={busy} onClick={() => void act('/reset', undefined, 'Загруженные операции удалены')}>
        {busy ? 'Удаляем…' : 'Удалить загруженное'}</button>
    </Modal>}
  </>
}
