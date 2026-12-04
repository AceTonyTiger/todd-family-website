import { corsFor, isVerifiedAdmin, jsonResponse, requireAdministrator } from '../_shared/security.ts'

type Body = {
  family_id?: string
  action?: 'resend_invitation' | 'revoke_invitation' | 'update_membership' | 'revoke_membership'
  invitation_id?: string
  membership_id?: string
  role?: string
  status?: string
  diagnostic?: boolean
}

const uuid = (value: string | undefined) => Boolean(value && /^[0-9a-f-]{36}$/i.test(value))

function invitationErrorMessage(message: string, code?: string) {
  const lower = `${code ?? ''} ${message}`.toLowerCase()
  if (lower.includes('rate') || lower.includes('frequency') || lower.includes('too many')) return 'Supabase is temporarily limiting invitation emails. Wait before retrying.'
  if (lower.includes('smtp') || lower.includes('email') || lower.includes('mail')) return 'Supabase could not deliver the invitation email. Check the saved SMTP sender configuration and recipient address, then retry.'
  if (lower.includes('already registered') || lower.includes('email_exists')) return 'This email already belongs to a confirmed account. No duplicate account was created; ask the person to sign in and accept the pending invitation.'
  if (lower.includes('redirect')) return 'The invitation redirect is not accepted by Supabase Auth. Check the configured production redirect URL.'
  return 'Supabase could not send a fresh invitation link. No account or family record was deleted; try again or check Auth email delivery logs.'
}

function rpcMessage(error: { code?: string; message?: string } | null, fallback: string) {
  if (!error) return null
  if (error.code === 'P0002') return 'The selected invitation or membership no longer exists.'
  if (error.code === '23514') return error.message || 'This change would remove the last active administrator or is not allowed for the current state.'
  if (error.code === '42501') return 'Active administrator access is required.'
  if (error.code === '22023') return 'Choose a supported membership role and status.'
  return fallback
}

