import type pg from 'pg'
import type { ExpenseKey, Input } from '../../shared/contracts'
import type { Incoming } from './adapters'
import { Refusal } from './http'
import { exclusive, find, receive, settle } from './imports'
import { journal, save, snapshot, type Row } from './store'

// Примеры для «Сверки»: операции площадок и ручные правки, из-за которых учёт с ними расходится. Суммы в рублях.
type Item = 'A' | 'B' | 'new'
type Fields = {
  item: Item; day: number; quantity?: number; price: number
  costs: [commission: number, logistics: number] // у возврата — возвращённая комиссия и обратная логистика
  good?: boolean
}
type Example = Fields & {
  id: string
  returned?: true // возврат по продаже с тем же номером
  edit?: Partial<Fields> | 'delete' // что потом сделали в учёте
  update?: Partial<Fields> // что после этого прислала площадка
  kept?: true // расхождение решили оставить
}
const examples: Record<'Ozon' | 'WB', Example[]> = {
  Ozon: [
    { id: '0148-2093-1', item: 'A', day: 12, price: 1500, costs: [150, 55] },
    { id: '0151-6620-1', item: 'A', day: 14, price: 1500, costs: [180, 65], edit: { costs: [150, 50] } },
    { id: '0152-1174-1', item: 'B', day: 15, price: 1200, costs: [120, 60], edit: { price: 1100 }, kept: true },
    { id: '0153-8041-1', item: 'B', day: 16, quantity: 3, price: 1200, costs: [360, 150], edit: { day: 15, quantity: 2, costs: [240, 150] } },
    { id: '0153-8877-1', item: 'B', day: 16, quantity: 2, price: 1200, costs: [240, 110] },
    { id: '0153-8877-1', returned: true, item: 'B', day: 19, price: 1200, costs: [120, 120], edit: { day: 20, costs: [120, 80] } },
    { id: '0155-3302-1', item: 'A', day: 18, price: 1550, costs: [155, 60], edit: { item: 'B', price: 1500 }, update: { costs: [232, 60] } },
    { id: '0156-4419-1', item: 'new', day: 19, price: 2400, costs: [240, 90] },
    { id: '0157-9035-1', item: 'B', day: 20, price: 1200, costs: [120, 60], edit: 'delete' },
    { id: '0158-2716-1', item: 'A', day: 21, price: 1500, costs: [150, 60] },
    { id: '0159-5508-1', item: 'B', day: 22, price: 1200, costs: [120, 55] },
  ],
  WB: [
    { id: 'd51.k4m9a2', item: 'A', day: 14, price: 1500, costs: [225, 50], edit: { price: 1400 } },
    { id: 'd52.p7c3x8', item: 'B', day: 15, quantity: 2, price: 1200, costs: [240, 90], edit: { quantity: 1, costs: [120, 45] } },
    { id: 'd53.t1v6h5', item: 'A', day: 16, price: 1500, costs: [225, 50], edit: { day: 17, costs: [150, 50] } },
    { id: 'd54.e8n2q7', item: 'B', day: 17, price: 1250, costs: [125, 60], edit: { item: 'A' } },
    { id: 'd55.w5g1z4', item: 'B', day: 18, price: 1350, costs: [135, 60], edit: { price: 1300 }, update: { costs: [202, 110] } },
    { id: 'd55.y3j7s6', item: 'A', day: 18, quantity: 2, price: 1450, costs: [290, 100] },
    { id: 'd55.y3j7s6', returned: true, item: 'A', day: 20, price: 1450, costs: [145, 70], good: false, edit: { good: true } },
    { id: 'd56.b9r4u1', item: 'B', day: 19, price: 1300, costs: [130, 60], edit: 'delete' },
    { id: 'd57.f2l8d3', item: 'new', day: 20, price: 990, costs: [99, 55] },
    { id: 'd58.n6k5c9', item: 'B', day: 21, price: 1200, costs: [120, 60] },
    { id: 'd58.a3x7m2', item: 'A', day: 21, quantity: 2, price: 1450, costs: [290, 110] },
    { id: 'd59.h1t4p8', item: 'A', day: 22, price: 1500, costs: [225, 50] },
  ],
}
const articles: Record<'Ozon' | 'WB', Record<Item, [sku: string, title: string]>> = {
  Ozon: { A: ['1457021', 'Товар А'], B: ['1457022', 'Товар Б'], new: ['1457090', 'Плед 150×200'] },
  WB: { A: ['218847300', 'TOVAR-A'], B: ['218847302', 'TOVAR-B'], new: ['218847390', 'TERMO-450'] },
}
// Партии для примеров приходят позже операций из задания и имитации, поэтому прежняя себестоимость не меняется.
const stock = { date: '2026-12-14', quantity: 15, prices: { A: 100000, B: 60000 } }

