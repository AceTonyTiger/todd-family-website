export type MaritalEventDate = { rawDate?: string | null; date?: string | null; date_text?: string | null }
export type MaritalFamilyGroup = { parents: string[]; marriage?: MaritalEventDate | null; divorce?: MaritalEventDate | null; separation?: MaritalEventDate | null }
export type MaritalRelationship = { person_1_id: string | null; person_2_id: string; relationship_type: string; start_date?: string | null; end_date?: string | null; start_date_text?: string | null; end_date_text?: string | null }

function eventYear(event?: MaritalEventDate | null) {
  const value = event?.rawDate ?? event?.date_text ?? event?.date ?? ''
  return value.match(/(?:^|\D)(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})(?:\D|$)/)?.[1] ?? ''
}

export type MaritalStatus = { label: string; caption: string; former: boolean; separated: boolean }

/** Resolve a couple's recorded status without inferring a divorce from missing data. */
export function maritalStatusForPair(leftId: string, rightId: string, groups: MaritalFamilyGroup[], relations: MaritalRelationship[] = []): MaritalStatus {
  const familyGroups = groups.filter((group) => group.parents.includes(leftId) && group.parents.includes(rightId))
  const related = relations.filter((relation) => ['spouse', 'partner'].includes(relation.relationship_type) && (
    (relation.person_1_id === leftId && relation.person_2_id === rightId) ||
    (relation.person_1_id === rightId && relation.person_2_id === leftId)
  ))
  const hasDivorce = familyGroups.some((group) => Boolean(group.divorce)) || related.some((relation) => Boolean(relation.end_date || relation.end_date_text))
  const hasSeparation = familyGroups.some((group) => Boolean(group.separation))
  const hasOngoingUnion = familyGroups.length
    ? familyGroups.some((group) => !group.divorce && !group.separation)
    : related.some((relation) => !relation.end_date && !relation.end_date_text)
  const former = hasDivorce && !hasOngoingUnion
  const separated = !hasDivorce && hasSeparation && !hasOngoingUnion
  const labels = new Set<string>()
  for (const group of familyGroups) {
    const marriageYear = eventYear(group.marriage)
    const divorceYear = eventYear(group.divorce)
    const separationYear = eventYear(group.separation)
    if (marriageYear) labels.add(`married ${marriageYear}`)
    if (divorceYear) labels.add(`divorced ${divorceYear}`)
    else if (separationYear) labels.add(`separated ${separationYear}`)
  }
  for (const relation of related) {
    const marriageYear = eventYear({ date: relation.start_date, date_text: relation.start_date_text })
    const divorceYear = eventYear({ date: relation.end_date, date_text: relation.end_date_text })
    if (marriageYear) labels.add(`married ${marriageYear}`)
    if (divorceYear) labels.add(`divorced ${divorceYear}`)
  }
  return {
    label: former ? 'Former spouse' : separated ? 'Separated' : related.some((relation) => relation.relationship_type === 'partner') && !familyGroups.some((group) => group.marriage) ? 'Partner' : 'Spouse',
    caption: [...labels].join(' · '),
    former,
    separated,
  }
}
