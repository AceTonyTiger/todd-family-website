import { createClient } from 'npm:@supabase/supabase-js@2'
import { getPrivilegedApiKey, jsonResponse } from '../_shared/security.ts'

const HOSTED_FAMILY_ID = '1180ac22-d2be-47ae-9e23-912b2202a84b'
const HOSTED_FAMILY_SLUG = 'todd-family'
const SOURCE_PROJECT = 'todd-family-website-local'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const XREF = /^@[^@\s]{1,64}@$/

type MappingInput = { xref: string; local_person_id: string }
type Body = {
  action?: 'verify_connection' | 'save_verified_mappings'
  local_family_id?: string
  source_sha256?: string
  identities?: MappingInput[]
}

function localOrigin(origin: string | null) {
  if (!origin) return true // native loopback client; CORS does not apply
  return origin === 'http://127.0.0.1:5173' || origin === 'http://localhost:5173'
}

function corsForLocal(origin: string | null): HeadersInit {
  if (!origin) return { 'Vary': 'Origin' }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'content-type, x-archive-sync-credential',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
  }
}

function reply(body: unknown, status: number, cors: HeadersInit) {
  return jsonResponse(body, status, cors)
}

async function sha256(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return [...digest].map((part) => part.toString(16).padStart(2, '0')).join('')
}

function constantTimeEqual(left: string, right: string) {
  if (!/^[0-9a-f]{64}$/.test(left) || !/^[0-9a-f]{64}$/.test(right)) return false
  let diff = 0
  for (let i = 0; i < 64; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i)
  return diff === 0
}

async function authoritativeHostedMappings(service: ReturnType<typeof createClient>) {
  const family = await service.from('families').select('id,slug').eq('id', HOSTED_FAMILY_ID).single()
  if (family.error || family.data?.slug !== HOSTED_FAMILY_SLUG) throw new Error('Hosted family identity could not be verified.')

  const imports = await service.from('family_imports')
    .select('id,family_id,source_filename,file_sha256,status,created_at,summary')
    .eq('family_id', HOSTED_FAMILY_ID).eq('status', 'committed')
    .order('created_at', { ascending: false }).limit(50)
  if (imports.error) throw new Error('Hosted GEDCOM import history is unavailable.')
  const imported = (imports.data ?? []).find((row) =>
    row.source_filename?.toLowerCase() === 'todd family tree.ged'
    && row.summary?.source_authoritative === true
  )
  if (!imported) throw new Error('The verified hosted authoritative GEDCOM import is missing.')

  const people = await service.from('family_import_records')
    .select('original_xref,mapped_entity_id').eq('family_id', HOSTED_FAMILY_ID)
    .eq('import_id', imported.id).eq('record_type', 'INDI').limit(20000)
  if (people.error || !people.data?.length) throw new Error('Hosted GEDCOM identity mappings are incomplete.')
  const byXref = new Map<string, string>()
  const ids = new Set<string>()
  for (const row of people.data) {
    if (!XREF.test(row.original_xref) || !UUID.test(row.mapped_entity_id ?? '')
      || byXref.has(row.original_xref) || ids.has(row.mapped_entity_id)) {
      throw new Error('Hosted GEDCOM identity mappings contain duplicates or invalid IDs.')
    }
    byXref.set(row.original_xref, row.mapped_entity_id)
    ids.add(row.mapped_entity_id)
  }
  return { familyId: HOSTED_FAMILY_ID, importId: imported.id, hash: imported.file_sha256, byXref }
}

