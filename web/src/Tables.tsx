import { useState } from 'react'
import type { Catalog } from '../../shared/contracts'
import { order } from '../../shared/fifo'
import { ArrowDownLeft, ArrowUpRight, History, Plus, Undo2 } from 'lucide-react'
import { Arrow, Brand, Empty, ProductName, Segments, date, kinds, margin, money, productOf, type View } from './common'

function Totals({ data: { totals: t } }: Pick<View, 'data'>) {
  return <dl className="card catalog-totals">
    <div><dt>Продано</dt><dd>{t.units} шт.{t.returned > 0 && <small>вернули {t.returned}</small>}</dd></div>
    <div><dt>Выручка</dt><dd>{money(t.revenue)}</dd></div>
    <div><dt>Прибыль</dt><dd className={t.profit < 0 ? 'loss' : t.profit > 0 ? 'gain' : ''}>{money(t.profit)}</dd></div>
    <div><dt>Маржинальность</dt><dd>{margin(t)}</dd></div>
  </dl>
}

export function Report({ data, open, can, catalog }: View & { catalog?: Catalog }) {
  const [group, setGroup] = useState(0)
  const stock = catalog === 'products'
  const byMarket = catalog ? catalog === 'marketplaces' : group === 1
  const rows = byMarket ? data.channels : data.products
  return <>
    {catalog && <Totals data={data}/>}
    <section className="card report">
      <div className="section-top">
        {catalog ? <>
          <h2>{stock ? 'Остатки и прибыльность' : 'Показатели площадок'}</h2>
          {can('catalog.create') && <button className="primary" onClick={() => open(catalog)}><Plus size={17}/>
            {stock ? 'Добавить товар' : 'Добавить площадку'}
          </button>}
        </> : <>
          <h2>Прибыльность</h2>
          <Segments labels={['По товарам', 'По площадкам']} value={group} change={setGroup}/>
        </>}
      </div>
      <div className="scroll"><table className={stock ? 'inventory' : 'ranking'}>
        <thead><tr><th>{byMarket ? 'Площадка' : 'Товар'}</th>
          {stock && <th>Общий склад</th>}
          <th>Продано</th><th>Выручка</th><th>Себестоимость</th><th>Расходы</th><th>Прибыль</th><th>Маржинальность</th><th/></tr></thead>
        <tbody>{rows.map(row => <tr key={'id' in row ? row.id : row.marketplace} onClick={() => open(row)}>
          <td><button>{'id' in row ? <ProductName item={row}/> : <Brand market={row.marketplace}/>}</button>
            {stock && 'id' in row && <small className="mobile-stock">Остаток · {row.stock} шт.</small>}
          </td>
          {stock && 'id' in row && <td>{row.stock} шт.<small>{money(row.value)}</small></td>}
          <td>{row.units} шт.{row.returned > 0 && <small>вернули {row.returned}</small>}</td><td>{money(row.revenue)}</td><td>{money(row.cost)}</td><td>{money(row.expenses)}</td>
          <td className={row.profit < 0 ? 'loss' : row.profit > 0 ? 'gain' : ''}>{money(row.profit)}</td>
          <td><span className={'pill ' + (row.profit < 0 ? 'red' : row.profit > 0 ? 'green' : '')}>{margin(row)}</span></td>
          <td><Arrow/></td>
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <Empty/>}
      {stock && <div className="table-note"><button className="stock-total" onClick={() => open('value')}>
        Общий склад · {data.totals.stock} шт. на {money(data.totals.value)}<Arrow/></button>
        Остатки на конец периода учитывают все площадки. Нажмите на товар, чтобы увидеть партии и списания FIFO.
      </div>}
      {catalog === 'marketplaces' && <div className="table-note">Выберите площадку, чтобы посмотреть расходы и продажи по товарам.</div>}
    </section>
  </>
}

export const icons = { receipt: ArrowDownLeft, sale: ArrowUpRight, return: Undo2 }
export function Operations({ data, open, revision }: View & { revision: number }) {
  const [type, setType] = useState(0)
  const [id, setId] = useState(0)
  const [savedRevision, setRevision] = useState(revision)
  if (revision !== savedRevision) {
    setRevision(revision); setType(0); setId(0)
  }
  const lines = [...data.receipts, ...data.sales, ...data.returns]
    .filter(r => (!type || r.kind === (['receipt', 'sale', 'return'] as const)[type - 1]) && (!id || r.productId === id))
    .sort((a, b) => order(b, a))
  return <section className="card report">
    <div className="section-top">
      <Segments labels={['Все', 'Поступления', 'Продажи', 'Возвраты']} value={type} change={setType}/>
      <div className="limit"><select className="control" value={id} aria-label="Товар" onChange={e => setId(Number(e.target.value))}>
        <option value={0}>Все товары</option>
        {data.products.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
      </select>
      <button className="control" onClick={() => open('changes')}><History size={16}/>Журнал изменений</button></div>
    </div>
    <div className="scroll"><table className="journal">
      <thead><tr><th>Тип операции</th><th>Дата</th><th>Товар</th><th>Площадка</th><th>Кол-во</th><th>Цена за шт.</th><th>Сумма</th><th>Расходы</th><th>Прибыль</th><th/></tr></thead>
      <tbody>{lines.map(row => {
        const market = row.kind === 'receipt' ? undefined : row
        const Icon = icons[row.kind]
        return <tr key={row.kind + row.id} onClick={() => open(row)}>
          <td><button className={'type ' + row.kind}><Icon size={17}/>
            <span>{kinds[row.kind]}
              <small>{date(row.date)}{market && ' · ' + market.marketplace}</small>
            </span>
          </button></td>
          <td>{date(row.date)}</td><td className="journal-name" title={productOf(data,row.productId).name}>{productOf(data,row.productId).name}</td>
          <td>{market ? <Brand market={market.marketplace}/> : '—'}</td>
          <td>{row.quantity}</td><td>{money(row.price)}</td><td>{money(market?.revenue ?? row.quantity * row.price)}</td>
          <td>{market ? money(market.expenses) : '—'}</td>
          <td className={!market ? '' : market.profit < 0 ? 'loss' : 'gain'}>{market ? money(market.profit) : '—'}</td><td><Arrow/></td>
        </tr>
      })}</tbody>
    </table></div>
    {!lines.length && <Empty text="Нет операций по этим фильтрам"/>}
    <div className="table-note">Поступления относятся к общему складу. Фильтр площадки действует на продажи и возвраты. Чтобы оформить возврат, откройте продажу.</div>
  </section>
}
