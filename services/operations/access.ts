import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { minPassword, permissions, type Account, type Permission, type Role, type User } from '../../shared/contracts'
import { cleanName, positive, Refusal, transaction } from './http'

declare module 'fastify' {
  interface FastifyContextConfig { open?: boolean; permission?: Permission }
  interface FastifyRequest { user: User }
}

const cookie = 'expim_session'
const lifetime = 7 * 24 * 3600
const derive = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>
async function hash(password: string, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + (await derive(password, salt, 32)).toString('hex')
}
async function matches(password: string, stored: string) {
  const actual = await hash(password, stored.split(':')[0])
  return actual.length === stored.length && timingSafeEqual(Buffer.from(actual), Buffer.from(stored))
}
const nobody = '0'.repeat(32) + ':' + '0'.repeat(64)
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
function tokenOf(request: FastifyRequest) {
  const pair = request.headers.cookie?.split(/;\s*/).find(c => c.startsWith(cookie + '='))
  return pair?.slice(cookie.length + 1)
}
// По HTTPS браузер не должен отправлять сессию на незащищённый адрес.
function setCookie(request: FastifyRequest, value: string, age: number) {
  return cookie + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age
    + (request.protocol === 'https' ? '; Secure' : '')
}

// Защита от подбора пароля: после 10 неудач подряд вход с этого адреса закрыт на 15 минут.
const maxFailures = 10
const pause = 15 * 60 * 1000
function loginGuard() {
  const failures = new Map<string, { count: number; until: number }>()
  return {
    // Попытку считаем до проверки пароля, иначе параллельные запросы обойдут ограничение.
    enter(ip: string) {
      const now = Date.now()
      if (failures.size > 1000) for (const [key, { until }] of failures) if (until <= now) failures.delete(key)
      const last = failures.get(ip)
      const count = last && last.until > now ? last.count : 0
      if (count >= maxFailures) {
        throw new Refusal(429, 'Слишком много попыток входа. Повторите через ' + Math.ceil((last!.until - now) / 60000) + ' мин.')
      }
      failures.set(ip, { count: count + 1, until: now + pause })
    },
    passed(ip: string) { failures.delete(ip) },
  }
}

// Первые учётные записи создаём только в пустой таблице. Пароли приходят из окружения.
export async function seedUsers(db: pg.Pool, env = process.env) {
  if ((await db.query('SELECT 1 FROM users LIMIT 1')).rowCount) return
  const accounts = [
    ['Администратор', 'admin', env.EXPIM_ADMIN_PASSWORD],
    ['Менеджер', 'manager', env.EXPIM_MANAGER_PASSWORD],
  ]
  for (const [name, login, password] of accounts) {
    if (!password) throw new Error('Задайте EXPIM_ADMIN_PASSWORD и EXPIM_MANAGER_PASSWORD для первого запуска')
    await db.query(
      'INSERT INTO users (name, login, password, role_id) SELECT $1, $2, $3, id FROM roles WHERE name = $1',
      [name, login, await hash(password)])
  }
}

function text(value: unknown, limit: number, message: string) {
  const name = cleanName(value)
  if (!name || name.length > limit || /\p{Cc}/u.test(name)) throw new Refusal(400, message)
  return name
}
function secret(value: unknown) {
  if (typeof value !== 'string' || value.length < minPassword || value.length > 200) {
    throw new Refusal(400, 'Пароль должен быть не короче ' + minPassword + ' символов.')
  }
  return value
}

