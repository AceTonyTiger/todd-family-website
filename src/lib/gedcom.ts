export type GedcomPerson = {
  xref: string
  givenNames: string
  surname: string
  sex?: string
  maidenNames: string[]
  alternateNames: string[]
  birth?: { rawDate: string; place?: string; precision: string }
  death?: { rawDate: string; place?: string; precision: string }
  occupation?: string
  notes: string[]
  sources: string[]
  media: string[]
  events: Array<{ type: string; title: string; rawDate: string; place?: string; description?: string; sources: string[] }>
  familyAsChild: string[]
  familiesAsSpouse: string[]
}

export type GedcomFamily = { xref: string; husband?: string; wife?: string; spouses: string[]; children: string[]; marriage?: { rawDate: string; place?: string; precision: string }; divorce?: { rawDate: string; place?: string; precision: string }; separation?: { rawDate: string; place?: string; precision: string } }
export type GedcomPreview = { people: GedcomPerson[]; families: GedcomFamily[]; records: Array<{ type: string; xref: string; raw: Record<string, unknown> }>; errors: string[]; warnings: string[]; duplicates: Array<{ incoming: string; existing: string }>; possibleDuplicates: Array<{ records: string[] }> }

type GedcomNode = { level: number; tag: string; value: string; xref?: string; children: GedcomNode[] }

function parseTree(source: string): { roots: GedcomNode[]; errors: string[] } {
  const roots: GedcomNode[] = []
  const stack: GedcomNode[] = []
  const errors: string[] = []
  const xrefs = new Set<string>()
  source.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, index) => {
    if (!raw.trim()) return
    const match = raw.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Z0-9_]+)(?:\s+(.*))?$/i)
    if (!match) { errors.push(`Line ${index + 1}: could not parse record.`); return }
    const level = Number(match[1])
    const node: GedcomNode = { level, xref: match[2], tag: match[3].toUpperCase(), value: match[4] ?? '', children: [] }
    while (stack.length && stack.at(-1)!.level >= level) stack.pop()
    if (node.xref && xrefs.has(node.xref)) errors.push(`Line ${index + 1}: duplicate record identifier ${node.xref}.`)
    if (node.xref) xrefs.add(node.xref)
    if ((node.tag === 'CONT' || node.tag === 'CONC') && stack.length) {
      stack.at(-1)!.value += `${node.tag === 'CONT' ? '\n' : ''}${node.value}`
      return
    }
    if (level === 0) roots.push(node)
    else if (!stack.length) { errors.push(`Line ${index + 1}: level ${level} has no parent.`); return }
    else stack.at(-1)!.children.push(node)
    stack.push(node)
  })
  return { roots, errors }
}

const child = (node: GedcomNode, tag: string) => node.children.find((item) => item.tag === tag)
const all = (node: GedcomNode, tag: string) => node.children.filter((item) => item.tag === tag)
const serializeNode = (node: GedcomNode): Record<string, unknown> => ({ tag: node.tag, value: node.value, ...(node.xref ? { xref: node.xref } : {}), children: node.children.map(serializeNode) })
const displayText = (node?: GedcomNode) => node ? [node.value, ...all(node, 'CONT').map((item) => item.value)].filter(Boolean).join('\n') : ''
const eventRecord = (node: GedcomNode, tag: string) => {
  const event = child(node, tag)
  if (!event) return undefined
  const date = child(event, 'DATE')?.value ?? ''
  const precision = /\bABT\b|\bCAL\b|\bEST\b/i.test(date) ? 'approximate' : /\bBEF\b/i.test(date) ? 'before' : /\bAFT\b/i.test(date) ? 'after' : date ? (/^\d{4}$/.test(date) ? 'year' : 'exact') : 'unknown'
  return { rawDate: date, place: child(event, 'PLAC')?.value, precision }
}
const parseName = (value: string) => {
  const match = value.match(/^(.*?)\s*\/([^/]*)\/\s*(.*)$/)
  return match ? { givenNames: [match[1], match[3]].filter(Boolean).join(' ').trim(), surname: match[2].trim() } : { givenNames: value.trim(), surname: '' }
}

