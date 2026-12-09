export type RelationshipIdentity = {
  id?: string
  person_1_id: string | null
  person_2_id: string
  relationship_type: string
  start_date?: string | null
  start_date_text?: string | null
}

export type HistoricalPrecision = 'exact' | 'approximate' | 'before' | 'after' | 'between' | 'year' | 'month' | 'unknown'

export function dateTextFor(date: string, dateEnd: string, text: string, precision: HistoricalPrecision) {
  if (text.trim()) return text.trim()
  if (precision === 'unknown' || !date) return null
  const year = date.slice(0, 4)
  if (precision === 'approximate') return `about ${year}`
  if (precision === 'year') return year
  if (precision === 'month') return date.slice(0, 7)
  if (precision === 'before') return `before ${date}`
  if (precision === 'after') return `after ${date}`
  if (precision === 'between') return dateEnd ? `between ${date} and ${dateEnd}` : `from ${date}`
  return null
}

export function precisionForStoredDate(date: string | null, text: string | null): HistoricalPrecision {
  if (date) return 'exact'
  const value = (text ?? '').trim().toLocaleLowerCase()
  if (!value) return 'unknown'
  if (/^(about|around|circa|c\.)\s/.test(value)) return 'approximate'
  if (/^\d{4}$/.test(value)) return 'year'
  if (/^\d{4}-\d{2}$/.test(value)) return 'month'
  if (/^(before|bef\.?|prior to)\s/.test(value)) return 'before'
  if (/^(after|aft\.?|following)\s/.test(value)) return 'after'
  if (/^between\s/.test(value)) return 'between'
  return 'approximate'
}

export function relationshipEndpoints(activeId: string, relatedId: string, kind: string) {
  if (kind === 'child') return { person_1_id: activeId, person_2_id: relatedId }
  if (['parent', 'step_parent', 'adoptive_parent', 'guardian'].includes(kind)) {
    return { person_1_id: relatedId, person_2_id: activeId }
  }
  return { person_1_id: activeId, person_2_id: relatedId }
}

export function storedRelationshipType(kind: string) {
  return kind === 'child' ? 'parent' : kind
}

export function canLinkProfiles(activeId: string, relatedId: string) {
  return Boolean(activeId && relatedId && activeId !== relatedId)
}

export function isDuplicateRelationship(
  existing: RelationshipIdentity[],
  candidate: RelationshipIdentity,
) {
  return existing.some((row) => {
    if (row.id && candidate.id && row.id === candidate.id) return false
    if (row.relationship_type !== candidate.relationship_type
      || row.person_1_id !== candidate.person_1_id
      || row.person_2_id !== candidate.person_2_id) return false
    if (!['spouse', 'partner'].includes(candidate.relationship_type)) return true
    return (row.start_date ?? null) === (candidate.start_date ?? null)
      && (row.start_date_text ?? null) === (candidate.start_date_text ?? null)
  })
}

export function relationshipLabel(row: RelationshipIdentity, activeId: string) {
  if (['parent', 'step_parent', 'adoptive_parent', 'guardian'].includes(row.relationship_type) && row.person_1_id === activeId) return 'child'
  return row.relationship_type.replaceAll('_', ' ')
}
