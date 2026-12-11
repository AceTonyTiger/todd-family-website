import { createClient } from 'npm:@supabase/supabase-js@2'
import { getPrivilegedApiKey, getPublishableApiKey } from '../_shared/security.ts'

const MAX_TTL_SECONDS = 60
const allowedOrigins = () => (Deno.env.get('APP_ORIGINS') ?? '').split(',').map((value) => value.trim()).filter(Boolean)

function clientVisibleSignedUrl(value: string): string {
  const publicBase = Deno.env.get('APP_PUBLIC_SUPABASE_URL')
  if (!publicBase) return value
  const publicUrl = new URL(publicBase)
  const signedUrl = new URL(value, Deno.env.get('SUPABASE_URL'))
  signedUrl.protocol = publicUrl.protocol
  signedUrl.host = publicUrl.host
  return signedUrl.toString()
}

function response(body: unknown, status: number, cors: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}

function corsFor(request: Request): HeadersInit | null {
  const origin = request.headers.get('origin') ?? ''
  if (!origin || !allowedOrigins().includes(origin)) return null
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

export async function createFamilyMediaUrlHandler(request: Request): Promise<Response> {
  const cors = corsFor(request)
  if (!cors) return new Response('Origin is not allowed', { status: 403 })
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (request.method !== 'POST') return response({ error: 'Method not allowed.' }, 405, cors)

  const authorization = request.headers.get('authorization')
  const url = Deno.env.get('SUPABASE_URL')
  const publishable = getPublishableApiKey()
  const privilegedApiKey = getPrivilegedApiKey()
  if (!authorization) return response({ error: 'Authentication required.' }, 401, cors)
  if (!url || !publishable || !privilegedApiKey) return response({ error: 'Server configuration incomplete.' }, 500, cors)

  let body: { action?: string; family_id?: string; media_id?: string; media_ids?: string[]; paths?: string[]; expires_in?: number; include_thumbnails?: boolean; include_originals?: boolean }
  try { body = await request.json() } catch { return response({ error: 'Invalid request body.' }, 400, cors) }
  const familyId = body.family_id ?? ''
  const mediaIds = Array.isArray(body.media_ids) ? [...new Set(body.media_ids)] : [body.media_id ?? '']
  const expiresIn = body.expires_in ?? MAX_TTL_SECONDS
  if (!/^[0-9a-f-]{36}$/i.test(familyId)) {
    return response({ error: 'A valid family ID is required.' }, 400, cors)
  }
  if (body.action !== 'cleanup-upload' && (mediaIds.length < 1 || mediaIds.length > 100 || mediaIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))
      || !Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_TTL_SECONDS)) {
    return response({ error: `Provide valid IDs (up to 100 media items) and an expiry from 1 to ${MAX_TTL_SECONDS} seconds.` }, 400, cors)
  }

  const caller = createClient(url, publishable, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error: authError } = await caller.auth.getUser()
  if (authError || !user) return response({ error: 'Authentication required.' }, 401, cors)

  const service = createClient(url, privilegedApiKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: membership, error: membershipError } = await service.from('family_memberships')
    .select('status,role').eq('family_id', familyId).eq('user_id', user.id).maybeSingle()
  if (membershipError) return response({ error: 'Unable to verify family access.' }, 500, cors)
  if (membership?.status !== 'active') return response({ error: 'Active family membership required.' }, 403, cors)

  if (body.action === 'cleanup-upload') {
    if (membership.role !== 'administrator') return response({ error: 'Active administrator membership required to clean up an incomplete upload.' }, 403, cors)
    const paths = Array.isArray(body.paths) ? [...new Set(body.paths)] : []
    const pathPattern = new RegExp(`^${familyId}/(?:archive/[a-f0-9]{64}\\.(?:jpe?g|png|webp|mp4|mov)|thumbnails/[a-f0-9]{64}\\.jpg)$`, 'i')
    if (paths.length < 1 || paths.length > 4 || paths.some((path) => typeof path !== 'string' || !pathPattern.test(path))) {
      return response({ error: 'Only checksum-addressed archive originals and JPEG thumbnails from this family can be cleaned up.' }, 400, cors)
    }

    const [originalReferences, thumbnailReferences] = await Promise.all([
      service.from('family_media_references').select('object_path').eq('family_id', familyId).in('object_path', paths),
      service.from('family_media_references').select('thumbnail_object_path').eq('family_id', familyId).in('thumbnail_object_path', paths),
    ])
    if (originalReferences.error || thumbnailReferences.error) return response({ error: 'Unable to verify whether incomplete upload files are in use.' }, 500, cors)
    const referenced = new Set([
      ...(originalReferences.data ?? []).map((row) => row.object_path),
      ...(thumbnailReferences.data ?? []).map((row) => row.thumbnail_object_path),
    ].filter((path): path is string => Boolean(path)))
    const safePaths = paths.filter((path) => !referenced.has(path))
    if (safePaths.length) {
      const { data: removed, error: removeError } = await service.storage.from('family-archive-private').remove(safePaths)
      if (removeError) return response({ error: 'The incomplete private files could not be removed.' }, 500, cors)
      const removedPaths = new Set((removed ?? []).map((row) => row.name))
      if (safePaths.some((path) => !removedPaths.has(path))) return response({ error: 'The server could not confirm removal of every incomplete private file.' }, 500, cors)
    }
    return response({ removed_paths: safePaths, retained_paths: paths.filter((path) => referenced.has(path)) }, 200, cors)
  }

  // Resolve through the caller's RLS session. Hidden/sensitive media has no
  // visible metadata row, so service credentials never sign it.
  const { data: mediaRows, error: mediaError } = await caller.from('family_media_references')
    .select('id,bucket_id,object_path,thumbnail_object_path').eq('family_id', familyId).in('id', mediaIds)
  if (mediaError || !mediaRows || mediaRows.length !== mediaIds.length) return response({ error: 'Media is unavailable or your membership cannot view it.' }, 404, cors)

  const signedUrls: Record<string, string> = {}
  const thumbnailUrls: Record<string, string> = {}
  const buckets = new Map<string, typeof mediaRows>()
  if (body.include_originals !== false) {
    for (const media of mediaRows.filter((row) => row.object_path)) buckets.set(media.bucket_id, [...(buckets.get(media.bucket_id) ?? []), media])
    for (const [bucketId, bucketRows] of buckets) {
      const { data: signedRows, error: signError } = await service.storage.from(bucketId)
        .createSignedUrls(bucketRows.map((media) => media.object_path), expiresIn)
      if (signError || !signedRows || signedRows.length !== bucketRows.length || signedRows.some((row) => !row.signedUrl)) {
        return response({ error: 'Unable to create temporary media links.' }, 500, cors)
      }
      bucketRows.forEach((media, index) => { signedUrls[media.id] = clientVisibleSignedUrl(signedRows[index].signedUrl as string) })
    }
  }
  if (body.include_thumbnails) {
    for (const media of mediaRows.filter((row) => row.thumbnail_object_path)) {
      const { data: thumb, error: thumbError } = await service.storage.from(media.bucket_id).createSignedUrl(media.thumbnail_object_path, expiresIn)
      if (!thumbError && thumb?.signedUrl) thumbnailUrls[media.id] = clientVisibleSignedUrl(thumb.signedUrl)
    }
  }
  if (body.media_ids) return response({ signed_urls: signedUrls, ...(body.include_thumbnails ? { thumbnail_urls: thumbnailUrls } : {}), expires_in: expiresIn }, 200, cors)
  return response({ signed_url: signedUrls[body.media_id ?? ''], expires_in: expiresIn }, 200, cors)
}

if (import.meta.main) Deno.serve(createFamilyMediaUrlHandler)