const normalizedName = (given: string, surname: string) => `${given} ${surname}`.trim().replace(/\s+/g, ' ')
function parseNameNode(node?: GedcomNode) {
  if (!node) return { givenNames: '', surname: '', fullName: '', type: '' }
  const parsed = parseName(node?.value ?? '')
  const given = child(node, 'GIVN')?.value.trim() || parsed.givenNames
  const surname = child(node, 'SURN')?.value.trim() || parsed.surname
  return { givenNames: given, surname, fullName: normalizedName(given, surname), type: child(node, 'TYPE')?.value.trim().toLocaleLowerCase() ?? '' }
}

export function parseGedcom(source: string, existing: Array<{ given_names: string; surname: string; birth_date?: string | null }> = []): GedcomPreview {
  const { roots, errors } = parseTree(source)
  if (!/^\s*0\s+HEAD\b/m.test(source)) errors.push('Missing required HEAD record.')
  if (!/^\s*0\s+TRLR\s*$/m.test(source)) errors.push('Missing required TRLR record.')
  const personNodes = roots.filter((node) => node.tag === 'INDI')
  const familyNodes = roots.filter((node) => node.tag === 'FAM')
  const warnings: string[] = []
  const people: GedcomPerson[] = personNodes.map((node) => {
    const nameNodes = all(node, 'NAME')
    const name = parseNameNode(nameNodes[0])
    const maidenNames: string[] = []
    const alternateNames: string[] = []
    for (const nameNode of nameNodes.slice(1)) {
      const variant = parseNameNode(nameNode)
      if (!variant.fullName) continue
      if (/maiden|birth|previous|former/i.test(variant.type)) maidenNames.push(variant.fullName)
      else alternateNames.push(variant.fullName)
    }
    for (const nickname of all(node, 'NICK').map((item) => item.value.trim()).filter(Boolean)) alternateNames.push(nickname)
    const birth = eventRecord(node, 'BIRT')
    const death = eventRecord(node, 'DEAT')
    const person: GedcomPerson = {
      xref: node.xref ?? '', givenNames: name.givenNames, surname: name.surname, sex: child(node, 'SEX')?.value,
      maidenNames: [...new Set(maidenNames)], alternateNames: [...new Set(alternateNames)],
      birth, death, occupation: child(node, 'OCCU')?.value,
      notes: all(node, 'NOTE').map(displayText), sources: all(node, 'SOUR').map((item) => item.value), media: all(node, 'OBJE').map((item) => child(item, 'FILE')?.value ?? item.value),
      events: node.children.filter((item) => ['BIRT','DEAT','CHR','BAPM','MARR','DIV','DIVF','SEPR','RESI','EDUC','OCCU','MIL','MIGR','EVEN','EMIG','IMMI','NATU','BURI','CREM'].includes(item.tag)).map((item) => ({ type: item.tag, title: child(item, 'TYPE')?.value ?? item.tag, rawDate: child(item, 'DATE')?.value ?? '', place: child(item, 'PLAC')?.value, description: displayText(child(item, 'NOTE')), sources: all(item, 'SOUR').map((source) => source.value) })),
      familyAsChild: all(node, 'FAMC').map((item) => item.value), familiesAsSpouse: all(node, 'FAMS').map((item) => item.value),
    }
    if (!person.givenNames && !person.surname) errors.push(`${person.xref || 'Person'}: missing name.`)
    return person
  })
  const families: GedcomFamily[] = familyNodes.map((node) => {
    const husband = child(node, 'HUSB')?.value
    const wife = child(node, 'WIFE')?.value
    const spouses = [husband, wife].filter((item): item is string => Boolean(item))
    return { xref: node.xref ?? '', husband, wife, spouses, children: all(node, 'CHIL').map((item) => item.value), marriage: eventRecord(node, 'MARR'), divorce: eventRecord(node, 'DIV') ?? eventRecord(node, 'DIVF'), separation: eventRecord(node, 'SEPR') }
  })
  const ids = new Set(people.map((person) => person.xref))
  const familyIds = new Set(families.map((family) => family.xref))
  const peopleByXref = new Map(people.map((person) => [person.xref, person]))
  const familiesByXref = new Map(families.map((family) => [family.xref, family]))
  for (const family of families) {
    for (const id of [...family.spouses, ...family.children]) if (!ids.has(id)) errors.push(`${family.xref}: reference to missing person ${id}.`)
    if (family.spouses.length < 2) warnings.push(`${family.xref}: family group has fewer than two recorded spouses; this is allowed for incomplete records.`)
    for (const id of family.spouses) if (peopleByXref.has(id) && !peopleByXref.get(id)!.familiesAsSpouse.includes(family.xref)) warnings.push(`${family.xref}: spouse reference for ${id} is not reciprocal in INDI.FAMS.`)
    for (const id of family.children) if (peopleByXref.has(id) && !peopleByXref.get(id)!.familyAsChild.includes(family.xref)) warnings.push(`${family.xref}: child reference for ${id} is not reciprocal in INDI.FAMC.`)
  }
  for (const person of people) {
    for (const id of [...person.familyAsChild, ...person.familiesAsSpouse]) if (!familyIds.has(id)) errors.push(`${person.xref}: reference to missing family ${id}.`)
    for (const id of person.familyAsChild) if (familiesByXref.has(id) && !familiesByXref.get(id)!.children.includes(person.xref)) warnings.push(`${person.xref}: INDI.FAMC reference for ${id} is not reciprocal in FAM.CHIL.`)
    for (const id of person.familiesAsSpouse) if (familiesByXref.has(id) && !familiesByXref.get(id)!.spouses.includes(person.xref)) warnings.push(`${person.xref}: INDI.FAMS reference for ${id} is not reciprocal in FAM spouse fields.`)
  }
  const familySignatures = new Map<string, string[]>()
  for (const family of families) {
    const signature = JSON.stringify([family.spouses.slice().sort(), family.children.slice().sort()])
    familySignatures.set(signature, [...(familySignatures.get(signature) ?? []), family.xref])
  }
  for (const duplicateXrefs of familySignatures.values()) if (duplicateXrefs.length > 1) warnings.push(`Possible duplicate FAM records have the same spouse and child XREF sets: ${duplicateXrefs.join(', ')}. Review source evidence before consolidation.`)
  const normalize = (given: string, surname: string) => `${given} ${surname}`.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
  // A GEDCOM XREF is the source identity. Name and birth-date similarity
  // cannot establish that two source records are duplicates; same-name family
  // members (including people with incomplete dates) must remain distinct.
  const possibleDuplicates: Array<{ records: string[] }> = []
  const exactSourceBirthDate = (value = '') => {
    const months: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' }
    const match = value.trim().toLocaleUpperCase().match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/)
    return match && months[match[2]] ? `${match[3]}-${months[match[2]]}-${match[1].padStart(2, '0')}` : ''
  }
  const duplicates = people.flatMap((person) => {
    const sourceDate = exactSourceBirthDate(person.birth?.rawDate)
    if (!sourceDate) return []
    const existingMatch = existing.find((item) => normalize(item.given_names, item.surname) === normalize(person.givenNames, person.surname) && item.birth_date?.slice(0, 10) === sourceDate)
    return existingMatch ? [{ incoming: person.xref, existing: normalize(existingMatch.given_names, existingMatch.surname) }] : []
  })
  if (!people.length) errors.push('No individual records were found.')
  const repositories = new Map(roots.filter((node) => node.tag === 'REPO' && node.xref).map((node) => {
    const address = child(node, 'ADDR')
    const parts = [child(node, 'NAME')?.value, address?.value, ...(address?.children.map((item) => item.value) ?? [])].filter(Boolean)
    return [node.xref!, [...new Set(parts)].join(', ')] as const
  }))
  const supportedRootTypes = new Set(['INDI', 'FAM', 'SOUR', 'OBJE', 'NOTE'])
  const records = roots.filter((node) => node.xref && supportedRootTypes.has(node.tag)).map((node) => {
    const serialized = node.children.map(serializeNode)
    if (node.tag === 'SOUR') for (const item of serialized) if (item.tag === 'REPO' && typeof item.value === 'string' && repositories.has(item.value)) item.value = repositories.get(item.value)!
    return { type: node.tag, xref: node.xref!, raw: { value: node.value, children: serialized } }
  })
  return { people, families, records, errors: [...new Set(errors)], warnings, duplicates, possibleDuplicates }
}
