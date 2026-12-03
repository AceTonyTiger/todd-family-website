import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2'

const url = Deno.env.get('LOCAL_SUPABASE_URL') ?? ''
const anonKey = Deno.env.get('LOCAL_SUPABASE_ANON_KEY') ?? ''
const serviceKey = Deno.env.get('LOCAL_SUPABASE_SERVICE_ROLE_KEY') ?? ''
const safeLocalHost = ['127.0.0.1', 'localhost', '::1']
const localGatewayHost = [...safeLocalHost, 'kong']

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function ensureNoError(result: { data: any; error: { message: string } | null }, action: string) {
  if (result.error) throw new Error(`${action}: ${result.error.message}`)
  if (result.data == null) throw new Error(`${action}: response contained no data`)
  return result.data
}

function assertNoError(result: { error: { message: string } | null }, action: string) {
  if (result.error) throw new Error(`${action}: ${result.error.message}`)
}

async function syntheticUser(admin: SupabaseClient, suffix: string, role: string, familyId: string, status = 'active', trackedUsers: string[] = []) {
  const email = `${suffix}-${crypto.randomUUID()}@example.invalid`
  const password = `Synthetic-${crypto.randomUUID()}-Password!`
  const createResult = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (createResult.error || !createResult.data.user) throw new Error(`create synthetic Auth user: ${createResult.error?.message ?? 'user missing'}`)
  const user = createResult.data.user as User
  trackedUsers.push(user.id)
  assertNoError(await admin.from('family_memberships').insert({ family_id: familyId, user_id: user.id, role, status }), 'create synthetic membership')
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const signIn = await client.auth.signInWithPassword({ email, password })
  if (signIn.error || !signIn.data.user) throw new Error(`sign in synthetic user: ${signIn.error?.message ?? 'user missing'}`)
  return { user, client, email, password }
}

