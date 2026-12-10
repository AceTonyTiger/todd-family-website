export type KinshipPerson = { id: string; source_sex?: 'M' | 'F' | 'U' }
export type KinshipRelationship = { person_1_id: string | null; person_2_id: string; relationship_type: string }
export type KinshipFamilyGroup = { xref?: string; parents: string[]; children: string[] }
export type CanonicalFamilyUnit = { id: string; parents: string[]; children: string[]; sourceXrefs: string[] }

export type FamilyDisplayUnit = {
  id: string
  parents: string[]
  children: string[]
  childParents: Record<string, string[]>
}

const parentTypes = new Set(['parent', 'step_parent', 'adoptive_parent', 'guardian'])
const pairKey = (left: string, right: string) => `${left}\u0000${right}`

/**
 * Collapse repeated GEDCOM FAM rows that describe the same canonical parent set.
 * Children are unioned by profile ID, never by name. Separate partnerships remain
 * separate because their parent ID sets differ.
 */
export function mergeCanonicalFamilyUnits(groups: KinshipFamilyGroup[], validPersonIds?: ReadonlySet<string>): CanonicalFamilyUnit[] {
  const merged = new Map<string, CanonicalFamilyUnit>()
  for (const group of groups) {
    const parents = [...new Set(group.parents)].filter((id) => !validPersonIds || validPersonIds.has(id)).sort()
    const children = [...new Set(group.children)].filter((id) => !validPersonIds || validPersonIds.has(id)).sort()
    if (!parents.length) continue
    const key = parents.join('|')
    const current = merged.get(key)
    if (!current) {
      merged.set(key, { id: `family:${key}`, parents, children, sourceXrefs: group.xref ? [group.xref] : [] })
      continue
    }
    current.children = [...new Set([...current.children, ...children])].sort()
    if (group.xref) current.sourceXrefs = [...new Set([...current.sourceXrefs, group.xref])].sort()
  }
  return [...merged.values()]
}

/**
 * Put a one-parent child group into that parent's sole recorded partnership
 * unit so the same profile is not drawn twice. childParents keeps the actual
 * parent edges, so the renderer can connect each child to the recorded parent
 * without implying that the partner is also a parent.
 */
export function coalesceSolePartnershipChildren<T extends FamilyDisplayUnit>(
  units: T[],
  relationships: KinshipRelationship[],
): T[] {
  const partnerIdsByPerson = new Map<string, Set<string>>()
  for (const relationship of relationships) {
    if (!['spouse', 'partner'].includes(relationship.relationship_type) || !relationship.person_1_id) continue
    const addPartner = (personId: string, partnerId: string) => {
      const partners = partnerIdsByPerson.get(personId) ?? new Set<string>()
      partners.add(partnerId)
      partnerIdsByPerson.set(personId, partners)
    }
    addPartner(relationship.person_1_id, relationship.person_2_id)
    addPartner(relationship.person_2_id, relationship.person_1_id)
  }

  const result = units.map((unit) => ({
    ...unit,
    parents: [...unit.parents],
    children: [...unit.children],
    childParents: Object.fromEntries(Object.entries(unit.childParents).map(([childId, parents]) => [childId, [...parents]])),
  })) as T[]
  const removed = new Set<string>()

  for (const parentUnit of result) {
    if (parentUnit.parents.length !== 1 || !parentUnit.children.length) continue
    const [parentId] = parentUnit.parents
    const partners = partnerIdsByPerson.get(parentId)
    if (!partners || partners.size !== 1) continue
    const [partnerId] = partners
    const partnershipUnits = result.filter((unit) => unit.parents.length === 2 && unit.parents.includes(parentId) && unit.parents.includes(partnerId))
    if (partnershipUnits.length !== 1) continue

    const partnership = partnershipUnits[0]
    partnership.children = [...new Set([...partnership.children, ...parentUnit.children])]
    for (const childId of parentUnit.children) {
      partnership.childParents[childId] = [...new Set([...(partnership.childParents[childId] ?? []), ...(parentUnit.childParents[childId] ?? [parentId])])]
    }
    removed.add(parentUnit.id)
  }

  return result.filter((unit) => !removed.has(unit.id))
}

function role(person: KinshipPerson | undefined, male: string, female: string, neutral: string) {
  return person?.source_sex === 'M' ? male : person?.source_sex === 'F' ? female : neutral
}

