export type StatsPerson = {
  id: string; given_names: string; surname: string; maiden_or_previous_names?: string[]; birth_date: string | null; birth_date_end?: string | null; birth_date_text?: string | null; birth_date_precision?: string; death_date: string | null; death_date_end?: string | null; death_date_text?: string | null; death_date_precision?: string; living_status: string; birth_location_id?: string | null; moderation_status?: string; photo?: string
}
export type StatsLocation = { id: string; label: string; place_text?: string | null; region?: string | null; country?: string | null; latitude?: number | null; longitude?: number | null; moderation_status?: string; sensitivity?: string; address_display_mode?: string; display_address?: string | null }
export type StatsEvent = { id: string; event_type: string; event_date: string | null; event_date_end?: string | null; event_date_text?: string | null; event_date_precision?: string; place_text?: string | null; location_id?: string | null; moderation_status?: string; sensitivity?: string; family_event_people?: Array<{ family_member_id: string }> }
export type StatsRelationship = { id: string; person_1_id: string | null; person_2_id: string; relationship_type: string; start_date?: string | null; end_date?: string | null; start_date_text?: string | null; end_date_text?: string | null; moderation_status?: string }
export type StatsSource = { id: string }

export function dateYear(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/(?:^|\D)(\d{3,4})(?:\D|$)/)
  const year = match ? Number(match[1]) : NaN
  return Number.isFinite(year) && year > 0 ? year : null
}
export function dateMonth(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/^\d{4}-(\d{2})/)
  const month = match ? Number(match[1]) : NaN
  return month >= 1 && month <= 12 ? month : null
}
export type FamilyLifeStatus = 'living' | 'deceased' | 'unknown'
export function hasDeathEvidence(person: Pick<StatsPerson, 'id'|'living_status'|'death_date'|'death_date_end'|'death_date_text'>, events: StatsEvent[]) {
  return person.living_status === 'deceased' || Boolean(person.death_date || person.death_date_end || person.death_date_text?.trim()) || events.some(event => ['death', 'deat'].includes(event.event_type.toLowerCase()) && event.family_event_people?.some(link => link.family_member_id === person.id))
}
export function classifyLifeStatus(person: Pick<StatsPerson, 'id'|'living_status'|'death_date'|'death_date_end'|'death_date_text'>, events: StatsEvent[]): FamilyLifeStatus {
  if (hasDeathEvidence(person, events)) return 'deceased'
  if (person.living_status === 'living') return 'living'
  return 'unknown'
}
export function isConfirmedDeceased(person: StatsPerson, events: StatsEvent[]) {
  return classifyLifeStatus(person, events) === 'deceased'
}
export function lifespan(person: StatsPerson) {
  const birth = dateYear(person.birth_date), death = dateYear(person.death_date)
  if (birth === null || death === null || death < birth) return null
  const usablePrecision = (precision?: string) => ['exact', 'year', 'month'].includes(precision ?? 'exact')
  if (person.birth_date_end || person.death_date_end || !usablePrecision(person.birth_date_precision) || !usablePrecision(person.death_date_precision)) return null
  return death - birth
}
export function recordedMarriageCount(relationships: StatsRelationship[], events: StatsEvent[]) {
  const couples = new Set<string>()
  for (const row of relationships) if (['spouse', 'partner'].includes(row.relationship_type) && row.person_1_id) couples.add([row.person_1_id, row.person_2_id].sort().join('|'))
  let unlinkedMarriageEvents = 0
  for (const event of events) if (['marriage', 'wedding'].includes(event.event_type.toLowerCase())) {
    const participants = [...new Set((event.family_event_people ?? []).map(link => link.family_member_id))].sort()
    if (participants.length >= 2) {
      for (let first = 0; first < participants.length; first++) for (let second = first + 1; second < participants.length; second++) couples.add(`${participants[first]}|${participants[second]}`)
    } else unlinkedMarriageEvents++
  }
  return couples.size + unlinkedMarriageEvents
}
export function recordedMarriageCountForDashboard(relationships: StatsRelationship[], events: StatsEvent[]) {
  // The dashboard reports recorded unions. A spouse/partner edge is a union;
  // a linked marriage event only adds one when no relationship edge identifies
  // that couple. An unlinked event remains a distinct recorded event.
  return recordedMarriageCount(relationships, events)
}
export function usableRecordedBirthYear(person: StatsPerson) {
  return person.birth_date && !person.birth_date_end && ['exact', 'year', 'month'].includes(person.birth_date_precision ?? 'exact') ? dateYear(person.birth_date) : null
}
export function personLifespan(person: StatsPerson, events: StatsEvent[]) {
  return classifyLifeStatus(person, events) === 'deceased' ? lifespan(person) : null
}
export function isPresumedLivingCandidate(person: StatsPerson, events: StatsEvent[], referenceYear = new Date().getFullYear()) {
  const year = person.birth_date && !person.birth_date_end && ['exact', 'year', 'month', 'approximate'].includes(person.birth_date_precision ?? 'exact') ? dateYear(person.birth_date) : null
  return classifyLifeStatus(person, events) === 'unknown' && year !== null && year >= referenceYear - 100 && year <= referenceYear
}
export function countBy<T>(values: T[]) {
  const counts = new Map<T, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
}
export function familyGenerationCount(people: StatsPerson[], relationships: StatsRelationship[]) {
  const parents = new Map<string, string[]>()
  for (const relation of relationships) if (relation.relationship_type === 'parent' && relation.person_1_id) parents.set(relation.person_2_id, [...(parents.get(relation.person_2_id) ?? []), relation.person_1_id])
  const known = new Map(people.map(person => [person.id, person]))
  const memo = new Map<string, number>()
  const depth = (id: string, trail = new Set<string>()): number => {
    if (memo.has(id)) return memo.get(id)!
    if (trail.has(id)) return 0
    const next = new Set(trail); next.add(id)
    const value = Math.max(0, ...(parents.get(id) ?? []).filter(parent => known.has(parent)).map(parent => 1 + depth(parent, next)))
    memo.set(id, value); return value
  }
  return people.length ? 1 + Math.max(...people.map(person => depth(person.id))) : 0
}
export function largestRecordedFamily(people: StatsPerson[], relationships: StatsRelationship[]) {
  const children = new Map<string, Set<string>>()
  for (const relation of relationships) if (relation.relationship_type === 'parent' && relation.person_1_id) {
    const parents = [...new Set([relation.person_1_id, ...(relationships.filter(other => other.relationship_type === 'parent' && other.person_2_id === relation.person_2_id && other.person_1_id).map(other => other.person_1_id!))])].sort()
    const key = parents.join('|')
    const set = children.get(key) ?? new Set<string>()
    set.add(relation.person_2_id); children.set(key, set)
  }
  const peopleById = new Map(people.map(person => [person.id, person]))
  const family = [...children.values()].sort((a, b) => b.size - a.size)[0]
  return family ? [...family].map(id => peopleById.get(id)).filter(Boolean) as StatsPerson[] : []
}
