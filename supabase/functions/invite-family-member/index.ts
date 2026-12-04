import { corsFor, isVerifiedAdmin, jsonResponse, requireAdministrator } from '../_shared/security.ts'

export async function inviteFamilyMemberHandler(request: Request): Promise<Response> {
  const cors = corsFor(request)
  if (request.method === 'OPTIONS') return cors ? new Response('ok', { headers: cors }) : new Response('Origin is not allowed', { status: 403 })
  if (!cors) return new Response('Origin is not allowed', { status: 403 })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405, cors)

  let body: { family_id?: string; email?: string; role?: string; diagnostic?: boolean }
  try { body = await request.json() } catch { return jsonResponse({ error: 'Invalid request body.' }, 400, cors) }
  const familyId = body.family_id ?? ''
  const email = (body.email ?? '').trim().toLowerCase()
  const role = body.role ?? 'family_member'
  if (!/^[0-9a-f-]{36}$/i.test(familyId)) return jsonResponse({ error: 'A valid family ID is required.' }, 400, cors)
  if (body.diagnostic === true) {
    const verified = await requireAdministrator(request, familyId)
    if (!isVerifiedAdmin(verified)) return verified
    return jsonResponse({ diagnostic: true, authenticated: true }, 200, verified.cors)
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !['administrator', 'family_member', 'read_only'].includes(role)) {
    return jsonResponse({ error: 'Provide a valid family, email, and role.' }, 400, cors)
  }

  const verified = await requireAdministrator(request, familyId)
  if (!isVerifiedAdmin(verified)) return verified
  const { client, user: inviter } = verified
  const { data: family, error: familyError } = await client.from('families').select('id').eq('id', familyId).maybeSingle()
  if (familyError || !family) return jsonResponse({ error: 'Family archive not found.' }, 404, cors)

  const { data: existingProfile, error: profileError } = await client.from('family_user_profiles')
    .select('user_id').ilike('email', email).maybeSingle()
  if (profileError) return jsonResponse({ error: 'Unable to check account status.' }, 500, cors)
  const existingUserId = existingProfile?.user_id as string | undefined
  const { data: existingMembership, error: membershipError } = existingUserId
    ? await client.from('family_memberships').select('status').eq('family_id', familyId).eq('user_id', existingUserId).maybeSingle()
    : { data: null, error: null }
  if (membershipError) return jsonResponse({ error: 'Unable to check membership status.' }, 500, cors)
  if (existingMembership?.status === 'active') {
    return jsonResponse({ error: 'This address already has active family access.' }, 409, cors)
  }
  if (existingMembership?.status === 'invited') {
    return jsonResponse({ error: 'This address already has a pending invitation. Use Resend fresh link in Invitation history.' }, 409, cors)
  }
  if (existingMembership?.status === 'suspended' || existingMembership?.status === 'revoked') {
    return jsonResponse({ error: 'This address already has a suspended or revoked account. Restore it from Family memberships; a second account will not be created.' }, 409, cors)
  }

  let authUserId = existingUserId
  let emailSent = false
  const { data: priorInvitation, error: invitationLookupError } = await client.from('family_invitations')
    .select('id').eq('family_id', familyId).ilike('email', email).eq('status', 'pending').maybeSingle()
  if (invitationLookupError) return jsonResponse({ error: 'Unable to check invitation recovery state.' }, 500, cors)
  const { data: invitationId, error: prepareError } = await client.rpc('prepare_family_invitation', {
    target_invitation_id: priorInvitation?.id ?? crypto.randomUUID(),
    target_family_id: familyId,
    target_email: email,
    target_role: role,
    target_inviter_id: inviter.id,
  })
  if (prepareError || !invitationId) return jsonResponse({ error: 'Unable to prepare a recoverable invitation.' }, 500, cors)
  if (!authUserId) {
    const appRedirect = Deno.env.get('APP_REDIRECT_URL')
    if (!appRedirect) return jsonResponse({ error: 'Invitation redirect is not configured.' }, 500, cors)
    const redirectUrl = new URL(appRedirect)
    redirectUrl.searchParams.set('flow', 'invite')
    redirectUrl.searchParams.set('invitation_id', invitationId)
    const { data, error } = await client.auth.admin.inviteUserByEmail(email, { redirectTo: redirectUrl.toString() })
    if (error || !data.user) {
      const lower = (error?.message ?? '').toLowerCase()
      const message = lower.includes('smtp') || lower.includes('email') || lower.includes('mail')
        ? 'Supabase could not deliver the invitation email. Check the saved SMTP configuration and recipient address, then retry.'
        : lower.includes('rate') || lower.includes('frequency') || lower.includes('too many')
          ? 'Supabase is temporarily limiting invitation emails. Wait before retrying.'
          : lower.includes('redirect')
            ? 'Supabase rejected the invitation redirect. Check the production redirect allowlist.'
            : lower.includes('already registered') || lower.includes('email_exists')
              ? 'This address already has a Supabase Auth account. No duplicate was created; use the existing account or restore its family membership.'
              : 'Supabase could not issue the invitation email. No new family membership was activated; check Supabase Auth email logs before retrying.'
      return jsonResponse({ error: message }, error?.status === 429 ? 429 : 502, cors)
    }
    authUserId = data.user.id
    emailSent = true
  }

  const { data: provisionedId, error: provisionError } = await client.rpc('provision_family_invitation', {
    target_invitation_id: invitationId,
    target_family_id: familyId,
    target_user_id: authUserId,
    target_email: email,
    target_role: role,
    target_inviter_id: inviter.id,
  })
  if (provisionError || !provisionedId) {
    await client.from('family_activity_logs').insert({
      family_id: familyId, actor_user_id: inviter.id, action: 'invitation_provision_failed', entity_type: 'family_invitations',
    })
    return jsonResponse({ error: 'The invitation could not be provisioned. Access remains denied; retrying this invitation will recover its pending state.' }, 500, cors)
  }
  return jsonResponse({ ok: true, email_sent: emailSent, message: emailSent
    ? 'Invitation email sent.'
    : 'Invitation recorded for an existing account. Ask the person to sign in; they can accept the pending family invitation.',
  }, 200, cors)
}

if (import.meta.main) Deno.serve(inviteFamilyMemberHandler)
