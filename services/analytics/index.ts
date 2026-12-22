import Fastify from 'fastify'
import { overview } from './overview'
import { validDate, validName, type Journal } from '../../shared/contracts'

const app = Fastify({ logger: true })
const source = process.env.OPERATIONS_URL
if (!source) throw new Error('OPERATIONS_URL is required')

app.get('/health', async () => ({ ok: true }))

type Query = { from?: string; to?: string; market?: string | string[] }
app.get<{ Querystring: Query }>('/api/analytics/overview', async ({ query }, reply) => {
  const { from, to, market } = query
  const markets = market === undefined ? undefined : [market].flat()
  if ((from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to)) ||
      (from && to && from > to) || markets?.some(m => !validName(m, 'marketplaces'))) {
    return reply.code(400).send({ error: 'Проверьте период и площадку' })
  }
  try {
    const response = await fetch(new URL('/api/operations/journal', source), {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error('Operations HTTP ' + response.status)
    const journal = await response.json() as Journal
    if (markets?.some(m => !journal.markets.includes(m))) {
      return reply.code(400).send({ error: 'Неизвестная площадка' })
    }
    return overview(journal, { from, to, markets })
  } catch (err) {
    app.log.error(err)
    return reply.code(503).send({ error: 'Отчёт недоступен. Проверьте журнал операций.' })
  }
})
await app.listen({ host: '0.0.0.0', port: 3000 })
