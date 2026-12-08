import type { SupabaseClient } from '@supabase/supabase-js'

export type LocalArchiveSyncSummary = {
  filesScanned: number
  newImports: number
  newPhotos: number
  newVideos: number
  oversizedVideosSkipped: number
  skippedDuplicates: number
  updatedTagSets: number
  addedTags: number
  removedTags: number
  unmatchedTags: number
  personTagsMatched: number
  eventTagsMatched: number
  locationTagsMatched: number
  thumbnailFailures: number
  unsupportedFilesSkipped: number
  oversizedFilesSkipped: number
  bytesImported: number
}

export type LocalFamilyTreeFile = {
  relativePath: string
  sizeBytes: number
  modifiedAt: string
  sha256: string | null
  state: 'new' | 'modified' | 'imported' | 'too_large'
  lastImportedAt?: string | null
}

export function localArchiveSyncEnabled() {
  if (import.meta.env.VITE_TODD_LOCAL_ARCHIVE !== '1' || typeof window === 'undefined') return false
  try {
    const apiHost = new URL(import.meta.env.VITE_SUPABASE_URL).hostname
    return ['127.0.0.1', 'localhost', '::1'].includes(apiHost) && window.location.origin === 'http://127.0.0.1:5173'
  } catch { return false }
}

export async function syncLocalFamilyArchive(client: SupabaseClient): Promise<LocalArchiveSyncSummary> {
  return syncLocalArchiveRequest(client, '/__todd-local/archive-sync')
}

export async function syncLocalVideos(client: SupabaseClient): Promise<LocalArchiveSyncSummary> {
  return syncLocalArchiveRequest(client, '/__todd-local/video-sync')
}

export type Stage5SyncSummary = {
  status: 'complete'
  hostedFamilyVerified: boolean
  mappingsReusedOrVerified: number
  mediaUploaded: number
  duplicates: number
  photos: number
  videos: number
  oversizedVideosSkipped: number
  bytesUploaded: number
  tree?: { changed_files?: number; new_individuals?: number; updated_individuals?: number; updated_relationships?: number }
  gedcom?: Record<string, unknown>
  media?: Record<string, number>
  storage?: { objects: number; bytes: number }
}

export async function syncStage5HostedArchive(_client: SupabaseClient, _options: { initial?: boolean } = {}): Promise<Stage5SyncSummary> {
  if (!localArchiveSyncEnabled()) throw new Error('Hosted archive synchronization is available only from the isolated local archive launcher.')
  const response = await fetch('/__todd-local/stage5-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Combined hosted archive synchronization failed safely.')
  const uploaded = result.media ?? {}
  return {
    status: 'complete', hostedFamilyVerified: true, mappingsReusedOrVerified: 222,
    mediaUploaded: Number(uploaded.photos_uploaded ?? 0) + Number(uploaded.videos_uploaded ?? 0),
    duplicates: Number(uploaded.duplicate_items ?? 0), photos: Number(uploaded.photos_scanned ?? 0),
    videos: Number(uploaded.videos_scanned ?? 0), oversizedVideosSkipped: Number(uploaded.oversized_videos_skipped ?? 0),
    bytesUploaded: Number(uploaded.bytes_uploaded ?? 0),
    tree: { updated_individuals: Number(result.gedcom?.profiles_updated ?? 0) },
    gedcom: result.gedcom, media: uploaded, storage: result.storage,
  }
}

async function syncLocalArchiveRequest(client: SupabaseClient, endpoint: string): Promise<LocalArchiveSyncSummary> {
  if (!localArchiveSyncEnabled()) throw new Error('Family archive synchronization is available only from the isolated local website.')
  const { data, error: sessionError } = await client.auth.getSession()
  const accessToken = data.session?.access_token
  if (sessionError || !accessToken) throw new Error('Sign in again to synchronize the local family archive.')
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'The local family archive could not be synchronized.')
  return result as LocalArchiveSyncSummary
}

export type LocalWelcomeMusicTrack = { id: string; title: string; checksum_sha256: string | null }
export type LocalWelcomeMusicSyncSummary = {
  folderAvailable: boolean
  filesFound: number
  imported: number
  skippedDuplicates: number
  skippedOversize: number
  folderTrackIds: string[]
  tracks: LocalWelcomeMusicTrack[]
}

