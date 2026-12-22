import pg from 'pg'
import { build } from './app'

const db = new pg.Pool({ max: 5, connectionTimeoutMillis: 2000, statement_timeout: 3000 })
const app = await build(db)
db.on('error', err => app.log.error(err))
app.addHook('onClose', () => db.end())
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) })
