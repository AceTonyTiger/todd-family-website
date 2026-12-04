import { corsFor, isVerifiedAdmin, jsonResponse, requireAdministrator } from '../_shared/security.ts'

export async function revokeFamilyMembershipHandler(request: Request): Promise<Response> {
  const cors = corsFor(request)
  if (request.method === 'OPTIONS') return cors ? new Response('ok', { headers: cors }) : new Response('Origin is not allowed', { status: 403 })
  if (!cors) return new Response('Origin is not allowed', { status: 403 })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405, cors)
  let body: { family_id?: string; membership_id?: string; diagnostic?: boolean }
  try { body = await request.json() } catch { return jsonResponse({ error: 'Invalid request body.' }, 400, cors) }
  const familyId = body.family_id ?? ''
  const membershipId = body.membership_id ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(familyId) || !/^[0-9a-f-]{36}$/i.test(membershipId)) {
    return jsonResponse({ error: 'Valid family and membership IDs are required.' }, 400, cors)
  }

  const verified = await requireAdministrator(request, familyId)
  if (!isVerifiedAdmin(verified)) return verified
  if (body.diagnostic === true) return jsonResponse({ diagnostic: true, authenticated: true }, 200, verified.cors)
  const { client, user: actor } = verified
  const { error } = await client.rpc('revoke_family_membership', {
    target_family_id: familyId,
    target_membership_id: membershipId,
    actor_user_id: actor.id,
  })
  if (error) {
    if (error.code === 'P0002') return jsonResponse({ error: 'Membership not found.' }, 404, cors)
    if (error.code === '23514') return jsonResponse({ error: error.message }, 409, cors)
    if (error.code === '42501') return jsonResponse({ error: 'Administrator access required.' }, 403, cors)
    return jsonResponse({ error: 'Could not revoke the family membership.' }, 500, cors)
  }
  return jsonResponse({ ok: true }, 200, cors)
}

if (import.meta.main) Deno.serve(revokeFamilyMembershipHandler)
