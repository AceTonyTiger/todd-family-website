import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { features } from '../data/features'
import { FamilyArchive } from '../pages/FamilyArchive'
import { FamilyRecordReview } from './FamilyRecordReview'
import { FamilyHistory } from '../pages/FamilyHistory'
import { FamilyLocations } from './FamilyLocations'
import { createFamilyMediaPreviewUrlMaps, downloadFamilyMediaBlob } from '../lib/privateMedia'
import { formatArchiveSyncSummary, localArchiveSyncEnabled, syncLocalFamilyArchive, syncLocalWelcomeMusic } from '../lib/localArchiveSync'

type Panel = 'overview' | 'members' | 'locations' | 'review' | 'users' | 'features' | 'appearance' | 'activity' | 'storage' | 'imports' | 'history' | 'backups'
type Appearance = { site_title: string; site_subtitle: string; hero_image_path: string; appearance: { welcome_enabled?: boolean; welcome_media_ids?: string[]; welcome_music_enabled?: boolean; welcome_music_media_id?: string; welcome_music_volume?: number } }
type MemberRow = { id: string; given_names: string; surname: string; birth_date: string | null; sensitivity: string; moderation_status: string }
type AccessRow = { id: string; user_id: string; role: string; status: string; created_at: string; email?: string; display_name?: string }
type WelcomePhoto = { id: string; title: string; url: string }
type SecurityDiagnosticRow = { name: string; status: 'PASS' | 'FAIL'; detail: string; httpStatus?: number }
const securityDiagnosticFunctions = [
  'invite-family-member', 'manage-family-access', 'revoke-family-membership',
  'import-family-gedcom', 'create-family-media-url',
] as const

const panels: { id: Panel; label: string; icon: string; state: 'working' | 'placeholder' }[] = [
  { id: 'overview', label: 'Overview', icon: '▦', state: 'working' },
  { id: 'members', label: 'Family members', icon: '◉', state: 'working' },
  { id: 'locations', label: 'Family Locations', icon: '⌖', state: 'working' },
  { id: 'review', label: 'Family Record Review', icon: '⌕', state: 'working' },
  { id: 'users', label: 'User access & invitations', icon: '♙', state: 'working' },
  { id: 'features', label: 'Feature controls', icon: '▧', state: 'working' },
  { id: 'appearance', label: 'Website appearance', icon: '◈', state: 'working' },
  { id: 'activity', label: 'Activity log', icon: '◷', state: 'working' },
  { id: 'storage', label: 'Storage usage', icon: '▤', state: 'working' },
  { id: 'imports', label: 'Import & export', icon: '⇄', state: 'working' },
  { id: 'history', label: 'Family History', icon: '⌂', state: 'working' },
  { id: 'backups', label: 'Backup & restoration', icon: '⟳', state: 'placeholder' },
]

