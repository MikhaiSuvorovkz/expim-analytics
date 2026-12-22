import { readFileSync } from 'node:fs'
import pg from 'pg'
import type { Correction, Journal } from '../../shared/contracts'
import { build } from './app'

export type TestApp = Awaited<ReturnType<typeof start>>
let created = 0

// Тестам API нужен PostgreSQL. Каждый набор создаёт отдельную базу и удаляет её, рабочие данные не затрагиваются.
export async function start() {
  const database = ['expim_test', process.pid, Date.now(), ++created].join('_')
  async function maintenance(sql: string) {
    const client = new pg.Client()
    await client.connect()
    try { await client.query(sql) } finally { await client.end() }
  }
  process.env.EXPIM_ADMIN_PASSWORD = 'admin-for-tests'
  process.env.EXPIM_MANAGER_PASSWORD = 'manager-for-tests'
  await maintenance('CREATE DATABASE ' + database)
  const db = new pg.Pool({ database, max: 5 })
  await db.query(readFileSync(new URL('../../db/init/001-demo.sql', import.meta.url), 'utf8'))
  const app = await build(db, false)

  async function login(name: string, password: string) {
    const response = await app.inject({ method: 'POST', url: '/api/access/login', payload: { login: name, password } })
    return { status: response.statusCode, cookie: String(response.headers['set-cookie']).split(';')[0] }
  }
  const cookies = {
    admin: (await login('admin', 'admin-for-tests')).cookie,
    manager: (await login('Manager', 'manager-for-tests')).cookie,
  }
  type Who = keyof typeof cookies
  async function call(who: Who | undefined, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
    const response = await app.inject({ method, url, payload, headers: who ? { cookie: cookies[who] } : {} })
    return { status: response.statusCode, body: response.json() }
  }
  return {
    db, app, login, call,
    correct: (who: Who | undefined, ...changes: Correction[]) => call(who, 'POST', '/api/operations/corrections', { changes }),
    journal: async () => (await call('admin', 'GET', '/api/operations/journal')).body as Journal,
    async stop() {
      await app.close()
      await db.end()
      await maintenance('DROP DATABASE IF EXISTS ' + database)
    },
  }
}
