import type { ExpenseKey } from '../../shared/contracts'
import { validDate } from '../../shared/contracts'
import { Refusal } from './http'

// Общий вид операции. Дальше адаптера о формате площадки никто не знает.
export type Incoming = {
  externalId: string
  kind: 'sale' | 'return'
  saleId: string // для возврата — номер исходной продажи на площадке
  sku: string
  title: string
  date: string
  quantity: number
  price: number
  good: boolean
  items: Partial<Record<ExpenseKey, number>>
}
export type Loaded = { incoming: Incoming; raw: unknown }
// Источник ответов: сейчас имитация, в рабочей системе — HTTP-клиент с ключом кабинета.
export type Source = (method: string, params: Record<string, number>) => Promise<unknown>
export type Adapter = { marketplace: string; load: (source: Source) => Promise<Loaded[]> }

function kopecks(value: string | number) {
  const amount = Math.round(Number(value) * 100)
  if (!Number.isSafeInteger(amount)) throw new Refusal(502, 'Площадка прислала неверную сумму.')
  return amount
}
function clean(items: Incoming['items']) {
  return Object.fromEntries(Object.entries(items).filter(([, amount]) => amount)) as Incoming['items']
}
// Причину возврата площадка пишет текстом. Спорный случай исправляют в карточке возврата.
const defective = (reason = '') => /брак|дефект|повреж/i.test(reason)
function check({ incoming }: Loaded) {
  const { externalId, sku, date, quantity, price } = incoming
  if (!externalId || !sku || !validDate(date) || !(Number.isInteger(quantity) && quantity > 0) || !(Number.isInteger(price) && price >= 0)) {
    throw new Refusal(502, 'Площадка прислала операцию в неизвестном формате.')
  }
}

// Ozon в 2026 году заменил /v3/finance/transaction/list методами /v1/finance/accrual/*.
// Поля здесь условные: точный ответ новых методов без кабинета не проверить.
type OzonAccrual = {
  posting_number: string; type: 'sale' | 'return'; date: string; sku: number; name: string
  quantity: number; amount: number; services: { name: string; price: number }[]; return_reason?: string
}
type OzonPage = { total: number; accruals: OzonAccrual[] }
const ozonServices: Record<string, ExpenseKey> = {
  commission: 'commission', delivery: 'logistics', return_delivery: 'return_logistics',
}
export const ozon: Adapter = {
  marketplace: 'Ozon',
  async load(source) {
    const rows: OzonAccrual[] = []
    let total = 0
    for (let page = 1; ; page++) {
      const reply = await source('/v1/finance/accrual/postings', { page }) as OzonPage
      total = reply.total
      rows.push(...reply.accruals)
      if (!reply.accruals.length || rows.length >= total) break
    }
    if (rows.length !== total) throw new Refusal(502, 'Ozon прислал не все операции. Повторите загрузку.')
    const loaded = rows.map((raw): Loaded => {
      const items: Incoming['items'] = {}
      for (const { name, price } of raw.services) {
        const key = ozonServices[name]
        if (!key) throw new Refusal(502, 'Ozon прислал неизвестное удержание «' + name + '».')
        items[key] = (items[key] ?? 0) - kopecks(price)
      }
      return { raw, incoming: {
        externalId: raw.type === 'sale' ? raw.posting_number : raw.posting_number + ':return',
        kind: raw.type, saleId: raw.posting_number, sku: String(raw.sku), title: raw.name, date: raw.date.slice(0, 10),
        quantity: raw.quantity, price: Math.abs(kopecks(raw.amount)) / raw.quantity,
        good: !defective(raw.return_reason), items: clean(items),
      } }
    })
    loaded.forEach(check)
    return loaded
  },
}

// POST /api/finance/v1/sales-reports/detailed. Продажа, возврат и доставка приходят отдельными строками с общим srid.
type WbRow = {
  rrdId: number; srid: string; nmId: number; vendorCode: string
  docTypeName: string; sellerOperName: string; quantity: number
  retailPriceWithDisc: string; ppvzSalesCommission: string; deliveryService: string
  returnAmount: number; saleDt: string
}
export const wildberries: Adapter = {
  marketplace: 'WB',
  async load(source) {
    const rows: WbRow[] = []
    for (let rrdId = 0; ;) {
      const page = await source('/api/finance/v1/sales-reports/detailed', { rrdId }) as WbRow[]
      if (!page.length) break
      rows.push(...page)
      rrdId = page.at(-1)!.rrdId
    }
    const reasons = await source('/api/v1/analytics/goods-return', {}) as { srid: string; reason: string }[]
    const loaded = rows.filter(row => row.sellerOperName === 'Продажа' || row.sellerOperName === 'Возврат').map((row): Loaded => {
      const sale = row.docTypeName === 'Продажа'
      const deliveries = rows.filter(r => r.srid === row.srid && r.sellerOperName === 'Логистика' && !r.returnAmount === sale)
      const commission = kopecks(row.ppvzSalesCommission)
      const delivery = deliveries.reduce((sum, r) => sum + kopecks(r.deliveryService), 0)
      return { raw: [row, ...deliveries], incoming: {
        externalId: sale ? row.srid : row.srid + ':return', kind: sale ? 'sale' : 'return', saleId: row.srid,
        sku: String(row.nmId), title: row.vendorCode, date: row.saleDt.slice(0, 10),
        quantity: row.quantity, price: kopecks(row.retailPriceWithDisc),
        good: sale || !defective(reasons.find(r => r.srid === row.srid)?.reason),
        items: clean(sale ? { commission, logistics: delivery } : { commission: -commission, return_logistics: delivery }),
      } }
    })
    loaded.forEach(check)
    return loaded
  },
}
