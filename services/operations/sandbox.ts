import type { Source } from './adapters'

// Имитация двух кабинетов. Каждая следующая загрузка — следующий день: отчёты перекрываются,
// поэтому прежние операции приходят снова, а часть из них площадка успела изменить.
export const days = [
  'Три новые продажи. Артикул одной из них ещё не связан с товаром.',
  'WB повысит комиссию за прошлую продажу, по Ozon придут продажа и возврат. Остальное повторится.',
  'WB пришлёт возврат с браком, Ozon — продажу, на которую не хватает остатка.',
]
export const idle = 'Новых операций нет. Площадки пришлют то же самое, в учёте ничего не изменится.'

// Артикулы, которые уже связаны с товарами. Остальные пользователь связывает сам.
export const known = [
  { marketplace: 'Ozon', sku: '1457021', title: 'Товар А', product: 'Товар А' },
  { marketplace: 'Ozon', sku: '1457022', title: 'Товар Б', product: 'Товар Б' },
  { marketplace: 'WB', sku: '218847300', title: 'TOVAR-A', product: 'Товар А' },
]

type Row = { since: number; until?: number } & Record<string, unknown>
const ozon: Row[] = [
  { since: 0, posting_number: '0137-4410-1', type: 'sale', date: '2026-12-08T10:20:00Z', sku: 1457022, name: 'Товар Б',
    quantity: 1, amount: 1200, services: [{ name: 'commission', price: -120 }, { name: 'delivery', price: -60 }] },
  { since: 1, posting_number: '0139-1187-1', type: 'sale', date: '2026-12-10T15:05:00Z', sku: 1457022, name: 'Товар Б',
    quantity: 1, amount: 1200, services: [{ name: 'commission', price: -120 }, { name: 'delivery', price: -60 }] },
  { since: 1, posting_number: '0137-4410-1', type: 'return', date: '2026-12-11T09:40:00Z', sku: 1457022, name: 'Товар Б',
    quantity: 1, amount: -1200, services: [{ name: 'commission', price: 120 }, { name: 'return_delivery', price: -80 }],
    return_reason: 'Покупатель передумал' },
  { since: 2, posting_number: '0142-3056-1', type: 'sale', date: '2026-12-13T12:30:00Z', sku: 1457021, name: 'Товар А',
    quantity: 1, amount: 1500, services: [{ name: 'commission', price: -150 }, { name: 'delivery', price: -50 }] },
]
const operation = { srid: 'd41.r8f3c1', nmId: 218847300, vendorCode: 'TOVAR-A', saleDt: '2026-12-08T18:12:00Z' }
const other = { srid: 'd42.r2b7e9', nmId: 218847301, vendorCode: 'TOVAR-B-NEW', saleDt: '2026-12-09T11:47:00Z' }
const sale = { docTypeName: 'Продажа', sellerOperName: 'Продажа', quantity: 1, deliveryService: '0.00', returnAmount: 0 }
const delivery = { docTypeName: '', sellerOperName: 'Логистика', quantity: 0, retailPriceWithDisc: '0.00', ppvzSalesCommission: '0.00', returnAmount: 0 }
const wb: Row[] = [
  { since: 0, until: 0, rrdId: 9001, ...operation, ...sale, retailPriceWithDisc: '1500.00', ppvzSalesCommission: '150.00' },
  { since: 1, rrdId: 9001, ...operation, ...sale, retailPriceWithDisc: '1500.00', ppvzSalesCommission: '225.00' },
  { since: 0, rrdId: 9002, ...operation, ...delivery, deliveryService: '50.00' },
  { since: 0, rrdId: 9003, ...other, ...sale, retailPriceWithDisc: '1250.00', ppvzSalesCommission: '125.00' },
  { since: 0, rrdId: 9004, ...other, ...delivery, deliveryService: '60.00' },
  { since: 2, rrdId: 9005, ...operation, saleDt: '2026-12-12T16:00:00Z', docTypeName: 'Возврат', sellerOperName: 'Возврат', quantity: 1,
    retailPriceWithDisc: '1500.00', ppvzSalesCommission: '225.00', deliveryService: '0.00', returnAmount: 0 },
  { since: 2, rrdId: 9006, ...operation, ...delivery, saleDt: '2026-12-12T16:00:00Z', deliveryService: '70.00', returnAmount: 1 },
]
const visible = (rows: Row[], day: number) => rows.filter(row => row.since <= day && day <= (row.until ?? Infinity))
  .map(({ since, until, ...row }) => row)

export function sandbox(day: number): Source {
  const size = 2 // маленькие страницы, чтобы загрузка действительно листала отчёт
  return async (method, params) => {
    if (method === '/v1/finance/accrual/postings') {
      const rows = visible(ozon, day)
      return { total: rows.length, accruals: rows.slice((params.page - 1) * size, params.page * size) }
    }
    if (method === '/api/finance/v1/sales-reports/detailed') {
      return visible(wb, day).filter(row => Number(row.rrdId) > params.rrdId).slice(0, size)
    }
    return day < 2 ? [] : [{ srid: operation.srid, reason: 'Брак' }]
  }
}
