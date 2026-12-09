import type { SupabaseClient } from '@supabase/supabase-js'
import { getPrivateSessionValue } from './privateSessionCache'

export const FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS = 60
const SIGNED_URL_CACHE_AGE_MS = (FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS - 20) * 1000

/** Cache short-lived private thumbnail links in memory for the signed-in session. */
export function createCachedFamilyMediaThumbnailUrlMaps(
  client: SupabaseClient,
  familyId: string,
  mediaIds: string[],
  sessionScope: string,
): Promise<Record<string, string>> {
  const ids = [...new Set(mediaIds)].sort()
  if (!ids.length) return Promise.resolve({})
  const key = `private-media-thumbnails:${sessionScope}:${familyId}:${ids.join(',')}`
  return getPrivateSessionValue(key, SIGNED_URL_CACHE_AGE_MS, () => createFamilyMediaThumbnailUrlMaps(client, familyId, ids))
}

/** Cache an original link only briefly; callers should request it only on open. */
export function createCachedFamilyMediaSignedUrl(
  client: SupabaseClient,
  familyId: string,
  mediaId: string,
  sessionScope: string,
): Promise<string> {
  const key = `private-media-original:${sessionScope}:${familyId}:${mediaId}`
  return getPrivateSessionValue(key, SIGNED_URL_CACHE_AGE_MS, () => createFamilyMediaSignedUrl(client, familyId, mediaId))
}

export async function createFamilyMediaPreviewUrls(
  client: SupabaseClient,
  familyId: string,
  mediaIds: string[],
  expiresInSeconds = FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS,
): Promise<{ originalUrls: Record<string, string>; thumbnailUrls: Record<string, string> }> {
  if (!mediaIds.length || mediaIds.length > 100 || new Set(mediaIds).size !== mediaIds.length) throw new Error('Request between 1 and 100 distinct media items.')
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS) throw new Error('Signed media URLs may live for at most 60 seconds.')
  const { data, error } = await client.functions.invoke('create-family-media-url', { body: { family_id: familyId, media_ids: mediaIds, expires_in: expiresInSeconds, include_thumbnails: true } })
  if (error || data?.expires_in !== expiresInSeconds || !data?.signed_urls || typeof data.signed_urls !== 'object') throw new Error('Media is unavailable or your membership cannot view it.')
  const originals = data.signed_urls as Record<string, unknown>
  const thumbs = (data.thumbnail_urls ?? {}) as Record<string, unknown>
  if (mediaIds.some((id) => typeof originals[id] !== 'string')) throw new Error('One or more temporary media links were not issued.')
  return {
    originalUrls: Object.fromEntries(mediaIds.map((id) => [id, originals[id] as string])),
    thumbnailUrls: Object.fromEntries(mediaIds.flatMap((id) => typeof thumbs[id] === 'string' ? [[id, thumbs[id] as string]] : [])),
  }
}

/** Sign preview links in bounded batches for galleries with more than 100 records. */
export async function createFamilyMediaPreviewUrlMaps(
  client: SupabaseClient,
  familyId: string,
  mediaIds: string[],
  expiresInSeconds = FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS,
): Promise<{ originalUrls: Record<string, string>; thumbnailUrls: Record<string, string> }> {
  const ids = [...new Set(mediaIds)]
  const result = { originalUrls: {} as Record<string, string>, thumbnailUrls: {} as Record<string, string> }
  const batches = await Promise.all(Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) =>
    createFamilyMediaPreviewUrls(client, familyId, ids.slice(index * 100, (index + 1) * 100), expiresInSeconds),
  ))
  for (const batch of batches) {
    Object.assign(result.originalUrls, batch.originalUrls)
    Object.assign(result.thumbnailUrls, batch.thumbnailUrls)
  }
  return result
}

