import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { createCachedFamilyMediaSignedUrl, createCachedFamilyMediaThumbnailUrlMaps } from '../lib/privateMedia'
import { getPrivateSessionValue, invalidatePrivateSessionCache } from '../lib/privateSessionCache'
import { syncLocalFamilyArchive, syncLocalVideos } from '../lib/localArchiveSync'
import { isAllowedEditedVideoPreview, validateExternalVideoUrl } from '../lib/externalVideoLink'
import { makeImageThumbnail, makeLocalVideoThumbnail, MediaLibrary, type ArchiveMediaData } from './MediaLibrary'

type MemberRow = { id: string; given_names: string; surname: string; birth_date: string | null; maiden_or_previous_names: string[]; alternate_names: string[] }
type MediaRow = { id: string; media_kind: 'photo' | 'video' | 'audio'; title: string; description: string; historical_story: string; object_path: string | null; bucket_id: string; thumbnail_object_path: string | null; external_video_url: string | null; sensitivity: 'general' | 'sensitive' | 'child'; original_filename: string | null; captured_date: string | null; captured_date_text: string | null; captured_date_precision: string; location_id: string | null; album_id: string | null; family_media_people: Array<{ family_member_id: string }>; family_media_events: Array<{ event_id: string }>; family_media_unidentified_people: Array<{ id: string }> }

function displayName(member: MemberRow) { return `${member.given_names} ${member.surname}`.trim() }
function storageErrorDetail(error: unknown) {
  const value = error as { message?: string; statusCode?: string | number; code?: string }
  return [value?.code, value?.statusCode ? `HTTP ${value.statusCode}` : '', value?.message].filter(Boolean).join(' · ') || 'Unknown Storage error'
}
function isExistingStorageObject(error: unknown) {
  const value = error as { message?: string; statusCode?: string | number; code?: string }
  return String(value?.statusCode) === '409' || ['Duplicate', 'ResourceAlreadyExists'].includes(value?.code ?? '') || /already exists|duplicate/i.test(value?.message ?? '')
}
async function cleanupUploadObjects(client: NonNullable<ReturnType<typeof useAuth>['client']>, familyId: string, paths: string[]) {
  if (!paths.length) return { ok: true, detail: '' }
  const { data, error } = await client.functions.invoke('create-family-media-url', { body: { action: 'cleanup-upload', family_id: familyId, paths } })
  const settledPaths = [...(Array.isArray(data?.removed_paths) ? data.removed_paths : []), ...(Array.isArray(data?.retained_paths) ? data.retained_paths : [])]
  if (error || data?.error || paths.some((path) => !settledPaths.includes(path))) {
    return { ok: false, detail: error?.message ?? data?.error ?? 'The server could not confirm cleanup.' }
  }
  return { ok: true, detail: '' }
}
function playbackMimeType(row: MediaRow) {
  const extension = row.original_filename?.split('.').pop()?.toLocaleLowerCase()
  if (row.media_kind === 'audio') {
    if (extension === 'm4a' || extension === 'mp4') return 'audio/mp4'
    if (extension === 'wav') return 'audio/wav'
    if (extension === 'ogg' || extension === 'oga') return 'audio/ogg'
    if (extension === 'aac') return 'audio/aac'
    if (extension === 'flac') return 'audio/flac'
    return 'audio/mpeg'
  }
  if (row.media_kind !== 'video') return 'image/jpeg'
  if (extension === 'mov') return undefined // Chrome does not recognize video/quicktime; let it inspect the private stream.
  if (extension === 'mp4' || extension === 'm4v') return 'video/mp4'
  if (extension === 'webm') return 'video/webm'
  if (extension === 'ogv' || extension === 'ogg') return 'video/ogg'
  return undefined
}

