import { corsFor, getPublishableApiKey, isVerifiedAdmin, jsonResponse, requireAdministrator } from '../_shared/security.ts'
import { parseGedcom, type GedcomPerson } from '../../../src/lib/gedcom.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const maxBytes = 10 * 1024 * 1024
const months: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' }
type GedcomDateParts = { date: string | null; date_end: string | null; date_text: string | null; date_precision: string }

export function parseGedcomDate(value?: string): GedcomDateParts {
  const raw = value?.trim() ?? ''
  if (!raw) return { date: null, date_end: null, date_text: null, date_precision: 'unknown' }
  const range = raw.match(/^(?:BET|FROM)\s+(.+?)\s+(?:AND|TO)\s+(.+)$/i)
  if (range) {
    const first = parseGedcomDate(range[1]); const last = parseGedcomDate(range[2])
    return { date: first.date, date_end: last.date, date_text: raw, date_precision: 'between' }
  }
  const qualifier = raw.match(/^(ABT|CAL|EST|BEF|AFT|BEF\.|AFT\.)\s+(.+)$/i)
  if (qualifier) {
    const precision = /ABT|CAL|EST/i.test(qualifier[1]) ? 'approximate' : qualifier[1].toUpperCase().startsWith('BEF') ? 'before' : 'after'
    return { date: null, date_end: null, date_text: raw, date_precision: precision }
  }
  const full = raw.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i)
  if (full && months[full[2].toUpperCase()]) return { date: `${full[3]}-${months[full[2].toUpperCase()]}-${full[1].padStart(2, '0')}`, date_end: null, date_text: raw, date_precision: 'exact' }
  const month = raw.match(/^([A-Z]{3})\s+(\d{4})$/i)
  if (month && months[month[1].toUpperCase()]) return { date: `${month[2]}-${months[month[1].toUpperCase()]}-01`, date_end: null, date_text: raw, date_precision: 'month' }
  if (/^\d{4}$/.test(raw)) return { date: `${raw}-01-01`, date_end: null, date_text: raw, date_precision: 'year' }
  return { date: null, date_end: null, date_text: raw, date_precision: 'unknown' }
}

function children(record: { raw: Record<string, unknown> }, tag: string) {
  const list = record.raw.children as Array<{ tag: string; value: string; children?: unknown[] }> | undefined
  return list?.find((item) => item.tag === tag)
}

function personRecord(person: GedcomPerson) {
  const birth = parseGedcomDate(person.birth?.rawDate)
  const death = parseGedcomDate(person.death?.rawDate)
  return {
    given_names: person.givenNames,
    surname: person.surname,
    previous_names: person.maidenNames,
    alternate_names: person.alternateNames,
    biography: person.notes.join('\n\n'),
    sex: person.sex ?? null,
    occupation: person.occupation ?? null,
    birth_date: birth.date,
    birth_date_end: birth.date_end,
    birth_date_text: birth.date_text,
    birth_date_precision: birth.date_precision,
    death_date: death.date,
    death_date_end: death.date_end,
    death_date_text: death.date_text,
    death_date_precision: death.date_precision,
    sources: person.sources,
    families_as_child: person.familyAsChild,
    families_as_spouse: person.familiesAsSpouse,
    events: person.events.map((event) => ({ type: event.type, title: event.title, description: event.description ?? '', place: event.place ?? '', sources: event.sources, ...parseGedcomDate(event.rawDate) })),
  }
}