export function Administration({
  appearance, onAppearanceChange, featureSettings, onFeatureSettingsChange, onReviewPerson,
}: {
  appearance: Appearance
  onAppearanceChange: (next: Appearance) => void
  featureSettings: Record<string, boolean>
  onFeatureSettingsChange: (key: string, enabled: boolean) => void
  onReviewPerson?: (id: string) => void
}) {
  const { client, membership, user } = useAuth()
  const [panel, setPanel] = useState<Panel>('overview')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const [members, setMembers] = useState<MemberRow[]>([])
  const [users, setUsers] = useState<AccessRow[]>([])
  const [invites, setInvites] = useState<Array<{ id: string; email: string; role: string; status: string; expires_at: string }>>([])
  const [activity, setActivity] = useState<Array<{ id: string; action: string; entity_type: string; created_at: string; actor_user_id: string | null }>>([])
  const [imports, setImports] = useState<Array<{ id: string; format: string; source_filename: string; status: string; created_at: string; summary: Record<string, unknown> | null }>>([])
  const [mediaBytes, setMediaBytes] = useState<number | null>(null)
  const [memberForm, setMemberForm] = useState({ given_names: '', surname: '', birth_date: '' })
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'family_member' })
  const [appearanceForm, setAppearanceForm] = useState(appearance)
  const [welcomeMusicPreviewUrl, setWelcomeMusicPreviewUrl] = useState('')
  const [welcomeMusicBusy, setWelcomeMusicBusy] = useState(false)
  const [welcomeMusicPreviewBusy, setWelcomeMusicPreviewBusy] = useState(false)
  const [welcomeMusicSyncBusy, setWelcomeMusicSyncBusy] = useState(false)
  const [welcomeMusicTracks, setWelcomeMusicTracks] = useState<Array<{ id: string; title: string }>>([])
  const previewAudioRef = useRef<HTMLAudioElement>(null)
  const [welcomePhotos, setWelcomePhotos] = useState<WelcomePhoto[]>([])
  const [welcomePhotosLoading, setWelcomePhotosLoading] = useState(false)
  const [welcomePhotosMoreLoading, setWelcomePhotosMoreLoading] = useState(false)
  const welcomePhotoRowsRef = useRef<WelcomePhoto[]>([])
  const welcomePhotoIdsRef = useRef<string[]>([])
  const [syncBusy, setSyncBusy] = useState(false)
  const [securityDiagnosticBusy, setSecurityDiagnosticBusy] = useState(false)
  const [securityDiagnosticResults, setSecurityDiagnosticResults] = useState<SecurityDiagnosticRow[] | null>(null)

  const familyId = membership?.family_id
  const canRunSecurityDiagnostic = membership?.role === 'administrator' && membership.status === 'active'
  useEffect(() => setAppearanceForm(appearance), [appearance])
  useEffect(() => () => { if (welcomeMusicPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(welcomeMusicPreviewUrl) }, [welcomeMusicPreviewUrl])

  const loadPanel = async () => {
    if (!client || !familyId) return
    setError(''); setSuccess('')
    if (panel === 'members') {
      const { data, error: e } = await client.from('family_members').select('id,given_names,surname,birth_date,sensitivity,moderation_status').eq('family_id', familyId).order('surname')
      if (e) setError('Family records could not be loaded.'); else setMembers((data ?? []) as MemberRow[])
    }
    if (panel === 'users') {
      const [{ data: memberRows, error: mError }, { data: inviteRows, error: iError }] = await Promise.all([
        client.from('family_memberships').select('id,user_id,role,status,created_at').eq('family_id', familyId).order('created_at'),
        client.from('family_invitations').select('id,email,role,status,expires_at').eq('family_id', familyId).order('created_at', { ascending: false }).limit(50),
      ])
      if (mError || iError) { setError('User access records could not be loaded.'); return }
      const rows = (memberRows ?? []) as AccessRow[]
      const ids = rows.map((row) => row.user_id)
      const { data: profiles, error: pError } = ids.length ? await client.from('family_user_profiles').select('user_id,email,display_name').in('user_id', ids) : { data: [], error: null }
      if (pError) { setError('User profiles could not be loaded.'); return }
      const byUser = new Map((profiles ?? []).map((profile) => [profile.user_id, profile]))
      setUsers(rows.map((row) => ({ ...row, email: byUser.get(row.user_id)?.email, display_name: byUser.get(row.user_id)?.display_name })))
      setInvites(inviteRows ?? [])
    }
    if (panel === 'activity') {
      const { data, error: e } = await client.from('family_activity_logs').select('id,action,entity_type,created_at,actor_user_id').eq('family_id', familyId).order('created_at', { ascending: false }).limit(100)
      if (e) setError('The activity log could not be loaded.'); else setActivity(data ?? [])
    }
    if (panel === 'imports') {
      const { data, error: e } = await client.from('family_imports').select('id,format,source_filename,status,created_at,summary').eq('family_id', familyId).order('created_at', { ascending: false }).limit(50)
      if (e) setError('Import history could not be loaded.'); else setImports(data ?? [])
    }
    if (panel === 'storage') {
      const { data, error: e } = await client.from('family_media_references').select('file_size_bytes').eq('family_id', familyId)
      if (e) setError('Media reference totals could not be loaded.'); else setMediaBytes((data ?? []).reduce((sum, row) => sum + Number(row.file_size_bytes ?? 0), 0))
    }
    if (panel === 'appearance') {
      setWelcomePhotosLoading(true)
      const { data, error: mediaError } = await client.from('family_media_references').select('id,title,media_kind,object_path,thumbnail_object_path').eq('family_id', familyId).in('media_kind', ['photo', 'audio']).order('captured_date', { ascending: true, nullsFirst: true }).order('title')
      if (mediaError) { setError('Private family photographs could not be loaded for welcome screen selection.'); setWelcomePhotos([]); setWelcomePhotosLoading(false); return }
      const rows = data ?? []
      setWelcomeMusicTracks(rows.filter((row) => row.media_kind === 'audio' && row.object_path.startsWith(`${familyId}/welcome-music/`)).map((row) => ({ id: row.id, title: row.title || 'Untitled soundtrack' })))
      try {
        const photoRows = rows.filter((row) => row.media_kind === 'photo')
        welcomePhotoIdsRef.current = photoRows.map((row) => row.id)
        welcomePhotoRowsRef.current = photoRows.map((row) => ({ id: row.id, title: row.title || 'Family photograph', url: '' }))
        const firstPage = photoRows.slice(0, 24)
        const signed = firstPage.length ? await createFamilyMediaPreviewUrlMaps(client, familyId, firstPage.map((row) => row.id)) : { originalUrls: {}, thumbnailUrls: {} }
        setWelcomePhotos(firstPage.flatMap((row) => { const url = signed.thumbnailUrls[row.id] ?? signed.originalUrls[row.id]; return url ? [{ id: row.id, title: row.title || 'Family photograph', url }] : [] }))
      } catch { setError('Private family photograph previews are unavailable right now.'); setWelcomePhotos([]) }
      setWelcomePhotosLoading(false)
    }
  }
  useEffect(() => { void loadPanel() }, [panel, familyId, client])
  useEffect(() => {
    if (panel !== 'appearance' || !client || !familyId || !welcomePhotos.length) return
    let active = true
    const refresh = async () => {
      try {
        const signed = await createFamilyMediaPreviewUrlMaps(client, familyId, welcomePhotos.map((row) => row.id))
        if (active) setWelcomePhotos((current) => current.map((row) => ({ ...row, url: signed.thumbnailUrls[row.id] ?? signed.originalUrls[row.id] ?? row.url })))
      } catch { /* The current preview links remain visible until their next renewal attempt. */ }
    }
    const timer = window.setInterval(() => { void refresh() }, 45_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [panel, client, familyId, welcomePhotos.length])

  async function loadMoreWelcomePhotos() {
    if (!client || !familyId || welcomePhotosMoreLoading || welcomePhotos.length >= welcomePhotoRowsRef.current.length) return
    setWelcomePhotosMoreLoading(true)
    try {
      const nextRows = welcomePhotoRowsRef.current.slice(welcomePhotos.length, welcomePhotos.length + 24)
      const signed = nextRows.length ? await createFamilyMediaPreviewUrlMaps(client, familyId, nextRows.map((row) => row.id)) : { originalUrls: {}, thumbnailUrls: {} }
      setWelcomePhotos((current) => [...current, ...nextRows.flatMap((row) => { const url = signed.thumbnailUrls[row.id] ?? signed.originalUrls[row.id]; return url ? [{ ...row, url }] : [] })])
    } catch { setError('More private family photograph previews could not be loaded.') }
    setWelcomePhotosMoreLoading(false)
  }

  const featureRows = useMemo(() => features.filter((item) => item.id !== 'home'), [])
  const count = async (table: string) => client!.from(table).select('id', { count: 'exact', head: true }).eq('family_id', familyId!)
  const [overview, setOverview] = useState({ members: 0, users: 0, pending: 0, events: 0 })
  useEffect(() => {
    if (!client || !familyId || panel !== 'overview') return
    void Promise.all([count('family_members'), count('family_memberships'), count('family_invitations'), count('family_events')]).then(([a, b, c, d]) => {
      setOverview({ members: a.count ?? 0, users: b.count ?? 0, pending: c.count ?? 0, events: d.count ?? 0 })
      if (a.error || b.error || c.error || d.error) setError('Some overview totals are unavailable.')
    })
  }, [client, familyId, panel])

  async function addMember(event: FormEvent) {
    event.preventDefault(); if (!client || !familyId || !user) return
    setBusy(true); setError(''); setSuccess('')
    const { error: e } = await client.from('family_members').insert({
      family_id: familyId, given_names: memberForm.given_names.trim(), surname: memberForm.surname.trim(),
      birth_date: memberForm.birth_date || null, birth_date_precision: memberForm.birth_date ? 'exact' : 'unknown',
      moderation_status: 'approved', sensitivity: 'sensitive', living_status: 'unknown', created_by: user.id,
    })
    setBusy(false)
    if (e) setError('The family member could not be saved.')
    else { setMemberForm({ given_names: '', surname: '', birth_date: '' }); setSuccess('Family member record added.'); await loadPanel() }
  }

  async function inviteUser(event: FormEvent) {
    event.preventDefault(); if (!client || !familyId) return
    setBusy(true); setError(''); setSuccess('')
    const { data, error: e } = await client.functions.invoke('invite-family-member', { body: { family_id: familyId, email: inviteForm.email.trim(), role: inviteForm.role } })
    setBusy(false)
    if (e || data?.error) setError(await accessErrorMessage(e, data?.error, 'Invitation service is not available. Confirm the Edge Function has been deployed.'))
    else { setSuccess(data?.message ?? 'Invitation recorded.'); setInviteForm({ email: '', role: 'family_member' }); await loadPanel() }
  }

  async function accessErrorMessage(error: unknown, serverMessage: string | undefined, fallback: string) {
    if (serverMessage) return serverMessage
    if (error && typeof error === 'object' && 'context' in error && error.context instanceof Response) {
      try {
        const body = await error.context.clone().json() as { error?: string }
        if (body.error) return body.error
      } catch { /* Keep the visible fallback if the function returned no JSON body. */ }
    }
    if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return `${fallback} ${error.message}`
    return fallback
  }

  async function manageAccess(body: Record<string, string>, fallback: string) {
    if (!client || !familyId) return
    setBusy(true); setError(''); setSuccess('')
    const { data, error: e } = await client.functions.invoke('manage-family-access', { body: { family_id: familyId, ...body } })
    setBusy(false)
    if (e || data?.error) setError(await accessErrorMessage(e, data?.error, fallback))
    else { setSuccess(data?.message ?? 'Family access updated.'); await loadPanel() }
  }

  async function revokeUser(membershipId: string) {
    if (!window.confirm('Revoke this person’s access to the family archive?')) return
    await manageAccess({ action: 'revoke_membership', membership_id: membershipId }, 'Access could not be revoked.')
  }

  async function resendInvitation(invitationId: string) {
    await manageAccess({ action: 'resend_invitation', invitation_id: invitationId }, 'The invitation could not be resent.')
  }

  async function revokeInvitation(invitationId: string) {
    if (!window.confirm('Revoke this pending invitation? Its acceptance link will no longer grant family access.')) return
    await manageAccess({ action: 'revoke_invitation', invitation_id: invitationId }, 'The pending invitation could not be revoked.')
  }

  async function updateMembership(row: AccessRow, role: string, status: string) {
    await manageAccess({ action: 'update_membership', membership_id: row.id, role, status }, 'The membership change could not be saved.')
  }

  async function saveAppearance(event: FormEvent) {
    event.preventDefault(); if (!client || !familyId) return
    setBusy(true); setError(''); setSuccess('')
    const { error: e } = await client.from('family_settings').update({
      site_title: appearanceForm.site_title.trim(), site_subtitle: appearanceForm.site_subtitle.trim(),
      hero_image_path: appearanceForm.hero_image_path, appearance: appearanceForm.appearance ?? {}, updated_by: user?.id ?? null,
    }).eq('family_id', familyId)
    setBusy(false)
    if (e) setError('Website appearance could not be saved.')
    else { onAppearanceChange(appearanceForm); setSuccess('Website appearance saved.') }
  }

  async function uploadWelcomeMusic(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || !client || !familyId || !user) return
    if (!localArchiveSyncEnabled()) { setError('Welcome soundtrack uploads are available only in the isolated local development site.'); return }
    const extension = file.name.toLowerCase().split('.').pop()
    if (extension !== 'mp3' && extension !== 'm4a') { setError('Choose an MP3 or M4A soundtrack.'); return }
    if (file.size > 15 * 1024 * 1024) { setError('Soundtracks must be 15 MB or smaller for the private archive bucket.'); return }
    const contentType = extension === 'mp3' ? 'audio/mpeg' : 'audio/mp4'
    const objectPath = `${familyId}/welcome-music/${crypto.randomUUID()}.${extension}`
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    setWelcomeMusicBusy(true); setError(''); setSuccess('')
    const { error: uploadError } = await client.storage.from('family-archive-private').upload(objectPath, file, { cacheControl: '3600', contentType, upsert: false })
    if (uploadError) { setWelcomeMusicBusy(false); setError('The soundtrack could not be uploaded to private storage.'); return }
    const { data, error: referenceError } = await client.from('family_media_references').insert({
      family_id: familyId, bucket_id: 'family-archive-private', object_path: objectPath,
      media_kind: 'audio', title: file.name,
      file_size_bytes: file.size, checksum_sha256: checksum, sensitivity: 'general', created_by: user.id,
    }).select('id').single()
    if (referenceError || !data) {
      await client.storage.from('family-archive-private').remove([objectPath])
      setWelcomeMusicBusy(false); setError('The uploaded soundtrack could not be added to the private media catalogue.'); return
    }
    setAppearanceForm((current) => ({ ...current, appearance: { ...current.appearance, welcome_music_enabled: true, welcome_music_media_id: data.id, welcome_music_volume: current.appearance?.welcome_music_volume ?? 0.3 } }))
    setWelcomeMusicTracks((current) => [...current.filter((track) => track.id !== data.id), { id: data.id, title: file.name }])
    if (welcomeMusicPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(welcomeMusicPreviewUrl)
    setWelcomeMusicPreviewUrl(URL.createObjectURL(file))
    setWelcomeMusicBusy(false); setSuccess('Soundtrack uploaded privately. Save appearance to activate it.')
  }

  async function loadWelcomeMusicPreview() {
    const mediaId = appearanceForm.appearance?.welcome_music_media_id
    if (!client || !familyId || !mediaId) return
    setWelcomeMusicPreviewBusy(true); setError('')
    try {
      const blob = await downloadFamilyMediaBlob(client, familyId, mediaId)
      const url = URL.createObjectURL(blob)
      setWelcomeMusicPreviewUrl(url)
      setSuccess('Soundtrack preview is ready.')
    } catch { setError('The private soundtrack preview could not be loaded.') }
    finally { setWelcomeMusicPreviewBusy(false) }
  }

  async function syncWelcomeMusicFolder() {
    if (!client || welcomeMusicSyncBusy || !localArchiveSyncEnabled()) return
    setWelcomeMusicSyncBusy(true); setError(''); setSuccess('')
    try {
      const result = await syncLocalWelcomeMusic(client)
      setWelcomeMusicTracks(result.tracks.map(({ id, title }) => ({ id, title })))
      if (!result.folderAvailable) {
        setError('The local Todd Family Archive/Music folder was not found. Add MP3 or M4A files there and sync again.')
      } else if (result.tracks.length) {
        const currentMusicId = appearanceForm.appearance?.welcome_music_media_id
        const selectedTrackId = currentMusicId && result.tracks.some((track) => track.id === currentMusicId)
          ? currentMusicId
          : result.folderTrackIds[0] ?? result.tracks[0].id
        const shouldEnable = appearanceForm.appearance?.welcome_music_enabled !== true
        const shouldSelect = currentMusicId !== selectedTrackId
        const hasSavedVolume = typeof appearanceForm.appearance?.welcome_music_volume === 'number'
        const shouldDefaultVolume = !hasSavedVolume
        if (shouldEnable || shouldSelect || shouldDefaultVolume) {
          const nextAppearance = { ...appearanceForm, appearance: { ...appearanceForm.appearance, welcome_music_enabled: true, welcome_music_media_id: selectedTrackId, welcome_music_volume: appearanceForm.appearance?.welcome_music_volume ?? 0.3 } }
          setAppearanceForm(nextAppearance)
          const { error: saveError } = await client.from('family_settings').update({ appearance: nextAppearance.appearance, updated_by: user?.id ?? null }).eq('family_id', familyId!)
          if (!saveError) onAppearanceChange(nextAppearance)
          else { setError('Tracks were synced, but the welcome soundtrack setting could not be saved. Review the selection and save Website Appearance.'); return }
        }
        setSuccess(`Music folder sync complete: ${result.imported} imported, ${result.skippedDuplicates} duplicates skipped${result.skippedOversize ? `, ${result.skippedOversize} over 15 MB skipped` : ''}.${shouldSelect ? ' The archive soundtrack was selected.' : ''}${shouldEnable ? ' Welcome music is enabled.' : ''}${shouldDefaultVolume ? ' Default volume is 30%.' : ''}`)
      } else setSuccess(`Music folder checked: no supported tracks found${result.skippedOversize ? `; ${result.skippedOversize} over 15 MB skipped` : ''}.`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Local music synchronization failed.') }
    finally { setWelcomeMusicSyncBusy(false) }
  }

  async function toggleFeature(key: string, enabled: boolean) {
    if (!client || !familyId || !user) return
    setError(''); const { error: e } = await client.from('family_feature_settings').upsert({ family_id: familyId, feature_key: key, enabled, updated_by: user.id }, { onConflict: 'family_id,feature_key' })
    if (e) setError('Feature setting was not saved. Database policy rejected the change.')
    else { onFeatureSettingsChange(key, enabled); setSuccess(`${features.find((feature) => feature.id === key)?.label ?? key} ${enabled ? 'enabled' : 'disabled'}.`) }
  }

  async function syncArchive() {
    if (!client || syncBusy) return
    setSyncBusy(true); setError(''); setSuccess('')
    try {
      const result = await syncLocalFamilyArchive(client)
      await loadPanel()
      setSuccess(formatArchiveSyncSummary(result))
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Local archive synchronization failed.') }
    finally { setSyncBusy(false) }
  }

  async function runSecurityDiagnostic() {
    if (!client || !familyId || !canRunSecurityDiagnostic || securityDiagnosticBusy) return
    setSecurityDiagnosticBusy(true)
    setSecurityDiagnosticResults(null)
    const dummyId = '00000000-0000-4000-8000-000000000000'
    const rows = await Promise.all(securityDiagnosticFunctions.map(async (name): Promise<SecurityDiagnosticRow> => {
      const body = { family_id: familyId, diagnostic: true, ...(name === 'create-family-media-url' ? { media_id: dummyId } : {}), ...(name === 'revoke-family-membership' ? { membership_id: dummyId } : {}) }
      try {
        const { data, error: invokeError } = await client.functions.invoke(name, { body })
        if (!invokeError && data?.diagnostic === true && data?.authenticated === true) {
          return { name, status: 'PASS', detail: name === 'create-family-media-url' ? 'Authenticated session and active membership verified; privileged key lookup succeeded.' : 'Authenticated administrator and privileged key lookup succeeded.', httpStatus: 200 }
        }

        const context = invokeError && typeof invokeError === 'object' && 'context' in invokeError ? invokeError.context : null
        let httpStatus: number | undefined
        let detail = invokeError?.message || 'The function returned an unexpected diagnostic response.'
        if (context instanceof Response) {
          httpStatus = context.status
          try {
            const payload = await context.clone().json() as { error?: unknown }
            if (typeof payload?.error === 'string') detail = payload.error.slice(0, 300)
          } catch {
            detail = context.statusText || detail
          }
        }
        if (httpStatus === 401) detail = 'The site session was not accepted by Supabase Auth. Refresh your sign-in and retry.'
        else if (httpStatus === 403) detail = detail || 'The active administrator membership check was denied.'
        else if (httpStatus === 500 && !detail) detail = 'The function could not verify its runtime key or membership lookup.'
        return { name, status: 'FAIL', detail, httpStatus }
      } catch (cause) {
        return { name, status: 'FAIL', detail: cause instanceof Error ? cause.message : 'The function request failed before a response was received.' }
      }
    }))
    setSecurityDiagnosticResults(rows)
    setSecurityDiagnosticBusy(false)
  }

  return <section className="admin-page" aria-labelledby="admin-title">
    <div className="admin-heading"><div><p className="eyebrow">Private archive controls</p><h1 id="admin-title">Administration</h1><p>Manage records and access for this family archive.</p></div><div className="admin-heading-actions">{localArchiveSyncEnabled() && <button type="button" className="admin-primary" onClick={() => void syncArchive()} disabled={syncBusy}>{syncBusy ? 'Syncing archive…' : 'Sync Family Archive'}</button>}<span className="admin-role-pill">Administrator</span></div></div>
    {syncBusy && <p className="archive-sync-progress" role="status"><span aria-hidden="true" />Scanning the archive and subfolders, checking duplicates, reading Finder tags, and preparing private thumbnails…</p>}
    <div className="admin-layout"><nav className="admin-nav" aria-label="Administration sections">{panels.map((item) => <button key={item.id} className={panel === item.id ? 'active' : ''} onClick={() => setPanel(item.id)}><span>{item.icon}</span>{item.label}<small>{item.state === 'working' ? 'Available' : 'Planned'}</small></button>)}</nav>
      <div className="admin-content"><div className="admin-panel-title"><div><p className="eyebrow">{panels.find((item) => item.id === panel)?.state === 'working' ? 'Available now' : 'Future phase'}</p><h2>{panels.find((item) => item.id === panel)?.label}</h2></div></div>
        {error && <p className="admin-error" role="alert">{error}</p>}{success && <p className="admin-success" role="status">{success}</p>}
        {panel === 'overview' && <div className="admin-overview"><div className="admin-stat"><strong>{overview.members}</strong><span>Archive people</span></div><div className="admin-stat"><strong>{overview.users}</strong><span>Auth memberships</span></div><div className="admin-stat"><strong>{overview.pending}</strong><span>Invitation records</span></div><div className="admin-stat"><strong>{overview.events}</strong><span>Life events</span></div><div className="admin-callout"><strong>Security status</strong><p>Access is protected by Auth, active membership checks, database row policies, and a private storage bucket. The public site shows the sign-in screen only.</p></div>
          {canRunSecurityDiagnostic && <section className="admin-callout security-diagnostic" aria-labelledby="security-diagnostic-title"><strong id="security-diagnostic-title">Staged security rotation</strong><p>Check the signed-in session and runtime key access for all five Edge Functions. This diagnostic performs no invitations, imports, media signing, or record changes.</p><button type="button" className="admin-primary" onClick={() => void runSecurityDiagnostic()} disabled={securityDiagnosticBusy || !client}>{securityDiagnosticBusy ? 'Checking Edge Functions…' : 'Run Security Diagnostic'}</button>
            {securityDiagnosticResults && <div className="security-diagnostic-results" aria-live="polite"><h3>Function checks</h3><ul>{securityDiagnosticResults.map((row) => <li key={row.name} data-status={row.status.toLowerCase()}><div><strong>{row.name}</strong><span>{row.status}{row.httpStatus ? ` · HTTP ${row.httpStatus}` : ''}</span></div><p>{row.detail}</p></li>)}</ul></div>}
          </section>}
        </div>}

        {panel === 'history' && <FamilyHistory editorOnly onPersonSelect={(id) => onReviewPerson?.(id)} />}

        {panel === 'locations' && <FamilyLocations />}

        {panel === 'members' && <div className="admin-stack"><form className="admin-form" onSubmit={addMember}><h3>Add a family archive person</h3><p className="admin-hint">This creates a family history record; it does not create a website login.</p><div className="admin-form-row"><label>Given name(s)<input required value={memberForm.given_names} onChange={(e) => setMemberForm({ ...memberForm, given_names: e.target.value })} /></label><label>Surname<input required value={memberForm.surname} onChange={(e) => setMemberForm({ ...memberForm, surname: e.target.value })} /></label><label>Birth date (optional)<input type="date" value={memberForm.birth_date} onChange={(e) => setMemberForm({ ...memberForm, birth_date: e.target.value })} /></label></div><button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : 'Add record'}</button></form><div className="admin-list">{members.length ? members.map((person) => <article key={person.id}><span className="record-monogram">{person.given_names.slice(0, 1)}{person.surname.slice(0, 1)}</span><div><strong>{person.given_names} {person.surname}</strong><small>{person.birth_date ?? 'Date not recorded'} · {person.moderation_status} · {person.sensitivity}</small></div></article>) : <p className="admin-empty">No family member records are stored yet.</p>}</div></div>}

        {panel === 'review' && <FamilyRecordReview onReviewPerson={onReviewPerson} />}

        {panel === 'users' && <div className="admin-stack">
          <form className="admin-form" onSubmit={inviteUser}>
            <h3>Invite a family account</h3>
            <p className="admin-hint">Invitations are sent by Supabase Auth. Public self-registration remains disabled. Existing accounts are never duplicated.</p>
            <div className="admin-form-row">
              <label>Email address<input required type="email" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} /></label>
              <label>Role<select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}><option value="family_member">Family member</option><option value="read_only">Read only</option><option value="administrator">Administrator</option></select></label>
            </div>
            <button className="admin-primary" disabled={busy}>{busy ? 'Sending…' : 'Create invitation'}</button>
          </form>
          <div className="admin-list"><h3>Family memberships</h3>
            {users.length ? users.map((row) => <article key={row.id}>
              <span className="record-monogram">{(row.display_name || row.email || '?').slice(0, 1).toUpperCase()}</span>
              <div><strong>{row.display_name || row.email || 'Invited account'}</strong><small>{row.email} · {row.role.replaceAll('_', ' ')} · {row.status}</small></div>
              {row.user_id !== user?.id && row.status !== 'invited' && <div className="membership-actions">
                <label className="sr-only" htmlFor={`membership-role-${row.id}`}>Role for {row.email ?? 'family account'}</label>
                <select id={`membership-role-${row.id}`} aria-label={`Role for ${row.email ?? 'family account'}`} value={row.role} disabled={busy} onChange={(event) => void updateMembership(row, event.target.value, row.status === 'revoked' ? 'active' : row.status)}>
                  <option value="family_member">Family member</option><option value="read_only">Read only</option><option value="administrator">Administrator</option>
                </select>
                {row.status === 'active' && <button className="admin-danger-link" disabled={busy} onClick={() => void updateMembership(row, row.role, 'suspended')}>Suspend</button>}
                {(row.status === 'suspended' || row.status === 'revoked') && <button className="admin-danger-link membership-restore" disabled={busy} onClick={() => void updateMembership(row, row.role, 'active')}>Restore</button>}
                {row.status === 'active' && <button className="admin-danger-link" disabled={busy} onClick={() => void revokeUser(row.id)}>Revoke</button>}
              </div>}
            </article>) : <p className="admin-empty">No family memberships found.</p>}
          </div>
          <div className="admin-list"><h3>Invitation history</h3>
            {invites.length ? invites.map((invite) => <article key={invite.id}>
              <span className={`status-dot status-${invite.status}`} />
              <div><strong>{invite.email}</strong><small>{invite.role.replaceAll('_', ' ')} · {invite.status} · expires {new Date(invite.expires_at).toLocaleDateString()}</small></div>
              {invite.status === 'pending' && <div className="membership-actions">
                <button className="admin-danger-link membership-restore" disabled={busy} onClick={() => void resendInvitation(invite.id)}>Resend fresh link</button>
                <button className="admin-danger-link" disabled={busy} onClick={() => void revokeInvitation(invite.id)}>Revoke invite</button>
              </div>}
            </article>) : <p className="admin-empty">No invitations recorded yet.</p>}
          </div>
        </div>}

        {panel === 'features' && <div className="feature-settings-list">{featureRows.map((item) => <label key={item.id} className="feature-setting"><span><strong>{item.label}</strong><small>{item.description}</small></span><input type="checkbox" checked={featureSettings[item.id] ?? item.enabled} onChange={(e) => void toggleFeature(item.id, e.target.checked)} /><span className="switch-label">{(featureSettings[item.id] ?? item.enabled) ? 'Enabled' : 'Disabled'}</span></label>)}</div>}

        {panel === 'appearance' && <form className="admin-form appearance-form" onSubmit={saveAppearance}>
          <h3>Scrapbook identity</h3><p className="admin-hint">Theme colours remain the approved Scottish palette. These settings only change the title, subtitle, and hero placeholder image.</p>
          <label>Site title<input required maxLength={70} value={appearanceForm.site_title} onChange={(e) => setAppearanceForm({ ...appearanceForm, site_title: e.target.value })} /></label>
          <label>Subtitle<input required maxLength={120} value={appearanceForm.site_subtitle} onChange={(e) => setAppearanceForm({ ...appearanceForm, site_subtitle: e.target.value })} /></label>
          <label>Hero image<select value={appearanceForm.hero_image_path} onChange={(e) => setAppearanceForm({ ...appearanceForm, hero_image_path: e.target.value })}><option value="/images/highlands-dawn.jpg">Highland loch at dawn</option><option value="/images/edinburgh-blue-hour.jpg">Edinburgh at blue hour</option><option value="/images/highland-cottage.jpg">Highland cottage</option><option value="/images/skye-coast.jpg">Skye coastline</option></select></label>
          <fieldset className="welcome-settings"><legend>Cinematic welcome screen</legend>
            <label className="welcome-enable"><input type="checkbox" checked={appearanceForm.appearance?.welcome_enabled !== false} onChange={(event) => setAppearanceForm((current) => ({ ...current, appearance: { ...current.appearance, welcome_enabled: event.target.checked } }))} /><span><strong>Show welcome screen after login</strong><small>Shown once per login session.</small></span></label>
            <p className="admin-hint">Choose the private family photographs used in the opening montage. With no saved selection, all available photographs are included.</p>
            {welcomePhotosLoading ? <p className="admin-empty">Loading private photographs…</p> : welcomePhotos.length ? <><div className="welcome-media-picker">{welcomePhotos.map((photo) => {
              const savedSelection = appearanceForm.appearance?.welcome_media_ids
              const selected = savedSelection === undefined ? true : savedSelection.includes(photo.id)
              return <label className={`welcome-media-choice${selected ? ' is-selected' : ''}`} key={photo.id} data-media-id={photo.id}><input type="checkbox" checked={selected} onChange={(event) => setAppearanceForm((current) => {
                const before = current.appearance?.welcome_media_ids ?? welcomePhotoIdsRef.current
                const next = event.target.checked ? [...new Set([...before, photo.id])] : before.filter((id) => id !== photo.id)
                return { ...current, appearance: { ...current.appearance, welcome_media_ids: next } }
              })} /><img src={photo.url} alt="" loading="lazy" /><span>{photo.title}</span></label>
            })}</div>{welcomePhotos.length < welcomePhotoRowsRef.current.length && <button type="button" className="admin-quiet-action" onClick={() => void loadMoreWelcomePhotos()} disabled={welcomePhotosMoreLoading}>{welcomePhotosMoreLoading ? 'Loading photographs…' : `Load more photographs (${welcomePhotoRowsRef.current.length - welcomePhotos.length} remaining)`}</button>}</> : <p className="admin-empty">No available photographs are in the private media library yet.</p>}
          </fieldset>
          {localArchiveSyncEnabled() ? <fieldset className="welcome-settings"><legend>Welcome music</legend>
            <label className="welcome-enable"><input type="checkbox" checked={appearanceForm.appearance?.welcome_music_enabled === true} onChange={(event) => setAppearanceForm((current) => ({ ...current, appearance: { ...current.appearance, welcome_music_enabled: event.target.checked } }))} /><span><strong>Play music on the welcome screen</strong><small>Browsers may require a click to enable sound.</small></span></label>
            <label className="welcome-music-select">Soundtrack<select value={appearanceForm.appearance?.welcome_music_media_id ?? ''} onChange={(event) => {
              if (welcomeMusicPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(welcomeMusicPreviewUrl)
              setWelcomeMusicPreviewUrl('')
              setAppearanceForm((current) => ({ ...current, appearance: { ...current.appearance, welcome_music_media_id: event.target.value || undefined, ...(event.target.value ? {} : { welcome_music_enabled: false }) } }))
            }}><option value="">Choose a soundtrack</option>{welcomeMusicTracks.map((track) => <option key={track.id} value={track.id}>{track.title}</option>)}</select></label>
            <label className="welcome-music-upload">Upload or replace soundtrack<input type="file" accept=".mp3,.m4a,audio/mpeg,audio/mp4,audio/x-m4a" onChange={(event) => void uploadWelcomeMusic(event)} disabled={welcomeMusicBusy} /></label>
            <div className="welcome-music-sync"><button type="button" className="admin-quiet-action" onClick={() => void syncWelcomeMusicFolder()} disabled={welcomeMusicSyncBusy}>{welcomeMusicSyncBusy ? 'Syncing Music folder…' : 'Sync Music Folder'}</button><small>Scans ~/Desktop/Todd Family Archive/Music and subfolders; originals stay unchanged.</small></div>
            <p className="admin-hint">MP3 and M4A only, up to 15 MB. Tracks are stored in the private family bucket. Upload music you have permission to use; no music is bundled or downloaded.</p>
            {appearanceForm.appearance?.welcome_music_media_id ? <div className="welcome-music-preview-actions"><span>{welcomeMusicPreviewUrl ? 'Soundtrack preview ready.' : 'A private soundtrack is selected.'}</span><button type="button" className="admin-quiet-action" onClick={() => void loadWelcomeMusicPreview()} disabled={welcomeMusicPreviewBusy}>{welcomeMusicPreviewBusy ? 'Loading preview…' : 'Load music preview'}</button></div> : <p className="admin-empty">No welcome soundtrack selected.</p>}
            {welcomeMusicPreviewUrl && <audio ref={previewAudioRef} className="welcome-music-preview" controls preload="metadata" src={welcomeMusicPreviewUrl} aria-label="Preview welcome soundtrack" />}
            <label className="welcome-music-volume">Default volume <input type="range" min="0" max="100" step="5" value={Math.round((appearanceForm.appearance?.welcome_music_volume ?? 0.3) * 100)} onChange={(event) => setAppearanceForm((current) => ({ ...current, appearance: { ...current.appearance, welcome_music_volume: Number(event.target.value) / 100 } }))} /><output>{Math.round((appearanceForm.appearance?.welcome_music_volume ?? 0.3) * 100)}%</output></label>
          </fieldset> : <p className="admin-hint">Welcome soundtrack controls are available only in the isolated local development environment.</p>}
          <button className="admin-primary" disabled={busy || welcomeMusicBusy}>{busy ? 'Saving…' : welcomeMusicBusy ? 'Uploading soundtrack…' : 'Save appearance'}</button><p className="admin-hint">The hero image can be changed above; background video selection remains future work.</p>
        </form>}

        {panel === 'activity' && <div className="admin-list"><p className="admin-hint">Metadata-only audit entries. Changes are recorded without storing before/after family content.</p>{activity.length ? activity.map((entry) => <article key={entry.id}><span className="activity-mark">◷</span><div><strong>{entry.action.replaceAll('_', ' ')} · {entry.entity_type.replaceAll('family_', '').replaceAll('_', ' ')}</strong><small>{entry.actor_user_id ? `Account ${entry.actor_user_id.slice(0, 8)}` : 'System'} · {new Date(entry.created_at).toLocaleString()}</small></div></article>) : <p className="admin-empty">No activity has been recorded.</p>}</div>}

        {panel === 'storage' && <div className="admin-storage"><span className="storage-icon">▤</span><p className="eyebrow">Catalogued media references</p><strong>{mediaBytes === null ? '—' : `${(mediaBytes / (1024 * 1024)).toFixed(2)} MB`}</strong><p>This total sums file sizes recorded in the archive media catalogue. It may not include unreferenced Storage objects and is not the provider quota meter.</p><div className="admin-callout"><strong>Provider quota</strong><p>Check Supabase Dashboard → Storage for authoritative project usage. No paid upgrade is configured by this page.</p></div></div>}

        {panel === 'imports' && <div className="admin-stack"><FamilyArchive view="import" onNavigate={() => undefined} selectedPersonId="" onPersonSelect={() => undefined} /><div className="admin-list"><h3>Import history</h3>{imports.length ? imports.map((item) => { const retired = item.summary?.source_active === false; return <article key={item.id}><span className="activity-mark">⇄</span><div><strong>{item.source_filename}</strong><small>{item.format} · {retired ? 'archived source · inactive' : item.status} · {new Date(item.created_at).toLocaleString()}</small></div></article> }) : <p className="admin-empty">No import has been committed.</p>}</div><div className="admin-callout"><strong>Todd Ancestry GEDCOM is the single genealogy source</strong><p>Sync Family Trees reads only Todd family tree.ged, applies valid genealogical updates automatically, and preserves manually created profiles and website-only content. The separate Riddell GEDCOM remains an untouched archive original and is not synchronized.</p></div></div>}

        {panel === 'backups' && <div className="admin-stack"><div className="admin-callout"><strong>Backup and restore is a documented procedure.</strong><p>Automatic backup/restore controls are a future feature. No backup has been created from this page.</p><p>Review <code>docs/BACKUP_AND_RESTORE.md</code> before any archive data is entered. Database and original-media exports must be encrypted and stored separately from this public frontend project.</p></div><div className="admin-list"><h3>Backup status</h3><p className="admin-empty">No backup schedule or restore point is registered.</p></div></div>}
      </div>
    </div>
  </section>
}
