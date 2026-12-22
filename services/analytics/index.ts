import Fastify, { type FastifyRequest } from 'fastify'
import { overview } from './overview'
import { warehouse } from './warehouse'
import { validDate, validName, type Journal } from '../../shared/contracts'

const app = Fastify({ logger: true })
const source = process.env.OPERATIONS_URL
if (!source) throw new Error('OPERATIONS_URL is required')

class Refusal extends Error {
  constructor(readonly statusCode: number, message: string) { super(message) }
}
app.setErrorHandler((err, _request, reply) => {
  if (err instanceof Refusal) return reply.code(err.statusCode).send({ error: err.message })
  app.log.error(err)
  return reply.code(503).send({ error: 'Отчёт недоступен. Проверьте журнал операций.' })
})

// Сессию проверяет Operations. Сервис аналитики передаёт ему cookie и не хранит права у себя.
async function journal(request: FastifyRequest) {
  const response = await fetch(new URL('/api/operations/journal', source), {
    headers: { cookie: request.headers.cookie ?? '' },
    signal: AbortSignal.timeout(5000),
  })
  if (response.status === 401 || response.status === 403) {
    throw new Refusal(response.status, (await response.json() as { error: string }).error)
  }
  if (!response.ok) throw new Error('Operations HTTP ' + response.status)
  return await response.json() as Journal
}
function checkPeriod({ from, to }: { from?: string; to?: string }) {
  if ((from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to)) || (from && to && from > to)) {
    throw new Refusal(400, 'Проверьте период и площадку')
  }
}

app.get('/health', async () => ({ ok: true }))

type Query = { from?: string; to?: string; market?: string | string[] }
app.get<{ Querystring: Query }>('/api/analytics/overview', async request => {
  const { from, to, market } = request.query
  const markets = market === undefined ? undefined : [market].flat()
  checkPeriod(request.query)
  if (markets?.some(m => !validName(m, 'marketplaces'))) throw new Refusal(400, 'Проверьте период и площадку')
  const data = await journal(request)
  if (markets?.some(m => !data.markets.includes(m))) throw new Refusal(400, 'Неизвестная площадка')
  return overview(data, { from, to, markets })
})

app.get<{ Querystring: { from?: string; to?: string } }>('/api/analytics/warehouse', async request => {
  const { from, to } = request.query
  checkPeriod(request.query)
  if (!to) throw new Refusal(400, 'Укажите дату остатков')
  return warehouse(await journal(request), to, from)
})
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) })
