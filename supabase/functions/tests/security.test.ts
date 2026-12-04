import { inviteFamilyMemberHandler } from '../invite-family-member/index.ts'
import { revokeFamilyMembershipHandler } from '../revoke-family-membership/index.ts'

const origin = 'http://localhost:5173'
const familyId = '90000000-0000-0000-0000-000000000001'
const adminId = '90000000-0000-0000-0000-000000000002'
const inviteeId = '90000000-0000-0000-0000-000000000003'
const inviteId = '90000000-0000-0000-0000-000000000004'

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function request(path: string, body: unknown, options: { authorization?: string; origin?: string } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (options.authorization) headers.set('authorization', options.authorization)
  if (options.origin !== '') headers.set('origin', options.origin ?? origin)
  return new Request(`http://local.test${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
}

Deno.test('Edge Functions enforce origin, JWT membership, transactional invite recovery and revocation rules', async () => {
  const envKeys = ['APP_ORIGINS', 'APP_REDIRECT_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_SECRET_KEYS']
  const previousEnv = new Map(envKeys.map((key) => [key, Deno.env.get(key)]))
  const originalFetch = globalThis.fetch
  const expectedPrivilegedKey = 'sb_secret_synthetic-family_edge_runtime'
  const observedPrivilegedKeys: string[] = []
  const inviteState = { created: false, provisionFailure: true, emailCount: 0, rpcCount: 0, prepareCount: 0, role: 'administrator' }

  Deno.env.set('APP_ORIGINS', origin)
  Deno.env.set('APP_REDIRECT_URL', `${origin}/`)
  Deno.env.set('SUPABASE_URL', 'http://127.0.0.1:54321')
  Deno.env.set('SUPABASE_PUBLISHABLE_KEY', 'synthetic-publishable-key')
  Deno.env.set('SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: 'sb_publishable_synthetic_test' }))
  Deno.env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ 'family_edge_runtime': expectedPrivilegedKey }))

  globalThis.fetch = async (input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (url.pathname === '/rest/v1/family_memberships') observedPrivilegedKeys.push(new Headers(init?.headers).get('apikey') ?? '')
    if (url.pathname === '/auth/v1/user') {
      if (new Headers(init?.headers).get('authorization') !== 'Bearer synthetic-user-token') return json({ message: 'Invalid token' }, 401)
      return json({ id: adminId, aud: 'authenticated', role: 'authenticated', email: 'admin@example.invalid', app_metadata: {}, user_metadata: {} })
    }
    if (url.pathname === '/rest/v1/family_memberships' && method === 'GET') {
      const targetUser = url.searchParams.get('user_id')?.replace('eq.', '')
      if (targetUser === adminId) return json({ role: inviteState.role, status: 'active' })
      return json(null, 406)
    }
    if (url.pathname === '/rest/v1/families' && method === 'GET') return json({ id: familyId })
    if (url.pathname === '/rest/v1/family_user_profiles' && method === 'GET') {
      if (!inviteState.created) return json([])
      return json({ user_id: inviteeId })
    }
    if (url.pathname === '/rest/v1/family_invitations' && method === 'GET') {
      return inviteState.created ? json({ id: inviteId }) : json([])
    }
    if (url.pathname === '/auth/v1/invite' && method === 'POST') {
      inviteState.created = true
      inviteState.emailCount++
      return json({ id: inviteeId, aud: 'authenticated', role: 'authenticated', email: 'new@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
    }
    if (url.pathname === '/rest/v1/rpc/prepare_family_invitation' && method === 'POST') {
      inviteState.prepareCount++
      return json(inviteId)
    }
    if (url.pathname === '/rest/v1/rpc/provision_family_invitation' && method === 'POST') {
      inviteState.rpcCount++
      const body = JSON.parse(String(init?.body ?? '{}'))
      if (inviteState.provisionFailure) return json({ code: '08006', message: 'Synthetic transient DB failure' }, 500)
      if (body.target_invitation_id !== inviteId) throw new Error('Retry did not preserve the invitation id from the email link.')
      return json(inviteId)
    }
    if (url.pathname === '/rest/v1/rpc/revoke_family_membership' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'))
      if (body.actor_user_id !== adminId) throw new Error('Revoke RPC did not pass verified actor id.')
      return json({ code: '23514', message: 'Cannot revoke the last active administrator' }, 409)
    }
    return json({ message: `Unexpected mocked request ${method} ${url.pathname}` }, 500)
  }

  try {
    const noOrigin = await inviteFamilyMemberHandler(request('/invite-family-member', {}, { origin: 'https://attacker.invalid' }))
    if (noOrigin.status !== 403) throw new Error('Unapproved origin was not denied.')
    const noToken = await inviteFamilyMemberHandler(request('/invite-family-member', { family_id: familyId, email: 'new@example.invalid' }))
    if (noToken.status !== 401) throw new Error('Missing user JWT was not denied with 401.')
    const invalidToken = await inviteFamilyMemberHandler(request('/invite-family-member', { family_id: familyId, email: 'new@example.invalid' }, { authorization: 'Bearer invalid-token' }))
    if (invalidToken.status !== 401) throw new Error('Invalid user JWT was not denied by handler-level verification.')
    const badEmail = await inviteFamilyMemberHandler(request('/invite-family-member', { family_id: familyId, email: 'not-an-email' }, { authorization: 'Bearer synthetic-user-token' }))
    if (badEmail.status !== 400) throw new Error('Malformed invitation input was not rejected.')

    inviteState.role = 'read_only'
    const readerInvite = await inviteFamilyMemberHandler(request('/invite-family-member', { family_id: familyId, email: 'new@example.invalid' }, { authorization: 'Bearer synthetic-user-token' }))
    if (readerInvite.status !== 403 || inviteState.emailCount !== 0) throw new Error('Read-only account reached invite provisioning.')

    inviteState.role = 'administrator'
    const firstInvite = await inviteFamilyMemberHandler(request('/invite-family-member', { family_id: familyId, email: 'new@example.invalid', role: 'family_member' }, { authorization: 'Bearer synthetic-user-token' }))
    if (firstInvite.status !== 500) throw new Error('Synthetic provisioning failure was not reported.')
    if (inviteState.prepareCount !== 1) throw new Error('A durable invitation row was not staged before sending the email.')

    inviteState.provisionFailure = false
    const retry = await inviteFamilyMemberHandler(request('/invite-family-member', { family_id: familyId, email: 'new@example.invalid', role: 'family_member' }, { authorization: 'Bearer synthetic-user-token' }))
    const retryBody = await retry.json()
    if (retry.status !== 200 || retryBody.email_sent !== false || Number(inviteState.emailCount) !== 1 || Number(inviteState.rpcCount) !== 2) {
      throw new Error('Retry did not recover the same pending invitation without sending a duplicate email.')
    }
    if (Number(inviteState.prepareCount) !== 2) throw new Error('Retry did not recover the durable pending invitation.')

    inviteState.role = 'family_member'
    const memberRevoke = await revokeFamilyMembershipHandler(request('/revoke-family-membership', { family_id: familyId, membership_id: inviteId }, { authorization: 'Bearer synthetic-user-token' }))
    if (memberRevoke.status !== 403) throw new Error('Non-admin reached membership revocation.')
    inviteState.role = 'administrator'
    const lastAdmin = await revokeFamilyMembershipHandler(request('/revoke-family-membership', { family_id: familyId, membership_id: inviteId }, { authorization: 'Bearer synthetic-user-token' }))
    if (lastAdmin.status !== 409) throw new Error('Last-admin conflict was not returned by the Edge Function.')
    if (!observedPrivilegedKeys.length || observedPrivilegedKeys.some((key) => key !== expectedPrivilegedKey)) throw new Error('The named secret API key was not preferred for privileged Edge Function requests.')
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of previousEnv) {
      if (value === undefined) Deno.env.delete(key)
      else Deno.env.set(key, value)
    }
  }
})
