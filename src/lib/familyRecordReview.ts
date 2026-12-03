export type ReviewPerson = {
  id: string
  given_names: string
  surname: string
  maiden_or_previous_names?: string[] | null
  alternate_names?: string[] | null
  birth_date?: string | null
  birth_date_end?: string | null
  birth_date_text?: string | null
  birth_date_precision?: string | null
  death_date?: string | null
  death_date_end?: string | null
  death_date_text?: string | null
  death_date_precision?: string | null
  family_branches?: string[] | null
  sourceManaged?: boolean
}
export type ReviewRelation = { id: string; person_1_id: string | null; person_2_id: string; relationship_type: string }
export type ReviewEvent = {
  id: string
  event_type: string
  title: string
  description: string
  event_date: string | null
  event_date_end: string | null
  event_date_text: string | null
  event_date_precision: string
  place_text: string | null
  sensitivity?: string
  moderation_status?: string
  family_event_people: Array<{ family_member_id: string; role: string }>
}
export type ReviewIssue = {
  key: string
  type: 'duplicate_profile' | 'conflicting_date' | 'duplicate_event' | 'conflicting_relationship'
  entityIds: string[]
  title: string
  details: string[]
  mergeable?: boolean
  eventIds?: string[]
  relationshipIds?: string[]
  personId?: string
  personIds?: string[]
}

export function compareReviewEventsChronologically(left: Pick<ReviewEvent, 'event_date'|'event_date_text'|'event_date_precision'|'title'>, right: Pick<ReviewEvent, 'event_date'|'event_date_text'|'event_date_precision'|'title'>) {
  const sortValue = (event: typeof left) => {
    if (event.event_date) return Date.parse(`${event.event_date.slice(0, 10)}T00:00:00Z`)
    const year = event.event_date_text?.match(/\b(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})\b/)?.[1]
    if (!year) return Number.POSITIVE_INFINITY
    const approximateYear = Number(year) + (event.event_date_precision === 'before' ? -1 : event.event_date_precision === 'after' ? 1 : 0)
    return Date.parse(`${approximateYear}-01-01T00:00:00Z`)
  }
  return sortValue(left) - sortValue(right) || left.title.localeCompare(right.title)
}

const fold = (value: string) => value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
export const normalizeReviewPlace = (value: string | null | undefined) => fold((value ?? '').replace(/\s*,\s*(scotland|united kingdom|uk)$/i, ''))
const normalizeTitle = (value: string, eventType: string) => {
  const key = value.trim().toLocaleUpperCase().replace(/[\s_-]+/g, '')
  const codes: Record<string, string> = { BIRT: 'birth', BIRTH: 'birth', DEAT: 'death', DEATH: 'death', MARR: 'marriage', MARRIAGE: 'marriage', BAPM: 'baptism', BAPT: 'baptism', BAPTISM: 'baptism', CHR: 'christening', CHRA: 'christening', BURI: 'burial', BURIAL: 'burial', CREM: 'cremation', DIV: 'divorce', DIVORCE: 'divorce', RESI: 'residence', OCCU: 'occupation', EDUC: 'education', CENS: 'census', EVEN: 'family event', FAM: 'family event' }
  return fold(codes[key] ?? (value || eventType))
}
const eventDateKey = (event: Pick<ReviewEvent, 'event_date' | 'event_date_end' | 'event_date_text' | 'event_date_precision'>) => JSON.stringify([event.event_date, event.event_date_end, fold(event.event_date_text ?? ''), event.event_date_precision])
const eventIdentityKey = (event: ReviewEvent) => JSON.stringify([
  event.event_type.toLocaleLowerCase(), normalizeTitle(event.title, event.event_type), fold(event.description), normalizeReviewPlace(event.place_text),
  [...event.family_event_people].map((item) => `${item.family_member_id}:${item.role.toLocaleLowerCase()}`).sort(),
])
const sameEventKey = (event: ReviewEvent) => JSON.stringify([eventIdentityKey(event), eventDateKey(event)])
const fullDate = (date: string | null, text: string | null, precision: string | null | undefined) => {
  if (text) return text
  if (!date) return ''
  if (precision === 'year') return date.slice(0, 4)
  return date.slice(0, 10)
}
const dateIdentity = (date: string | null, end: string | null, text: string | null, precision: string | null | undefined) => JSON.stringify([date ?? null, end ?? null, fold(text ?? ''), precision ?? 'unknown'])
const ordered = (ids: string[]) => [...new Set(ids)].sort()
const issueKey = (type: ReviewIssue['type'], ids: string[]) => `${type}:${ordered(ids).join(':')}`