const date = (day: number) => '2026-12-' + day
const externalId = ({ id, returned }: Example) => returned ? id + ':return' : id
const items = (returned: boolean | undefined, [commission, logistics]: Fields['costs']): Partial<Record<ExpenseKey, number>> =>
  returned ? { commission: -commission * 100, return_logistics: logistics * 100 } : { commission: commission * 100, logistics: logistics * 100 }

function incoming(example: Example, [sku, title]: [string, string]): Incoming {
  const { id, returned, day, quantity = 1, price, costs, good = true } = example
  return { externalId: externalId(example), kind: returned ? 'return' : 'sale', saleId: id, sku, title, date: date(day), quantity, price: price * 100,
    good, items: items(returned, costs) }
}

export function addExamples(db: pg.Pool, userId: number) {
  return exclusive(db, async client => {
    const load = (await client.query<{ id: number | null }>('SELECT max(id) AS id FROM imports')).rows[0].id
    if (!load) throw new Refusal(409, 'Сначала нажмите «Загрузить» хотя бы один раз.')
    const list = Object.entries(examples).flatMap(([market, rows]) => rows.map(example => ({ market: market as keyof typeof examples, example })))
    if ((await client.query('SELECT 1 FROM source_operations WHERE external_id = ANY($1) LIMIT 1', [list.map(({ example }) => example.id)])).rowCount) {
      throw new Refusal(409, 'Примеры уже добавлены.')
    }
    const found = (await client.query<{ id: number; name: string }>("SELECT id, name FROM products WHERE name IN ('Товар А', 'Товар Б')")).rows
    const product = (item: Item) => found.find(p => p.name === (item === 'A' ? 'Товар А' : 'Товар Б'))?.id
    const [a, b] = [product('A'), product('B')]
    if (!a || !b) throw new Refusal(409, 'Для примеров нужны «Товар А» и «Товар Б».')
    const types = new Map((await client.query<{ id: number; key: ExpenseKey }>(
      'SELECT id, legacy_key AS key FROM expense_types WHERE legacy_key IS NOT NULL')).rows.map(t => [t.key, t.id]))

    await save(client, [[a, stock.prices.A], [b, stock.prices.B]].map(([productId, price]): Row =>
      ({ kind: 'receipt', after: { kind: 'receipt', productId, date: stock.date, quantity: stock.quantity, price } })), userId)
    for (const market of ['Ozon', 'WB'] as const) for (const item of ['A', 'B'] as const) {
      await client.query('INSERT INTO listings (marketplace, sku, title, product_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [market, ...articles[market][item], product(item)])
    }
    const send = async (market: keyof typeof examples, example: Example) => {
      const data = incoming(example, articles[market][example.item])
      await receive(client, load, market, { incoming: data, raw: data })
    }
    for (const { market, example } of list) await send(market, example)
    await settle(client, userId)

    for (const { market, example } of list) {
      const { edit, returned } = example
      if (!edit) continue
      const kind = returned ? 'return' : 'sale'
      const { rows: [{ id }] } = await client.query<{ id: number }>(
        'SELECT operation_id AS id FROM source_operations WHERE marketplace = $1 AND external_id = $2', [market, externalId(example)])
      const before = snapshot(find(await journal(client), { kind, operationId: id })!)
      const after = edit === 'delete' ? null : {
        ...before,
        ...edit.day && { date: date(edit.day) },
        ...edit.quantity && { quantity: edit.quantity },
        ...edit.price && { price: edit.price * 100 },
        ...edit.item && { productId: product(edit.item) },
        ...edit.good !== undefined && { good: edit.good },
        ...edit.costs && { items: Object.entries(items(returned, edit.costs)).map(([key, amount]) => ({ typeId: types.get(key as ExpenseKey)!, amount })) },
      } as Input
      await save(client, [{ kind, id, after }], userId)
    }
    for (const { market, example } of list) if (example.update) await send(market, { ...example, ...example.update })
    await settle(client, userId)
    await client.query("UPDATE source_operations SET status = 'kept' WHERE external_id = ANY($1)",
      [list.filter(({ example }) => example.kept).map(({ example }) => example.id)])
    return list.length
  })
}
