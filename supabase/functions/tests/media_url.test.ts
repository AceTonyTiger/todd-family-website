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
  let visibleMedia = true
  let externalOnlyMedia = false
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
    if (url.pathname === '/rest/v1/family_memberships') return json({ status: membershipStatus })
    if (url.pathname === '/rest/v1/family_media_references') {
      return visibleMedia
        ? externalOnlyMedia
          ? json([{ id: mediaId, bucket_id: 'family-archive-private', object_path: null, thumbnail_object_path: null }])
          : json([{ id: mediaId, bucket_id: 'family-archive-private', object_path: `${familyId}/synthetic/photo.jpg` }, { id: mediaId2, bucket_id: 'family-archive-private', object_path: `${familyId}/synthetic/second.jpg` }])
        : json([])
    }
    if (url.pathname === '/storage/v1/object/sign/family-archive-private' && method === 'POST') {
      storageSignCalls++
      const body = JSON.parse(String(init?.body ?? '{}'))
      signedExpiry = body.expiresIn
      return json({ data: body.paths.map((path: string) => ({ path, signedURL: `http://kong:8000/storage/v1/object/sign/family-archive-private/${path}?token=synthetic` })) })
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
    const tooMany = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_ids: Array.from({ length: 101 }, () => mediaId) }))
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
    const visibleUrl = new URL(shortBody.signed_url)
    if (short.status !== 200 || shortBody.expires_in !== 2 || signedExpiry !== 2 || visibleUrl.hostname !== '127.0.0.1' || visibleUrl.port !== '55331') throw new Error('The function did not preserve expiry or rewrite its container-only URL for the local browser.')
    const batch = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_ids: [mediaId, mediaId2], expires_in: 3 }))
    const batchBody = await batch.json()
    if (batch.status !== 200 || batchBody.expires_in !== 3 || Object.keys(batchBody.signed_urls ?? {}).length !== 2 || signedExpiry !== 3 || Object.values(batchBody.signed_urls).some((value) => new URL(String(value)).hostname !== '127.0.0.1')) throw new Error('The function did not issue the complete short-lived media URL batch.')

    externalOnlyMedia = true
    const signsBeforeExternalOnly = storageSignCalls
    const externalOnly = await createFamilyMediaUrlHandler(request({ family_id: familyId, media_id: mediaId, expires_in: 3 }))
    if (externalOnly.status !== 200 || storageSignCalls !== signsBeforeExternalOnly) throw new Error('An external-only video attempted to sign a missing private original path.')
    if (!observedPrivilegedKeys.length || observedPrivilegedKeys.some((key) => key !== expectedPrivilegedKey)) throw new Error('The named secret API key was not preferred for privileged media requests.')
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of previousEnv) {
      if (value === undefined) Deno.env.delete(key)
      else Deno.env.set(key, value)
    }
  }
})
