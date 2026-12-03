export type FamilyMapLocation = {
  id: string
  label: string
  place_text?: string | null
  region: string | null
  country: string | null
  latitude: number | null
  longitude: number | null
  location_kind?: string
  sensitivity: string
  moderation_status: string
  address_display_mode?: 'town_country' | 'full_address'
  display_address?: string | null
  private_formatted_address?: string
}

export type FamilyMapPerson = {
  id: string
  given_names: string
  surname: string
  maiden_or_previous_names: string[]
  alternate_names: string[]
  living_status: string
  death_date?: string | null
  death_date_text?: string | null
  death_location_id?: string | null
  birth_location_id?: string | null
  residence_location_id: string | null
  location?: FamilyMapLocation
  location_source?: string
  photo?: string
}

export type FamilyMapEvent = {
  id: string
  family_member_id: string
  event_type: string
  event_date: string | null
  event_date_end?: string | null
  location_id: string | null
  place_text?: string | null
  created_at?: string | null
}

export type FamilyMapGroup = {
  id: string
  location: FamilyMapLocation
  people: FamilyMapPerson[]
  kind: 'living' | 'deceased' | 'mixed'
  color: string
}

export const familyMapColors = { living: '#39865d', deceased: '#853e4c', mixed: '#314d66' } as const

/** Map-only classification; the stored value remains intact for privacy rules and source fidelity. */
export function inferMapLivingStatus(person: FamilyMapPerson, hasDeathEvent = false): 'living' | 'deceased' {
  if (person.death_date || person.death_date_text?.trim() || hasDeathEvent || person.living_status === 'deceased') return 'deceased'
  return 'living'
}

function datedEvents(events: FamilyMapEvent[]) {
  return [...events].sort((a, b) => (b.event_date ?? '').localeCompare(a.event_date ?? '') || (b.created_at ?? '').localeCompare(a.created_at ?? ''))
}

const localPlaceReference: Array<{ aliases: string[]; latitude: number; longitude: number; countryHints?: string[] }> = [
  { aliases: ['edinburgh'], latitude: 55.9533, longitude: -3.1883 },
  { aliases: ['leith'], latitude: 55.9750, longitude: -3.1710 },
  { aliases: ['kelso'], latitude: 55.5981, longitude: -2.4338 },
  { aliases: ['hawick'], latitude: 55.4228, longitude: -2.7867 },
  { aliases: ['jedburgh'], latitude: 55.4786, longitude: -2.5520 },
  { aliases: ['galashiels'], latitude: 55.6146, longitude: -2.8069 },
  { aliases: ['selkirk'], latitude: 55.5481, longitude: -2.8404 },
  { aliases: ['melrose'], latitude: 55.5980, longitude: -2.7200 },
  { aliases: ['peebles'], latitude: 55.6510, longitude: -3.1880 },
  { aliases: ['berwick upon tweed', 'berwick on tweed'], latitude: 55.7693, longitude: -2.0020 },
  { aliases: ['glasgow'], latitude: 55.8642, longitude: -4.2518 },
  { aliases: ['dundee'], latitude: 56.4620, longitude: -2.9707 },
  { aliases: ['aberdeen'], latitude: 57.1497, longitude: -2.0943 },
  { aliases: ['inverness'], latitude: 57.4778, longitude: -4.2247 },
  { aliases: ['stirling'], latitude: 56.1165, longitude: -3.9369 },
  { aliases: ['perth'], latitude: 56.3950, longitude: -3.4308, countryHints: ['scotland', 'united kingdom', 'uk'] },
  { aliases: ['london'], latitude: 51.5072, longitude: -0.1276, countryHints: ['england', 'united kingdom', 'uk', 'great britain'] },
  { aliases: ['newcastle upon tyne', 'newcastle'], latitude: 54.9783, longitude: -1.6178, countryHints: ['england', 'united kingdom', 'uk', 'great britain'] },
  { aliases: ['carlisle'], latitude: 54.8951, longitude: -2.9382 },
  { aliases: ['york'], latitude: 53.9590, longitude: -1.0815, countryHints: ['england', 'united kingdom', 'uk', 'great britain'] },
  { aliases: ['dublin'], latitude: 53.3498, longitude: -6.2603, countryHints: ['ireland'] },
]

function coordinateFallback(location: FamilyMapLocation): FamilyMapLocation {
  if (location.latitude !== null && location.longitude !== null && !(location.latitude === 0 && location.longitude === 0)) return location
  const normalize = (value: string) => value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const parts = [location.label, location.place_text, location.region, location.country].filter(Boolean).flatMap(value => value!.split(/[,;]+/).map(normalize))
  const countryContext = normalize([location.region, location.country, location.place_text].filter(Boolean).join(' '))
  const candidates = localPlaceReference.filter(place => !place.countryHints || place.countryHints.some(country => countryContext.includes(country)))
  const primaryLabel = normalize(location.label.split(/[,;]/, 1)[0])
  const match = candidates.find(place => place.aliases.some(alias => primaryLabel === alias || primaryLabel.startsWith(`${alias} `)))
    ?? parts.map(part => candidates.find(place => place.aliases.some(alias => part === alias || part.startsWith(`${alias} `) || part.endsWith(` ${alias}`)))).find(Boolean)
  return match ? { ...location, latitude: match.latitude, longitude: match.longitude } : location
}

