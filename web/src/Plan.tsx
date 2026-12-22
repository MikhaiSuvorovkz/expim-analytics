import { Plus } from 'lucide-react'
import type { StockItem } from '../../shared/contracts'
import { plan, type Order } from '../../shared/plan'
import { Arrow, Days, Empty, ProductName, date, days, money, productOf, rate, useDays, type View } from './common'

export function Plan({ items, on, open }: Pick<View, 'open'> & { items: StockItem[]; on: string }) {
  const [lead, setLead] = useDays('plan-lead', 14)
  const [reserve, setReserve] = useDays('plan-reserve', 30)
  const orders = plan(items, on, lead, reserve)
  const now = orders.filter(o => o.by === on)
  return <section className="card report">
    <div className="section-top"><h2>План закупок</h2>
      <Days label="Везут" presets={[7, 14, 30]} value={lead} change={setLead}/>
      <Days label="Запас на" presets={[14, 30, 60]} value={reserve} change={setReserve}/></div>
    <div className="scroll"><table className="plan">
      <thead><tr><th>Товар</th><th>Остаток</th><th>Продажи в день</th><th>Заказать до</th><th>Количество</th><th>Сумма</th><th/></tr></thead>
      <tbody>{orders.map(order => {
        const { item, by, late, quantity, total } = order
        return <tr key={item.id} onClick={() => open({ order })}>
          <td><button><ProductName item={item}/></button></td>
          <td>{item.stock} шт.</td><td>{item.perDay.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}</td>
          <td>{by === on ? <span className={'pill ' + (late ? 'red' : 'amber')}>{late ? 'Срочно' : 'Сегодня'}</span> : date(by)}</td>
          <td><b>{quantity} шт.</b></td><td>{money(total)}</td><td><Arrow/></td>
        </tr>
      })}</tbody>
    </table></div>
    {!orders.length && <Empty text="За последние 30 дней не было продаж, заказывать пока нечего"/>}
    <div className="table-note">{now.length > 0 && <>Сегодня нужно заказать на <b>{money(now.reduce((sum, o) => sum + o.total, 0))}</b>. </>}
      Нажмите на товар, чтобы увидеть расчёт. «Срочно» — товар закончится раньше, чем приедет новая партия.</div>
  </section>
}

const units = (n: number) => n + '\u00a0шт.'
// Тот же расчёт словами: на сколько хватит, когда и сколько заказать.
export function OrderDetail({ order, data, open, can }: View & { order: Order }) {
  const { item, on, lead, reserve, lasts, wait, by, late, need, quantity, total } = order
  const { stock, recent } = item
  return <>
    <div className="line sum"><span>{late ? 'Заказать срочно' : wait ? 'Заказать до ' + date(by) : 'Заказать сегодня'}</span><b>{units(quantity)} на {money(total)}</b></div>
    <ol className="reasons">
      <li><b>На сколько хватит товара</b>
        За {days(recent.days)} продали {units(recent.units)}{item.returned > 0 && ' за вычетом возвратов'}, это {rate(item)}. {!stock ? 'На складе ничего не осталось.'
          : <>Осталось {units(stock)}, хватит {lasts ? 'на ' + days(lasts) : 'меньше чем на день'}.</>}</li>
      <li><b>Когда заказать</b>
        Везут {days(lead)}. {!stock ? 'Товара уже нет, поэтому заказать нужно срочно.'
          : late ? 'Товар закончится раньше, чем приедет новый, поэтому заказать нужно срочно.'
          : wait ? <>С заказом можно подождать {days(wait)}, до {date(by)}.</>
          : 'Товара хватит как раз до приезда нового, если заказать сегодня.'}</li>
      <li><b>Сколько заказать</b>
        На {wait > 0 && days(wait) + ' до заказа, '}{days(lead)} доставки и {days(reserve)} запаса нужно {units(need)}
        {stock > 0 && <> Из них {stock} уже есть, поэтому заказать надо {units(quantity)}</>}</li>
      <li><b>Сколько это стоит</b>
        Последняя закупка была по {money(item.lastPrice ?? 0)} за штуку. {units(quantity)} × {money(item.lastPrice ?? 0)} = {money(total)}.</li>
    </ol>
    <p>Когда товар приедет, добавьте поступление, и план пересчитается. О товаре в пути он не знает.</p>
    <div className="actions">
      <button className="link" onClick={() => open(productOf(data, item.id))}>Открыть товар</button>
      {can('operations.create') && <button className="control" onClick={() => open({ add: { productId: item.id, date: on } })}><Plus size={16}/>Добавить поступление</button>}
    </div>
  </>
}