function applyIdentityProfileOverride(record: Record<string, unknown>, override: Record<string, unknown> | undefined) {
  if (!override) return record
  return {
    ...record,
    ...(typeof override.given_names === 'string' ? { given_names: override.given_names } : {}),
    ...(typeof override.surname === 'string' ? { surname: override.surname } : {}),
    ...(Array.isArray(override.maiden_names) ? { previous_names: override.maiden_names } : {}),
    ...(Array.isArray(override.alternate_names) ? { alternate_names: override.alternate_names } : {}),
  }
}
async function completeImportedFamilyLinks(client: ReturnType<typeof createClientForCaller>, familyId: string, importId: string, userId: string) {
  const warnings: string[] = []
  let linkedLocations = 0
  let unknownParentLinks = 0
  const [{ data: imported, error: importError }, { data: familyRows, error: familyRowsError }] = await Promise.all([
    client.from('family_imports').select('status,summary').eq('family_id', familyId).eq('id', importId).maybeSingle(),
    client.from('family_import_records').select('original_xref,raw_record').eq('family_id', familyId).eq('import_id', importId).eq('record_type', 'FAM'),
  ])
  if (importError || familyRowsError || !imported || imported.status !== 'committed') {
    return { linkedLocations, unknownParentLinks, warnings: ['Imported relationships and places need administrator review.'] }
  }

  const idMap = (imported.summary?.resolved_person_xrefs ?? {}) as Record<string, string>
  const createdPeople = new Set((imported.summary?.created_members ?? []) as string[])
  for (const family of familyRows ?? []) {
    const spouses = (family.raw_record?.spouses ?? []) as string[]
    const children = (family.raw_record?.children ?? []) as string[]
    if (spouses.length !== 1 || !children.length) continue
    for (const childXref of children) {
      const childId = idMap[childXref]
      if (!childId || !createdPeople.has(childId)) continue
      const { data: existingUnknown, error: existingError } = await client.from('family_relationships')
        .select('id').eq('family_id', familyId).is('person_1_id', null).eq('person_2_id', childId)
        .eq('relationship_type', 'parent').eq('confidence', 'unknown').limit(1)
      if (existingError) { warnings.push('One or more missing-parent links need administrator review.'); continue }
      if (existingUnknown?.length) continue
      const { error: insertError } = await client.from('family_relationships').insert({
        family_id: familyId, person_1_id: null, person_2_id: childId, relationship_type: 'parent', confidence: 'unknown',
        notes: 'The source family group identified one parent; the other parent was not recorded.',
        sensitivity: 'sensitive', moderation_status: 'approved', created_by: userId,
      })
      if (insertError) warnings.push('One or more missing-parent links need administrator review.')
      else unknownParentLinks++
    }
  }

  const eventIds = (imported.summary?.created_events ?? []) as string[]
  if (!eventIds.length) return { linkedLocations, unknownParentLinks, warnings: [...new Set(warnings)] }
  const [{ data: events, error: eventError }, { data: locations, error: locationError }] = await Promise.all([
    client.from('family_events').select('id,place_text').eq('family_id', familyId).in('id', eventIds),
    client.from('family_locations').select('id,label,place_text').eq('family_id', familyId),
  ])
  if (eventError || locationError) warnings.push('Imported event locations need administrator review.')
  else {
    const normalizePlace = (value: string) => value.normalize('NFKD').replace(/\p{Diacritic}/gu,'').replace(/\s*,\s*(scotland|united kingdom|uk)$/i,'').trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ')
    const known = new Map((locations ?? []).map((location) => [normalizePlace(location.place_text || location.label), location.id]))
    for (const event of events ?? []) {
      const place = event.place_text?.trim()
      if (!place) continue
      let locationId = known.get(normalizePlace(place))
      if (!locationId) {
        const { data: inserted, error: insertError } = await client.from('family_locations').insert({
          family_id: familyId, label: place.slice(0, 200), place_text: place,
          sensitivity: 'sensitive', moderation_status: 'approved', created_by: userId,
        }).select('id').single()
        if (insertError || !inserted) { warnings.push('One or more imported places need administrator review.'); continue }
        locationId = inserted.id
        known.set(normalizePlace(place), locationId)
        linkedLocations++
      }
      const { error: linkError } = await client.from('family_events').update({ location_id: locationId }).eq('family_id', familyId).eq('id', event.id)
      if (linkError) warnings.push('One or more imported places need administrator review.')
    }
  }
  return { linkedLocations, unknownParentLinks, warnings: [...new Set(warnings)] }
}

