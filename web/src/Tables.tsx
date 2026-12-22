import { useState } from 'react'
import type { Catalog } from '../../shared/contracts'
import { ArrowDownLeft, ArrowUpRight, Plus } from 'lucide-react'
import { Arrow, Brand, Empty, ProductName, date, margin, money, productOf, type View } from './common'

function Segments({ labels, value, change }: { labels: string[]; value: number; change: (n: number) => void }) {
  return <div className="segments">{labels.map((label, i) =>
    <button key={label} aria-pressed={value === i} onClick={() => change(i)}>{label}</button>)}</div>
}

function Totals({ data: { totals: t } }: Pick<View, 'data'>) {
  return <dl className="card catalog-totals">
    <div><dt>Продано</dt><dd>{t.units} шт.</dd></div>
    <div><dt>Выручка</dt><dd>{money(t.revenue)}</dd></div>
    <div><dt>Прибыль</dt><dd className={t.profit < 0 ? 'loss' : t.profit > 0 ? 'gain' : ''}>{money(t.profit)}</dd></div>
    <div><dt>Маржинальность</dt><dd>{margin(t)}</dd></div>
  </dl>
}

export function Report({ data, open, catalog }: View & { catalog?: Catalog }) {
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
          <button className="primary" onClick={() => open(catalog)}><Plus size={17}/>
            {stock ? 'Добавить товар' : 'Добавить площадку'}
          </button>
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
          <td>{row.units} шт.</td><td>{money(row.revenue)}</td><td>{money(row.cost)}</td><td>{money(row.expenses)}</td>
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

export function Operations({ data, open, revision }: View & { revision: number }) {
  const [type, setType] = useState(0)
  const [id, setId] = useState(0)
  const [savedRevision, setRevision] = useState(revision)
  if (revision !== savedRevision) {
    setRevision(revision); setType(0); setId(0)
  }
  const lines = [...(type === 2 ? [] : data.receipts), ...(type === 1 ? [] : data.sales)]
    .filter(r => !id || r.productId === id)
    .sort((a,b) => b.date.localeCompare(a.date) || b.kind.localeCompare(a.kind) || b.id - a.id)
  return <section className="card report">
    <div className="section-top">
      <Segments labels={['Все', 'Поступления', 'Продажи']} value={type} change={setType}/>
      <select className="control" value={id} aria-label="Товар" onChange={e => setId(Number(e.target.value))}>
        <option value={0}>Все товары</option>
        {data.products.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
      </select>
    </div>
    <div className="scroll"><table className="journal">
      <thead><tr><th>Тип операции</th><th>Дата</th><th>Товар</th><th>Площадка</th><th>Кол-во</th><th>Цена за шт.</th><th>Сумма</th><th>Расходы</th><th>Прибыль</th><th/></tr></thead>
      <tbody>{lines.map(row => {
        const sale = row.kind === 'sale'
        return <tr key={row.kind + row.id} onClick={() => open(row)}>
          <td><button className={'type ' + row.kind}>{sale ? <ArrowUpRight size={17}/> : <ArrowDownLeft size={17}/>}
            <span>{sale ? 'Продажа' : 'Поступление'}
              <small>{date(row.date)}{sale && ' · ' + row.marketplace}</small>
            </span>
          </button></td>
          <td>{date(row.date)}</td><td className="journal-name" title={productOf(data,row.productId).name}>{productOf(data,row.productId).name}</td>
          <td>{sale ? <Brand market={row.marketplace}/> : '—'}</td>
          <td>{row.quantity}</td><td>{money(row.price)}</td><td>{money(row.quantity * row.price)}</td>
          <td>{sale ? money(row.expenses) : '—'}</td>
          <td className={!sale ? '' : row.profit < 0 ? 'loss' : 'gain'}>{sale ? money(row.profit) : '—'}</td><td><Arrow/></td>
        </tr>
      })}</tbody>
    </table></div>
    {!lines.length && <Empty text="Нет операций по этим фильтрам"/>}
    <div className="table-note">Поступления относятся к общему складу. Фильтр площадки действует на продажи.</div>
  </section>
}
