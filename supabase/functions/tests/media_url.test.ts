import { createFamilyMediaUrlHandler } from '../create-family-media-url/index.ts'

const origin = 'http://localhost:5173'
const familyId = '71000000-0000-0000-0000-000000000001'
const mediaId = '71000000-0000-0000-0000-000000000002'
const mediaId2 = '71000000-0000-0000-0000-000000000004'
const userId = '71000000-0000-0000-0000-000000000003'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function request(body: unknown, authorization = 'Bearer synthetic-user-token') {
  return new Request('http://local.test/create-family-media-url', {
    method: 'POST',
    headers: { authorization, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

Deno.test('media URL Edge Function enforces identity, membership, RLS metadata and a maximum 60-second expiry', async () => {
  const envKeys = ['APP_ORIGINS', 'APP_PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_SECRET_KEYS']
  const previousEnv = new Map(envKeys.map((key) => [key, Deno.env.get(key)]))
  const originalFetch = globalThis.fetch
  const expectedPrivilegedKey = 'sb_secret_synthetic-family_edge_runtime'
  const observedPrivilegedKeys: string[] = []
  let membershipStatus = 'active'
  let membershipRole = 'administrator'
  let visibleMedia = true
  let externalOnlyMedia = false
  let referencedObjectPaths: string[] = []
  let referencedThumbnailPaths: string[] = []
  let storageRemoveCalls = 0
  let signedExpiry = 0
  let storageSignCalls = 0
  Deno.env.set('APP_ORIGINS', origin)
  Deno.env.set('APP_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:55331')
  Deno.env.set('SUPABASE_URL', 'http://127.0.0.1:54321')
  Deno.env.set('SUPABASE_PUBLISHABLE_KEY', 'synthetic-publishable-key')
  Deno.env.set('SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: 'sb_publishable_synthetic_test' }))
  Deno.env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ 'family_edge_runtime': expectedPrivilegedKey }))

  globalThis.fetch = async (input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (url.pathname === '/rest/v1/family_memberships' || url.pathname.startsWith('/storage/v1/object/sign/')) {
      observedPrivilegedKeys.push(new Headers(init?.headers).get('apikey') ?? '')
    }
    if (url.pathname === '/auth/v1/user') {
      if (new Headers(init?.headers).get('authorization') !== 'Bearer synthetic-user-token') return json({ message: 'Invalid token' }, 401)
      return json({ id: userId, aud: 'authenticated', role: 'authenticated', email: 'member@example.invalid' })
    }
    if (url.pathname === '/rest/v1/family_memberships') return json({ status: membershipStatus, role: membershipRole })
    if (url.pathname === '/rest/v1/family_media_references') {
      if (url.searchParams.get('select') === 'object_path') return json(referencedObjectPaths.map((object_path) => ({ object_path })))
      if (url.searchParams.get('select') === 'thumbnail_object_path') return json(referencedThumbnailPaths.map((thumbnail_object_path) => ({ thumbnail_object_path })))
      if (!visibleMedia) return json([])
      const requestedIds = url.searchParams.get('id')?.match(/[0-9a-f-]{36}/gi) ?? [mediaId]
      return json(requestedIds.map((id, index) => ({ id, bucket_id: 'family-archive-private', object_path: externalOnlyMedia ? null : `${familyId}/synthetic/${index ? 'second' : 'photo'}.jpg`, thumbnail_object_path: null })))
    }
    if (url.pathname === '/storage/v1/object/sign/family-archive-private' && method === 'POST') {
      storageSignCalls++
      const body = JSON.parse(String(init?.body ?? '{}'))
      signedExpiry = body.expiresIn
      return json(body.paths.map((path: string) => ({ path, signedURL: `http://kong:8000/storage/v1/object/sign/family-archive-private/${path}?token=synthetic` })))
    }
    if (url.pathname === '/storage/v1/object/family-archive-private' && method === 'DELETE') {
      storageRemoveCalls++
      const body = JSON.parse(String(init?.body ?? '{}'))
      return json(body.prefixes.map((name: string) => ({ name })))
    }
    return json({ message: `Unexpected mocked request ${method} ${url.pathname}` }, 500)
  }

  try {
    const noAuth = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId }, ''))
    if (noAuth.status !== 401) throw new Error('Missing JWT was not denied.')
    const invalidAuth = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId }, 'Bearer invalid-token'))
    if (invalidAuth.status !== 401) throw new Error('Invalid JWT was not denied by handler-level verification.')
    const tooLong = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId, expires_in: 61 }))
    if (tooLong.status !== 400) throw new Error('A direct function call requested a URL longer than 60 seconds.')
    const tooMany = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_ids: Array.from({ length: 101 }, (_, index) => `71000000-0000-0000-0000-${String(index + 100).padStart(12, '0')}`) }))
    if (tooMany.status !== 400) throw new Error('A batch request exceeded the 100 media link limit.')

    membershipStatus = 'revoked'
    const revoked = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId, expires_in: 2 }))
    if (revoked.status !== 403) throw new Error('Revoked membership reached media signing.')

    membershipStatus = 'active'
    visibleMedia = false
    const hidden = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId, expires_in: 2 }))
    if (hidden.status !== 404) throw new Error('RLS-hidden media was signed by the service client.')

    visibleMedia = true
    const short = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId, expires_in: 2 }))
    const shortBody = await short.json()
    if (short.status !== 200) throw new Error(`Short URL request failed: ${JSON.stringify(shortBody)}`)
    const visibleUrl = new URL(shortBody.signed_url)
    if (short.status !== 200 || shortBody.expires_in !== 2 || signedExpiry !== 2 || visibleUrl.hostname !== '127.0.0.1' || visibleUrl.port !== '55331') throw new Error('The function did not preserve expiry or rewrite its container-only URL for the local browser.')
    const batch = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_ids: [mediaId, mediaId2], expires_in: 3 }))
    const batchBody = await batch.json()
    if (batch.status !== 200 || batchBody.expires_in !== 3 || Object.keys(batchBody.signed_urls ?? {}).length !== 2 || Number(signedExpiry) !== 3 || Object.values(batchBody.signed_urls).some((value) => new URL(String(value)).hostname !== '127.0.0.1')) throw new Error('The function did not issue the complete short-lived media URL batch.')

    externalOnlyMedia = true
    const signsBeforeExternalOnly = storageSignCalls
    const externalOnly = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId, expires_in: 3 }))
    if (externalOnly.status !== 200 || storageSignCalls !== signsBeforeExternalOnly) throw new Error('An external-only video attempted to sign a missing private original path.')

    const originalPath = `${familyId}/archive/${'a'.repeat(64)}.png`
    const thumbnailPath = `${familyId}/thumbnails/${'b'.repeat(64)}.jpg`
    const cleanup = await createFamilyMediaUrlHandler(request({ action: 'cleanup-upload', family_id: familyId, paths: [originalPath, thumbnailPath] }))
    const cleanupBody = await cleanup.json()
    if (cleanup.status !== 200 || cleanupBody.removed_paths?.length !== 2 || storageRemoveCalls !== 1) throw new Error('An administrator could not clean up checksum-scoped incomplete uploads through Storage service credentials.')

    referencedThumbnailPaths = [thumbnailPath]
    const sharedCleanup = await createFamilyMediaUrlHandler(request({ action: 'cleanup-upload', family_id: familyId, paths: [thumbnailPath] }))
    const sharedCleanupBody = await sharedCleanup.json()
    if (sharedCleanup.status !== 200 || sharedCleanupBody.retained_paths?.[0] !== thumbnailPath || storageRemoveCalls !== 1) throw new Error('Cleanup removed a thumbnail that was already referenced by media metadata.')

    membershipRole = 'family_member'
    const memberCleanup = await createFamilyMediaUrlHandler(request({ action: 'cleanup-upload', family_id: familyId, paths: [originalPath] }))
    if (memberCleanup.status !== 403 || storageRemoveCalls !== 1) throw new Error('A non-administrator could clean up archive upload objects.')

    membershipRole = 'administrator'
    const invalidPath = await createFamilyMediaUrlHandler(request({ action: 'cleanup-upload', family_id: familyId, paths: [`${familyId}/unrelated/${'c'.repeat(64)}.jpg`] }))
    if (invalidPath.status !== 400 || storageRemoveCalls !== 1) throw new Error('Cleanup accepted an object path outside the family archive upload namespace.')
    if (!observedPrivilegedKeys.length || observedPrivilegedKeys.some((key) => key !== expectedPrivilegedKey)) throw new Error('The named secret API key was not preferred for privileged media requests.')
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of previousEnv) {
      if (value === undefined) Deno.env.delete(key)
      else Deno.env.set(key, value)
    }
  }
})
