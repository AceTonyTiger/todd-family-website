import { describe, expect, it } from 'vitest'
import { buildFamilyRecordIssues, compareReviewEventsChronologically, normalizeReviewPlace, type ReviewEvent, type ReviewPerson } from './familyRecordReview'

const first: ReviewPerson = { id: 'person-1', given_names: 'Morgan', surname: 'Example', maiden_or_previous_names: ['Sample'], alternate_names: [], birth_date: '1900-01-01', birth_date_precision: 'exact' }
const event = (overrides: Partial<ReviewEvent> = {}): ReviewEvent => ({
  id: 'event-1', event_type: 'other', title: 'BAPM', description: 'Baptism record', event_date: '1900-04-02', event_date_end: null,
  event_date_text: null, event_date_precision: 'exact', place_text: 'Edinburgh', sensitivity: 'sensitive', moderation_status: 'approved',
  family_event_people: [{ family_member_id: first.id, role: 'principal' }], ...overrides,
})

describe('family record review audit', () => {
  it('recognizes location suffix variants without changing stored values', () => {
    expect(normalizeReviewPlace('Edinburgh')).toBe(normalizeReviewPlace('Edinburgh, Scotland'))
  })

  it('does not flag matching names without supporting identity evidence', () => {
    const candidate = { id: 'person-2', given_names: 'Morgan', surname: 'Sample', maiden_or_previous_names: [], alternate_names: [] }
    const issues = buildFamilyRecordIssues([first, candidate], [], [])
    expect(issues.filter((issue) => issue.type === 'duplicate_profile')).toHaveLength(0)
  })

  it('flags a same-name match only when an exact birth date and shared relationship support it', () => {
    const candidate = { ...first, id: 'person-2', maiden_or_previous_names: [], alternate_names: [] }
    const issues = buildFamilyRecordIssues([first, candidate], [{ id: 'parent-link-1', person_1_id: 'parent-1', person_2_id: first.id, relationship_type: 'parent' }, { id: 'parent-link-2', person_1_id: 'parent-1', person_2_id: candidate.id, relationship_type: 'parent' }], [])
    expect(issues.filter((issue) => issue.type === 'duplicate_profile')).toHaveLength(1)
  })

  it('does not treat two distinct Ancestry-managed identities as duplicates based on name alone', () => {
    const sourceA = { ...first, sourceManaged: true }
    const sourceB = { id: 'person-2', given_names: 'Morgan', surname: 'Example', sourceManaged: true }
    const issues = buildFamilyRecordIssues([sourceA, sourceB], [], [])
    expect(issues.filter((issue) => issue.type === 'duplicate_profile')).toHaveLength(0)
  })

  it('does not flag a source/manual name overlap without supporting identity evidence', () => {
    const source = { ...first, sourceManaged: true }
    const manual = { id: 'person-2', given_names: 'Morgan', surname: 'Example', sourceManaged: false }
    const issues = buildFamilyRecordIssues([source, manual], [], [])
    expect(issues.filter((issue) => issue.type === 'duplicate_profile')).toHaveLength(0)
  })

  it('retains a source/manual identity review when exact dates and family links overlap', () => {
    const source = { ...first, sourceManaged: true }
    const manual = { ...first, id: 'person-2', sourceManaged: false }
    const relations = [{ id: 'child-1', person_1_id: source.id, person_2_id: 'child', relationship_type: 'parent' }, { id: 'child-2', person_1_id: manual.id, person_2_id: 'child', relationship_type: 'parent' }]
    const issues = buildFamilyRecordIssues([source, manual], relations, [])
    expect(issues.filter((issue) => issue.type === 'duplicate_profile')).toHaveLength(1)
  })

  it('identifies an exact duplicate event as safe only when its people and details match', () => {
    const issues = buildFamilyRecordIssues([first], [], [event(), event({ id: 'event-2', title: 'Baptism', place_text: 'Edinburgh, Scotland' })])
    const duplicate = issues.find((issue) => issue.type === 'duplicate_event')
    expect(duplicate?.mergeable).toBe(true)
  })

  it('flags conflicting dates instead of choosing one', () => {
    const issues = buildFamilyRecordIssues([first], [], [event({ event_type: 'birth', title: 'Birth', event_date: '1901-04-02' })])
    expect(issues.some((issue) => issue.type === 'conflicting_date')).toBe(true)
  })

  it('normalizes GEDCOM event codes to readable labels for duplicate matching', () => {
    const issues = buildFamilyRecordIssues([first], [], [
      event({ event_type: 'other', title: 'BAPM' }),
      event({ id: 'event-2', event_type: 'other', title: 'Baptism', place_text: 'Edinburgh, Scotland' }),
    ])
    expect(issues.some((issue) => issue.type === 'duplicate_event' && issue.mergeable)).toBe(true)
  })

  it('orders approximate events by their recorded year and leaves unknown dates last', () => {
    const approximate = event({ id: 'event-approx', event_type: 'birth', title: 'Birth', event_date: null, event_date_text: 'ABT 1900', event_date_precision: 'approximate' })
    const exact = event({ id: 'event-exact', event_type: 'death', title: 'Death', event_date: '1901-01-01' })
    const unknown = event({ id: 'event-unknown', event_type: 'other', title: 'Unknown', event_date: null, event_date_text: null, event_date_precision: 'unknown' })
    expect([exact, unknown, approximate].sort(compareReviewEventsChronologically).map((item) => item.id)).toEqual(['event-approx', 'event-exact', 'event-unknown'])
  })

  it('flags relationship type conflicts without altering relationship data', () => {
    const issues = buildFamilyRecordIssues([first, { id: 'person-2', given_names: 'Taylor', surname: 'Example' }], [
      { id: 'rel-1', person_1_id: first.id, person_2_id: 'person-2', relationship_type: 'parent' },
      { id: 'rel-2', person_1_id: first.id, person_2_id: 'person-2', relationship_type: 'spouse' },
    ], [])
    expect(issues.some((issue) => issue.type === 'conflicting_relationship')).toBe(true)
  })
})