Deno.test({
  name: 'local REST and Storage APIs enforce roles, privacy, invitations, signed URLs, revocation, and concurrent admin safety',
  ignore: !url || !anonKey || !serviceKey,
  fn: async () => {
    const parsed = new URL(url)
    assert(safeLocalHost.includes(parsed.hostname), 'Refusing to run security fixtures against a non-loopback Supabase URL.')
    const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const suffix = crypto.randomUUID()
    const familySlug = `security-test-${suffix}`
    let familyId = ''
    let secondFamilyId = ''
    const additionalFamilyIds: string[] = []
    const createdUsers: string[] = []
    const uploadedPaths: string[] = []

    try {
      const family = ensureNoError(await service.from('families').insert({ name: 'Synthetic Security Test Family', slug: familySlug }).select('id').single(), 'create synthetic family')
      familyId = family.id
      const otherFamily = ensureNoError(await service.from('families').insert({ name: 'Synthetic Other Branch', slug: `${familySlug}-other` }).select('id').single(), 'create second synthetic family')
      secondFamilyId = otherFamily.id

      const admin = await syntheticUser(service, 'admin', 'administrator', familyId, 'active', createdUsers)
      const admin2 = await syntheticUser(service, 'admin2', 'administrator', familyId, 'active', createdUsers)
      const member = await syntheticUser(service, 'member', 'family_member', familyId, 'active', createdUsers)
      const reader = await syntheticUser(service, 'reader', 'read_only', familyId, 'active', createdUsers)
      const pending = await syntheticUser(service, 'pending', 'family_member', familyId, 'invited', createdUsers)
      const revoked = await syntheticUser(service, 'revoked', 'family_member', familyId, 'revoked', createdUsers)
      const suspended = await syntheticUser(service, 'suspended', 'family_member', familyId, 'suspended', createdUsers)
      const otherAdmin = await syntheticUser(service, 'other-admin', 'administrator', secondFamilyId, 'active', createdUsers)

      const people = ensureNoError(await service.from('family_members').insert([
        { family_id: familyId, given_names: 'Deceased', surname: 'General', living_status: 'deceased', sensitivity: 'general', moderation_status: 'approved' },
        { family_id: familyId, given_names: 'Living', surname: 'General', living_status: 'living', sensitivity: 'general', moderation_status: 'approved' },
        { family_id: familyId, given_names: 'Unknown', surname: 'Status', living_status: 'unknown', sensitivity: 'general', moderation_status: 'approved' },
        { family_id: familyId, given_names: 'Sensitive', surname: 'Profile', living_status: 'deceased', sensitivity: 'sensitive', moderation_status: 'approved' },
      ]).select('id,given_names'), 'create synthetic family people')
      const byName = new Map(people.map((person: { given_names: string; id: string }) => [person.given_names, person.id]))
      const visiblePerson = byName.get('Deceased')!
      const livingPerson = byName.get('Living')!
      const sensitivePerson = byName.get('Sensitive')!

      const relationships = ensureNoError(await service.from('family_relationships').insert([
        { family_id: familyId, person_1_id: visiblePerson, person_2_id: sensitivePerson, relationship_type: 'spouse', sensitivity: 'general', moderation_status: 'approved' },
        { family_id: familyId, person_1_id: visiblePerson, person_2_id: livingPerson, relationship_type: 'parent', sensitivity: 'general', moderation_status: 'approved' },
      ]).select('id'), 'create synthetic relationships')
      assert(relationships.length === 2, 'synthetic relationships created')

      const events = ensureNoError(await service.from('family_events').insert([
        { family_id: familyId, event_type: 'other', title: 'Visible synthetic event', sensitivity: 'general', moderation_status: 'approved' },
        { family_id: familyId, event_type: 'other', title: 'Living person event', sensitivity: 'general', moderation_status: 'approved' },
      ]).select('id,title'), 'create synthetic events')
      const visibleEvent = events.find((event: { title: string; id: string }) => event.title === 'Visible synthetic event')!.id
      const hiddenEvent = events.find((event: { title: string; id: string }) => event.title === 'Living person event')!.id
      assertNoError(await service.from('family_event_people').insert([
        { family_id: familyId, event_id: visibleEvent, family_member_id: visiblePerson },
        { family_id: familyId, event_id: hiddenEvent, family_member_id: livingPerson },
      ]), 'create synthetic event links')

      const sources = ensureNoError(await service.from('family_sources').insert([
        { family_id: familyId, title: 'General synthetic citation', sensitivity: 'general' },
        { family_id: familyId, title: 'Sensitive synthetic citation', sensitivity: 'sensitive' },
      ]).select('id,title'), 'create synthetic sources')
      assertNoError(await service.from('family_source_citations').insert({
        family_id: familyId, source_id: sources.find((source: { title: string; id: string }) => source.title.startsWith('Sensitive'))!.id,
        family_member_id: livingPerson, citation_detail: 'synthetic hidden linkage',
      }), 'create synthetic citation')

      const mediaPath = `${familyId}/synthetic/general.jpg`
      const sensitivePath = `${familyId}/synthetic/sensitive.jpg`
      const livingPath = `${familyId}/synthetic/living.jpg`
      const revokePath = `${familyId}/synthetic/revocation-probe.jpg`
      for (const path of [mediaPath, sensitivePath, livingPath, revokePath]) {
        ensureNoError(await service.storage.from('family-archive-private').upload(path, new Blob(['synthetic image bytes'], { type: 'image/jpeg' }), { contentType: 'image/jpeg' }), 'upload synthetic Storage object')
        uploadedPaths.push(path)
      }
      const media = ensureNoError(await service.from('family_media_references').insert([
        { family_id: familyId, object_path: mediaPath, media_kind: 'photo', sensitivity: 'general' },
        { family_id: familyId, object_path: sensitivePath, media_kind: 'photo', sensitivity: 'sensitive' },
        { family_id: familyId, object_path: livingPath, media_kind: 'photo', sensitivity: 'general' },
        { family_id: familyId, object_path: revokePath, media_kind: 'photo', sensitivity: 'general' },
      ]).select('id,object_path'), 'create synthetic media references')
      assertNoError(await service.from('family_media_people').insert({
        family_id: familyId, media_id: media.find((row: { object_path: string; id: string }) => row.object_path === livingPath)!.id, family_member_id: livingPerson,
      }), 'link synthetic media to living person')

      const anonymousRead = await anon.from('family_members').select('id').eq('family_id', familyId)
      assert(anonymousRead.error !== null, 'anonymous REST select should be rejected')
      const pendingRead = await pending.client.from('family_members').select('id').eq('family_id', familyId)
      assert(!pendingRead.error && (pendingRead.data?.length ?? 0) === 0, 'invited account must see no family rows')
      const revokedRead = await revoked.client.from('family_members').select('id').eq('family_id', familyId)
      assert(!revokedRead.error && (revokedRead.data?.length ?? 0) === 0, 'revoked account must see no family rows')
      const suspendedRead = await suspended.client.from('family_members').select('id').eq('family_id', familyId)
      assert(!suspendedRead.error && (suspendedRead.data?.length ?? 0) === 0, 'suspended account must see no family rows')

      const readerPeople = ensureNoError(await reader.client.from('family_members').select('id,given_names').eq('family_id', familyId), 'read-only direct REST read')
      assert(readerPeople.length === 1 && readerPeople[0].given_names === 'Deceased', 'read-only sees only deceased, approved, general people')
      const readerCrossFamily = ensureNoError(await reader.client.from('family_members').select('id').eq('family_id', secondFamilyId), 'cross-family direct REST query')
      assert(readerCrossFamily.length === 0, 'cross-family direct REST query returns no data')
      const readerRelationships = ensureNoError(await reader.client.from('family_relationships').select('id').eq('family_id', familyId), 'sensitive relationship read')
      assert(readerRelationships.length === 0, 'relationships involving sensitive/living people are hidden')
      const readerEvents = ensureNoError(await reader.client.from('family_events').select('id,title').eq('family_id', familyId), 'sensitive event read')
      assert(readerEvents.length === 1 && readerEvents[0].id === visibleEvent, 'event linked to a hidden person is withheld')
      const readerEventPeople = ensureNoError(await reader.client.from('family_event_people').select('event_id,family_member_id').eq('family_id', familyId), 'event-person link read')
      assert(readerEventPeople.length === 1 && readerEventPeople[0].event_id === visibleEvent, 'event-person joins cannot leak hidden people')
      const readerCitations = ensureNoError(await reader.client.from('family_source_citations').select('id').eq('family_id', familyId), 'sensitive citation read')
      assert(readerCitations.length === 0, 'citation does not leak hidden target/source linkage')
      const readerMedia = ensureNoError(await reader.client.from('family_media_references').select('id,object_path').eq('family_id', familyId), 'sensitive media metadata read')
      const visiblePaths = new Set(readerMedia.map((row: { object_path: string }) => row.object_path))
      assert(visiblePaths.size === 2 && visiblePaths.has(mediaPath) && visiblePaths.has(revokePath), 'only general media without hidden people is visible')

      const deniedInsert = await reader.client.from('family_members').insert({ family_id: familyId, given_names: 'Reader', surname: 'Denied', moderation_status: 'pending', created_by: reader.user.id }).select('id')
      assert(deniedInsert.error !== null, 'read-only cannot insert records through REST')
      const deniedStorageUpload = await reader.client.storage.from('family-archive-private').upload(`${familyId}/reader/denied.jpg`, new Blob(['x'], { type: 'image/jpeg' }), { contentType: 'image/jpeg' })
      assert(deniedStorageUpload.error !== null, 'read-only cannot upload through Storage API')
      const hiddenDownload = await reader.client.storage.from('family-archive-private').download(sensitivePath)
      assert(hiddenDownload.error !== null, 'sensitive photo cannot be downloaded through Storage API')
      const hiddenLinkedDownload = await reader.client.storage.from('family-archive-private').download(livingPath)
      assert(hiddenLinkedDownload.error !== null, 'photo linked to a living person cannot be downloaded')
      const directSign = await reader.client.storage.from('family-archive-private').createSignedUrl(mediaPath, 2)
      assert(directSign.error !== null, 'direct Storage API signing is blocked so callers cannot request long-lived links')
      const directVisibleDownload = await reader.client.storage.from('family-archive-private').download(mediaPath)
      assert(directVisibleDownload.error !== null, 'even visible archive objects require a capped Edge Function URL')
      const signedResponse = ensureNoError(await reader.client.functions.invoke('create-family-media-url', {
        body: { family_id: familyId, media_id: media.find((row: { object_path: string; id: string }) => row.object_path === mediaPath)!.id, expires_in: 2 },
        headers: { Origin: 'http://localhost:5173' },
      }), 'create short-lived signed URL through JWT-protected media function')
      assert(signedResponse.expires_in === 2, 'signing function returns only the requested capped lifetime')
      // `functions serve` signs URLs against the stack's internal runtime
      // gateway. Route the same signed path/token through the host API port.
      const signed = { signedUrl: new URL(signedResponse.signed_url as string).toString() }
      const signedUrl = new URL(signed.signedUrl)
      if (localGatewayHost.includes(signedUrl.hostname)) signedUrl.host = new URL(url).host
      const stillValid = await fetch(signedUrl)
      assert(stillValid.ok, 'new signed URL should work before expiry')
      await new Promise((resolve) => setTimeout(resolve, 2200))
      const expired = await fetch(signedUrl)
      assert(!expired.ok, 'signed URL should stop working after expiry')

      const memberAuth = await member.client.auth.getUser()
      if (memberAuth.error || !memberAuth.data.user) throw new Error('verify family-member JWT failed')
      assert(memberAuth.data.user.id === member.user.id, 'family-member token resolves to expected Auth user')
      const memberMembership = ensureNoError(await member.client.from('family_memberships').select('role,status').eq('family_id', familyId).single(), 'verify family-member membership')
      assert(memberMembership.role === 'family_member' && memberMembership.status === 'active', 'family-member fixture has active contributor role')
      const memberDraft = await member.client.from('family_members').insert({ family_id: familyId, given_names: 'Member', surname: 'Pending', moderation_status: 'pending', created_by: member.user.id })
      assertNoError(memberDraft, 'family-member pending contribution')
      const memberApproval = await member.client.from('family_members').insert({ family_id: familyId, given_names: 'Member', surname: 'Escalation', living_status: 'deceased', sensitivity: 'general', moderation_status: 'approved', created_by: member.user.id }).select('id')
      assert(memberApproval.error !== null, 'family member cannot self-approve')
      const adminUpdate = ensureNoError(await admin.client.from('family_members').update({ biography: 'Synthetic admin edit' }).eq('id', visiblePerson).select('id').single(), 'administrator direct REST update')
      assert(adminUpdate.id === visiblePerson, 'administrator has intended archive update permission')
      const adminSensitiveMedia = ensureNoError(await admin.client.functions.invoke('create-family-media-url', {
        body: { family_id: familyId, media_id: media.find((row: { object_path: string; id: string }) => row.object_path === sensitivePath)!.id, expires_in: 2 },
        headers: { Origin: 'http://localhost:5173' },
      }), 'administrator signed URL for sensitive family media')
      assert(adminSensitiveMedia.expires_in === 2, 'administrator media links follow the same short expiry cap')

      const invitationId = crypto.randomUUID()
      assertNoError(await service.from('family_invitations').insert({ id: invitationId, family_id: familyId, email: pending.email, role: 'family_member', status: 'pending', auth_user_id: pending.user.id, invited_by: admin.user.id }), 'insert synthetic pending invitation')
      const accepted = ensureNoError(await pending.client.rpc('accept_family_invitation', { invitation_id: invitationId }), 'accept synthetic invitation')
      assert(accepted === true, 'pending invitee can accept own invitation')
      const wrongInvite = await member.client.rpc('accept_family_invitation', { invitation_id: invitationId })
      assert(wrongInvite.error !== null, 'different user cannot accept invitation')

      const expiredId = crypto.randomUUID()
      assertNoError(await service.from('family_invitations').insert({ id: expiredId, family_id: familyId, email: pending.email, role: 'family_member', status: 'pending', auth_user_id: pending.user.id, invited_by: admin.user.id, expires_at: new Date(Date.now() - 60_000).toISOString() }), 'insert expired synthetic invitation')
      const expiredAccept = await pending.client.rpc('accept_family_invitation', { invitation_id: expiredId })
      assert(expiredAccept.error !== null, 'expired invitation cannot be accepted')

      assertNoError(await service.from('family_memberships').update({ status: 'revoked' }).eq('family_id', familyId).eq('user_id', reader.user.id), 'revoke synthetic read-only user')
      const postRevokeRead = await reader.client.from('family_members').select('id').eq('family_id', familyId)
      assert(!postRevokeRead.error && postRevokeRead.data?.length === 0, 'existing Auth session loses direct REST access after revocation')
      const postRevokeStorage = await reader.client.storage.from('family-archive-private').download(revokePath)
      assert(postRevokeStorage.error !== null, 'existing Auth session loses authenticated Storage access after revocation')
      const postRevokeSigned = await reader.client.functions.invoke('create-family-media-url', {
        body: { family_id: familyId, media_id: media.find((row: { object_path: string; id: string }) => row.object_path === revokePath)!.id, expires_in: 2 },
        headers: { Origin: 'http://localhost:5173' },
      })
      assert(postRevokeSigned.error !== null, 'revoked member cannot request a fresh signed URL through Edge Function')

      const familyForRace = ensureNoError(await service.from('families').insert({ name: 'Synthetic Admin Race Family', slug: `${familySlug}-race` }).select('id').single(), 'create synthetic race family')
      additionalFamilyIds.push(familyForRace.id)
      const raceAdminA = await syntheticUser(service, 'race-admin-a', 'administrator', familyForRace.id, 'active', createdUsers)
      const raceAdminB = await syntheticUser(service, 'race-admin-b', 'administrator', familyForRace.id, 'active', createdUsers)
      const [raceA, raceB] = await Promise.all([
        service.rpc('revoke_family_membership', { target_family_id: familyForRace.id, target_membership_id: (await service.from('family_memberships').select('id').eq('family_id', familyForRace.id).eq('user_id', raceAdminB.user.id).single()).data!.id, actor_user_id: raceAdminA.user.id }),
        service.rpc('revoke_family_membership', { target_family_id: familyForRace.id, target_membership_id: (await service.from('family_memberships').select('id').eq('family_id', familyForRace.id).eq('user_id', raceAdminA.user.id).single()).data!.id, actor_user_id: raceAdminB.user.id }),
      ])
      assert(Number(!raceA.error) + Number(!raceB.error) === 1, 'only one of two concurrent administrator revocations may succeed')
      const remainingAdmins = ensureNoError(await service.from('family_memberships').select('id').eq('family_id', familyForRace.id).eq('role', 'administrator').eq('status', 'active'), 'verify remaining administrator')
      assert(remainingAdmins.length === 1, 'concurrent revocation leaves exactly one active administrator')
    } finally {
      if (familyId) {
        for (const path of uploadedPaths) await service.storage.from('family-archive-private').remove([path])
        await service.from('families').delete().in('id', [familyId, secondFamilyId, ...additionalFamilyIds].filter(Boolean))
      }
      if (createdUsers.length) await service.auth.admin.deleteUser(createdUsers.at(-1)!).catch(() => undefined)
      for (const id of createdUsers.slice(0, -1)) await service.auth.admin.deleteUser(id).catch(() => undefined)
    }
  },
})
