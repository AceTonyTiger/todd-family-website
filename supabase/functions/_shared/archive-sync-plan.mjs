import { createHash } from 'node:crypto'

/** Compare source changes with the previous imported baseline without treating unchanged fields as conflicts. */
export function compareSourceFields(current, previous, incoming) {
  const updates = {}
  const baselines = {}
  let safe = 0
  let alreadyCurrent = 0
  let conflicts = 0
  const conflictFields = {}
  const equal = (a, b) => JSON.stringify(a ?? (Array.isArray(b) ? [] : null)) === JSON.stringify(b ?? (Array.isArray(a) ? [] : null))
  for (const [field, next] of Object.entries(incoming)) {
    const old = previous[field] ?? (Array.isArray(next) ? [] : null)
    const now = current[field] ?? (Array.isArray(old) ? [] : null)
    if (equal(old, next)) continue
    if (equal(now, old)) { updates[field] = next; baselines[field] = old; safe++ }
    else if (equal(now, next)) alreadyCurrent++
    else { conflicts++; conflictFields[field] = (conflictFields[field] ?? 0) + 1 }
  }
  return { updates, baselines, safe, alreadyCurrent, conflicts, conflictFields }
}

/** Missing source data never clears an existing value during incremental archive sync. */
export function nonDestructiveSourceUpdates(compared, previous, incoming) {
  return Object.fromEntries(Object.entries(compared.updates).filter(([field, value]) => {
    const old = previous[field]
    const empty = value == null || value === '' || (Array.isArray(value) && value.length === 0)
    const oldPresent = old != null && old !== '' && (!Array.isArray(old) || old.length > 0)
    return !(empty && oldPresent)
  }))
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  return JSON.stringify(value ?? null)
}

const normalizedText = (value) => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' ')
const sourceKey = (record) => `${record.type}:${record.xref}`

function birthYear(person) {
  const raw = person.birth?.rawDate ?? person.birth_date_text ?? person.birth_date ?? ''
  const match = String(raw).match(/(?:^|\D)(\d{4})(?:\D|$)/)
  return match?.[1] ?? ''
}

