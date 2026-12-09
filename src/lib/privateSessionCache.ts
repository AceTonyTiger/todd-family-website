type CacheEntry = { value: unknown; expiresAt: number }

/**
 * Private archive cache. Values stay in this module's memory only and callers
 * must include the signed-in identity and role in their cache keys.
 */
const values = new Map<string, CacheEntry>()
const pending = new Map<string, Promise<unknown>>()

export async function getPrivateSessionValue<T>(key: string, maxAgeMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const cached = values.get(key)
  if (cached && cached.expiresAt > now) return cached.value as T
  if (cached) values.delete(key)
  const ongoing = pending.get(key)
  if (ongoing) return ongoing as Promise<T>
  let request: Promise<T>
  request = load().then((value) => {
    if (maxAgeMs > 0 && pending.get(key) === request) values.set(key, { value, expiresAt: Date.now() + maxAgeMs })
    return value
  }).finally(() => { if (pending.get(key) === request) pending.delete(key) })
  pending.set(key, request)
  return request
}
export function invalidatePrivateSessionCache(prefix?: string) {
  if (!prefix) {
    values.clear()
    pending.clear()
    return
  }
  for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
  for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key)
}