async function applyStableToddUpdates(client: ReturnType<typeof createClientForCaller>, familyId: string, importId: string, userId: string, resolutions: Record<string, unknown>) {
  const warnings: string[] = []
  let profilesUpdated = 0
  let conflictingFields = 0
  let addedEvents = 0
  let conflictingEventDates = 0
  const { data: imported, error: importError } = await client.from('family_imports')
    .select('summary').eq('family_id', familyId).eq('id', importId).maybeSingle()
  if (importError || !imported) return { profilesUpdated, conflictingFields, addedEvents, conflictingEventDates, warnings: ['Existing profiles need administrator review.'] }
  const allStable = (imported.summary?.stable_xref_matches ?? {}) as Record<string, string>
  const stable = Object.fromEntries(Object.entries(allStable).filter(([xref, memberId]) => resolutions[xref] === memberId))
  const profileOverrides = (imported.summary?.profile_overrides ?? {}) as Record<string, Record<string, unknown>>
  const previousImportId = String(imported.summary?.previous_import_id ?? '')
  const xrefs = Object.keys(stable)
  if (!xrefs.length || !previousImportId) return { profilesUpdated, conflictingFields, addedEvents, conflictingEventDates, warnings }

  const [{ data: incomingRows, error: incomingError }, { data: previousRows, error: previousError }] = await Promise.all([
    client.from('family_import_records').select('original_xref,raw_record').eq('family_id', familyId).eq('import_id', importId).eq('record_type', 'INDI').in('original_xref', xrefs),
    client.from('family_import_records').select('original_xref,raw_record,mapped_entity_id').eq('family_id', familyId).eq('import_id', previousImportId).eq('record_type', 'INDI').in('original_xref', xrefs),
  ])
  const memberIds = [...new Set(Object.values(stable))]
  const [{ data: members, error: memberError }, { data: linkedRows, error: linkedError }, { data: locations, error: locationsError }] = await Promise.all([
    client.from('family_members').select('*').eq('family_id', familyId).in('id', memberIds),
    client.from('family_event_people').select('family_member_id,family_events!inner(id,event_type,title,description,event_date,event_date_end,event_date_text,event_date_precision,place_text)').eq('family_id', familyId).in('family_member_id', memberIds),
    client.from('family_locations').select('id,label,place_text').eq('family_id', familyId),
  ])
  if (incomingError || previousError || memberError || linkedError || locationsError) return { profilesUpdated, conflictingFields, addedEvents, warnings: ['Source changes could not be compared safely; existing profiles were left unchanged.'] }
  const previousByXref = new Map((previousRows ?? []).map((row) => [row.original_xref, row]))
  const incomingByXref = new Map((incomingRows ?? []).map((row) => [row.original_xref, row]))
  const memberById = new Map((members ?? []).map((row) => [row.id, row]))
  const profileFields = [
    'given_names','surname','maiden_or_previous_names','alternate_names','biography',
    'birth_date','birth_date_end','birth_date_text','birth_date_precision',
    'death_date','death_date_end','death_date_text','death_date_precision',
  ]
  const equal = (a: unknown, b: unknown) => JSON.stringify(a ?? (Array.isArray(b) ? [] : null)) === JSON.stringify(b ?? (Array.isArray(a) ? [] : null))
  for (const xref of xrefs) {
    const override = profileOverrides[xref]
    const incoming = applyIdentityProfileOverride(incomingByXref.get(xref)?.raw_record ?? {}, override)
    const previousRow = previousByXref.get(xref)
    const memberId = stable[xref]
    const current = memberById.get(memberId)
    if (!previousRow?.mapped_entity_id || previousRow.mapped_entity_id !== memberId || !current) continue
    const old = applyIdentityProfileOverride(previousRow.raw_record ?? {}, override)
    const update: Record<string, unknown> = {}
    for (const field of profileFields) {
      const oldValue = old[field] ?? (['maiden_or_previous_names','alternate_names'].includes(field) ? [] : null)
      const nextValue = incoming[field] ?? (['maiden_or_previous_names','alternate_names'].includes(field) ? [] : null)
      if (equal(oldValue, nextValue)) continue
      const currentValue = current[field] ?? (Array.isArray(oldValue) ? [] : null)
      if (equal(currentValue, oldValue)) update[field] = nextValue
      else conflictingFields++
    }
    if (Object.keys(update).length) {
      const { error } = await client.from('family_members').update(update).eq('family_id', familyId).eq('id', memberId)
      if (error) warnings.push('One or more source-controlled profile fields could not be updated.')
      else profilesUpdated++
    }
  }

  const foldText = (value: unknown) => String(value ?? '').normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
  const normalizePlace = (value: unknown) => foldText(String(value ?? '').replace(/\s*,\s*(scotland|united kingdom|uk)$/i, ''))
  const normalizeEventTitle = (value: unknown, type: unknown) => {
    const key = String(value ?? '').trim().toLocaleUpperCase().replace(/[\s_-]+/g, '')
    const labels: Record<string, string> = { BIRT:'birth',BIRTH:'birth',DEAT:'death',DEATH:'death',MARR:'marriage',MARRIAGE:'marriage',BAPM:'baptism',BAPT:'baptism',BAPTISM:'baptism',CHR:'christening',BURI:'burial',CREM:'cremation',DIV:'divorce' }
    return foldText(labels[key] ?? (value || type))
  }
  const eventBaseKey = (memberId: string, event: Record<string, unknown>) => JSON.stringify([
    memberId,String(event.event_type ?? '').toLocaleLowerCase(),normalizeEventTitle(event.title,event.event_type),foldText(event.description),normalizePlace(event.place_text),
  ])
  const eventKey = (memberId: string, event: Record<string, unknown>) => JSON.stringify([
    eventBaseKey(memberId,event),event.event_date ?? null,event.event_date_end ?? null,event.event_date_text ?? null,event.event_date_precision,
  ])
  const existingKeys = new Set<string>()
  const existingBaseKeys = new Set<string>()
  const eventIdByKey = new Map<string, string>()
  for (const row of linkedRows ?? []) {
    const event = row.family_events as unknown as Record<string, unknown>
    const key=eventKey(row.family_member_id,event)
    existingKeys.add(key); existingBaseKeys.add(eventBaseKey(row.family_member_id,event))
    if (typeof event.id === 'string') eventIdByKey.set(key,event.id)
  }
  const sourceMap = (imported.summary?.resolved_source_xrefs ?? {}) as Record<string, string>
  const locationRows = [...(locations ?? [])]
  const targetType = (type: string) => ({ BIRT:'birth', DEAT:'death', MARR:'marriage', DIV:'divorce', RESI:'residence', EDUC:'education', OCCU:'occupation', MIL:'military_service', MIGR:'migration', EMIG:'migration', IMMI:'migration' }[type] ?? 'other')
  for (const xref of xrefs) {
    const memberId = stable[xref]
    const current = memberById.get(memberId)
    const previousRow = previousByXref.get(xref)
    const raw = incomingByXref.get(xref)?.raw_record ?? {}
    if (!current || !previousRow || previousRow.mapped_entity_id !== memberId) continue
    for (const item of (raw.events ?? []) as Array<Record<string, unknown>>) {
      const type = targetType(String(item.type ?? ''))
      const event = { event_type:type,title:String(item.title ?? type),description:String(item.description ?? ''),event_date:item.date ?? null,event_date_end:item.date_end ?? null,event_date_text:item.date_text ?? null,event_date_precision:String(item.date_precision ?? 'unknown'),place_text:String(item.place ?? '') }
      const key = eventKey(memberId,event)
      if (existingKeys.has(key)) {
        const eventId=eventIdByKey.get(key)
        if (eventId) for (const sourceXref of (item.sources ?? []) as string[]) {
          const sourceId=sourceMap[sourceXref]
          if (!sourceId) continue
          const { data: citationRows, error: citationLookupError } = await client.from('family_source_citations').select('id').eq('family_id',familyId).eq('event_id',eventId).eq('source_id',sourceId).eq('citation_detail','GEDCOM source citation').limit(1)
          if (citationLookupError) { warnings.push('One or more matching event citations need administrator review.'); continue }
          if (citationRows?.length) continue
          const { error: citationInsertError } = await client.from('family_source_citations').insert({ family_id:familyId,source_id:sourceId,event_id:eventId,citation_detail:'GEDCOM source citation' })
          if (citationInsertError) warnings.push('One or more matching event citations need administrator review.')
        }
        continue
      }
      const baseKey = eventBaseKey(memberId,event)
      if (existingBaseKeys.has(baseKey)) { conflictingEventDates++; warnings.push('A GEDCOM life event has different date details from an existing event with the same people, type, description, and place; both records were preserved for Family Record Review.') }
      let locationId: string | null = null
      const place = String(item.place ?? '').trim()
      if (place) {
        const known = locationRows.find((location) => normalizePlace(location.place_text || location.label) === normalizePlace(place))
        locationId = known?.id ?? null
        if (!locationId) {
          const { data: inserted, error } = await client.from('family_locations').insert({ family_id:familyId,label:place.slice(0,200),place_text:place,sensitivity:'sensitive',moderation_status:'approved',created_by:userId }).select('id,label,place_text').single()
          if (error || !inserted) { warnings.push('One or more updated event locations need administrator review.'); continue }
          locationRows.push(inserted); locationId=inserted.id
        }
      }
      const { data: insertedEvent, error: eventError } = await client.from('family_events').insert({
        family_id:familyId,event_type:type,title:event.title,description:event.description,
        event_date:event.event_date,event_date_end:event.event_date_end,event_date_text:event.event_date_text,
        event_date_precision:event.event_date_precision,place_text:place || null,location_id:locationId,
        sensitivity:'sensitive',moderation_status:'approved',created_by:userId,
      }).select('id').single()
      if (eventError || !insertedEvent) { warnings.push('One or more updated life events need administrator review.'); continue }
      const { error: linkError } = await client.from('family_event_people').insert({ family_id:familyId,event_id:insertedEvent.id,family_member_id:memberId,role:'principal' })
      if (linkError) { warnings.push('One or more updated life event links need administrator review.'); continue }
      for (const sourceXref of (item.sources ?? []) as string[]) {
        const sourceId=sourceMap[sourceXref]
        if (sourceId) { const { error } = await client.from('family_source_citations').insert({ family_id:familyId,source_id:sourceId,event_id:insertedEvent.id,citation_detail:'GEDCOM source citation' }); if (error) warnings.push('One or more updated event citations need administrator review.') }
      }
      existingKeys.add(key); existingBaseKeys.add(baseKey); eventIdByKey.set(key,insertedEvent.id); addedEvents++
    }
  }
  return { profilesUpdated, conflictingFields, addedEvents, conflictingEventDates, warnings:[...new Set(warnings)] }
}

