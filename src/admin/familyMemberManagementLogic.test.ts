import { describe, expect, it } from 'vitest'
import { canLinkProfiles, dateTextFor, isDuplicateRelationship, precisionForStoredDate, relationshipEndpoints, relationshipLabel, storedRelationshipType } from './familyMemberManagementLogic'

describe('family member relationship editing helpers', () => {
  it('keeps approximate and partial dates visibly qualified', () => {
    expect(dateTextFor('1880-01-01', '', '', 'approximate')).toBe('about 1880')
    expect(dateTextFor('1880-04-01', '', '', 'month')).toBe('1880-04')
    expect(dateTextFor('1880-01-01', '1882-01-01', '', 'between')).toBe('between 1880-01-01 and 1882-01-01')
    expect(dateTextFor('1880-01-01', '', 'as recorded', 'approximate')).toBe('as recorded')
    expect(dateTextFor('', '', '', 'unknown')).toBeNull()
    expect(precisionForStoredDate(null, 'about 1880')).toBe('approximate')
    expect(precisionForStoredDate(null, '1880')).toBe('year')
    expect(precisionForStoredDate('1880-03-12', null)).toBe('exact')
  })

  it('stores child links in the database parent-to-child orientation', () => {
    expect(relationshipEndpoints('parent-profile', 'child-profile', 'child'))
      .toEqual({ person_1_id: 'parent-profile', person_2_id: 'child-profile' })
    expect(storedRelationshipType('child')).toBe('parent')
  })

  it('stores parent links in the database parent-to-child orientation', () => {
    expect(relationshipEndpoints('child-profile', 'parent-profile', 'parent'))
      .toEqual({ person_1_id: 'parent-profile', person_2_id: 'child-profile' })
  })

  it('labels a child when the active person is the stored parent', () => {
    expect(relationshipLabel({ person_1_id: 'parent', person_2_id: 'child', relationship_type: 'parent' }, 'parent'))
      .toBe('child')
  })

  it('blocks duplicate parent links and same-date marriages while allowing later marriages to the same partner', () => {
    const existing = [{ id: 'r1', person_1_id: 'a', person_2_id: 'b', relationship_type: 'parent', start_date: null }]
    expect(isDuplicateRelationship(existing, { person_1_id: 'a', person_2_id: 'b', relationship_type: 'parent' })).toBe(true)

    const marriage = [{ id: 'm1', person_1_id: 'a', person_2_id: 'b', relationship_type: 'spouse', start_date: '1920-01-01', start_date_text: null }]
    expect(isDuplicateRelationship(marriage, { person_1_id: 'a', person_2_id: 'b', relationship_type: 'spouse', start_date: '1920-01-01', start_date_text: null })).toBe(true)
    expect(isDuplicateRelationship(marriage, { person_1_id: 'a', person_2_id: 'b', relationship_type: 'spouse', start_date: '1940-01-01', start_date_text: null })).toBe(false)
  })

  it('does not allow a relationship to the same profile', () => {
    expect(canLinkProfiles('person', 'person')).toBe(false)
    expect(canLinkProfiles('person', 'other')).toBe(true)
  })
})
