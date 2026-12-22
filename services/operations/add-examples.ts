import pg from 'pg'
import { addExamples } from './examples'
import { Refusal } from './http'

// Запускается вручную: добавляет примеры расхождений от имени администратора.
const db = new pg.Pool({ max: 1 })
try {
  const { rows: [admin] } = await db.query<{ id: number }>("SELECT id FROM users WHERE login = 'admin'")
  console.log('Добавлено операций:', await addExamples(db, admin.id))
} catch (err) {
  if (!(err instanceof Refusal)) throw err
  console.error(err.message)
  process.exitCode = 1
} finally {
  await db.end()
}
