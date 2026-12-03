import { describe, expect, it } from 'vitest'
import { familyMapColors, filterFamilyMapPeople, groupFamilyMapResidents, inferMapLivingStatus, resolveMapLocation, type FamilyMapPerson } from './familyMap'

const location = { id: 'loc-1', label: 'Synthetic City', region: 'Synthetic Region', country: 'Synthetic Country', latitude: 55.95, longitude: -3.19, sensitivity: 'sensitive', moderation_status: 'approved' }
const person = (overrides: Partial<FamilyMapPerson>): FamilyMapPerson => ({
  id: 'synthetic-person', given_names: 'Synthetic', surname: 'Member', maiden_or_previous_names: [], alternate_names: [],
  living_status: 'unknown', residence_location_id: null, ...overrides,
})

describe('Family Map residence grouping', () => {
  it('places multiple residents at one city on a single mixed-status marker', () => {
    const residents = [
      person({ id: 'living', living_status: 'living', residence_location_id: 'loc-1', location }),
      person({ id: 'deceased', living_status: 'deceased', residence_location_id: 'loc-1', location }),
    ]
    const groups = groupFamilyMapResidents(residents)
    expect(groups).toHaveLength(1)
    expect(groups[0].people.map(entry => entry.id)).toEqual(['living', 'deceased'])
    expect(groups[0].kind).toBe('mixed')
    expect(groups[0].color).toBe(familyMapColors.mixed)
  })

  it('uses green and burgundy marker colours and a mixed group colour', () => {
    const groups = [
      groupFamilyMapResidents([person({ living_status: 'living', location, residence_location_id: location.id })])[0],
      groupFamilyMapResidents([person({ living_status: 'deceased', location, residence_location_id: location.id })])[0],
      groupFamilyMapResidents([person({ living_status: 'living', location, residence_location_id: location.id }), person({ id: 'two', living_status: 'deceased', location, residence_location_id: location.id })])[0],
    ]
    expect(groups.map(group => group.color)).toEqual([familyMapColors.living, familyMapColors.deceased, familyMapColors.mixed])
  })

  it('filters the unified family by living status without changing records', () => {
    const people = [
      person({ id: 'todd-living', living_status: 'living' }),
      person({ id: 'former-separate-source', living_status: 'deceased' }),
      person({ id: 'shared-presumed-living', living_status: 'living' }),
    ]
    expect(filterFamilyMapPeople(people, 'living').map(entry => entry.id)).toEqual(['todd-living', 'shared-presumed-living'])
    expect(filterFamilyMapPeople(people, 'all').map(entry => entry.id)).toHaveLength(3)
    expect(people).toHaveLength(3)
  })

  it('omits locations without confirmed coordinates or approval', () => {
    const incomplete = { ...location, latitude: null }
    const pending = { ...location, moderation_status: 'pending' }
    expect(groupFamilyMapResidents([
      person({ id: 'no-position', location: incomplete, residence_location_id: location.id }),
      person({ id: 'pending', location: pending, residence_location_id: location.id }),
    ])).toEqual([])
  })

  it('classifies recorded death evidence as deceased and all other people as presumed living', () => {
    expect(inferMapLivingStatus(person({ living_status: 'unknown', death_date: '1930-01-01' }))).toBe('deceased')
    expect(inferMapLivingStatus(person({ living_status: 'deceased' }))).toBe('deceased')
    expect(inferMapLivingStatus(person({ living_status: 'living' }))).toBe('living')
    expect(inferMapLivingStatus(person({ living_status: 'unknown' }))).toBe('living')
    expect(inferMapLivingStatus(person({ living_status: 'unknown', death_location_id: 'place-without-death-date' }))).toBe('living')
  })

  it('prefers the latest dated residence and labels historical place fallbacks', () => {
    const oldHome = { ...location, id: 'old-home', label: 'Old Home' }
    const recentHome = { ...location, id: 'recent-home', label: 'Recent Home' }
    const birthPlace = { ...location, id: 'birth', label: 'Birth Town' }
    const locations = new Map([[oldHome.id, oldHome], [recentHome.id, recentHome], [birthPlace.id, birthPlace]])
    const events = [
      { id: 'r1', family_member_id: 'one', event_type: 'residence', event_date: '1950-01-01', location_id: oldHome.id },
      { id: 'r2', family_member_id: 'one', event_type: 'residence', event_date: '1960-01-01', location_id: recentHome.id },
    ]
    expect(resolveMapLocation(person({ id: 'one' }), events, locations)).toEqual({ location: recentHome, source: 'Recorded residence' })
    expect(resolveMapLocation(person({ id: 'one', birth_location_id: birthPlace.id }), [], locations).source).toBe('Birth place')
  })

  it('never groups a zero-coordinate location', () => {
    expect(groupFamilyMapResidents([person({ location: { ...location, latitude: 0, longitude: 0 } })])).toEqual([])
  })

  it('resolves common GEDCOM place names against the offline city reference without changing source rows', () => {
    const noCoordinates = { ...location, id: 'gedcom-edinburgh', label: 'Edinburgh', place_text: 'Edinburgh, Scotland', latitude: null, longitude: null }
    const locations = new Map([[noCoordinates.id, noCoordinates]])
    const result = resolveMapLocation(person({ residence_location_id: noCoordinates.id }), [], locations)
    expect(result.location).toMatchObject({ latitude: 55.9533, longitude: -3.1883 })
    expect(noCoordinates.latitude).toBeNull()
  })

  it('lets administrators see pending locations while ordinary map access still excludes them', () => {
    const pending = { ...location, moderation_status: 'pending' }
    const resident = person({ residence_location_id: pending.id })
    const locations = new Map([[pending.id, pending]])
    expect(resolveMapLocation(resident, [], locations).location).toBeUndefined()
    expect(resolveMapLocation(resident, [], locations, true).location).toMatchObject({ id: pending.id })
    expect(groupFamilyMapResidents([person({ ...resident, location: pending })])).toEqual([])
    expect(groupFamilyMapResidents([person({ ...resident, location: pending })], true)).toHaveLength(1)
  })
})
