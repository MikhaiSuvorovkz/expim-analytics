import { useState } from 'react'
import type { StockItem } from '../../shared/contracts'
import { plan } from '../../shared/plan'
import { Arrow, Empty, ProductName, Segments, date, money } from './common'

const leads = [7, 14, 30]
const reserves = [14, 30, 60]
export function Plan({ items, on, pick }: { items: StockItem[]; on: string; pick: (id: number) => void }) {
  const [lead, setLead] = useState(1)
  const [reserve, setReserve] = useState(1)
  const orders = plan(items, on, leads[lead], reserves[reserve])
  const now = orders.filter(o => o.by === on)
  return <section className="card report">
    <div className="section-top"><h2>План закупок</h2>
      <div className="limit"><span className="muted">Везут</span><Segments labels={leads.map(n => n + ' дн.')} value={lead} change={setLead}/></div>
      <div className="limit"><span className="muted">Запас на</span><Segments labels={reserves.map(n => n + ' дн.')} value={reserve} change={setReserve}/></div></div>
    <div className="scroll"><table className="plan">
      <thead><tr><th>Товар</th><th>Остаток</th><th>Продажи в день</th><th>Заказать до</th><th>Количество</th><th>Сумма</th><th/></tr></thead>
      <tbody>{orders.map(({ item, by, late, quantity, total }) => <tr key={item.id} onClick={() => pick(item.id)}>
        <td><button><ProductName item={item}/></button></td>
        <td>{item.stock} шт.</td><td>{item.perDay.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}</td>
        <td>{by === on ? <span className={'pill ' + (late ? 'red' : 'amber')}>{late ? 'Срочно' : 'Сегодня'}</span> : date(by)}</td>
        <td><b>{quantity} шт.</b></td><td>{money(total)}</td><td><Arrow/></td>
      </tr>)}</tbody>
    </table></div>
    {!orders.length && <Empty text="За последние 30 дней не было продаж, заказывать пока нечего"/>}
    <div className="table-note">{now.length > 0 && <>Сегодня нужно заказать на <b>{money(now.reduce((sum, o) => sum + o.total, 0))}</b>. </>}
      Считаем по средним продажам за 30 дней и цене последней закупки. «Срочно» — товар закончится раньше, чем приедет новая партия.</div>
  </section>
}
