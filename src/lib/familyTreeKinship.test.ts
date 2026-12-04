import { describe, expect, it } from 'vitest'
import { calculateKinshipLabels, mergeCanonicalFamilyUnits, type KinshipFamilyGroup, type KinshipPerson, type KinshipRelationship } from './familyTreeKinship'

const people: KinshipPerson[] = [
  { id: 'gp1', source_sex: 'M' }, { id: 'gp2', source_sex: 'F' },
  { id: 'parent', source_sex: 'M' }, { id: 'aunt', source_sex: 'F' },
  { id: 'other-parent', source_sex: 'F' }, { id: 'different-parent', source_sex: 'M' }, { id: 'focus', source_sex: 'F' },
  { id: 'full-sibling', source_sex: 'M' }, { id: 'half-sibling', source_sex: 'F' },
  { id: 'aunt-partner', source_sex: 'M' }, { id: 'cousin', source_sex: 'M' },
  { id: 'partner', source_sex: 'M' }, { id: 'child-partner', source_sex: 'M' }, { id: 'niece-parent', source_sex: 'M' }, { id: 'child', source_sex: 'F' },
  { id: 'grandchild', source_sex: 'M' }, { id: 'niece', source_sex: 'F' },
]
const groups: KinshipFamilyGroup[] = [
  { xref: 'F-GP', parents: ['gp1', 'gp2'], children: ['parent', 'aunt'] },
  { xref: 'F-P', parents: ['parent', 'other-parent'], children: ['focus', 'full-sibling'] },
  { xref: 'F-HALF', parents: ['parent', 'other-parent'], children: ['focus', 'full-sibling'] },
  { xref: 'F-HALF-2', parents: ['parent', 'different-parent'], children: ['half-sibling'] },
  { xref: 'F-AUNT', parents: ['aunt', 'aunt-partner'], children: ['cousin'] },
  { xref: 'F-FOCUS', parents: ['focus', 'partner'], children: ['child'] },
  { xref: 'F-CHILD', parents: ['child', 'child-partner'], children: ['grandchild'] },
  { xref: 'F-NIECE', parents: ['full-sibling', 'niece-parent'], children: ['niece'] },
]

describe('canonical family tree identities and kinship labels', () => {
  it('merges repeated family-unit rows by canonical profile IDs without merging people by name', () => {
    const units = mergeCanonicalFamilyUnits([
      { xref: 'F1', parents: ['p-a', 'p-b'], children: ['child-a'] },
      { xref: 'F1-copy', parents: ['p-b', 'p-a', 'p-a'], children: ['child-a', 'child-b'] },
      { xref: 'F2', parents: ['p-a', 'p-c'], children: ['child-c'] },
    ])
    expect(units).toHaveLength(2)
    expect(units.find((unit) => unit.parents.includes('p-b'))).toMatchObject({ parents: ['p-a', 'p-b'], children: ['child-a', 'child-b'], sourceXrefs: ['F1', 'F1-copy'] })
    expect(units.find((unit) => unit.parents.includes('p-c'))?.children).toEqual(['child-c'])
  })

  it('assigns distinct stable IDs when member-safe family rows omit GEDCOM XREFs', () => {
    const units = mergeCanonicalFamilyUnits([
      { parents: ['parent-a', 'parent-b'], children: ['focus'] },
      { parents: ['focus', 'partner'], children: ['child'] },
      { parents: ['grandparent-a', 'grandparent-b'], children: ['parent-a'] },
    ])
    expect(units.map((unit) => unit.id)).toEqual([
      'family:parent-a|parent-b',
      'family:focus|partner',
      'family:grandparent-a|grandparent-b',
    ])
    expect(units.every((unit) => unit.id.length > 0)).toBe(true)
    expect(units.every((unit) => unit.sourceXrefs.length === 0)).toBe(true)
  })

  it('labels parent, child, spouse, full and half sibling, grandparents, aunt/uncle, niece/nephew, cousin, and descendants from edges', () => {
    const labels = calculateKinshipLabels(people, [], groups, 'focus')
    expect(labels.get('focus')).toBe('Starting Person')
    expect(labels.get('parent')).toBe('Father')
    expect(labels.get('other-parent')).toBe('Mother')
    expect(labels.get('partner')).toBe('Spouse')
    expect(labels.get('child')).toBe('Daughter')
    expect(labels.get('full-sibling')).toBe('Brother')
    expect(labels.get('half-sibling')).toBe('Half-sister')
    expect(labels.get('gp1')).toBe('Grandfather')
    expect(labels.get('gp2')).toBe('Grandmother')
    expect(labels.get('aunt')).toBe('Aunt')
    expect(labels.get('cousin')).toBe('First cousin')
    expect(labels.get('niece')).toBe('Niece')
    expect(labels.get('grandchild')).toBe('Grandson')
  })

  it('updates all labels when the focus changes and handles source sex uncertainty neutrally', () => {
    const labels = calculateKinshipLabels(people, [], groups, 'parent')
    expect(labels.get('focus')).toBe('Daughter')
    expect(labels.get('gp1')).toBe('Father')
    expect(labels.get('gp2')).toBe('Mother')
    const unknownLabels = calculateKinshipLabels([{ id: 'a' }, { id: 'b' }], [], [{ xref: 'F', parents: ['a', 'b'], children: [] }], 'a')
    expect(unknownLabels.get('b')).toBe('Spouse')
  })

  it('uses explicit relationship edges, including step-parent labels, when present', () => {
    const edges: KinshipRelationship[] = [{ person_1_id: 'parent', person_2_id: 'focus', relationship_type: 'step_parent' }]
    expect(calculateKinshipLabels(people, edges, [], 'focus').get('parent')).toBe('Step-father')
  })
})
