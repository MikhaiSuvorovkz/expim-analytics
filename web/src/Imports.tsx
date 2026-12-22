import { useEffect, useState } from 'react'
import { CloudDownload, RotateCcw } from 'lucide-react'
import type { ImportLine, ImportReport, Imports as State } from '../../shared/contracts'
import { api, failure } from './api'
import { Empty, money, type View } from './common'
import { Decision, importsUrl, SourceRow, useImportAction } from './Decision'
import { Diff } from './History'
import { Modal } from './Modal'
import { Sources } from './Reconciliation'

function Change({ line: l, data }: { line: ImportLine; data: View['data'] }) {
  return <div className="change">
    <SourceRow line={l}/>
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
export function Imports(view: View) {
  const { data, open, can, revision, changed } = view
  const [state, setState] = useState<State>()
  const [failed, setFailed] = useState('')
  const [asking, ask] = useState(false)
  const { busy, error, act } = useImportAction(message => { ask(false); changed(message) })
  useEffect(() => {
    const controller = new AbortController()
    api<State>(importsUrl, { signal: controller.signal })
      .then(setState)
      .catch(err => { if (!controller.signal.aborted) setFailed(failure(err, 'Не удалось получить данные загрузок')) })
    return () => controller.abort()
  }, [revision])

  if (!state) return failed ? <div className="card empty">{failed}</div> : <div className="empty">Загружаем…</div>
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
      <p>Пока решения нет, прибыль и остатки могут отличаться от данных площадки.</p>
      {waiting.map(line => <div className="decision" key={line.marketplace + line.externalId}>
        <span><SourceRow line={line}/>{line.status !== 'sku' && <small className="note">{line.note}</small>}</span>
        <Decision {...view} line={line}/></div>)}
    </section>}
    {log.length > 0 && <section className="card load-card">
      <div className="section-top"><h2>Сверка с площадками</h2></div>
      <p>Сумма к выплате по отчёту площадки и по нашему учёту. Нажмите на площадку, чтобы сравнить операции.</p>
      <Sources sources={sources} open={open}/>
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
      {error && <p role="alert">{error}</p>}
      <button className="primary danger wide" disabled={busy} onClick={() => void act('/reset', undefined, 'Загруженные операции удалены')}>
        {busy ? 'Удаляем…' : 'Удалить загруженное'}</button>
    </Modal>}
  </>
}
