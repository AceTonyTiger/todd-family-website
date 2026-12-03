import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2'

const allowedOrigins = () => (Deno.env.get('APP_ORIGINS') ?? '').split(',').map((origin) => origin.trim()).filter(Boolean)

export function corsFor(request: Request): HeadersInit | null {
  const origin = request.headers.get('origin') ?? ''
  if (!origin || !allowedOrigins().includes(origin)) return null
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

export function jsonResponse(body: unknown, status: number, cors: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}

export type VerifiedAdmin = { user: User; client: SupabaseClient; familyId: string; cors: HeadersInit }

export async function requireAdministrator(request: Request, familyId: string): Promise<VerifiedAdmin | Response> {
  const cors = corsFor(request)
  if (!cors) return new Response('Origin is not allowed', { status: 403 })
  const authorization = request.headers.get('authorization')
  const url = Deno.env.get('SUPABASE_URL')
  const publishable = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!authorization) return jsonResponse({ error: 'Authentication required.' }, 401, cors)
  if (!url || !publishable || !serviceRole) return jsonResponse({ error: 'Server configuration incomplete.' }, 500, cors)

  const caller = createClient(url, publishable, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error: userError } = await caller.auth.getUser()
  if (userError || !user) return jsonResponse({ error: 'Authentication required.' }, 401, cors)

  const client = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: membership, error } = await client.from('family_memberships')
    .select('role,status').eq('family_id', familyId).eq('user_id', user.id).maybeSingle()
  if (error) return jsonResponse({ error: 'Unable to verify administrator access.' }, 500, cors)
  if (membership?.role !== 'administrator' || membership?.status !== 'active') {
    return jsonResponse({ error: 'Administrator access required.' }, 403, cors)
  }
  return { user, client, familyId, cors }
}

export function isVerifiedAdmin(value: VerifiedAdmin | Response): value is VerifiedAdmin {
  return !(value instanceof Response)
}