export function ArchiveMediaLibrary({ initialType = 'all', initialMediaId = '', initialPhotoQueueIds = [], onInitialMediaOpened, canDownload = true, onPersonClick }: { initialType?: 'all' | 'photo' | 'video' | 'audio'; initialMediaId?: string; initialPhotoQueueIds?: string[]; onInitialMediaOpened?: () => void; canDownload?: boolean; onPersonClick: (id: string) => void }) {
  const { client, membership, user } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const [data, setData] = useState<ArchiveMediaData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const familyId = membership?.family_id
  const isAdmin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const previewingMember = actualRole === 'administrator' && effectiveRole !== 'administrator'
  const onPersonClickRef = useRef(onPersonClick)
  onPersonClickRef.current = onPersonClick

  const load = useCallback(async () => {
    if (!client || !familyId) { setLoading(false); setError('An active family membership is required.'); return }
    setLoading(true); setError('')
    const sessionScope = `${user?.id ?? 'signed-out'}:${actualRole}:${effectiveRole}`
    const snapshotKey = `family-archive:${familyId}:media-snapshot:${sessionScope}`
    const [mediaResult, peopleResult, eventResult, locationResult, albumResult, reviewResult] = await getPrivateSessionValue(snapshotKey, 300_000, () => Promise.all([
      client.from('family_media_references').select('id,media_kind,title,description,historical_story,object_path,bucket_id,thumbnail_object_path,external_video_url,sensitivity,original_filename,captured_date,captured_date_text,captured_date_precision,location_id,album_id,family_media_people(family_member_id),family_media_events(event_id),family_media_unidentified_people(id)').eq('family_id', familyId).order('created_at', { ascending: false }),
      client.from('family_members').select('id,given_names,surname,birth_date,maiden_or_previous_names,alternate_names,moderation_status').eq('family_id', familyId).order('surname').order('given_names'),
      client.from('family_events').select('id,title,event_type,event_date,event_date_text,place_text,sensitivity,moderation_status').eq('family_id', familyId).order('event_date', { ascending: false, nullsFirst: false }),
      client.from('family_locations').select('id,label,place_text,address_display_mode,display_address,moderation_status').eq('family_id', familyId).order('label'),
      client.from('family_media_albums').select('id,title,description').eq('family_id', familyId).order('title'),
      isAdmin ? client.from('family_media_tag_reviews').select('id,tag_text,tag_kind,candidate_family_member_ids,review_status,media_id,matched_family_member_id').eq('family_id', familyId).in('review_status', ['needs_review','resolved','ignored']).order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    ]))
    if (mediaResult.error || peopleResult.error || eventResult.error || locationResult.error || albumResult.error || reviewResult.error) {
      setError('The private local media records are unavailable. Check the local Supabase stack and family permissions.'); setLoading(false); return
    }
    const people = (peopleResult.data ?? []).filter((person: any) => !previewingMember || person.moderation_status === 'approved') as MemberRow[]
    const visiblePersonIds = new Set(people.map((person) => person.id))
    const visibleEvents = (eventResult.data ?? []).filter((event: any) => !previewingMember || (
      event.moderation_status === 'approved' && event.sensitivity === 'general' && !/\d/.test(event.place_text ?? '')
    ))
    const visibleEventIds = new Set(visibleEvents.map((event: any) => event.id))
    const visibleLocations = (locationResult.data ?? []).filter((location: any) => !previewingMember || (
      location.moderation_status === 'approved' && location.address_display_mode !== 'full_address' && location.display_address == null
      && !/\d/.test(location.label ?? '') && !/\d/.test(location.place_text ?? '')
    ))
    const mediaRows = ((mediaResult.data ?? []) as MediaRow[]).map((row) => previewingMember ? ({
      ...row,
      family_media_people: row.family_media_people.filter((link) => visiblePersonIds.has(link.family_member_id)),
      family_media_events: row.family_media_events.filter((link) => visibleEventIds.has(link.event_id)),
      family_media_unidentified_people: [],
    }) : row)
    const nameById = new Map(people.map((person) => [person.id, displayName(person)]))
    try {
      const thumbnailUrls = await createCachedFamilyMediaThumbnailUrlMaps(client, familyId, mediaRows.map((row) => row.id), sessionScope)
      const items = mediaRows.map((row) => {
        const thumbnailUrl = thumbnailUrls[row.id] ?? ''
        const year = row.captured_date ? Number(row.captured_date.slice(0, 4)) : undefined
        const precision: 'approximate' | 'unknown' | 'exact' = row.captured_date_precision === 'approximate' ? 'approximate' : row.captured_date_precision === 'unknown' ? 'unknown' : 'exact'
        const dateLabel = row.captured_date_text || (row.captured_date ? (precision === 'approximate' ? `c. ${year}` : precision === 'exact' ? row.captured_date.slice(0, 10) : 'Date unknown') : 'Date unknown')
        const linkedLocation = visibleLocations.find((location: any) => location.id === row.location_id)
        return {
          id: row.id, kind: row.media_kind, title: row.title || 'Untitled archive item', description: row.description,
          image: thumbnailUrl, thumbnail: thumbnailUrl || undefined, originalFilename: row.original_filename ?? undefined, alt: row.title || 'Private family archive media', albumId: row.album_id ?? '', dateLabel,
          datePrecision: precision, year, dateText: row.captured_date_text ?? '', dateValue: row.captured_date ?? '', location: linkedLocation?.label ?? '', people: row.family_media_people.map((link) => nameById.get(link.family_member_id)).filter((name): name is string => Boolean(name)),
          addedAt: '', story: row.historical_story,
          personIds: row.family_media_people.map((link) => link.family_member_id), eventIds: row.family_media_events.map((link) => link.event_id),
          locationId: row.location_id, unidentified: row.family_media_unidentified_people.length > 0,
          mimeType: playbackMimeType(row), externalVideoUrl: row.external_video_url ?? undefined, hasPrivateOriginal: Boolean(row.object_path), sensitivity: row.sensitivity,
        }
      })
      setData({
        items,
        albums: albumResult.data ?? [],
        people: people.map((person) => ({ id: person.id, name: displayName(person), searchNames: [...(person.maiden_or_previous_names ?? []), ...(person.alternate_names ?? [])], birthYear: person.birth_date ? Number(person.birth_date.slice(0, 4)) : null })),
        events: visibleEvents.map((event: any) => ({ id: event.id, title: event.title, type: event.event_type, dateLabel: event.event_date_text || event.event_date || 'Date unknown' })),
        locations: visibleLocations.map((location: any) => ({ id: location.id, label: location.label, placeText: location.place_text ?? '' })),
        reviews: (reviewResult.data ?? []).map((review: any) => ({ id: review.id, tag: review.tag_text, type: review.tag_kind, candidates: review.candidate_family_member_ids?.length ?? 0, candidateIds: review.candidate_family_member_ids ?? [], mediaId: review.media_id, status: review.review_status, matchedPersonId: review.matched_family_member_id })),
        canEdit: isAdmin,
        onSync: async () => {
          if (!client) throw new Error('Your archive session is unavailable. Please sign in and try again.')
          const result = await syncLocalFamilyArchive(client)
          invalidatePrivateSessionCache()
          await load()
          return result
        },
        onSyncVideos: async () => {
          if (!client) throw new Error('Your archive session is unavailable. Please sign in and try again.')
          const result = await syncLocalVideos(client)
          invalidatePrivateSessionCache()
          await load()
          return result
        },
        onPersonClick: (id) => onPersonClickRef.current(id),
        onRefreshPreview: async (mediaId) => {
          const previews = await createCachedFamilyMediaThumbnailUrlMaps(client, familyId, [mediaId], sessionScope)
          const url = previews[mediaId]
          if (!url) throw new Error('Media preview could not be renewed.')
          return url
        },
        onRefreshOriginal: (mediaId) => createCachedFamilyMediaSignedUrl(client, familyId, mediaId, sessionScope),
        onCreateExternalVideo: async (input) => {
          const externalUrl = validateExternalVideoUrl(input.externalVideoUrl)
          if (!externalUrl) throw new Error('Use an HTTPS Google Drive or Dropbox sharing URL.')
          if (input.previewFile && !isAllowedEditedVideoPreview(input.previewFile)) throw new Error('Only MP4 preview clips up to 15 MB can be stored privately.')
          const objectPath = input.previewFile ? `${familyId}/edited-previews/${crypto.randomUUID()}.mp4` : null
          const thumbnailRow = mediaRows.find((row) => row.id === input.thumbnailMediaId && row.thumbnail_object_path)
          const thumbnailPath = input.thumbnailFile ? `${familyId}/thumbnails/external-${crypto.randomUUID()}.jpg` : thumbnailRow?.thumbnail_object_path ?? null
          if (input.thumbnailFile && thumbnailPath) {
            const { error: thumbnailError } = await client.storage.from('family-archive-private').upload(thumbnailPath, input.thumbnailFile, { contentType: 'image/jpeg', upsert: false })
            if (thumbnailError) throw new Error('The private video thumbnail could not be uploaded.')
          }
          if (input.previewFile && objectPath) {
            const { error: uploadError } = await client.storage.from('family-archive-private').upload(objectPath, input.previewFile, { contentType: 'video/mp4', upsert: false })
            if (uploadError) { if (input.thumbnailFile && thumbnailPath) await client.storage.from('family-archive-private').remove([thumbnailPath]); throw new Error('The private preview upload was rejected. Check the 15 MB limit and administrator Storage permission.') }
          }
          const { data: created, error: createError } = await client.from('family_media_references').insert({
            family_id: familyId, media_kind: 'video', bucket_id: 'family-archive-private', object_path: objectPath,
            external_video_url: externalUrl, thumbnail_object_path: thumbnailPath,
            title: input.title, description: input.description, captured_date: input.dateValue || null,
            captured_date_text: input.dateText || null, captured_date_precision: input.datePrecision,
            location_id: input.locationId || null, sensitivity: input.sensitivity, created_by: user?.id,
            file_size_bytes: input.sourceVideoFile?.size ?? input.previewFile?.size ?? null, original_filename: input.sourceVideoFile?.name ?? input.previewFile?.name ?? null,
          }).select('id').single()
          if (createError || !created) {
            const paths = [objectPath, input.thumbnailFile ? thumbnailPath : null].filter((value): value is string => Boolean(value))
            if (paths.length) await client.storage.from('family-archive-private').remove(paths)
            throw new Error('The external video entry was rejected by the administrator media policy.')
          }
          if (input.personIds.length) {
            const { error: peopleError } = await client.from('family_media_people').insert(input.personIds.map((personId) => ({ family_id: familyId, media_id: created.id, family_member_id: personId, role: 'depicted' })))
            if (peopleError) throw new Error('The video entry was created, but its family member links could not be saved. Edit the entry to add links.')
          }
          const finderTags = [...new Set(input.finderTags.split(/\r?\n/).map((tag) => tag.trim()).filter(Boolean))]
          if (finderTags.length) {
            const { error: tagsError } = await client.from('family_media_tag_reviews').insert(finderTags.map((tag) => ({ family_id: familyId, media_id: created.id, tag_text: tag, tag_kind: 'unknown', review_status: 'needs_review' })))
            if (tagsError) throw new Error('The video entry was created, but its Finder tags could not be queued for review.')
          }
          const linkedLocation = locationResult.data?.find((location: any) => location.id === input.locationId)
          const linkedPeople = input.personIds.map((id) => people.find((person) => person.id === id)).filter((person): person is MemberRow => Boolean(person))
          let thumbnailUrl = thumbnailRow ? thumbnailUrls[thumbnailRow.id] ?? '' : ''
          if (input.thumbnailFile && thumbnailPath) {
            const { data: signed } = await client.storage.from('family-archive-private').createSignedUrl(thumbnailPath, 3600)
            thumbnailUrl = signed?.signedUrl ?? ''
          }
          return { id: created.id, kind: 'video' as const, title: input.title, description: input.description, story: '', image: thumbnailUrl, thumbnail: thumbnailUrl || undefined, originalFilename: input.sourceVideoFile?.name ?? input.previewFile?.name, alt: input.title || 'External family video', albumId: '', dateLabel: input.dateText || (input.dateValue || 'Date unknown'), datePrecision: input.datePrecision === 'approximate' ? 'approximate' as const : input.datePrecision === 'unknown' ? 'unknown' as const : 'exact' as const, year: input.dateValue ? Number(input.dateValue.slice(0, 4)) : undefined, location: linkedLocation?.label ?? '', people: linkedPeople.map(displayName), addedAt: new Date().toISOString(), personIds: input.personIds, locationId: input.locationId || null, dateText: input.dateText, dateValue: input.dateValue, externalVideoUrl: externalUrl, hasPrivateOriginal: Boolean(objectPath), sensitivity: input.sensitivity as 'general' | 'sensitive' | 'child' }
        },
        onUploadMedia: async (input) => {
          if (!isAdmin || !client || !familyId || !user?.id) throw new Error('Only an active administrator can upload directly to the private archive.')
          const uploaded: ArchiveMediaData['items'] = [], duplicates: string[] = []
          for (let index = 0; index < input.files.length; index += 1) {
            const file = input.files[index]
            input.onProgress(index + 1, input.files.length, file.name)
            const extension = `.${file.name.split('.').pop()?.toLocaleLowerCase() ?? ''}`
            const isVideo = ['.mp4', '.mov'].includes(extension)
            const photoMimeTypes: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
            const expectedMimeType = isVideo ? extension === '.mov' ? 'video/quicktime' : 'video/mp4' : photoMimeTypes[extension]
            const allowed = Boolean(expectedMimeType) && (!file.type || file.type.toLocaleLowerCase() === expectedMimeType || (extension === '.jpg' && file.type.toLocaleLowerCase() === 'image/jpg'))
            if (!expectedMimeType || !allowed) throw new Error(`${file.name}: choose JPEG, PNG, WebP, MP4 or MOV files with a matching file type.`)
            if (file.size > (isVideo ? 15 : 64) * 1024 * 1024) throw new Error(`${file.name}: ${isVideo ? 'Videos must be 15 MB or smaller.' : 'Files must be 64 MB or smaller.'}`)
            const bytes = new Uint8Array(await file.arrayBuffer())
            const checksum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((value) => value.toString(16).padStart(2, '0')).join('')
            const duplicateResult = await client.from('family_media_references').select('id').eq('family_id', familyId).eq('checksum_sha256', checksum).limit(1).maybeSingle()
            if (duplicateResult.error) throw new Error(`Could not check whether ${file.name} is already in the archive.`)
            if (duplicateResult.data) { duplicates.push(file.name); continue }
            const thumbnail = isVideo ? await makeLocalVideoThumbnail(file) : await makeImageThumbnail(file)
            const thumbnailBytes = new Uint8Array(await thumbnail.arrayBuffer())
            if (thumbnail.type !== 'image/jpeg' || !thumbnailBytes.length || thumbnailBytes[0] !== 0xff || thumbnailBytes[1] !== 0xd8) throw new Error(`${file.name}: the browser did not produce a valid JPEG thumbnail.`)
            const thumbnailChecksum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', thumbnailBytes))].map((value) => value.toString(16).padStart(2, '0')).join('')
            const objectPath = `${familyId}/archive/${checksum}${extension}`
            const thumbnailPath = `${familyId}/thumbnails/${thumbnailChecksum}.jpg`
            const newObjects: string[] = []
            const thumbnailResult = await client.storage.from('family-archive-private').upload(thumbnailPath, thumbnail, { contentType: 'image/jpeg', cacheControl: '3600', upsert: false })
            if (thumbnailResult.error) {
              if (!isExistingStorageObject(thumbnailResult.error)) throw new Error(`Thumbnail upload failed for ${file.name} (${storageErrorDetail(thumbnailResult.error)}). The original was not uploaded.`)
            } else newObjects.push(thumbnailPath)
            const originalMimeType = expectedMimeType
            const originalResult = await client.storage.from('family-archive-private').upload(objectPath, file, { contentType: originalMimeType, cacheControl: '3600', upsert: false })
            if (originalResult.error) {
              if (!isExistingStorageObject(originalResult.error)) {
                const cleanup = await cleanupUploadObjects(client, familyId, newObjects)
                throw new Error(`Original upload failed for ${file.name} (${storageErrorDetail(originalResult.error)}).${cleanup.ok ? '' : ` The temporary thumbnail could not be removed (${cleanup.detail}); retrying is safe.`}`)
              }
            } else newObjects.push(objectPath)
            const mediaId = crypto.randomUUID()
            const title = input.title || file.name.replace(/\.[^.]+$/, '')
            const inserted = await client.from('family_media_references').insert({
              id: mediaId, family_id: familyId, bucket_id: 'family-archive-private', object_path: objectPath,
              thumbnail_object_path: thumbnailPath, media_kind: isVideo ? 'video' : 'photo', title, description: input.description,
              file_size_bytes: file.size, checksum_sha256: checksum, original_filename: file.name,
              captured_date: input.dateValue || null, captured_date_text: input.dateText || null,
              captured_date_precision: input.datePrecision, location_id: input.locationId || null,
              album_id: input.albumId || null, sensitivity: 'sensitive', created_by: user.id,
            }).select('id').single()
            if (inserted.error || !inserted.data) {
              const cleanup = await cleanupUploadObjects(client, familyId, newObjects)
              throw new Error(`The archive rejected metadata for ${file.name} (${inserted.error?.message ?? 'no row returned'}).${cleanup.ok ? ' Newly uploaded private objects were removed.' : ` Cleanup could not be confirmed (${cleanup.detail}); retrying is safe and will reuse matching checksum objects.`}`)
            }
            if (input.personIds.length) {
              const linked = await client.from('family_media_people').insert(input.personIds.map((personId) => ({ family_id: familyId, media_id: mediaId, family_member_id: personId, role: 'depicted' })))
              if (linked.error) {
                const removed = await client.from('family_media_references').delete().eq('family_id', familyId).eq('id', mediaId).select('id')
                const cleanup = await cleanupUploadObjects(client, familyId, newObjects)
                throw new Error(`The family member links for ${file.name} could not be saved (${linked.error.message}).${removed.error || !removed.data?.length ? ' Review the media entry before retrying.' : cleanup.ok ? ' The incomplete media entry and newly uploaded private objects were removed.' : ` The media row was removed, but file cleanup could not be confirmed (${cleanup.detail}); retrying is safe.`}`)
              }
            }
            invalidatePrivateSessionCache()
            const preview = await createCachedFamilyMediaThumbnailUrlMaps(client, familyId, [mediaId], sessionScope)
            const location = locationResult.data?.find((item: any) => item.id === input.locationId)
            const linkedPeople = input.personIds.map((id) => people.find((person) => person.id === id)).filter((person): person is MemberRow => Boolean(person))
            uploaded.push({
              id: mediaId, kind: isVideo ? 'video' : 'photo', title, description: input.description, image: preview[mediaId] ?? '', thumbnail: preview[mediaId],
              alt: title, albumId: input.albumId, dateLabel: input.dateText || (input.dateValue ? input.dateValue : 'Date unknown'),
              datePrecision: input.datePrecision === 'approximate' ? 'approximate' : input.datePrecision === 'unknown' ? 'unknown' : 'exact',
              year: input.dateValue ? Number(input.dateValue.slice(0, 4)) : undefined, location: location?.label ?? '', people: linkedPeople.map(displayName),
              addedAt: new Date().toISOString(), personIds: input.personIds, locationId: input.locationId || null,
              dateText: input.dateText, dateValue: input.dateValue, mimeType: file.type, hasPrivateOriginal: true, sensitivity: 'sensitive', originalFilename: file.name,
            })
          }
          invalidatePrivateSessionCache()
          await load()
          return { items: uploaded, duplicates }
        },
        onUpdate: async (id, patch) => {
          const safeExternalLink = patch.externalVideoUrl ? validateExternalVideoUrl(patch.externalVideoUrl) : null
          if (patch.externalVideoUrl && !safeExternalLink) throw new Error('Use an HTTPS Google Drive or Dropbox sharing URL.')
          const update: Record<string, unknown> = { title: patch.title, description: patch.description, historical_story: patch.story, captured_date_text: patch.dateText || null, captured_date: patch.dateValue || null, captured_date_precision: patch.datePrecision }
          if (patch.locationId !== undefined) update.location_id = patch.locationId || null
          if (patch.externalVideoUrl !== undefined) update.external_video_url = safeExternalLink
          if (patch.sensitivity !== undefined) update.sensitivity = patch.sensitivity
          const { error: saveError } = await client.from('family_media_references').update(update).eq('family_id', familyId).eq('id', id)
          if (saveError) throw new Error('The metadata change was rejected by the current access policy.')
        },
        onTogglePerson: async (mediaId, personId, selected) => {
          const query = client.from('family_media_people')
          const { error: linkError } = selected
            ? await query.insert({ family_id: familyId, media_id: mediaId, family_member_id: personId, role: 'depicted' })
            : await query.delete().eq('family_id', familyId).eq('media_id', mediaId).eq('family_member_id', personId)
          if (linkError) throw new Error('The family member link could not be saved.')
        },
        onToggleEvent: async (mediaId, eventId, selected) => {
          const query = client.from('family_media_events')
          const { error: linkError } = selected
            ? await query.insert({ family_id: familyId, media_id: mediaId, event_id: eventId })
            : await query.delete().eq('family_id', familyId).eq('media_id', mediaId).eq('event_id', eventId)
          if (linkError) throw new Error('The family event link could not be saved.')
        },
        onSetUnidentified: async (mediaId, selected) => {
          const query = client.from('family_media_unidentified_people')
          if (selected) {
            const { error: tagError } = await query.insert({ family_id: familyId, media_id: mediaId, label: 'Unidentified person', notes: 'Added during local media review.' })
            if (tagError) throw new Error('The unidentified-person marker could not be saved.')
          } else {
            const { error: tagError } = await query.delete().eq('family_id', familyId).eq('media_id', mediaId)
            if (tagError) throw new Error('The unidentified-person marker could not be removed.')
          }
        },
        onSetProfilePicture: async (mediaId, personId) => {
          const { error: profileError } = await client.from('family_member_profile_media').upsert({ family_id: familyId, family_member_id: personId, media_id: mediaId, updated_by: user?.id }, { onConflict: 'family_id,family_member_id' })
          if (profileError) throw new Error('The profile photograph could not be saved.')
        },
        onCreateAlbum: async (title, description) => {
          const { data: album, error: albumError } = await client.from('family_media_albums').insert({ family_id: familyId, title, description, sensitivity: 'sensitive', created_by: user?.id }).select('id,title,description').single()
          if (albumError || !album) throw new Error('The private album could not be created.')
          return album
        },
        onAssignAlbum: async (mediaId, albumId) => {
          const { error: albumError } = await client.from('family_media_references').update({ album_id: albumId || null }).eq('family_id', familyId).eq('id', mediaId)
          if (albumError) throw new Error('The media album assignment could not be saved.')
        },
        onResolveTag: async (reviewId, type, targetId) => {
          const review = (reviewResult.data ?? []).find((entry: any) => entry.id === reviewId) as any
          if (!review) throw new Error('This Finder tag review is no longer available.')
          let linkError = null
          if (type === 'person') {
            const result = await client.from('family_media_people').upsert({ family_id: familyId, media_id: review.media_id, family_member_id: targetId, role: 'depicted' }, { onConflict: 'media_id,family_member_id', ignoreDuplicates: true })
            linkError = result.error
          } else if (type === 'event') {
            const result = await client.from('family_media_events').upsert({ family_id: familyId, media_id: review.media_id, event_id: targetId }, { onConflict: 'media_id,event_id', ignoreDuplicates: true })
            linkError = result.error
          } else {
            const result = await client.from('family_media_references').update({ location_id: targetId }).eq('family_id', familyId).eq('id', review.media_id)
            linkError = result.error
          }
          if (linkError) throw new Error('The reviewed Finder tag could not be linked.')
          const targetField = type === 'person' ? 'matched_family_member_id' : type === 'event' ? 'matched_event_id' : 'matched_location_id'
          const candidatesField = type === 'person' ? 'candidate_family_member_ids' : type === 'event' ? 'candidate_event_ids' : 'candidate_location_ids'
          const { error: reviewError } = await client.from('family_media_tag_reviews').update({ tag_kind: type, [targetField]: targetId, [candidatesField]: [targetId], review_status: 'resolved', reviewed_at: new Date().toISOString() }).eq('family_id', familyId).eq('id', reviewId)
          if (reviewError) throw new Error('The Finder tag link was saved, but its review status could not be updated.')
        },
        onIgnoreTag: async (reviewId) => {
          const { error: ignoreError } = await client.from('family_media_tag_reviews').update({ review_status: 'ignored', reviewed_at: new Date().toISOString() }).eq('family_id', familyId).eq('id', reviewId)
          if (ignoreError) throw new Error('The Finder tag could not be marked ignored.')
        },
      })
    } catch {
      setError('A private media URL could not be issued. Confirm your active local membership and try again.')
    }
    setLoading(false)
  }, [client, familyId, isAdmin, previewingMember, user?.id, actualRole, effectiveRole])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const refresh = () => { void load() }
    window.addEventListener('private-archive-updated', refresh)
    return () => window.removeEventListener('private-archive-updated', refresh)
  }, [load])
  if (loading && !data) return <main className="media-library-page"><section className="media-library-wrap"><p className="media-loading-label" aria-live="polite">Opening private archive media…</p></section></main>
  if (error && !data) return <main className="media-library-page"><section className="media-library-wrap"><div className="media-error-state" role="alert"><p className="eyebrow">Local archive unavailable</p><h1>We couldn't open these memories.</h1><p>{error}</p><button className="media-primary" onClick={() => void load()}>Try again</button></div></section></main>
  return data ? <MediaLibrary key="connected-archive" initialType={initialType} initialMediaId={initialMediaId} initialPhotoQueueIds={initialPhotoQueueIds} onInitialMediaOpened={onInitialMediaOpened} items={data.items} canDownload={canDownload} archive={data} onRetry={() => void load()} /> : null
}
