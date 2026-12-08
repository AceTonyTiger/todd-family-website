import { describe, expect, it } from 'vitest'
import { classifyLifeStatus, dateMonth, dateYear, familyGenerationCount, isConfirmedDeceased, isPresumedLivingCandidate, largestRecordedFamily, lifespan, personLifespan, recordedMarriageCount, type StatsPerson, type StatsRelationship } from './familyStatistics'

const person = (overrides: Partial<StatsPerson> = {}): StatsPerson => ({ id: 'p1', given_names: 'Avery', surname: 'Example', birth_date: null, death_date: null, living_status: 'unknown', ...overrides })
const relation = (child: string, parent: string, id = `${parent}-${child}`): StatsRelationship => ({ id, person_1_id: parent, person_2_id: child, relationship_type: 'parent' })

describe('family statistics date and family calculations', () => {
  it('reads years and months only when the stored date gives them clearly', () => {
    expect(dateYear('c. 1880')).toBe(1880)
    expect(dateYear('before 1900')).toBe(1900)
    expect(dateYear('n.d.')).toBeNull()
    expect(dateMonth('1890-04-15')).toBe(4)
    expect(dateMonth('1890')).toBeNull()
  })

  it('excludes uncertain date ranges and reversed lifespans', () => {
    expect(lifespan(person({ birth_date: '1900-01-01', death_date: '1980-01-01' }))).toBe(80)
    expect(lifespan(person({ birth_date: '1900-01-01', birth_date_precision: 'between', death_date: '1980-01-01' }))).toBeNull()
    expect(lifespan(person({ birth_date: 'c. 1900', birth_date_precision: 'approximate', death_date: '1980-01-01' }))).toBeNull()
    expect(lifespan(person({ birth_date: '1980-01-01', death_date: '1900-01-01' }))).toBeNull()
  })

  it('keeps missing status unknown and associates death events only with linked people', () => {
    const unrelatedDeath = { id: 'e1', event_type: 'death', event_date: null, family_event_people: [{ family_member_id: 'p2' }] }
    expect(classifyLifeStatus(person({ living_status: 'unknown' }), [unrelatedDeath])).toBe('unknown')
    expect(classifyLifeStatus(person({ living_status: 'living' }), [])).toBe('living')
    expect(classifyLifeStatus(person({ living_status: 'unknown' }), [{ ...unrelatedDeath, family_event_people: [{ family_member_id: 'p1' }] }])).toBe('deceased')
    expect(isConfirmedDeceased(person({ living_status: 'deceased' }), [])).toBe(true)
    expect(classifyLifeStatus(person({ living_status: 'living', death_date_end: '1981-01-01' }), [])).toBe('deceased')
  })

  it('only calculates lifespan for confirmed deceased people with usable date precision', () => {
    const deceased = person({ living_status: 'deceased', birth_date: '1900-01-01', death_date: '1980-01-01' })
    expect(personLifespan(deceased, [])).toBe(80)
    expect(personLifespan({ ...deceased, living_status: 'unknown' }, [])).toBe(80) // death date itself is evidence
    expect(personLifespan({ ...deceased, death_date_precision: 'before' }, [])).toBeNull()
  })

  it('deduplicates marriage events against recorded spouse pairs', () => {
    const relations: StatsRelationship[] = [{ id: 'r1', person_1_id: 'p1', person_2_id: 'p2', relationship_type: 'spouse' }]
    const events = [{ id: 'e1', event_type: 'marriage', event_date: null, family_event_people: [{ family_member_id: 'p2' }, { family_member_id: 'p1' }] }, { id: 'e2', event_type: 'marriage', event_date: null }]
    expect(recordedMarriageCount(relations, events)).toBe(2)
  })

  it('suggests presumed living only for unknown profiles born within 100 years without death evidence', () => {
    expect(isPresumedLivingCandidate(person({ birth_date: '1970-01-01', birth_date_precision: 'year' }), [], 2026)).toBe(true)
    expect(isPresumedLivingCandidate(person({ living_status: 'living', birth_date: '1970-01-01' }), [], 2026)).toBe(false)
    expect(isPresumedLivingCandidate(person({ birth_date: '1900-01-01' }), [], 2026)).toBe(false)
    expect(isPresumedLivingCandidate(person({ birth_date: '1970-01-01' }), [{ id: 'death-1', event_type: 'death', event_date: null, family_event_people: [{ family_member_id: 'p1' }] }], 2026)).toBe(false)
    expect(isPresumedLivingCandidate(person({ birth_date: '1970-01-01', birth_date_precision: 'approximate' }), [], 2026)).toBe(true)
  })

  it('counts connected parent generations and children in recorded families', () => {
    const people = [person({ id: 'parent-a' }), person({ id: 'parent-b' }), person({ id: 'child-a' }), person({ id: 'child-b' }), person({ id: 'grandchild' })]
    const relations = [relation('child-a','parent-a'), relation('child-a','parent-b'), relation('child-b','parent-a'), relation('child-b','parent-b'), relation('grandchild','child-a')]
    expect(familyGenerationCount(people, relations)).toBe(3)
    expect(largestRecordedFamily(people, relations).map(row => row.id).sort()).toEqual(['child-a','child-b'])
  })
})