function normalizeReviewPlace(value: unknown) {
  return String(value ?? '').normalize('NFKD').replace(/\p{Diacritic}/gu,'').replace(/\s*,\s*(scotland|united kingdom|uk)$/i,'').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,'').trim()
}
function normalizeReviewTitle(value: unknown) {
  const key=String(value ?? '').trim().toLocaleUpperCase().replace(/[\s_-]+/g,'')
  const labels: Record<string,string>={BIRT:'birth',BIRTH:'birth',DEAT:'death',DEATH:'death',MARR:'marriage',MARRIAGE:'marriage',BAPM:'baptism',BAPT:'baptism',BAPTISM:'baptism',CHR:'christening',CHRA:'christening',BURI:'burial',BURIAL:'burial',CREM:'cremation',DIV:'divorce',DIVORCE:'divorce'}
  return String(labels[key] ?? value ?? '').normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ')
}
function strictEventSignature(event: Record<string, any>, links: Array<{ family_member_id: string; role: string }>) {
  return JSON.stringify([
    event.event_type,normalizeReviewTitle(event.title),
    event.description ?? '',event.event_date ?? null,event.event_date_end ?? null,event.event_date_text ?? null,event.event_date_precision,
    event.sensitivity,event.moderation_status,normalizeReviewPlace(event.place_text),
    [...links].map((link)=>`${link.family_member_id}:${link.role}`).sort(),
  ])
}