export function buildFamilyRecordIssues(people: ReviewPerson[], relations: ReviewRelation[], events: ReviewEvent[]): ReviewIssue[] {
  const issues: ReviewIssue[] = []
  const personById = new Map(people.map((person) => [person.id, person]))
  const relationshipNeighbors = new Map<string, Set<string>>()
  for (const relation of relations) {
    if (!relation.person_1_id) continue
    relationshipNeighbors.set(relation.person_1_id, new Set([...(relationshipNeighbors.get(relation.person_1_id) ?? []), relation.person_2_id]))
    relationshipNeighbors.set(relation.person_2_id, new Set([...(relationshipNeighbors.get(relation.person_2_id) ?? []), relation.person_1_id]))
  }
  const nameTokens = people.map((person) => {
    const primary = fold(`${person.given_names} ${person.surname}`)
    const aliases = [
      ...(person.maiden_or_previous_names ?? []).map((name) => fold(`${person.given_names} ${name}`)),
      ...(person.alternate_names ?? []).map((name) => fold(name.includes(' ') ? name : `${name} ${person.surname}`)),
    ].filter(Boolean)
    return { person, tokens: new Set([primary, ...aliases].filter(Boolean)) }
  })
  for (let left = 0; left < nameTokens.length; left++) for (let right = left + 1; right < nameTokens.length; right++) {
    const a = nameTokens[left]; const b = nameTokens[right]
    // Distinct source-managed records are allowed to share names. Ancestry's
    // source identifiers are authoritative; a name alone is not a duplicate.
    if (a.person.sourceManaged && b.person.sourceManaged) continue
    const shared = [...a.tokens].find((token) => b.tokens.has(token))
    if (!shared) continue
    const exactBirth = Boolean(a.person.birth_date && b.person.birth_date
      && a.person.birth_date.slice(0, 10) === b.person.birth_date.slice(0, 10)
      && (a.person.birth_date_precision ?? 'exact') === 'exact'
      && (b.person.birth_date_precision ?? 'exact') === 'exact')
    const exactDeath = Boolean(a.person.death_date && b.person.death_date
      && a.person.death_date.slice(0, 10) === b.person.death_date.slice(0, 10)
      && (a.person.death_date_precision ?? 'exact') === 'exact'
      && (b.person.death_date_precision ?? 'exact') === 'exact')
    const sharedRelatives = [...(relationshipNeighbors.get(a.person.id) ?? [])].filter((id) => relationshipNeighbors.get(b.person.id)?.has(id)).length
    // Shared names are common in a family tree. Only surface a possible
    // duplicate when dates and relationship evidence independently support it.
    if (!((exactBirth && sharedRelatives > 0) || (exactBirth && exactDeath) || (!exactBirth && !exactDeath && sharedRelatives >= 2))) continue
    const ids = ordered([a.person.id, b.person.id])
    issues.push({ key: issueKey('duplicate_profile', ids), type: 'duplicate_profile', entityIds: ids, personIds: ids, title: 'Possible duplicate profiles', details: [displayPerson(a.person), displayPerson(b.person), `Shared name or alias: ${shared}`] })
  }

  const linkedEventsByPerson = new Map<string, ReviewEvent[]>()
  for (const event of events) for (const link of event.family_event_people ?? []) linkedEventsByPerson.set(link.family_member_id, [...(linkedEventsByPerson.get(link.family_member_id) ?? []), event])
  for (const person of people) for (const kind of ['birth', 'death'] as const) {
    const profileDate = kind === 'birth'
      ? dateIdentity(person.birth_date ?? null, person.birth_date_end ?? null, person.birth_date_text ?? null, person.birth_date_precision)
      : dateIdentity(person.death_date ?? null, person.death_date_end ?? null, person.death_date_text ?? null, person.death_date_precision)
    const profileText = kind === 'birth'
      ? fullDate(person.birth_date ?? null, person.birth_date_text ?? null, person.birth_date_precision)
      : fullDate(person.death_date ?? null, person.death_date_text ?? null, person.death_date_precision)
    const linked = (linkedEventsByPerson.get(person.id) ?? []).filter((event) => ['birth', 'death'].includes(event.event_type.toLocaleLowerCase()) && event.event_type.toLocaleLowerCase() === kind)
    const values = new Map<string, string[]>()
    if (profileText) values.set(profileDate, [`Profile: ${profileText}`])
    for (const event of linked) {
      const date = fullDate(event.event_date, event.event_date_text, event.event_date_precision)
      if (!date) continue
      const key = dateIdentity(event.event_date, event.event_date_end, event.event_date_text, event.event_date_precision)
      values.set(key, [...(values.get(key) ?? []), `${readableReviewTitle(event.title || kind,event.event_type)}: ${date}${event.place_text ? ` · ${event.place_text}` : ''}`])
    }
    if (values.size > 1) {
      const ids = ordered([person.id, ...linked.map((event) => event.id)])
      issues.push({ key: issueKey('conflicting_date', [person.id, kind]), type: 'conflicting_date', entityIds: ids, title: `Conflicting ${kind} dates`, details: [...values.values()].flat(), personId: person.id, personIds: [person.id], eventIds: linked.filter((event) => event.event_type.toLocaleLowerCase() === kind).map((event) => event.id) })
    }
  }

  const byExactEvent = new Map<string, ReviewEvent[]>()
  const byIdentity = new Map<string, ReviewEvent[]>()
  for (const event of events) {
    byExactEvent.set(sameEventKey(event), [...(byExactEvent.get(sameEventKey(event)) ?? []), event])
    byIdentity.set(eventIdentityKey(event), [...(byIdentity.get(eventIdentityKey(event)) ?? []), event])
  }
  for (const group of byExactEvent.values()) if (group.length > 1) {
    const ids = ordered(group.map((event) => event.id))
    const peopleLinked = group[0].family_event_people.map((link) => personById.get(link.family_member_id)).filter(Boolean)
    issues.push({ key: issueKey('duplicate_event', ids), type: 'duplicate_event', entityIds: ids, eventIds: ids, personIds: [...new Set(group.flatMap(event=>event.family_event_people.map(link=>link.family_member_id)))], title: 'Equivalent life events', details: [readableReviewTitle(group[0].title, group[0].event_type), ...peopleLinked.map((person) => displayPerson(person!)), group[0].event_date_text || group[0].event_date || 'Date not recorded', group[0].place_text || 'Location not recorded'], mergeable: group.every((event) => event.description === group[0].description && event.sensitivity === group[0].sensitivity && event.moderation_status === group[0].moderation_status) })
  }
  for (const group of byIdentity.values()) {
    const dateGroups = new Map<string, ReviewEvent[]>()
    for (const event of group) dateGroups.set(eventDateKey(event), [...(dateGroups.get(eventDateKey(event)) ?? []), event])
    if (dateGroups.size < 2) continue
    const ids = ordered(group.map((event) => event.id))
    issues.push({ key: issueKey('conflicting_date', ids), type: 'conflicting_date', entityIds: ids, personIds: [...new Set(group.flatMap(event=>event.family_event_people.map(link=>link.family_member_id)))], eventIds: ids, title: `Possible conflicting dates for ${readableReviewTitle(group[0].title,group[0].event_type)}`, details: group.map((event) => `${event.event_date_text || event.event_date || 'Date not recorded'}${event.place_text ? ` · ${event.place_text}` : ''}`) })
  }

  const pairTypes = new Map<string, ReviewRelation[]>()
  const parentDirections = new Set<string>()
  for (const relation of relations) {
    if (relation.person_1_id) {
      const pair = ordered([relation.person_1_id, relation.person_2_id])
      const key = pair.join(':')
      pairTypes.set(key, [...(pairTypes.get(key) ?? []), relation])
      if (relation.relationship_type === 'parent') parentDirections.add(`${relation.person_1_id}>${relation.person_2_id}`)
    }
  }
  for (const [pair, group] of pairTypes) {
    const types = new Set(group.map((relation) => relation.relationship_type))
    const [a, b] = pair.split(':')
    const reversedParent = parentDirections.has(`${a}>${b}`) && parentDirections.has(`${b}>${a}`)
    if (types.size < 2 && !reversedParent) continue
    const ids = ordered([a, b, ...group.map((relation) => relation.id)])
    issues.push({ key: issueKey('conflicting_relationship', ids), type: 'conflicting_relationship', entityIds: ids, personIds: [a, b], relationshipIds: group.map((relation) => relation.id), title: 'Conflicting relationship records', details: [displayPerson(personById.get(a)), displayPerson(personById.get(b)), ...group.map((relation) => relation.relationship_type.replaceAll('_', ' '))] })
  }
  return issues.sort((a, b) => a.type.localeCompare(b.type) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key))
}

function displayPerson(person: ReviewPerson | undefined) {
  return person ? `${person.given_names} ${person.surname}`.trim() || 'Name not recorded' : 'Person record unavailable'
}

function readableReviewTitle(title:string,eventType:string){const value=normalizeTitle(title,eventType);return value.replace(/^\p{L}/u,letter=>letter.toLocaleUpperCase())}