export async function manageFamilyAccessHandler(request: Request): Promise<Response> {
  const cors = corsFor(request)
  if (request.method === 'OPTIONS') return cors ? new Response('ok', { headers: cors }) : new Response('Origin is not allowed', { status: 403 })
  if (!cors) return new Response('Origin is not allowed', { status: 403 })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405, cors)
  let body: Body
  try { body = await request.json() } catch { return jsonResponse({ error: 'Invalid request body.' }, 400, cors) }

  const familyId = body.family_id ?? ''
  if (!uuid(familyId)) return jsonResponse({ error: 'A valid family ID is required.' }, 400, cors)
  const verified = await requireAdministrator(request, familyId)
  if (!isVerifiedAdmin(verified)) return verified
  const { client, user: actor } = verified
  if (body.diagnostic === true) {
    return jsonResponse({ diagnostic: true, authenticated: true }, 200, verified.cors)
  }

  if (body.action === 'resend_invitation') {
    if (!uuid(body.invitation_id)) return jsonResponse({ error: 'A valid invitation ID is required.' }, 400, cors)
    const { data: invitation, error: lookupError } = await client.from('family_invitations')
      .select('id,email,role,status,auth_user_id').eq('family_id', familyId).eq('id', body.invitation_id).maybeSingle()
    if (lookupError) return jsonResponse({ error: 'Invitation details could not be loaded.' }, 500, cors)
    if (!invitation) return jsonResponse({ error: 'Invitation not found.' }, 404, cors)
    if (invitation.status !== 'pending') return jsonResponse({ error: 'Only pending invitations can be resent.' }, 409, cors)
    if (!invitation.auth_user_id) return jsonResponse({ error: 'This invitation has not finished account provisioning. Retry the original invitation action first.' }, 409, cors)
    const { data: existingUser, error: userLookupError } = await client.auth.admin.getUserById(invitation.auth_user_id)
    if (userLookupError || !existingUser.user) return jsonResponse({ error: 'The invited Auth account could not be verified. No new account was created.' }, 500, cors)
    if (existingUser.user.email_confirmed_at) {
      return jsonResponse({ ok: true, email_sent: false, message: 'This account is already confirmed. No duplicate was created and no invite email was sent; the person can sign in and accept the pending family invitation.' }, 200, cors)
    }
    const redirect = Deno.env.get('APP_REDIRECT_URL')
    if (!redirect) return jsonResponse({ error: 'The invitation redirect URL is not configured. No email was sent.' }, 500, cors)
    const redirectUrl = new URL(redirect)
    redirectUrl.searchParams.set('flow', 'invite')
    redirectUrl.searchParams.set('invitation_id', invitation.id)
    const { data: authResult, error: authError } = await client.auth.admin.inviteUserByEmail(invitation.email, {
      redirectTo: redirectUrl.toString(),
    })
    if (authError || !authResult.user || authResult.user.id !== invitation.auth_user_id) {
      const message = authError
        ? invitationErrorMessage(authError.message, authError.code)
        : authResult.user
          ? 'Supabase returned a different Auth account for this invitation. No family access was changed; an administrator should review the account binding.'
          : 'Supabase did not confirm delivery of the invitation email.'
      return jsonResponse({ error: message, email_sent: false }, authError?.status === 429 ? 429 : 502, cors)
    }
    const { error: refreshError } = await client.from('family_invitations').update({ expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() })
      .eq('family_id', familyId).eq('id', invitation.id).eq('status', 'pending')
    if (refreshError) return jsonResponse({ error: 'Supabase sent the fresh secure link, but the invitation record could not be refreshed. The invitee may need an administrator to retry before accepting.', email_sent: true }, 500, cors)
    await client.from('family_activity_logs').insert({ family_id: familyId, actor_user_id: actor.id, action: 'invitation_resent', entity_type: 'family_invitations', entity_id: invitation.id })
    return jsonResponse({ ok: true, email_sent: true, message: 'A fresh secure invitation link was sent.' }, 200, cors)
  }

  if (body.action === 'revoke_invitation') {
    if (!uuid(body.invitation_id)) return jsonResponse({ error: 'A valid invitation ID is required.' }, 400, cors)
    const { error } = await client.rpc('admin_revoke_family_invitation', { target_family_id: familyId, target_invitation_id: body.invitation_id, actor_user_id: actor.id })
    const message = rpcMessage(error, 'The pending invitation could not be revoked.')
    if (message) return jsonResponse({ error: message }, error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 409, cors)
    return jsonResponse({ ok: true, message: 'Pending invitation revoked. Its acceptance token can no longer activate family access.' }, 200, cors)
  }

  if (body.action === 'revoke_membership') {
    if (!uuid(body.membership_id)) return jsonResponse({ error: 'A valid membership ID is required.' }, 400, cors)
    const { error } = await client.rpc('revoke_family_membership', { target_family_id: familyId, target_membership_id: body.membership_id, actor_user_id: actor.id })
    const message = rpcMessage(error, 'The membership could not be revoked.')
    if (message) return jsonResponse({ error: message }, error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 409, cors)
    return jsonResponse({ ok: true, message: 'Family access revoked. Database and private storage policies deny further requests.' }, 200, cors)
  }

  if (body.action === 'update_membership') {
    if (!uuid(body.membership_id)) return jsonResponse({ error: 'A valid membership ID is required.' }, 400, cors)
    if (!['administrator', 'family_member', 'read_only'].includes(body.role ?? '') || !['active', 'suspended'].includes(body.status ?? '')) {
      return jsonResponse({ error: 'Choose a supported membership role and status.' }, 400, cors)
    }
    const { error } = await client.rpc('admin_update_family_membership', {
      target_family_id: familyId, target_membership_id: body.membership_id, actor_user_id: actor.id,
      target_role: body.role, target_status: body.status,
    })
    const message = rpcMessage(error, 'The membership change could not be saved.')
    if (message) return jsonResponse({ error: message }, error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 409, cors)
    return jsonResponse({ ok: true, message: 'Membership role and access status updated.' }, 200, cors)
  }

  return jsonResponse({ error: 'Choose a supported access management action.' }, 400, cors)
}

if (import.meta.main) Deno.serve(manageFamilyAccessHandler)