export async function archiveSyncMappingsHandler(request: Request): Promise<Response> {
  const origin = request.headers.get('origin')
  if (!localOrigin(origin)) return new Response('Origin is not allowed', { status: 403 })
  const cors = corsForLocal(origin)
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405, cors)

  const configuredHash = Deno.env.get('ARCHIVE_SYNC_CREDENTIAL_SHA256') ?? ''
  const supplied = request.headers.get('x-archive-sync-credential') ?? ''
  if (!configuredHash || !supplied || supplied.length > 256
    || !constantTimeEqual(await sha256(supplied), configuredHash.toLowerCase())) {
    return reply({ error: 'Archive sync credential is invalid or revoked.' }, 401, cors)
  }

  const url = Deno.env.get('SUPABASE_URL')
  const privileged = getPrivilegedApiKey()
  if (!url || !privileged) return reply({ error: 'Server configuration incomplete.' }, 500, cors)
  const service = createClient(url, privileged, { auth: { persistSession: false, autoRefreshToken: false } })

  const length = Number(request.headers.get('content-length') ?? 0)
  if (length > 256 * 1024) return reply({ error: 'Request body is too large.' }, 413, cors)
  let body: Body
  try { body = await request.json() } catch { return reply({ error: 'Invalid request body.' }, 400, cors) }
  if (body.action !== 'verify_connection' && body.action !== 'save_verified_mappings') {
    return reply({ error: 'Operation is not supported by the archive sync endpoint.' }, 400, cors)
  }

  try {
    const hosted = await authoritativeHostedMappings(service)
    if (body.action === 'verify_connection') {
      const saved = await service.from('family_archive_sync_mappings').select('gedcom_xref')
        .eq('source_project', SOURCE_PROJECT).eq('source_family_id', '95ab67bf-b90a-4ab2-942f-7e3bcd21249b')
      if (saved.error) throw new Error('Saved archive identity map could not be read.')
      return reply({
        status: 'connected', hosted_family_verified: true,
        hosted_family_id: HOSTED_FAMILY_ID, source_profiles_verified: hosted.byXref.size,
        stored_mapping_count: saved.data?.length ?? 0,
        gedcom_sha256: hosted.hash,
      }, 200, cors)
    }

    if (body.local_family_id !== '95ab67bf-b90a-4ab2-942f-7e3bcd21249b'
      || body.source_sha256 !== hosted.hash || !Array.isArray(body.identities)
      || body.identities.length !== hosted.byXref.size || body.identities.length < 1) {
      return reply({ error: 'Local family or GEDCOM source does not match the verified archive.' }, 409, cors)
    }
    const seenXrefs = new Set<string>()
    const seenLocalIds = new Set<string>()
    const rows = []
    for (const identity of body.identities) {
      if (!identity || !XREF.test(identity.xref) || !UUID.test(identity.local_person_id)
        || seenXrefs.has(identity.xref) || seenLocalIds.has(identity.local_person_id)) {
        return reply({ error: 'Local source identities contain duplicates or invalid IDs.' }, 400, cors)
      }
      const hostedId = hosted.byXref.get(identity.xref)
      if (!hostedId) return reply({ error: 'A local GEDCOM identity is not present in the verified hosted import.' }, 409, cors)
      seenXrefs.add(identity.xref); seenLocalIds.add(identity.local_person_id)
      rows.push({
        source_project: SOURCE_PROJECT, source_family_id: body.local_family_id,
        hosted_family_id: HOSTED_FAMILY_ID, gedcom_xref: identity.xref,
        local_person_id: identity.local_person_id, hosted_person_id: hostedId,
        gedcom_sha256: hosted.hash,
      })
    }
    if (seenXrefs.size !== hosted.byXref.size || [...hosted.byXref.keys()].some((xref) => !seenXrefs.has(xref))) {
      return reply({ error: 'Local and hosted GEDCOM identity sets do not match.' }, 409, cors)
    }

    const inserted = await service.from('family_archive_sync_mappings').upsert(rows, {
      onConflict: 'source_project,source_family_id,gedcom_xref', ignoreDuplicates: true,
    })
    if (inserted.error) throw new Error('Verified identity mappings could not be saved.')
    const saved = await service.from('family_archive_sync_mappings')
      .select('gedcom_xref,local_person_id,hosted_person_id,gedcom_sha256')
      .eq('source_project', SOURCE_PROJECT).eq('source_family_id', body.local_family_id)
    if (saved.error || saved.data?.length !== body.identities.length) throw new Error('Saved identity map could not be verified.')
    const byXref = new Map(saved.data.map((row) => [row.gedcom_xref, row]))
    for (const row of rows) {
      const savedRow = byXref.get(row.gedcom_xref)
      if (!savedRow || savedRow.local_person_id !== row.local_person_id
        || savedRow.hosted_person_id !== row.hosted_person_id || savedRow.gedcom_sha256 !== row.gedcom_sha256) {
        throw new Error('A previously saved mapping conflicts with the verified identity map; no mapping was overwritten.')
      }
    }
    return reply({ status: 'mappings_verified', hosted_family_verified: true, verified_count: saved.data.length }, 200, cors)
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : 'Archive sync mapping check failed.' }, 409, cors)
  }
}

if (import.meta.main) Deno.serve(archiveSyncMappingsHandler)
