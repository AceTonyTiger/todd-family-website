import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPrivateSessionValue, invalidatePrivateSessionCache } from './privateSessionCache'

afterEach(() => { invalidatePrivateSessionCache(); vi.useRealTimers() })

describe('private signed-in session cache', () => {
  it('reuses fresh values and expires them in memory', async () => {
    vi.useFakeTimers()
    const load = vi.fn(async () => ({ count: 4 }))
    await expect(getPrivateSessionValue('family-archive:session-a', 1000, load)).resolves.toEqual({ count: 4 })
    await getPrivateSessionValue('family-archive:session-a', 1000, load)
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1001)
    await getPrivateSessionValue('family-archive:session-a', 1000, load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('deduplicates concurrent requests and discards invalidated in-flight results', async () => {
    let resolveLoad!: (value: string) => void
    const firstLoad = vi.fn(() => new Promise<string>((resolve) => { resolveLoad = resolve }))
    const first = getPrivateSessionValue('private-media:session-a', 1000, firstLoad)
    const duplicate = getPrivateSessionValue('private-media:session-a', 1000, firstLoad)
    expect(firstLoad).toHaveBeenCalledTimes(1)
    invalidatePrivateSessionCache()
    resolveLoad('old')
    await first
    const freshLoad = vi.fn(async () => 'fresh')
    await expect(getPrivateSessionValue('private-media:session-a', 1000, freshLoad)).resolves.toBe('fresh')
    await duplicate
    expect(freshLoad).toHaveBeenCalledTimes(1)
  })
})
