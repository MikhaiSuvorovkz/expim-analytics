export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
export const signedOut = 'expim:signed-out'

type Options = { method?: 'POST' | 'PUT'; body?: unknown; signal?: AbortSignal }
export async function api<T>(url: string, { method, body, signal }: Options = {}) {
  const res = await fetch(url, {
    method, signal,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (res.ok) return await res.json() as T
  const message = res.status >= 500 ? 'Сервис временно недоступен' : (await res.json()).error
  if (res.status === 401 && url !== '/api/access/login') window.dispatchEvent(new Event(signedOut))
  throw new ApiError(res.status, message)
}
export const failure = (err: unknown, fallback: string) => err instanceof ApiError ? err.message : fallback