function deterministicUuid(value) {
  const bytes = createHash('sha256').update(value).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`
}

function gedcomDate(value) {
  const raw = String(value ?? '').trim()
  const months = { JAN:'01', FEB:'02', MAR:'03', APR:'04', MAY:'05', JUN:'06', JUL:'07', AUG:'08', SEP:'09', OCT:'10', NOV:'11', DEC:'12' }
  if (!raw) return { date: null, date_end: null, date_text: null, date_precision: 'unknown' }
  const range = raw.match(/^(?:BET|FROM)\s+(.+?)\s+(?:AND|TO)\s+(.+)$/i)
  if (range) return { date: gedcomDate(range[1]).date, date_end: gedcomDate(range[2]).date, date_text: raw, date_precision: 'between' }
  const qualifier = raw.match(/^(ABT|CAL|EST|BEF|AFT|BEF\.|AFT\.)\s+(.+)$/i)
  if (qualifier) return { date: null, date_end: null, date_text: raw, date_precision: /^(ABT|CAL|EST)$/i.test(qualifier[1]) ? 'approximate' : qualifier[1].toUpperCase().startsWith('BEF') ? 'before' : 'after' }
  const full = raw.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i)
  if (full && months[full[2].toUpperCase()]) return { date: `${full[3]}-${months[full[2].toUpperCase()]}-${full[1].padStart(2,'0')}`, date_end: null, date_text: raw, date_precision: 'exact' }
  const month = raw.match(/^([A-Z]{3})\s+(\d{4})$/i)
  if (month && months[month[1].toUpperCase()]) return { date: `${month[2]}-${months[month[1].toUpperCase()]}-01`, date_end: null, date_text: raw, date_precision: 'month' }
  if (/^\d{4}$/.test(raw)) return { date: `${raw}-01-01`, date_end: null, date_text: raw, date_precision: 'year' }
  return { date: null, date_end: null, date_text: raw, date_precision: 'unknown' }
}

function personBaseline(record) {
  const birth = record.birth_date !== undefined
    ? { date: record.birth_date ?? null, date_end: record.birth_date_end ?? null, date_text: record.birth_date_text ?? null, date_precision: record.birth_date_precision ?? 'unknown' }
    : gedcomDate(record.birth?.rawDate)
  const death = record.death_date !== undefined
    ? { date: record.death_date ?? null, date_end: record.death_date_end ?? null, date_text: record.death_date_text ?? null, date_precision: record.death_date_precision ?? 'unknown' }
    : gedcomDate(record.death?.rawDate)
  return {
    given_names: record.given_names ?? record.givenNames ?? '',
    surname: record.surname ?? '',
    maiden_or_previous_names: record.maiden_or_previous_names ?? record.previous_names ?? record.maidenNames ?? [],
    alternate_names: record.alternate_names ?? record.alternateNames ?? [],
    biography: record.biography ?? (record.notes ?? []).join('\n\n'),
    birth_date: birth.date, birth_date_end: birth.date_end, birth_date_text: birth.date_text, birth_date_precision: birth.date_precision,
    death_date: death.date, death_date_end: death.date_end, death_date_text: death.date_text, death_date_precision: death.date_precision,
  }
}

/** Build a non-mutating, append-only archive sync preview from actual source and target rows. */
export function buildArchiveSyncPreview({
  sourceProject, sourceFamilyId, people, families, records, mappings, priorRecords,
  hostedProfiles, hostedRelationships, hostedEvents, hostedLocations, hostedSources, approvedDistinctXrefs = [],
}) {
  const errors = []
  const incomingXrefs = new Set()
  for (const person of people) {
    if (!person.xref || incomingXrefs.has(person.xref)) errors.push('GEDCOM person XREFs are missing or duplicated.')
    incomingXrefs.add(person.xref)
  }
  const mappedByXref = new Map()
  for (const row of mappings) {
    if (!row.gedcom_xref || !row.hosted_person_id || mappedByXref.has(row.gedcom_xref)) {
      errors.push('The saved identity crosswalk contains duplicate or invalid identities.')
      continue
    }
    mappedByXref.set(row.gedcom_xref, row.hosted_person_id)
  }

  const profilesById = new Map(hostedProfiles.map((row) => [row.id, row]))
  const priorByKey = new Map(priorRecords.map((row) => [sourceKey({ type: row.record_type, xref: row.original_xref }), row]))
  const previousPeople = new Map(priorRecords.filter((row) => row.record_type === 'INDI').map((row) => [row.original_xref, row]))
  const priorPersonByHostedId = new Map(priorRecords.filter((row) => row.record_type === 'INDI' && row.mapped_entity_id).map((row) => [row.mapped_entity_id, row]))
  const retained = []
  const newPeople = []
  const potentialDuplicates = []
  let nameDateIdentityConflicts = 0
  const sourceIdByXref = new Map()
  const hostedIdByXref = new Map(mappedByXref)

  const mappedRelationIdsForPerson = (personXref, familyRows, xrefToId) => {
    const result = new Set()
    for (const family of familyRows) {
      if (!family.spouses?.includes(personXref) && !family.children?.includes(personXref)) continue
      for (const xref of [...(family.spouses ?? []), ...(family.children ?? [])]) {
        if (xref !== personXref && xrefToId.has(xref)) result.add(xrefToId.get(xref))
      }
    }
    return result
  }
  const priorFamilies = priorRecords.filter((row) => row.record_type === 'FAM').map((row) => row.raw_record ?? {})
  const tentativeHostedByXref = new Map(hostedIdByXref)
  for (const person of people) {
    if (tentativeHostedByXref.has(person.xref)) continue
    const name = `${normalizedText(person.givenNames)}\u001f${normalizedText(person.surname)}`
    const year = birthYear(person)
    const candidates = hostedProfiles.filter((profile) => {
      if (`${normalizedText(profile.given_names)}\u001f${normalizedText(profile.surname)}` !== name) return false
      const candidateYear = String(profile.birth_date ?? profile.birth_date_text ?? '').match(/\d{4}/)?.[0] ?? ''
      return !year || !candidateYear || year === candidateYear
    })
    if (candidates.length === 1) tentativeHostedByXref.set(person.xref, candidates[0].id)
  }

  for (const person of people) {
    let hostedId = mappedByXref.get(person.xref)
    if (!hostedId) {
      const incomingName = `${normalizedText(person.givenNames)}\u001f${normalizedText(person.surname)}`
      const incomingYear = birthYear(person)
      const incomingNeighbours = mappedRelationIdsForPerson(person.xref, families, tentativeHostedByXref)
      const identityCandidates = hostedProfiles.filter((profile) => {
        if (`${normalizedText(profile.given_names)}\u001f${normalizedText(profile.surname)}` !== incomingName) return false
        const oldYear = String(profile.birth_date ?? profile.birth_date_text ?? '').match(/\d{4}/)?.[0] ?? ''
        if (incomingYear && oldYear && incomingYear !== oldYear) return false
        return true
      })
      const relatedCandidates = identityCandidates.filter((profile) => {
        const oldXrefs = priorRecords.filter((row) => row.record_type === 'INDI' && row.mapped_entity_id === profile.id).map((row) => row.original_xref)
        const oldNeighbours = new Set(oldXrefs.flatMap((xref) => [...mappedRelationIdsForPerson(xref, priorFamilies, mappedByXref)]))
        return [...incomingNeighbours].some((id) => oldNeighbours.has(id))
      })
      if (relatedCandidates.length === 1) {
        hostedId = relatedCandidates[0].id
        mappedByXref.set(person.xref, hostedId)
        hostedIdByXref.set(person.xref, hostedId)
      }
    }
    if (hostedId) {
      if (!profilesById.has(hostedId)) errors.push('A saved identity mapping points to a missing hosted profile.')
      retained.push(person.xref)
      continue
    }
    const personId = deterministicUuid(`${sourceProject}:${sourceFamilyId}:INDI:${person.xref}`)
    hostedIdByXref.set(person.xref, personId)
    const name = `${normalizedText(person.givenNames)}\u001f${normalizedText(person.surname)}`
    const year = birthYear(person)
    const sameName = hostedProfiles.filter((profile) => `${normalizedText(profile.given_names)}\u001f${normalizedText(profile.surname)}` === name)
    const incomingNeighbours = mappedRelationIdsForPerson(person.xref, families, hostedIdByXref)
    const candidates = sameName.filter((profile) => {
      const currentYear = String(profile.birth_date ?? profile.birth_date_text ?? '').match(/\d{4}/)?.[0] ?? ''
      if (year && currentYear && year !== currentYear) return false
      return true
    }).map((profile) => profile.id)
    if (!approvedDistinctXrefs.includes(person.xref) && sameName.some((profile) => {
      const currentYear = String(profile.birth_date ?? profile.birth_date_text ?? '').match(/\d{4}/)?.[0] ?? ''
      return year && currentYear && year !== currentYear
    })) nameDateIdentityConflicts++
    const reviewedDistinct = approvedDistinctXrefs.includes(person.xref)
    const identity = { xref: person.xref, proposedProfileId: personId, candidates, reviewed_distinct: reviewedDistinct }
    newPeople.push(identity)
    if (candidates.length && !reviewedDistinct) potentialDuplicates.push(identity)
  }

  const removedSourceXrefs = [...previousPeople.keys()].filter((xref) => !incomingXrefs.has(xref))
  const priorRecordKeys = new Set(priorRecords.map((row) => `${row.record_type}:${row.original_xref}`))
  const incomingRecordKeys = new Set(records.map(sourceKey))
  const missingSourceRecords = [...priorRecordKeys].filter((key) => !incomingRecordKeys.has(key))
  const newSourceRecords = [...incomingRecordKeys].filter((key) => !priorRecordKeys.has(key))

  let profileUpdates = 0
  let profileConflicts = 0
  let lifeEventsToAddOrUpdate = 0
  let sourceLifeEventsMissing = 0
  for (const person of people) {
    const hostedId = mappedByXref.get(person.xref)
    if (!hostedId) continue
    const old = (previousPeople.get(person.xref) ?? priorPersonByHostedId.get(hostedId))?.raw_record
    const current = profilesById.get(hostedId)
    if (!old || !current) continue
    const birth = gedcomDate(person.birth?.rawDate)
    const death = gedcomDate(person.death?.rawDate)
    const incoming = {
      given_names: person.givenNames,
      surname: person.surname,
      maiden_or_previous_names: person.maidenNames ?? [],
      alternate_names: person.alternateNames ?? [],
      biography: (person.notes ?? []).join('\n\n'),
      birth_date: birth.date, birth_date_end: birth.date_end, birth_date_text: birth.date_text, birth_date_precision: birth.date_precision,
      death_date: death.date, death_date_end: death.date_end, death_date_text: death.date_text, death_date_precision: death.date_precision,
    }
    const previousValues = personBaseline(old)
    const compared = compareSourceFields(current, previousValues, incoming)
    profileUpdates += Object.keys(nonDestructiveSourceUpdates(compared, previousValues, incoming)).length
    profileConflicts += compared.conflicts
    const oldEvents = Array.isArray(old.events) ? old.events : []
    const unmatchedOld = [...oldEvents]
    for (const event of person.events ?? []) {
      const baseKey = [event.type, event.title, event.place ?? ''].map(normalizedText).join('\u001f')
      const oldIndex = unmatchedOld.findIndex((previousEvent) => [previousEvent.type, previousEvent.title, previousEvent.place ?? ''].map(normalizedText).join('\u001f') === baseKey)
      if (oldIndex < 0) { lifeEventsToAddOrUpdate++; continue }
      const previousEvent = unmatchedOld.splice(oldIndex, 1)[0]
      const sourceDate = gedcomDate(event.rawDate)
      const previousDate = previousEvent.rawDate !== undefined ? gedcomDate(previousEvent.rawDate) : { date: previousEvent.date ?? null, date_end: previousEvent.date_end ?? null, date_text: previousEvent.date_text ?? null, date_precision: previousEvent.date_precision ?? 'unknown' }
      const nextEvent = { type: event.type, title: event.title, description: event.description ?? '', place: event.place ?? '', sources: event.sources ?? [], ...sourceDate }
      const oldEvent = { type: previousEvent.type, title: previousEvent.title, description: previousEvent.description ?? '', place: previousEvent.place ?? '', sources: previousEvent.sources ?? [], ...previousDate }
      if (canonicalJson(oldEvent) !== canonicalJson(nextEvent)) lifeEventsToAddOrUpdate++
    }
    sourceLifeEventsMissing += unmatchedOld.length
  }
  const spouseKey = (xrefs, idByXref) => xrefs.map((xref) => idByXref.get(xref) ?? `unmapped:${xref}`).sort().join(':')
  const priorFamiliesBySpouses = new Map()
  let familyXrefSpouseReassignments = 0
  for (const row of priorRecords.filter((item) => item.record_type === 'FAM')) {
    const spouses = row.raw_record?.spouses ?? []
    const key = spouseKey(spouses, mappedByXref)
    priorFamiliesBySpouses.set(key, [...(priorFamiliesBySpouses.get(key) ?? []), row])
    const incomingSameXref = families.find((family) => family.xref === row.original_xref)
    if (incomingSameXref && spouseKey(incomingSameXref.spouses, hostedIdByXref) !== key) familyXrefSpouseReassignments++
  }
  let marriagesToAddOrUpdate = 0
  let sourceMarriageFactsMissing = 0
  for (const family of families) {
    const pairKey = spouseKey(family.spouses, hostedIdByXref)
    const exactXref = priorByKey.get(`FAM:${family.xref}`)
    const exactSamePair = exactXref && spouseKey(exactXref.raw_record?.spouses ?? [], mappedByXref) === pairKey ? exactXref : null
    const pairCandidates = priorFamiliesBySpouses.get(pairKey) ?? []
    const previous = exactSamePair ?? (pairCandidates.length === 1 ? pairCandidates[0] : null)
    const oldRawMarriage = previous?.raw_record?.marriage
    const oldMarriage = oldRawMarriage
      ? oldRawMarriage.rawDate !== undefined
        ? { ...gedcomDate(oldRawMarriage.rawDate), place: oldRawMarriage.place ?? '' }
        : { date: oldRawMarriage.date ?? null, date_end: oldRawMarriage.date_end ?? null, date_text: oldRawMarriage.date_text ?? null, date_precision: oldRawMarriage.date_precision ?? oldRawMarriage.precision ?? 'unknown', place: oldRawMarriage.place ?? '' }
      : null
    const hasIncomingMarriageData = Boolean(family.marriage?.rawDate || family.marriage?.place)
    const incomingMarriage = hasIncomingMarriageData ? { ...gedcomDate(family.marriage?.rawDate), place: family.marriage?.place ?? '' } : null
    if (!hasIncomingMarriageData) {
      if (oldMarriage && (oldMarriage.date_text || oldMarriage.date || oldMarriage.place)) sourceMarriageFactsMissing++
      continue
    }
    if (canonicalJson(oldMarriage) !== canonicalJson(incomingMarriage)) marriagesToAddOrUpdate++
  }

  const relationshipSignatures = new Set()
  const sourceRelationshipSignatures = new Set()
  for (const relation of hostedRelationships) {
    if (!['parent','spouse','partner'].includes(relation.relationship_type)) continue
    const ids = [relation.person_1_id, relation.person_2_id]
    relationshipSignatures.add(['spouse','partner'].includes(relation.relationship_type)
      ? `spouse:${ids.filter(Boolean).sort().join(':')}`
      : `parent:${ids.join(':')}`)
  }
  for (const family of families) {
    const spouses = family.spouses.map((xref) => hostedIdByXref.get(xref)).filter(Boolean)
    for (let i = 0; i < spouses.length; i++) for (let j = i + 1; j < spouses.length; j++)
      sourceRelationshipSignatures.add(`spouse:${[spouses[i], spouses[j]].sort().join(':')}`)
    for (const parent of spouses) for (const child of family.children) {
      const childId = hostedIdByXref.get(child)
      if (childId) sourceRelationshipSignatures.add(`parent:${parent}:${childId}`)
    }
  }
  const newRelationships = [...sourceRelationshipSignatures].filter((signature) => !relationshipSignatures.has(signature))
  const relationshipsExpected = sourceRelationshipSignatures.size

  const places = new Set()
  for (const person of people) {
    if (person.birth?.place) places.add(normalizedText(person.birth.place))
    if (person.death?.place) places.add(normalizedText(person.death.place))
    for (const event of person.events ?? []) if (event.place) places.add(normalizedText(event.place))
  }
  for (const family of families) if (family.marriage?.place) places.add(normalizedText(family.marriage.place))
  const existingPlaces = new Set(hostedLocations.flatMap((row) => [row.label, row.place_text].filter(Boolean).map(normalizedText)))
  const newLocations = [...places].filter((place) => !existingPlaces.has(place))

  const sourceXrefs = new Set(records.filter((row) => row.type === 'SOUR').map((row) => row.xref))
  for (const row of priorRecords.filter((item) => item.record_type === 'SOUR' && item.mapped_entity_id)) sourceIdByXref.set(row.original_xref, row.mapped_entity_id)
  const currentSourceRefs = new Set()
  for (const person of people) for (const xref of person.sources ?? []) currentSourceRefs.add(xref)
  for (const family of families) for (const record of records.filter((item) => item.type === 'FAM' && item.xref === family.xref)) {
    for (const item of record.raw?.children ?? []) if (item.tag === 'SOUR' && item.value) currentSourceRefs.add(item.value)
  }
  const referencedSourceXrefs = [...currentSourceRefs].filter((xref) => sourceXrefs.has(xref))
  const priorSourceXrefs = new Set(priorRecords.filter((row) => row.record_type === 'SOUR').map((row) => row.original_xref))
  const newSources = [...sourceXrefs].filter((xref) => !priorSourceXrefs.has(xref))
  const newCitations = referencedSourceXrefs.filter((xref) => !sourceIdByXref.has(xref)).length

  return {
    status: errors.length ? 'review_required' : 'preview',
    errors,
    existing_relatives_matched: retained.length,
    new_relatives_identified: newPeople.length,
    new_profile_ids_assigned: newPeople.length,
    new_relative_potential_duplicates: potentialDuplicates.length,
    existing_records_requiring_updates: profileUpdates,
    profile_field_conflicts_preserved: profileConflicts,
    new_relationships: newRelationships.length,
    source_relationships_expected: relationshipsExpected,
    existing_life_events_requiring_updates: lifeEventsToAddOrUpdate,
    missing_or_removed_source_life_events: sourceLifeEventsMissing,
    potential_duplicate_or_conflicting_identities: potentialDuplicates.length + errors.length,
    new_source_records: newSourceRecords.length,
    missing_or_removed_source_records: missingSourceRecords.length,
    removed_source_relative_xrefs: removedSourceXrefs.length,
    new_locations: newLocations.length,
    new_sources: newSources.length,
    new_citations: newCitations,
    existing_marriages_requiring_updates: marriagesToAddOrUpdate,
    source_marriage_facts_missing: sourceMarriageFactsMissing,
    family_xrefs_reassigned_to_different_spouses: familyXrefSpouseReassignments,
    new_relative_name_date_conflicts: nameDateIdentityConflicts,
    reviewed_distinct_identities: approvedDistinctXrefs.filter((xref) => incomingXrefs.has(xref)).length,
    deletions: 0,
    identity_map: Object.fromEntries(people.map((person) => [person.xref, hostedIdByXref.get(person.xref)]).filter((entry) => Boolean(entry[1]))),
  }
}