function ordinal(value: number) {
  return ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'][value - 1] ?? `${value}th`
}

/** Derive each visible card's relationship from recorded source and DB edges. */
export function calculateKinshipLabels(
  people: KinshipPerson[],
  relations: KinshipRelationship[],
  familyGroups: KinshipFamilyGroup[],
  focusId: string,
): Map<string, string> {
  const personById = new Map(people.map((person) => [person.id, person]))
  const parentTypeByPair = new Map<string, Set<string>>()
  const spouseByPerson = new Map<string, Set<string>>()
  const siblingByPerson = new Map<string, Set<string>>()

  const addParent = (parent: string, child: string, type = 'parent') => {
    const key = pairKey(parent, child)
    const types = parentTypeByPair.get(key) ?? new Set<string>()
    types.add(type)
    parentTypeByPair.set(key, types)
  }
  const addSpouses = (left: string, right: string) => {
    if (left === right) return
    spouseByPerson.set(left, new Set([...(spouseByPerson.get(left) ?? []), right]))
    spouseByPerson.set(right, new Set([...(spouseByPerson.get(right) ?? []), left]))
  }
  const addSiblings = (left: string, right: string) => {
    if (left === right) return
    siblingByPerson.set(left, new Set([...(siblingByPerson.get(left) ?? []), right]))
    siblingByPerson.set(right, new Set([...(siblingByPerson.get(right) ?? []), left]))
  }

  for (const group of familyGroups) {
    const parents = [...new Set(group.parents)].filter((id) => personById.has(id))
    const children = [...new Set(group.children)].filter((id) => personById.has(id))
    for (let index = 0; index < parents.length; index += 1) {
      for (let other = index + 1; other < parents.length; other += 1) addSpouses(parents[index], parents[other])
      for (const child of children) addParent(parents[index], child)
    }
  }
  for (const relation of relations) {
    const left = relation.person_1_id
    const right = relation.person_2_id
    if (!left || !personById.has(left) || !personById.has(right)) continue
    if (parentTypes.has(relation.relationship_type)) addParent(left, right, relation.relationship_type)
    else if (['spouse', 'partner'].includes(relation.relationship_type)) addSpouses(left, right)
    else if (relation.relationship_type === 'sibling') addSiblings(left, right)
  }

  const parentEntries = (child: string, allowed = new Set(['parent'])) => [...parentTypeByPair.entries()]
    .filter(([key, types]) => key.endsWith(`\u0000${child}`) && [...types].some((type) => allowed.has(type)))
    .map(([key]) => key.slice(0, key.indexOf('\u0000')))
  const allParentTypes = new Set(parentTypes)
  const ancestorsOf = (personId: string) => {
    const distance = new Map<string, number>()
    const queue: Array<{ id: string; depth: number }> = parentEntries(personId).map((id) => ({ id, depth: 1 }))
    while (queue.length) {
      const next = queue.shift()!
      if (distance.has(next.id) && distance.get(next.id)! <= next.depth) continue
      distance.set(next.id, next.depth)
      for (const parent of parentEntries(next.id)) queue.push({ id: parent, depth: next.depth + 1 })
    }
    return distance
  }

  const labels = new Map<string, string>()
  if (!personById.has(focusId)) return labels
  const focusParents = parentEntries(focusId, allParentTypes)
  const focusAncestors = ancestorsOf(focusId)
  const reachable = new Set<string>([focusId])
  const reachQueue = [focusId]
  while (reachQueue.length) {
    const current = reachQueue.shift()!
    const related = [
      ...parentEntries(current, allParentTypes),
      ...[...parentTypeByPair.keys()].filter((key) => key.startsWith(`${current}\u0000`)).map((key) => key.slice(key.indexOf('\u0000') + 1)),
      ...(spouseByPerson.get(current) ?? []),
      ...(siblingByPerson.get(current) ?? []),
    ]
    for (const id of related) if (!reachable.has(id)) { reachable.add(id); reachQueue.push(id) }
  }

  for (const person of people) {
    const id = person.id
    if (id === focusId) { labels.set(id, 'Starting Person'); continue }
    if (spouseByPerson.get(focusId)?.has(id)) { labels.set(id, 'Spouse'); continue }

    const parentType = [...(parentTypeByPair.get(pairKey(id, focusId)) ?? [])][0]
    if (parentType) {
      const base = role(person, 'Father', 'Mother', 'Parent')
      labels.set(id, parentType === 'step_parent' ? role(person, 'Step-father', 'Step-mother', 'Step-parent')
        : parentType === 'adoptive_parent' ? role(person, 'Adoptive father', 'Adoptive mother', 'Adoptive parent')
          : parentType === 'guardian' ? 'Guardian' : base)
      continue
    }
    const childType = [...(parentTypeByPair.get(pairKey(focusId, id)) ?? [])][0]
    if (childType) {
      const base = role(person, 'Son', 'Daughter', 'Child')
      labels.set(id, childType === 'step_parent' ? role(person, 'Step-child', 'Step-child', 'Step-child')
        : childType === 'adoptive_parent' ? role(person, 'Adopted child', 'Adopted child', 'Adopted child') : base)
      continue
    }

    if (siblingByPerson.get(focusId)?.has(id)) {
      labels.set(id, role(person, 'Brother', 'Sister', 'Sibling'))
      continue
    }
    const theirParents = parentEntries(id, allParentTypes)
    const sharedParents = focusParents.filter((parent) => theirParents.includes(parent))
    if (sharedParents.length) {
      const focusHasKnownParents = focusParents.length > 1
      const theyHaveKnownParents = theirParents.length > 1
      const half = focusHasKnownParents && theyHaveKnownParents && (focusParents.length !== theirParents.length || sharedParents.length < focusParents.length)
      const sharedStepOnly = sharedParents.every((parent) => {
        const focusTypes = parentTypeByPair.get(pairKey(parent, focusId)) ?? new Set<string>()
        const theirTypes = parentTypeByPair.get(pairKey(parent, id)) ?? new Set<string>()
        return !focusTypes.has('parent') && !theirTypes.has('parent')
      })
      labels.set(id, role(person, half ? 'Half-brother' : sharedStepOnly ? 'Step-brother' : 'Brother', half ? 'Half-sister' : sharedStepOnly ? 'Step-sister' : 'Sister', half ? 'Half-sibling' : sharedStepOnly ? 'Step-sibling' : 'Sibling'))
      continue
    }

    const theirAncestors = ancestorsOf(id)
    const ancestorDistance = focusAncestors.get(id)
    if (ancestorDistance) {
      const title = role(person, 'grandfather', 'grandmother', 'grandparent')
      labels.set(id, `${ancestorDistance === 2 ? '' : 'great-'.repeat(Math.max(0, ancestorDistance - 2))}${title}`.replace(/^./, (letter) => letter.toLocaleUpperCase()))
      continue
    }
    const descendantDistance = theirAncestors.get(focusId)
    if (descendantDistance) {
      const title = role(person, 'grandson', 'granddaughter', 'grandchild')
      labels.set(id, `${descendantDistance === 2 ? '' : 'great-'.repeat(Math.max(0, descendantDistance - 2))}${title}`.replace(/^./, (letter) => letter.toLocaleUpperCase()))
      continue
    }

    const common = [...focusAncestors].flatMap(([ancestor, focusDistance]) => {
      const otherDistance = theirAncestors.get(ancestor)
      return otherDistance === undefined ? [] : [{ focusDistance, otherDistance }]
    }).sort((a, b) => a.focusDistance + a.otherDistance - (b.focusDistance + b.otherDistance) || Math.max(a.focusDistance, a.otherDistance) - Math.max(b.focusDistance, b.otherDistance))[0]
    if (common) {
      if (common.focusDistance === common.otherDistance + 1) {
        const base = role(person, 'Uncle', 'Aunt', 'Parent’s sibling')
        labels.set(id, common.otherDistance === 1 ? base : `${'Great-'.repeat(common.otherDistance - 1)}${base.toLocaleLowerCase()}`)
      } else if (common.otherDistance === common.focusDistance + 1) {
        labels.set(id, role(person, 'Nephew', 'Niece', 'Sibling’s child'))
      } else if (common.focusDistance >= 2 && common.otherDistance >= 2) {
        const degree = Math.min(common.focusDistance, common.otherDistance) - 1
        const removed = Math.abs(common.focusDistance - common.otherDistance)
        labels.set(id, `${ordinal(degree)} cousin${removed ? `, ${removed} time${removed === 1 ? '' : 's'} removed` : ''}`)
      } else labels.set(id, 'Extended family')
      continue
    }
    labels.set(id, reachable.has(id) ? 'Extended family' : 'Unconnected')
  }
  return labels
}