async function reconcileImportedEventDuplicates(client: ReturnType<typeof createClientForCaller>, familyId: string, importId: string, userId: string) {
  const { data: imported, error: importError } = await client.from('family_imports').select('summary').eq('family_id',familyId).eq('id',importId).maybeSingle()
  if (importError || !imported) return { merged:0, warnings:['Imported event duplicates need administrator review.'] }
  const createdIds=[...new Set((imported.summary?.created_events ?? []) as string[])]
  if (!createdIds.length) return { merged:0, warnings:[] as string[] }
  const [eventRowsResult, linkRowsResult] = await Promise.all([
    client.from('family_events').select('id,family_id,event_type,title,description,event_date,event_date_end,event_date_text,event_date_precision,place_text,sensitivity,moderation_status,created_at').eq('family_id',familyId).order('created_at').range(0,4999),
    client.from('family_event_people').select('event_id,family_member_id,role').eq('family_id',familyId).range(0,9999),
  ])
  if (eventRowsResult.error || linkRowsResult.error) return { merged:0, warnings:['Equivalent imported events could not be compared safely; review them in Family Record Review.'] }
  const events=eventRowsResult.data ?? []
  const linksByEvent=new Map<string,Array<{family_member_id:string;role:string}>>()
  for(const link of linkRowsResult.data ?? []) linksByEvent.set(link.event_id,[...(linksByEvent.get(link.event_id)??[]),{family_member_id:link.family_member_id,role:link.role}])
  const signatureById=new Map(events.map((event)=>[event.id,strictEventSignature(event,linksByEvent.get(event.id)??[])]))
  const eventById=new Map(events.map((event)=>[event.id,event]))
  let merged=0;const warnings:string[]=[]
  for(const createdId of createdIds){
    const created=eventById.get(createdId)
    if(!created)continue
    const createdLinks=linksByEvent.get(createdId)??[]
    if(!createdLinks.length)continue
    const signature=signatureById.get(createdId)
    const matches=events.filter((candidate)=>candidate.id!==createdId&&signatureById.get(candidate.id)===signature)
    if(!matches.length)continue
    const canonical=[created,...matches].sort((left,right)=>String(left.created_at).localeCompare(String(right.created_at))||left.id.localeCompare(right.id))[0]
    const duplicate=canonical.id===created.id?matches[0]:created
    if(duplicate.id===created.id && !createdIds.includes(canonical.id))continue
    const { error }=await client.rpc('merge_equivalent_family_events',{p_family_id:familyId,p_keep_event_id:canonical.id,p_duplicate_event_id:duplicate.id,p_actor_user_id:userId})
    if(error){warnings.push('An equivalent event was not consolidated and remains available for administrator review.');continue}
    merged++
    eventById.delete(duplicate.id);signatureById.delete(duplicate.id);linksByEvent.delete(duplicate.id)
  }
  return {merged,warnings:[...new Set(warnings)]}
}