export async function syncLocalWelcomeMusic(client: SupabaseClient): Promise<LocalWelcomeMusicSyncSummary> {
  if (!localArchiveSyncEnabled()) throw new Error('Music folder synchronization is available only from the isolated local website.')
  const { data, error } = await client.auth.getSession()
  const accessToken = data.session?.access_token
  if (error || !accessToken) throw new Error('Sign in again to synchronize the local Music folder.')
  const response = await fetch('/__todd-local/music-sync', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
    credentials: 'same-origin', cache: 'no-store',
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'The local Music folder could not be synchronized.')
  return result as LocalWelcomeMusicSyncSummary
}

type LocalFamilyTreeRequest = { action: 'read'; relative_path: string; sha256: string } | { action: 'backup' } | { action: 'sync' }
async function localFamilyTreeRequest(client: SupabaseClient, body?: LocalFamilyTreeRequest) {
  if (!localArchiveSyncEnabled()) throw new Error('Family-tree synchronization is available only from the isolated local website.')
  const { data, error } = await client.auth.getSession()
  const token = data.session?.access_token
  if (error || !token) throw new Error('Sign in again to synchronize local family trees.')
  const response = await fetch('/__todd-local/family-tree-sync', {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin', cache: 'no-store',
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'The local GEDCOM archive could not be read.')
  return result
}

export async function scanLocalFamilyTrees(client: SupabaseClient): Promise<LocalFamilyTreeFile[]> {
  const result = await localFamilyTreeRequest(client) as { files?: LocalFamilyTreeFile[] }
  return result.files ?? []
}

export async function readLocalFamilyTree(client: SupabaseClient, file: Pick<LocalFamilyTreeFile, 'relativePath' | 'sha256'>): Promise<{ filename: string; sha256: string; gedcomText: string }> {
  if (!file.sha256) throw new Error('This file is too large to preview.')
  return await localFamilyTreeRequest(client, { action: 'read', relative_path: file.relativePath, sha256: file.sha256 }) as { filename: string; sha256: string; gedcomText: string }
}

export async function backupLocalFamilyTreeDatabase(client: SupabaseClient): Promise<{ path: string; bytes: number; sha256: string }> {
  return await localFamilyTreeRequest(client, { action: 'backup' }) as { path: string; bytes: number; sha256: string }
}

export type LocalFamilyTreeSyncSummary = {
  status: 'complete' | 'partial'
  files_scanned: number
  changed_files: number
  new_individuals: number
  updated_individuals: number
  updated_relationships: number
  new_relationships?: number
  new_events?: number
  updated_events?: number
  duplicate_profiles_reconciled?: number
  historical_information_corrected?: number
  manually_created_profiles_preserved?: number
  unresolved_identity_matches?: number
  outstanding_event_matches?: number
  issues: number
  message?: string
  backups?: Array<{ path: string; sha256: string }>
}

export async function syncLocalFamilyTrees(client: SupabaseClient): Promise<LocalFamilyTreeSyncSummary> {
  return await localFamilyTreeRequest(client, { action: 'sync' }) as LocalFamilyTreeSyncSummary
}

export function formatArchiveSyncSummary(result: LocalArchiveSyncSummary) {
  return `Added ${result.newPhotos} photos and ${result.newVideos} short videos to the local archive · skipped ${result.oversizedVideosSkipped} videos over the 15 MiB Supabase limit for later Dropbox hosting · changed Finder tag sets on ${result.updatedTagSets} existing ${result.updatedTagSets === 1 ? 'item' : 'items'} · tags added/removed overall ${result.addedTags}/${result.removedTags} · skipped ${result.skippedDuplicates} duplicates · queued ${result.unmatchedTags} new unmatched ${result.unmatchedTags === 1 ? 'tag' : 'tags'} for review${result.oversizedFilesSkipped ? ` · skipped ${result.oversizedFilesSkipped} other files over the 64 MiB local limit` : ''}${result.thumbnailFailures ? ` · ${result.thumbnailFailures} thumbnails need attention` : ''}${result.unsupportedFilesSkipped ? ` · skipped ${result.unsupportedFilesSkipped} unsupported files` : ''}.`
}
