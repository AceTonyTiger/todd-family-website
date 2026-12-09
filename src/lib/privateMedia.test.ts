import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCachedFamilyMediaThumbnailUrlMaps, createFamilyMediaSignedUrl, createFamilyMediaSignedUrls } from './privateMedia'
import { invalidatePrivateSessionCache } from './privateSessionCache'

function fakeClient(data: unknown = { signed_url: 'https://local.invalid/synthetic?token=short', expires_in: 60 }, error: unknown = null) {
  const invoke = vi.fn(async () => ({ data, error }))
  const client = { functions: { invoke } } as unknown as SupabaseClient
  return { client, invoke }
}

describe('private family media URLs', () => {
  it('reuses batched thumbnail links only within the same signed-in scope', async () => {
    const data = { thumbnail_urls: { one: 'https://local.invalid/thumb-one' }, expires_in: 60 }
    const { client, invoke } = fakeClient(data)
    invalidatePrivateSessionCache()
    await expect(createCachedFamilyMediaThumbnailUrlMaps(client, 'family-id', ['one'], 'user-a:family_member')).resolves.toEqual({ one: data.thumbnail_urls.one })
    await createCachedFamilyMediaThumbnailUrlMaps(client, 'family-id', ['one'], 'user-a:family_member')
    expect(invoke).toHaveBeenCalledTimes(1)
    await createCachedFamilyMediaThumbnailUrlMaps(client, 'family-id', ['one'], 'user-b:family_member')
    expect(invoke).toHaveBeenCalledTimes(2)
    invalidatePrivateSessionCache()
  })

  it('requests the 60-second URL through the JWT-protected server function', async () => {
    const { client, invoke } = fakeClient()
    await expect(createFamilyMediaSignedUrl(client, 'family-id', 'media-id')).resolves.toBe('https://local.invalid/synthetic?token=short')
    expect(invoke).toHaveBeenCalledWith('create-family-media-url', {
      body: { family_id: 'family-id', media_id: 'media-id', expires_in: 60 },
    })
  })

  it('does not return a link when the server rejects access to media', async () => {
    const denied = fakeClient(null, new Error('RLS denied'))
    await expect(createFamilyMediaSignedUrl(denied.client, 'family-id', 'hidden-media')).rejects.toThrow(/unavailable/i)
  })

  it('rejects longer or invalid URL lifetimes and unexpected server expiry', async () => {
    const { client, invoke } = fakeClient()
    await expect(createFamilyMediaSignedUrl(client, 'family-id', 'media-id', 61)).rejects.toThrow(/at most 60 seconds/i)
    await expect(createFamilyMediaSignedUrl(client, 'family-id', 'media-id', 0)).rejects.toThrow(/at most 60 seconds/i)
    expect(invoke).not.toHaveBeenCalled()

    const long = fakeClient({ signed_url: 'https://local.invalid/long', expires_in: 3600 })
    await expect(createFamilyMediaSignedUrl(long.client, 'family-id', 'media-id')).rejects.toThrow(/expiry was not accepted/i)
  })

  it('requests a bounded batch of short-lived URLs and requires a URL for every item', async () => {
    const data = { signed_urls: { one: 'https://local.invalid/one', two: 'https://local.invalid/two' }, expires_in: 60 }
    const { client, invoke } = fakeClient(data)
    await expect(createFamilyMediaSignedUrls(client, 'family-id', ['one', 'two'])).resolves.toEqual(data.signed_urls)
    expect(invoke).toHaveBeenCalledWith('create-family-media-url', { body: { family_id: 'family-id', media_ids: ['one', 'two'], expires_in: 60 } })
    await expect(createFamilyMediaSignedUrls(client, 'family-id', ['one', 'one'])).rejects.toThrow(/distinct/i)
    await expect(createFamilyMediaSignedUrls(client, 'family-id', Array.from({ length: 101 }, (_, index) => String(index)))).rejects.toThrow(/between 1 and 100/i)
    const partial = fakeClient({ signed_urls: { one: 'https://local.invalid/one' }, expires_in: 60 })
    await expect(createFamilyMediaSignedUrls(partial.client, 'family-id', ['one', 'two'])).rejects.toThrow(/one or more/i)
  })
})