/** Sign only private thumbnails; this never returns a full-resolution media URL. */
export async function createFamilyMediaThumbnailUrls(
  client: SupabaseClient,
  familyId: string,
  mediaIds: string[],
  expiresInSeconds = FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS,
): Promise<Record<string, string>> {
  if (!mediaIds.length || mediaIds.length > 100 || new Set(mediaIds).size !== mediaIds.length) throw new Error('Request between 1 and 100 distinct media items.')
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS) throw new Error('Signed media URLs may live for at most 60 seconds.')
  const { data, error } = await client.functions.invoke('create-family-media-url', { body: { family_id: familyId, media_ids: mediaIds, expires_in: expiresInSeconds, include_thumbnails: true, include_originals: false } })
  if (error || data?.expires_in !== expiresInSeconds || !data?.thumbnail_urls || typeof data.thumbnail_urls !== 'object') throw new Error('Media thumbnails are unavailable or your membership cannot view them.')
  const thumbnails = data.thumbnail_urls as Record<string, unknown>
  return Object.fromEntries(mediaIds.flatMap((id) => typeof thumbnails[id] === 'string' ? [[id, thumbnails[id] as string]] : []))
}

/** Sign thumbnail-only URLs in bounded batches for large galleries. */
export async function createFamilyMediaThumbnailUrlMaps(
  client: SupabaseClient,
  familyId: string,
  mediaIds: string[],
  expiresInSeconds = FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS,
): Promise<Record<string, string>> {
  const ids = [...new Set(mediaIds)]
  const result: Record<string, string> = {}
  const batches = await Promise.all(Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) =>
    createFamilyMediaThumbnailUrls(client, familyId, ids.slice(index * 100, (index + 1) * 100), expiresInSeconds),
  ))
  for (const batch of batches) Object.assign(result, batch)
  return result
}

/** Request a short-lived URL from the JWT-checked Edge Function. */
export async function createFamilyMediaSignedUrl(
  client: SupabaseClient,
  familyId: string,
  mediaId: string,
  expiresInSeconds = FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS,
): Promise<string> {
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS) {
    throw new Error(`Signed media URLs may live for at most ${FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS} seconds.`)
  }
  const { data, error } = await client.functions.invoke('create-family-media-url', {
    body: { family_id: familyId, media_id: mediaId, expires_in: expiresInSeconds },
  })
  if (error || typeof data?.signed_url !== 'string') throw new Error('Media is unavailable or your membership cannot view it.')
  if (data.expires_in !== expiresInSeconds) throw new Error('The media link expiry was not accepted as requested.')
  return data.signed_url
}

/** Fetch a private media item into a local Blob URL so long playback survives URL expiry. */
export async function downloadFamilyMediaBlob(
  client: SupabaseClient,
  familyId: string,
  mediaId: string,
  fetcher: typeof fetch = fetch,
): Promise<Blob> {
  const signedUrl = await createFamilyMediaSignedUrl(client, familyId, mediaId)
  const response = await fetcher(signedUrl, { cache: 'no-store' })
  if (!response.ok) throw new Error('Private media could not be downloaded.')
  return response.blob()
}

/** Request 1–100 short-lived URLs with the same membership and RLS checks. */
export async function createFamilyMediaSignedUrls(
  client: SupabaseClient,
  familyId: string,
  mediaIds: string[],
  expiresInSeconds = FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS,
): Promise<Record<string, string>> {
  if (!mediaIds.length || mediaIds.length > 100 || new Set(mediaIds).size !== mediaIds.length) throw new Error('Request between 1 and 100 distinct media items.')
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS) {
    throw new Error(`Signed media URLs may live for at most ${FAMILY_MEDIA_SIGNED_URL_TTL_SECONDS} seconds.`)
  }
  const { data, error } = await client.functions.invoke('create-family-media-url', {
    body: { family_id: familyId, media_ids: mediaIds, expires_in: expiresInSeconds },
  })
  if (error || data?.expires_in !== expiresInSeconds || !data?.signed_urls || typeof data.signed_urls !== 'object') {
    throw new Error('Media is unavailable or your membership cannot view it.')
  }
  const signed = data.signed_urls as Record<string, unknown>
  if (mediaIds.some((id) => typeof signed[id] !== 'string')) throw new Error('One or more temporary media links were not issued.')
  return Object.fromEntries(mediaIds.map((id) => [id, signed[id] as string]))
}