function historicalPlaceType(value: string) {
  const labels: Record<string, string> = { BIRT: 'Birth', BAPM: 'Baptism', CHR: 'Christening', DEAT: 'Death', MARR: 'Marriage', RESI: 'Residence', OCCU: 'Occupation', CENS: 'Census', IMMI: 'Immigration', EMIG: 'Emigration' }
  const normalized = value.trim().toUpperCase()
  return labels[normalized] ?? value.replace(/[_-]+/g, ' ').replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase())
}

/** Resolve residence first, then labelled historical places. Coordinates for common places are an offline map reference, never written back to source records. */
export function resolveMapLocation(person: FamilyMapPerson, events: FamilyMapEvent[], locations: Map<string, FamilyMapLocation>, allowPending = false): { location?: FamilyMapLocation; source?: string } {
  const mapped = (location?: FamilyMapLocation | null) => location ? coordinateFallback(location) : undefined
  const isUsable = (location?: FamilyMapLocation | null) => {
    const candidate = mapped(location)
    return Boolean(candidate && candidate.latitude !== null && candidate.longitude !== null && !(candidate.latitude === 0 && candidate.longitude === 0) && (candidate.moderation_status === 'approved' || allowPending))
  }

  // An explicit residence assignment is an administrator-confirmed override.
  const manual = person.residence_location_id ? locations.get(person.residence_location_id) : undefined
  if (isUsable(manual)) return { location: mapped(manual), source: person.living_status === 'deceased' ? 'Last known residence' : 'Current residence' }

  const residenceEvents = datedEvents(events.filter(event => event.event_type.toLowerCase() === 'residence' && event.location_id))
  const datedResidence = residenceEvents.filter(event => event.event_date)
  const latest = datedResidence[0]
  if (latest?.location_id) {
    const sameDate = datedResidence.filter(event => event.event_date === latest.event_date)
    const sameDateLocations = new Set(sameDate.map(event => event.location_id))
    if (sameDateLocations.size === 1) {
      const location = locations.get(latest.location_id)
      if (isUsable(location)) return { location: mapped(location), source: 'Recorded residence' }
    }
  }
  // If the file has one undated residence, show it as recorded residence. Multiple
  // undated choices have no safe ordering and stay unresolved for review.
  const undatedLocations = [...new Set(residenceEvents.filter(event => !event.event_date && event.location_id).map(event => event.location_id!))]
  if (!datedResidence.length && undatedLocations.length === 1) {
    const location = locations.get(undatedLocations[0])
    if (isUsable(location)) return { location: mapped(location), source: 'Recorded residence · date unknown' }
  }

  const deathPlace = person.death_location_id ? locations.get(person.death_location_id) : undefined
  const birthPlace = person.birth_location_id ? locations.get(person.birth_location_id) : undefined
  if (person.living_status === 'deceased' && isUsable(deathPlace)) return { location: mapped(deathPlace), source: 'Death place' }
  if (isUsable(birthPlace)) return { location: mapped(birthPlace), source: 'Birth place' }
  if (isUsable(deathPlace)) return { location: mapped(deathPlace), source: 'Death place' }

  const historical = datedEvents(events.filter(event => event.event_type.toLowerCase() !== 'residence' && event.location_id))
    .find(event => isUsable(locations.get(event.location_id!)))
  if (historical) return { location: mapped(locations.get(historical.location_id!)), source: `${historicalPlaceType(historical.event_type)} place` }
  return {}
}

export function filterFamilyMapPeople(people: FamilyMapPerson[], status: 'all' | 'living' | 'deceased') {
  return people.filter(person => status === 'all' || person.living_status === status)
}

export function groupFamilyMapResidents(people: FamilyMapPerson[], allowPending = false): FamilyMapGroup[] {
  const byLocation = new Map<string, FamilyMapPerson[]>()
  for (const person of people) {
    const location = person.location
    if (!location || location.latitude === null || location.longitude === null || (location.latitude === 0 && location.longitude === 0) || (location.moderation_status !== 'approved' && !allowPending)) continue
    // GEDCOM can contain several differently-worded rows for the same town.
    const key = `${location.latitude.toFixed(3)}:${location.longitude.toFixed(3)}`
    byLocation.set(key, [...(byLocation.get(key) ?? []), person])
  }
  return [...byLocation.entries()].map(([key, residents]) => {
    const location = residents[0].location!
    const statuses = new Set(residents.map(person => person.living_status))
    const kind = statuses.size > 1 ? 'mixed' : statuses.values().next().value as FamilyMapGroup['kind']
    return { id: key, location, people: residents, kind, color: familyMapColors[kind] }
  })
}