export async function importFamilyGedcomHandler(request: Request): Promise<Response> {
  const cors = corsFor(request)
  if (!cors) return new Response('Origin is not allowed', { status: 403 })
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405, cors)
  const rawBody = await request.text()
  if (new TextEncoder().encode(rawBody).byteLength > maxBytes + 32_000) return jsonResponse({ error: 'Request exceeds the 10 MB import limit.' }, 413, cors)
  let body: Record<string, unknown>
  try { body = JSON.parse(rawBody) } catch { return jsonResponse({ error: 'Invalid JSON request.' }, 400, cors) }
  const familyId = String(body.family_id ?? '')
  const verified = await requireAdministrator(request, familyId)
  if (!isVerifiedAdmin(verified)) return verified
  if (body.diagnostic === true) return jsonResponse({ diagnostic: true, authenticated: true }, 200, verified.cors)
  const action = body.action

  if (action === 'commit') {
    const importId = String(body.import_id ?? '')
    const resolutions = body.duplicate_resolutions && typeof body.duplicate_resolutions === 'object' ? body.duplicate_resolutions : {}
    const { data, error } = await verified.client.rpc('commit_gedcom_import', { p_import_id: importId, p_actor_user_id: verified.user.id, p_duplicate_resolutions: resolutions })
    if (error) return jsonResponse({ error: error.message, code: error.code }, 400, verified.cors)
    const caller = createClientForCaller(request)
    const completed = await completeImportedFamilyLinks(caller, familyId, importId, verified.user.id)
    const synced = await applyStableToddUpdates(verified.client, familyId, importId, verified.user.id, resolutions as Record<string, unknown>)
    const reconciled = await reconcileImportedEventDuplicates(caller,familyId,importId,verified.user.id)
    return jsonResponse({ result: data, linked_locations: completed.linkedLocations, unknown_parent_links: completed.unknownParentLinks, completion_warnings: [...completed.warnings,...synced.warnings,...reconciled.warnings], updated_profiles: synced.profilesUpdated, conflicting_fields_left_unchanged: synced.conflictingFields, added_events_for_existing_profiles: synced.addedEvents, conflicting_event_dates: synced.conflictingEventDates, consolidated_duplicate_events: reconciled.merged }, 200, verified.cors)
  }
  if (action === 'complete') {
    const importId = String(body.import_id ?? '')
    const completed = await completeImportedFamilyLinks(createClientForCaller(request), familyId, importId, verified.user.id)
    return jsonResponse({ linked_locations: completed.linkedLocations, unknown_parent_links: completed.unknownParentLinks, completion_warnings: completed.warnings }, 200, verified.cors)
  }
  if (action === 'rollback') {
    const importId = String(body.import_id ?? '')
    const { data, error } = await verified.client.rpc('rollback_gedcom_import', { p_import_id: importId, p_actor_user_id: verified.user.id })
    if (error) return jsonResponse({ error: error.message, code: error.code }, 400, verified.cors)
    return jsonResponse({ result: data }, 200, verified.cors)
  }
  if (action !== 'preview') return jsonResponse({ error: 'Action must be preview, commit or rollback.' }, 400, verified.cors)

  const sourceFilename = String(body.source_filename ?? '')
  const gedcomText = String(body.gedcom_text ?? '')
  if (!sourceFilename || !/\.ged(?:com)?$/i.test(sourceFilename)) return jsonResponse({ error: 'Choose a .ged or .gedcom file.' }, 400, verified.cors)
  if (!gedcomText || new TextEncoder().encode(gedcomText).byteLength > maxBytes) return jsonResponse({ error: 'GEDCOM file is empty or exceeds 10 MB.' }, 413, verified.cors)
  const parsed = parseGedcom(gedcomText)
  if (parsed.errors.length) return jsonResponse({ error: 'GEDCOM validation failed.', errors: parsed.errors, warnings: parsed.warnings }, 422, verified.cors)

  const caller = createClientForCaller(request)
  const { data: existing, error: existingError } = await caller.from('family_members').select('id,given_names,surname,birth_date').eq('family_id', familyId)
  if (existingError) return jsonResponse({ error: 'Existing records could not be checked for duplicates.' }, 403, verified.cors)
  const people = new Map(parsed.people.map((person) => [person.xref, person]))
  const families = new Map(parsed.families.map((family) => [family.xref, family]))
  const records = parsed.records.map((record) => {
    let normalized: Record<string, unknown> = record.raw
    if (record.type === 'INDI') {
      const person = people.get(record.xref)!
      normalized = personRecord(person)
    } else if (record.type === 'FAM') {
      const family = families.get(record.xref)!
      const marriage = parseGedcomDate(family.marriage?.rawDate)
      normalized = { spouses: family.spouses, children: family.children, marriage: family.marriage ? { ...marriage, place: family.marriage.place ?? '' } : null, sources: (record.raw.children as Array<{ tag: string; value: string }> | undefined)?.filter((item) => item.tag === 'SOUR').map((item) => item.value) ?? [] }
    } else if (record.type === 'SOUR') {
      const title = children(record, 'TITL')?.value ?? ''
      const author = children(record, 'AUTH')?.value ?? ''
      const publication = children(record, 'PUBL')?.value ?? ''
      const repository = children(record, 'REPO')?.value ?? ''
      normalized = { title, author, citation: publication, publication, repository }
    } else if (record.type === 'NOTE') {
      normalized = { text: String(record.raw.value ?? '') }
    } else if (record.type === 'OBJE') {
      const file = children(record, 'FILE')?.value ?? ''
      normalized = { original_media_reference: file, raw_record: record.raw, upload_status: 'not_uploaded' }
    }
    const person = people.get(record.xref)
    const fingerprint = person ? `${person.givenNames} ${person.surname}`.trim().toLocaleLowerCase().replace(/\s+/g, ' ') + `|${person.birth?.rawDate ?? ''}` : null
    return { record_type: record.type, original_xref: record.xref, raw_record: normalized, duplicate_fingerprint: fingerprint, validation_state: 'valid', validation_errors: [] }
  })
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(gedcomText))
  const sha256 = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  // The caller JWT is an active administrator and the imports tables expose
  // read-only administrator RLS. Keep the service role limited to guarded RPCs.
  const { data: previousImports, error: previousImportError } = await caller.from('family_imports')
    .select('id,source_filename,file_sha256,status,created_at,summary').eq('family_id', familyId)
    .eq('source_filename', sourceFilename).eq('status', 'committed').order('created_at', { ascending: false }).limit(1)
  if (previousImportError) return jsonResponse({ error: 'Previous local import history could not be checked safely.' }, 503, verified.cors)
  const previousImport = previousImports?.[0]
  const explicitIdentityAliases = (previousImport?.summary?.explicit_identity_aliases ?? {}) as Record<string, string>
  const profileOverrides = (previousImport?.summary?.profile_overrides ?? {}) as Record<string, Record<string, unknown>>
  for (const record of records) {
    if (record.record_type !== 'INDI') continue
    const canonicalXref = explicitIdentityAliases[record.original_xref] ?? record.original_xref
    record.raw_record = applyIdentityProfileOverride(record.raw_record, profileOverrides[record.original_xref] ?? profileOverrides[canonicalXref])
  }
  let stableXrefMatches: Record<string, string> = {}
  let stablePreviousRows: Array<{ original_xref: string; mapped_entity_id: string; raw_record: Record<string, unknown> }> = []
  if (previousImport) {
    const { data: previousRows, error: previousRowsError } = await caller.from('family_import_records')
      .select('original_xref,mapped_entity_id,raw_record').eq('family_id', familyId).eq('import_id', previousImport.id).eq('record_type', 'INDI')
    if (previousRowsError) return jsonResponse({ error: 'Previous source identifiers could not be checked safely.' }, 503, verified.cors)
    const prior = new Map((previousRows ?? []).filter((row) => row.mapped_entity_id).map((row) => [row.original_xref, row.mapped_entity_id]))
    stableXrefMatches = Object.fromEntries(parsed.people.flatMap((person) => prior.has(person.xref) ? [[person.xref, prior.get(person.xref)!]] : []))
    stablePreviousRows = (previousRows ?? []).filter((row) => stableXrefMatches[row.original_xref] === row.mapped_entity_id) as typeof stablePreviousRows
  }
  const stableIds = [...new Set(Object.values(stableXrefMatches))]
  const { data: currentStablePeople, error: stablePeopleError } = stableIds.length
    ? await caller.from('family_members').select('*').eq('family_id', familyId).in('id', stableIds)
    : { data: [], error: null }
  if (stablePeopleError) return jsonResponse({ error: 'Current profiles could not be compared to their imported source.' }, 503, verified.cors)
  const currentById = new Map((currentStablePeople ?? []).map((person) => [person.id, person]))
  const previousByXref = new Map(stablePreviousRows.map((row) => [row.original_xref, row]))
  const updateFields = ['given_names','surname','maiden_or_previous_names','alternate_names','biography','birth_date','birth_date_end','birth_date_text','birth_date_precision','death_date','death_date_end','death_date_text','death_date_precision']
  const profileUpdatePreview = { profiles_to_update: 0, manual_field_conflicts: 0 }
  const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? (Array.isArray(b) ? [] : null)) === JSON.stringify(b ?? (Array.isArray(a) ? [] : null))
  for (const [xref, memberId] of Object.entries(stableXrefMatches)) {
    const current = currentById.get(memberId); const prior = previousByXref.get(xref)?.raw_record ?? {}; const next = records.find((record) => record.record_type === 'INDI' && record.original_xref === xref)?.raw_record ?? {}
    if (!current) continue
    let hasUpdate = false
    for (const field of updateFields) {
      const arrayField = field === 'maiden_or_previous_names' || field === 'alternate_names'
      const oldValue = prior[field] ?? (arrayField ? [] : null); const nextValue = next[field] ?? (arrayField ? [] : null)
      if (sameValue(oldValue, nextValue)) continue
      if (sameValue(current[field], oldValue)) hasUpdate = true
      else profileUpdatePreview.manual_field_conflicts++
    }
    if (hasUpdate) profileUpdatePreview.profiles_to_update++
  }
  const { data: staged, error: stageError } = await verified.client.rpc('stage_gedcom_import', {
    p_family_id: familyId, p_source_filename: sourceFilename, p_file_sha256: sha256,
    p_records: records, p_summary: { warnings: parsed.warnings, people_count: parsed.people.length, family_count: parsed.families.length, previous_import_id: previousImport?.id ?? null, stable_xref_matches: stableXrefMatches, explicit_identity_aliases: explicitIdentityAliases, profile_overrides: profileOverrides },
    p_actor_user_id: verified.user.id,
  })
  if (stageError) return jsonResponse({ error: 'Secure staging failed. Confirm the Phase 3 importer migration is applied.', code: stageError.code }, 503, verified.cors)
  const result = staged as { import_id: string; duplicate_file: boolean; status: string }
  const { data: stagedRows } = await caller.from('family_import_records').select('record_type,original_xref,duplicate_candidate_member_ids,validation_state').eq('family_id', familyId).eq('import_id', result.import_id)
  if (!result.duplicate_file && stagedRows?.length) {
    for (const row of stagedRows.filter((item) => item.record_type === 'INDI')) {
      const stableId = stableXrefMatches[row.original_xref]
      const person = people.get(row.original_xref)
      const nameCandidates = stableId ? [] : (existing ?? []).filter((candidate) =>
        candidate.given_names.trim().toLocaleLowerCase().replace(/\s+/g, ' ') === person?.givenNames.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
        && candidate.surname.trim().toLocaleLowerCase().replace(/\s+/g, ' ') === person?.surname.trim().toLocaleLowerCase().replace(/\s+/g, ' '))
      const candidateIds = stableId ? [stableId] : nameCandidates.map((candidate) => candidate.id)
      if (!candidateIds.length) continue
      const { error: mapError } = await caller.rpc('set_gedcom_import_duplicate_candidates', {
        p_family_id: familyId, p_import_id: result.import_id, p_original_xref: row.original_xref, p_candidate_ids: candidateIds,
      })
      if (mapError) return jsonResponse({ error: stableId ? 'A previous stable GEDCOM identifier could not be linked to its existing family profile.' : 'Possible same-name profiles could not be flagged for review.' }, 503, verified.cors)
    }
  }
  const { data: refreshedRows, error: refreshedError } = await caller.from('family_import_records').select('original_xref,duplicate_candidate_member_ids,validation_state').eq('family_id', familyId).eq('import_id', result.import_id)
  if (refreshedError) return jsonResponse({ error: 'The staged duplicate review could not be loaded.' }, 503, verified.cors)
  const candidateIds = [...new Set((refreshedRows ?? []).flatMap((row) => row.duplicate_candidate_member_ids ?? []))]
  let candidatePeople: Array<{ id: string; given_names: string; surname: string; birth_date: string | null }> = []
  if (candidateIds.length) {
    const candidateResult = await caller.from('family_members').select('id,given_names,surname,birth_date').eq('family_id', familyId).in('id', candidateIds)
    candidatePeople = candidateResult.data ?? []
  }
  const candidateMap = new Map((candidatePeople ?? []).map((person) => [person.id, person]))
  const duplicates = (refreshedRows ?? []).filter((row) => row.validation_state === 'duplicate').map((row) => ({ xref: row.original_xref, candidates: (row.duplicate_candidate_member_ids ?? []).map((id: string) => candidateMap.get(id)).filter(Boolean) }))
  return jsonResponse({ import_id: result.import_id, duplicate_file: result.duplicate_file, status: result.status, people_count: parsed.people.length, family_count: parsed.families.length, records: parsed.records.length, errors: parsed.errors, warnings: parsed.warnings, duplicates, stable_xref_matches: stableXrefMatches, profile_update_preview: profileUpdatePreview }, 200, verified.cors)
}

function createClientForCaller(request: Request) {
  const url = Deno.env.get('SUPABASE_URL')!
  const publishable = getPublishableApiKey()
  if (!publishable) throw new Error('Supabase publishable key is unavailable.')
  return createClient(url, publishable, { global: { headers: { Authorization: request.headers.get('authorization')! } }, auth: { persistSession: false, autoRefreshToken: false } })
}

if (import.meta.main) Deno.serve(importFamilyGedcomHandler)