export function access(app: FastifyInstance, db: pg.Pool) {
  const guard = loginGuard()
  // По умолчанию закрыт каждый маршрут, включая журнал для сервиса аналитики.
  app.addHook('onRequest', async request => {
    const { open, permission } = request.routeOptions.config
    if (open) return
    const token = tokenOf(request)
    const found = token && await db.query<User>(
      `SELECT u.id, u.name, u.login, r.name AS role, r.permissions
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
       WHERE s.token = $1 AND s.expires_at > now() AND u.active`, [digest(token)])
    if (!found || !found.rowCount) throw new Refusal(401, 'Войдите в систему')
    request.user = found.rows[0]
    if (permission && !request.user.permissions.includes(permission)) {
      throw new Refusal(403, 'Недостаточно прав для этого действия')
    }
  })

  app.post<{ Body: { login?: unknown; password?: unknown } }>('/api/access/login', { config: { open: true } },
    async (request, reply) => {
      const { body, ip } = request
      guard.enter(ip)
      const { rows: [user] } = await db.query<{ id: number; password: string }>(
        'SELECT id, password FROM users WHERE lower(login) = lower($1) AND active', [cleanName(body?.login)])
      // Для неизвестного логина тоже считаем хеш, чтобы время ответа его не выдавало.
      const valid = await matches(typeof body?.password === 'string' ? body.password : '', user?.password ?? nobody)
      if (!user || !valid) throw new Refusal(401, 'Неверный логин или пароль')
      guard.passed(ip)
      const token = randomBytes(32).toString('base64url')
      await db.query('DELETE FROM sessions WHERE expires_at < now()')
      await db.query("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 second')",
        [digest(token), user.id, lifetime])
      return reply.header('set-cookie', setCookie(request, token, lifetime)).send({ ok: true })
    })
  app.post('/api/access/logout', { config: { open: true } }, async (request, reply) => {
    const token = tokenOf(request)
    if (token) await db.query('DELETE FROM sessions WHERE token = $1', [digest(token)])
    return reply.header('set-cookie', setCookie(request, '', 0)).send({ ok: true })
  })
  app.get('/api/access/me', async request => request.user)

  const config = { permission: 'users.manage' as const }
  app.get('/api/access/users', { config }, async () => {
    const [users, roles] = await Promise.all([
      db.query<Account>('SELECT id, name, login, role_id AS "roleId", active FROM users ORDER BY id'),
      db.query<Role>('SELECT id, name, permissions FROM roles ORDER BY id'),
    ])
    return { users: users.rows, roles: roles.rows }
  })

  // Без этой проверки можно случайно закрыть управление доступом для всех.
  async function change(work: (client: pg.PoolClient) => Promise<void>) {
    await transaction(db, async client => {
      await client.query('LOCK TABLE roles, users IN SHARE ROW EXCLUSIVE MODE')
      await work(client)
      const managers = await client.query(
        "SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active AND 'users.manage' = ANY(r.permissions) LIMIT 1")
      if (!managers.rowCount) throw new Refusal(409, 'Нужен хотя бы один активный пользователь с правом управлять доступом.')
    })
  }

  type UserBody = { name?: unknown; login?: unknown; password?: unknown; roleId?: unknown; active?: unknown }
  app.post<{ Body: UserBody }>('/api/access/users', { config }, async ({ body }, reply) => {
    const name = text(body?.name, 80, 'Укажите имя')
    const login = text(body.login, 40, 'Укажите логин')
    if (!positive(body.roleId)) throw new Refusal(400, 'Выберите роль.')
    const created = await db.query(
      'INSERT INTO users (name, login, password, role_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id',
      [name, login, await hash(secret(body.password)), body.roleId])
    if (!created.rowCount) throw new Refusal(409, 'Пользователь с таким логином уже есть')
    return reply.code(201).send(created.rows[0])
  })
  app.put<{ Params: { id: string }; Body: UserBody }>('/api/access/users/:id', { config }, async ({ params, body }) => {
    const id = Number(params.id)
    const name = text(body?.name, 80, 'Укажите имя')
    if (!positive(id) || !positive(body.roleId) || typeof body.active !== 'boolean') throw new Refusal(400, 'Проверьте роль и статус')
    const password = body.password ? await hash(secret(body.password)) : null
    await change(async client => {
      const updated = await client.query(
        'UPDATE users SET name = $2, role_id = $3, active = $4, password = COALESCE($5, password) WHERE id = $1',
        [id, name, body.roleId, body.active, password])
      if (!updated.rowCount) throw new Refusal(404, 'Пользователь не найден')
      if (password || !body.active) await client.query('DELETE FROM sessions WHERE user_id = $1', [id])
    })
    return { ok: true }
  })

  app.post<{ Body: { name?: unknown } }>('/api/access/roles', { config }, async ({ body }, reply) => {
    const created = await db.query('INSERT INTO roles (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id',
      [text(body?.name, 40, 'Укажите название роли')])
    if (!created.rowCount) throw new Refusal(409, 'Роль с таким названием уже есть')
    return reply.code(201).send(created.rows[0])
  })
  app.put<{ Params: { id: string }; Body: { permissions?: unknown } }>('/api/access/roles/:id', { config }, async ({ params, body }) => {
    const id = Number(params.id)
    const list = body?.permissions
    if (!positive(id) || !Array.isArray(list) || !list.every(p => Object.hasOwn(permissions, p))) {
      throw new Refusal(400, 'Проверьте список прав')
    }
    await change(async client => {
      const updated = await client.query('UPDATE roles SET permissions = $2 WHERE id = $1', [id, [...new Set(list)]])
      if (!updated.rowCount) throw new Refusal(404, 'Роль не найдена')
    })
    return { ok: true }
  })
}
