import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent, type WheelEvent, type TouchEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { parseGedcom, type GedcomPreview } from '../lib/gedcom'
import { createCachedFamilyMediaThumbnailUrlMaps } from '../lib/privateMedia'
import { getPrivateSessionValue, invalidatePrivateSessionCache } from '../lib/privateSessionCache'
import { compareReviewEventsChronologically } from '../lib/familyRecordReview'
import { backupLocalFamilyTreeDatabase, localArchiveSyncEnabled, readLocalFamilyTree, scanLocalFamilyTrees, syncLocalFamilyTrees, type LocalFamilyTreeFile, type LocalFamilyTreeSyncSummary } from '../lib/localArchiveSync'
import { emptyResidenceDraft, ResidenceLocationPicker, ResidenceMapPreview, type ResidenceDraft } from '../components/ResidenceLocationPicker'
import { PersonAutocomplete } from '../components/PersonAutocomplete'
import { hierarchy, tree, type HierarchyPointNode } from 'd3-hierarchy'
import { calculateKinshipLabels, coalesceSolePartnershipChildren, mergeCanonicalFamilyUnits, type FamilyDisplayUnit } from '../lib/familyTreeKinship'
import { maritalStatusForPair, type MaritalEventDate, type MaritalStatus } from '../lib/maritalStatus'
import { classifyLifeStatus, dateMonth, dateYear, lifespan, type StatsEvent, type StatsPerson } from '../lib/familyStatistics'

type Person = { id: string; given_names: string; surname: string; maiden_or_previous_names: string[]; alternate_names: string[]; birth_date: string | null; birth_date_end?: string | null; birth_date_text: string | null; birth_date_precision: string; birth_location_id?: string | null; death_date: string | null; death_date_end?: string | null; death_date_text: string | null; death_date_precision: string; living_status: string; biography: string; sensitivity: string; moderation_status: string; residence_location_id?: string | null; source_sex?: 'M'|'F'|'U' }
const months = ['January','February','March','April','May','June','July','August','September','October','November','December']
type Residence = { id: string; label: string; place_text?: string | null; region: string | null; country: string | null; latitude: number | null; longitude: number | null; sensitivity: string; moderation_status: string; location_kind: string; address_display_mode: 'town_country' | 'full_address'; display_address: string | null; privateAddress?: Pick<ResidenceDraft, 'addressLine1'|'addressLine2'|'street'|'houseNumber'|'postcode'|'formattedAddress'|'latitude'|'longitude'> }
type Relation = { id: string; person_1_id: string | null; person_2_id: string; relationship_type: string; confidence: string; start_date?: string | null; end_date?: string | null; start_date_text?: string | null; end_date_text?: string | null; created_at?: string }
type SourceFamilyGroup = { xref?: string; parents: string[]; children: string[]; marriage?: MaritalEventDate | null; divorce?: MaritalEventDate | null; separation?: MaritalEventDate | null }
type Event = { id: string; event_type: string; title: string; event_date: string | null; event_date_end: string | null; event_date_text: string | null; event_date_precision: string; place_text: string | null; description: string; moderation_status?: string; sensitivity?: string; family_event_people: Array<{ family_member_id: string; role: string }> }
type ImportHistory = { id: string; source_filename: string; status: string; created_at: string; summary?: Record<string, unknown> }
type ImportDuplicate = { xref: string; candidates: Array<{ id: string; given_names: string; surname: string; birth_date: string | null }> }
type ExistingImportPerson = Pick<Person, 'given_names'|'surname'|'birth_date'>

const emptyForm = { given_names: '', surname: '', maiden_or_previous_names: '', alternate_names: '', birth_date: '', birth_date_end: '', birth_date_text: '', birth_date_precision: 'unknown', death_date: '', death_date_end: '', death_date_text: '', death_date_precision: 'unknown', living_status: 'unknown', biography: '', residence_location_id: '' }
const supabaseEnvironmentUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
// Version the saved controls so existing sessions receive the shared default
// while retaining manual changes for the rest of the current session.
const familyTreeUiKey = 'todd-family-tree-ui-state-v4'
type SavedTreeUi = { treeMode: 'extended'|'ancestors'|'descendants'|'immediate'; treeDepth: number }
function readTreeUi(): SavedTreeUi | null {
  try { const value = JSON.parse(window.sessionStorage.getItem(familyTreeUiKey) ?? 'null') as Partial<SavedTreeUi> | null; if (!value || !['extended','ancestors','descendants','immediate'].includes(value.treeMode ?? '') || !Number.isInteger(value.treeDepth)) return null; return value as SavedTreeUi } catch { return null }
}
const treeCanvasKey = 'todd-family-tree-canvas-state-v3'
type SavedTreeCanvas = { fitKey: string; zoom: number; collapsed: string[]; scrollLeft: number; scrollTop: number; fitted: true }
function readTreeCanvas(fitKey: string): SavedTreeCanvas | null {
  try { const value = JSON.parse(window.sessionStorage.getItem(treeCanvasKey) ?? 'null') as SavedTreeCanvas | null; return value?.fitted === true && value?.fitKey === fitKey && Number.isFinite(value.zoom) && Number.isFinite(value.scrollLeft) && Number.isFinite(value.scrollTop) ? value : null } catch { return null }
}
function readTreeCanvasOnReturn(fitKey: string): SavedTreeCanvas | null {
  try { return window.sessionStorage.getItem('todd-family-tree-restore-canvas') === '1' ? readTreeCanvas(fitKey) : null } catch { return null }
}
const eventLabels: Record<string, string> = { BIRT: 'Birth', BIRTH: 'Birth', CHR: 'Christening', CHRA: 'Christening', BAPM: 'Baptism', BAPT: 'Baptism', BAPTISM: 'Baptism', DEAT: 'Death', DEATH: 'Death', BURI: 'Burial', BURIAL: 'Burial', CREM: 'Cremation', MARR: 'Marriage', MARRIAGE: 'Marriage', ENGA: 'Engagement', DIV: 'Divorce', DIVF: 'Divorce', DIVORCE: 'Divorce', SEPR: 'Separation', RESI: 'Residence', OCCU: 'Occupation', EDUC: 'Education', IMMI: 'Immigration', EMIG: 'Emigration', CENS: 'Census', MILI: 'Military service', NATU: 'Naturalization', ORDN: 'Ordination', PROB: 'Probate', WILL: 'Will', EVEN: 'Family event' }
const readableEventTitle = (title: string, eventType: string) => {
  const key = title.trim().toUpperCase().replace(/[\s_-]+/g, '')
  const mapped = eventLabels[key] ?? eventLabels[eventType.toUpperCase()]
  if (mapped) return mapped
  return title.trim().replaceAll('_', ' ').replace(/\s+/g, ' ').replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase()) || 'Family event'
}
function displayName(person: Pick<Person, 'given_names'|'surname'>) {
  const title = (value: string) => value.trim().toLocaleLowerCase().replace(/(^|[\s'-])\p{L}/gu, (match) => match.toLocaleUpperCase()).replace(/\b(Mc|Mac)([a-z])/g, (_, prefix: string, letter: string) => `${prefix}${letter.toLocaleUpperCase()}`)
  return `${title(person.given_names)} ${title(person.surname)}`.trim() || 'Name not recorded'
}
function personInitials(person: Pick<Person, 'given_names'|'surname'>) {
  const parts = `${person.given_names} ${person.surname}`.trim().split(/\s+/).filter(Boolean)
  return (person.given_names.trim() || person.surname.trim()) ? parts.map((part) => part[0]).slice(0, 2).join('').toLocaleUpperCase() : '?'
}
function loopbackSupabaseEnvironment() {
  try { return ['127.0.0.1', 'localhost', '::1'].includes(new URL(supabaseEnvironmentUrl ?? '').hostname) } catch { return false }
}
const displayDate = (date: string | null, text: string | null, precision = 'exact', end: string | null = null) => {
  if (text) return text
  if (!date) return 'Date not recorded'
  const format = (value: string) => {
    if (precision === 'year') return value.slice(0, 4)
    if (precision === 'month') { const [year, month] = value.split('-').map(Number); return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1))) }
    const [year, month, day] = value.slice(0, 10).split('-').map(Number)
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)))
  }
  const start = format(date)
  if (precision === 'approximate') return `c. ${start}`
  if (precision === 'before') return `Before ${start}`
  if (precision === 'after') return `After ${start}`
  if (precision === 'between' && end) return `${start} – ${format(end)}`
  return start
}

function residenceDraftFromRecord(place?: Residence): ResidenceDraft {
  if (!place) return { ...emptyResidenceDraft }
  return {
    ...emptyResidenceDraft,
    label: place.label,
    region: place.region ?? '',
    country: place.country ?? '',
    latitude: place.privateAddress?.latitude ?? (place.latitude === null ? '' : String(place.latitude)),
    longitude: place.privateAddress?.longitude ?? (place.longitude === null ? '' : String(place.longitude)),
    addressLine1: place.privateAddress?.addressLine1 ?? '',
    addressLine2: place.privateAddress?.addressLine2 ?? '',
    street: place.privateAddress?.street ?? '',
    houseNumber: place.privateAddress?.houseNumber ?? '',
    postcode: place.privateAddress?.postcode ?? '',
    formattedAddress: place.privateAddress?.formattedAddress ?? place.display_address ?? '',
    addressDisplayMode: place.address_display_mode ?? 'town_country',
    mapZoom: place.privateAddress ? (place.privateAddress.street ? 16 : 12) : 10,
  }
}

export function FamilyArchive({ view, onNavigate, selectedPersonId, onPersonSelect, onOpenMedia = () => undefined, onOpenProfile }: { view: 'tree' | 'directory' | 'profile' | 'import'; onNavigate: (id: string) => void; selectedPersonId: string; onPersonSelect: (id: string) => void; onOpenMedia?: (id: string, associatedPhotoIds?: string[]) => void; onOpenProfile?: (id: string) => void }) {
  const { client, membership, user } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const [people, setPeople] = useState<Person[]>([])
  const [residences, setResidences] = useState<Residence[]>([])
  const [relations, setRelations] = useState<Relation[]>([])
  const [sourceFamilyGroups, setSourceFamilyGroups] = useState<SourceFamilyGroup[]>([])
  const [events, setEvents] = useState<Event[]>([])
  const [directoryEvents, setDirectoryEvents] = useState<Event[]>([])
  const [directoryPhotoIds, setDirectoryPhotoIds] = useState<Set<string>>(new Set())
  const [profilePhotos, setProfilePhotos] = useState<Record<string, string>>({})
  const profilePhotoMediaIds = useRef<Record<string, string>>({})
  const [query, setQuery] = useState(() => {
    if (view !== 'directory') return ''
    try { return window.sessionStorage.getItem('todd-family-statistics-filter') ?? '' } catch { return '' }
  })
  const [directoryFilterKind, setDirectoryFilterKind] = useState(() => {
    if (view !== 'directory') return 'all'
    try { return window.sessionStorage.getItem('todd-family-statistics-filter-kind') ?? 'all' } catch { return 'all' }
  })
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(true)
  const [preview, setPreview] = useState<GedcomPreview | null>(null)
  const [filename, setFilename] = useState('')
  const [gedcomText, setGedcomText] = useState('')
  const [importHistory, setImportHistory] = useState<ImportHistory[]>([])
  const [existingImportPeople, setExistingImportPeople] = useState<ExistingImportPerson[]>([])
  const [treeFiles, setTreeFiles] = useState<LocalFamilyTreeFile[]>([])
  const [treeScanBusy, setTreeScanBusy] = useState(false)
  const [treeSyncSummary, setTreeSyncSummary] = useState<LocalFamilyTreeSyncSummary | null>(null)
  const [stagedImport, setStagedImport] = useState<{ id: string; duplicateFile: boolean; status: string; duplicates: ImportDuplicate[]; stableXrefMatches: Record<string, string>; profileUpdatePreview: { profiles_to_update: number; manual_field_conflicts: number } } | null>(null)
  const [duplicateResolutions, setDuplicateResolutions] = useState<Record<string, string>>({})
  const [importConfirmed, setImportConfirmed] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  // The shared starting view is the selected person's immediate family at two
  // generations; users can change either control as before.
  const [treeDepth, setTreeDepth] = useState(() => readTreeUi()?.treeDepth ?? 2)
  const [treeMode, setTreeMode] = useState<'extended'|'ancestors'|'descendants'|'immediate'>(() => readTreeUi()?.treeMode ?? 'immediate')
  const [relationshipForm, setRelationshipForm] = useState({ type: 'parent', person1: '', person2: '' })
  const [eventForm, setEventForm] = useState({ person: '', type: 'birth', title: '', date: '', dateText: '', place: '', description: '' })
  const [showPersonEditor, setShowPersonEditor] = useState(false)
  const [showRelationshipEditor, setShowRelationshipEditor] = useState(false)
  const [showEventEditor, setShowEventEditor] = useState(false)
  const familyId = membership?.family_id
  const isAdmin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const isLoopbackImport = () => Boolean(client && loopbackSupabaseEnvironment())
  const selectedId = selectedPersonId
  const setSelectedId = onPersonSelect
  const openPersonProfile = (personId: string) => { setSelectedId(personId); onOpenProfile?.(personId) }
  const openTreeProfile = (personId: string) => onOpenProfile?.(personId)
  useEffect(() => { try { window.sessionStorage.setItem(familyTreeUiKey, JSON.stringify({ treeMode, treeDepth })) } catch { /* Tree controls remain usable without session storage. */ } }, [treeMode, treeDepth])

  async function load() {
    if (!client || !familyId) { setLoading(false); return }
    setError('')
    if (view === 'import') {
      const [{ data, error: historyError }, { data: memberData, error: memberError }] = await Promise.all([
        client.from('family_imports').select('id,source_filename,status,created_at,summary').eq('family_id', familyId).order('created_at', { ascending: false }).limit(25),
        client.from('family_members').select('given_names,surname,birth_date').eq('family_id', familyId),
      ])
      if (historyError || memberError) setError('Import history or current family profiles are unavailable.')
      else { setImportHistory((data ?? []) as ImportHistory[]); setExistingImportPeople((memberData ?? []) as ExistingImportPerson[]) }
      setLoading(false)
      return
    }
    const dataStartedAt = import.meta.env.DEV ? performance.now() : 0
    const sessionScope = `${user?.id ?? 'signed-out'}:${actualRole}:${effectiveRole}`
    const queryKey = `family-archive:${familyId}:snapshot:${sessionScope}`
    const [{ data: memberRows, error: memberError }, { data: relationRows, error: relationError }, profileResult, linkedPhotoResult, residenceResult, privateResidenceResult, { data: sourceLayout }] = await getPrivateSessionValue(queryKey, 300_000, () => Promise.all([
      client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,alternate_names,birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision,living_status,biography,sensitivity,moderation_status,residence_location_id').eq('family_id', familyId).order('surname').order('given_names'),
      client.from('family_relationships').select('id,person_1_id,person_2_id,relationship_type,confidence,start_date,end_date,start_date_text,end_date_text,created_at,moderation_status').eq('family_id', familyId),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
      client.from('family_media_people').select('family_member_id,media_id,family_media_references!inner(media_kind)').eq('family_id', familyId),
      client.from('family_locations').select('id,label,place_text,region,country,latitude,longitude,sensitivity,moderation_status,location_kind,address_display_mode,display_address').eq('family_id', familyId).eq('location_kind', 'residence').order('label'),
      isAdmin ? client.from('family_location_private_details').select('location_id,formatted_address,address_line1,address_line2,street,house_number,postcode,exact_latitude,exact_longitude').eq('family_id', familyId) : Promise.resolve({ data: [], error: null }),
      client.rpc('get_family_tree_source_layout', { p_family_id: familyId }),
    ]))
    if (import.meta.env.DEV) performance.measure('family-tree-data', { start: dataStartedAt, end: performance.now() })
    if (memberError || relationError || profileResult.error || linkedPhotoResult.error || residenceResult.error || privateResidenceResult.error) setError('Family records are unavailable for this account. Access is controlled by the archive privacy policies.')
    else {
      const previewingMember = actualRole === 'administrator' && effectiveRole !== 'administrator'
      const approvedMemberRows = (memberRows ?? []).filter((person) => !previewingMember || person.moderation_status === 'approved')
      const visiblePersonIds = new Set(approvedMemberRows.map((person) => person.id))
      const approvedRelationRows = (relationRows ?? []).filter((relation) => !previewingMember || (
        relation.moderation_status === 'approved' && visiblePersonIds.has(relation.person_2_id)
        && (!relation.person_1_id || visiblePersonIds.has(relation.person_1_id))
      ))
      const approvedResidenceRows = (residenceResult.data ?? []).filter((place) => !previewingMember || (
        place.moderation_status === 'approved' && place.address_display_mode !== 'full_address' && place.display_address == null
        && !/\d/.test(place.label ?? '') && !/\d/.test(place.place_text ?? '')
      ))
      const loadedPeople = approvedMemberRows as Person[]
      if (view === 'directory') {
        const { data: eventRows, error: directoryEventError } = await getPrivateSessionValue(`family-archive:${familyId}:directory-events:${sessionScope}`, 300_000, async () => await client.from('family_events').select('id,event_type,event_date,event_date_end,event_date_text,event_date_precision,place_text,description,moderation_status,sensitivity,family_event_people(family_member_id,role)').eq('family_id', familyId))
        if (directoryEventError) setError('Family member filters could not load linked life events. Clear the filter or try again.')
        else {
          const safeDirectoryEvents = ((eventRows ?? []) as unknown as Event[]).filter((item) => !previewingMember || (item.moderation_status === 'approved' && item.sensitivity === 'general'))
          setDirectoryEvents(safeDirectoryEvents)
        }
        const visiblePhotoIds = new Set<string>((profileResult.data ?? []).map(row => row.family_member_id))
        for (const row of linkedPhotoResult.data ?? []) {
          const media = row.family_media_references as unknown as { media_kind: string } | null
          if (media?.media_kind === 'photo') visiblePhotoIds.add(row.family_member_id)
        }
        setDirectoryPhotoIds(visiblePhotoIds)
      }
      const safeLayout = sourceLayout as { groups?: SourceFamilyGroup[]; sex_by_person?: Record<string, string> } | null
      for (const person of loadedPeople) {
        const sex = safeLayout?.sex_by_person?.[person.id]
        if (sex === 'M' || sex === 'F') person.source_sex = sex
      }
      const safeGroups = (safeLayout?.groups ?? []).flatMap((group, index) => {
        if (!previewingMember) return [group]
        const parents = group.parents.filter((id) => visiblePersonIds.has(id))
        const children = group.children.filter((id) => visiblePersonIds.has(id))
        return parents.length || children.length ? [{ ...group, xref: `member-group-${index}`, parents, children }] : []
      })
      setSourceFamilyGroups(safeGroups)
      const privateByLocation = new Map((privateResidenceResult.data ?? []).map((detail) => [detail.location_id, detail]))
      setResidences((approvedResidenceRows as Residence[]).map((place) => {
        const detail = privateByLocation.get(place.id)
        return { ...place, address_display_mode: place.address_display_mode ?? 'town_country', privateAddress: detail ? { addressLine1: detail.address_line1 ?? '', addressLine2: detail.address_line2 ?? '', street: detail.street ?? '', houseNumber: detail.house_number ?? '', postcode: detail.postcode ?? '', formattedAddress: detail.formatted_address, latitude: String(detail.exact_latitude), longitude: String(detail.exact_longitude) } : undefined }
      }))
      setPeople(loadedPeople); setRelations(approvedRelationRows as Relation[])
      const photoRows = profileResult.data ?? []
      try {
        const primaryByPerson = new Map(photoRows.map((row) => [row.family_member_id, row.media_id]))
        const fallbackByPerson = new Map<string, string>()
        for (const row of linkedPhotoResult.data ?? []) { const mediaReference = row.family_media_references as unknown as { media_kind: string } | null; if (mediaReference?.media_kind === 'photo' && !fallbackByPerson.has(row.family_member_id)) fallbackByPerson.set(row.family_member_id, row.media_id) }
        const mediaByPerson = new Map(loadedPeople.flatMap((person) => { const id = primaryByPerson.get(person.id) ?? fallbackByPerson.get(person.id); return id ? [[person.id, id] as const] : [] }))
        profilePhotoMediaIds.current = Object.fromEntries(mediaByPerson)
        const thumbnailUrls = mediaByPerson.size ? await createCachedFamilyMediaThumbnailUrlMaps(client, familyId, [...new Set(mediaByPerson.values())], sessionScope) : {}
        setProfilePhotos(Object.fromEntries([...mediaByPerson.entries()].flatMap(([personId, mediaId]) => {
          const url = thumbnailUrls[mediaId]
          return url ? [[personId, url]] : []
        })))
      } catch { setProfilePhotos({}) }
      if ((!selectedId || !visiblePersonIds.has(selectedId)) && loadedPeople.length) {
        onPersonSelect(loadedPeople[0].id)
      }
    }
    setLoading(false)
  }
  useEffect(() => { void load() }, [client, familyId, view, user?.id, actualRole, effectiveRole])
  useEffect(() => {
    const refresh = () => { void load() }
    window.addEventListener('private-archive-updated', refresh)
    return () => window.removeEventListener('private-archive-updated', refresh)
  }, [client, familyId, view, user?.id, actualRole, effectiveRole])
  useEffect(() => {
    if (!client || !familyId || view === 'import') return
    let active = true
    const refresh = async () => {
      const mediaByPerson = new Map(Object.entries(profilePhotoMediaIds.current))
      try {
        const thumbnailUrls = mediaByPerson.size ? await createCachedFamilyMediaThumbnailUrlMaps(client, familyId, [...new Set(mediaByPerson.values())], `${user?.id ?? 'signed-out'}:${actualRole}:${effectiveRole}`) : {}
        if (active) setProfilePhotos(Object.fromEntries([...mediaByPerson.entries()].flatMap(([personId, mediaId]) => {
          const url = thumbnailUrls[mediaId]
          return url ? [[personId, url]] : []
        })))
      } catch { if (active) setProfilePhotos({}) }
    }
    const timer = window.setInterval(() => { void refresh() }, 45_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [client, familyId, people, view, user?.id, actualRole, effectiveRole])
  useEffect(() => {
    if (!client || !familyId || !selectedId) { setEvents([]); return }
    let active = true
    void client.from('family_event_people').select('role,family_events!inner(id,event_type,title,event_date,event_date_end,event_date_text,event_date_precision,place_text,description,moderation_status,sensitivity)').eq('family_id', familyId).eq('family_member_id', selectedId).then(({ data }) => {
      const previewingMember = actualRole === 'administrator' && effectiveRole !== 'administrator'
      const orderedEvents = (data ?? []).filter((item: any) => !previewingMember || (item.family_events.moderation_status === 'approved' && item.family_events.sensitivity === 'general')).map((item: any) => ({ ...item.family_events, family_event_people: [{ family_member_id: selectedId, role: item.role }] })) as Event[]
      orderedEvents.sort(compareReviewEventsChronologically)
      if (active) setEvents(orderedEvents)
    })
    return () => { active = false }
  }, [client, familyId, selectedId, actualRole, effectiveRole])

  const selected = people.find((person) => person.id === selectedId)
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    const linkedDeathIds = new Set(directoryEvents.filter(event => ['death','deat'].includes(event.event_type.toLocaleLowerCase())).flatMap(event => event.family_event_people.map(link => link.family_member_id)))
    const statsEvents = directoryEvents as unknown as StatsEvent[]
    const marriageEvents = directoryEvents.filter(event => ['marriage','wedding'].includes(event.event_type.toLocaleLowerCase()))
    const validBirthYear = (person: Person) => ['exact','year','month','approximate'].includes(person.birth_date_precision ?? 'exact') && !person.birth_date_end ? dateYear(person.birth_date) : null
    const matchesKind = (person: Person) => {
      switch (directoryFilterKind) {
        case 'all': return true
        case 'living': case 'deceased': case 'unknown': return classifyLifeStatus(person as StatsPerson, statsEvents) === directoryFilterKind
        case 'surname': return person.surname.trim().toLocaleLowerCase() === term
        case 'given-name': return person.given_names.trim().split(/\s+/)[0]?.toLocaleLowerCase() === term
        case 'birth-month': return ['exact','month'].includes(person.birth_date_precision ?? 'exact') && !person.birth_date_end && dateMonth(person.birth_date) === months.findIndex(value => value.toLocaleLowerCase() === term.replace(/\s*\d+$/,''))+1
        case 'birth-century': { const year=validBirthYear(person), start=Number.parseInt(term,10); return year !== null && Number.isFinite(start) && Math.floor((year-1)/100)*100+1===start }
        case 'birth-decade': { const year=validBirthYear(person), start=Number.parseInt(term,10); return year !== null && Number.isFinite(start) && Math.floor(year/10)*10===start }
        case 'lifespan': { const years=lifespan(person as StatsPerson); const start=Number.parseInt(term,10); return linkedDeathIds.has(person.id)||classifyLifeStatus(person as StatsPerson,statsEvents)==='deceased' ? years!==null&&Number.isFinite(start)&&Math.floor(years/10)*10===start : false }
        case 'married': return spousesOf(person.id).length>0 || marriageEvents.some(event => event.family_event_people.some(link => link.family_member_id===person.id))
        case 'marriage-decade': { const start=Number.parseInt(term,10); return Number.isFinite(start)&&(marriageEvents.some(event=>event.event_date&&Math.floor(dateYear(event.event_date)!/10)*10===start&&event.family_event_people.some(link=>link.family_member_id===person.id))||relations.some(relation=>['spouse','partner'].includes(relation.relationship_type)&&(relation.person_1_id===person.id||relation.person_2_id===person.id)&&relation.start_date&&Math.floor(dateYear(relation.start_date)!/10)*10===start)) }
        case 'photo': return directoryPhotoIds.has(person.id)
        case 'no-photo': return !directoryPhotoIds.has(person.id)
        case 'no-birth-date': return !person.birth_date&&!person.birth_date_text
        case 'no-birthplace': return !person.birth_location_id
        case 'no-parent': return !relations.some(relation=>relation.relationship_type==='parent'&&relation.person_2_id===person.id&&relation.person_1_id)
        case 'incomplete': return !person.given_names.trim()||!person.surname.trim()||classifyLifeStatus(person as StatsPerson,statsEvents)==='unknown'
        default: return true
      }
    }
    const searchMatches = (person: Person) => [person.given_names, person.surname, ...person.maiden_or_previous_names, ...person.alternate_names].join(' ').toLocaleLowerCase().includes(term)
    return people.filter(person => matchesKind(person) && (directoryFilterKind === 'all' ? (!term || searchMatches(person)) : directoryFilterKind === 'search' ? searchMatches(person) : true))
  }, [people, query, directoryFilterKind, directoryEvents, directoryPhotoIds, relations])
  const parentsOf = (personId: string) => relations.filter((relation) => ['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_2_id === personId && relation.person_1_id).map((relation) => relation.person_1_id!)
  const childrenOf = (personId: string) => relations.filter((relation) => ['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_1_id === personId).map((relation) => relation.person_2_id)
  const siblingsOf = (personId: string) => new Set([...parentsOf(personId).flatMap((parentId) => childrenOf(parentId)), ...relations.filter((relation) => relation.relationship_type === 'sibling' && (relation.person_1_id === personId || relation.person_2_id === personId)).map((relation) => relation.person_1_id === personId ? relation.person_2_id : relation.person_1_id!)].filter((id) => id !== personId))
  const spousesOf = (personId: string) => relations.filter((relation) => ['spouse', 'partner'].includes(relation.relationship_type) && (relation.person_1_id === personId || relation.person_2_id === personId)).map((relation) => relation.person_1_id === personId ? relation.person_2_id : relation.person_1_id!).filter(Boolean)
  // The profile ID is the canonical archive identity. Deduplicate only repeated
  // rows for that same ID; same-name people remain separate profiles.
  const treePeople = useMemo(() => [...new Map(people.map((person) => [person.id, person])).values()], [people])
  const treePersonIds = useMemo(() => new Set(treePeople.map((person) => person.id)), [treePeople])
  const treeRelations = useMemo(() => relations.filter((relation) => treePersonIds.has(relation.person_2_id) && (!relation.person_1_id || treePersonIds.has(relation.person_1_id))), [relations, treePersonIds])
  const treeRelationIndex = useMemo(() => {
    const parents = new Map<string, string[]>(), biologicalParents = new Map<string, string[]>(), children = new Map<string, string[]>(), parentChildren = new Map<string, string[]>(), siblings = new Map<string, string[]>(), partners = new Map<string, string[]>()
    for (const relation of treeRelations) {
      if (['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_1_id) {
        parents.set(relation.person_2_id, [...(parents.get(relation.person_2_id) ?? []), relation.person_1_id])
        children.set(relation.person_1_id, [...(children.get(relation.person_1_id) ?? []), relation.person_2_id])
      }
      if (relation.relationship_type === 'parent' && relation.person_1_id) {
        biologicalParents.set(relation.person_2_id, [...(biologicalParents.get(relation.person_2_id) ?? []), relation.person_1_id])
        parentChildren.set(relation.person_1_id, [...(parentChildren.get(relation.person_1_id) ?? []), relation.person_2_id])
      }
      if (relation.relationship_type === 'sibling' && relation.person_1_id) {
        siblings.set(relation.person_1_id, [...(siblings.get(relation.person_1_id) ?? []), relation.person_2_id])
        siblings.set(relation.person_2_id, [...(siblings.get(relation.person_2_id) ?? []), relation.person_1_id])
      }
      if (['spouse','partner'].includes(relation.relationship_type) && relation.person_1_id) {
        partners.set(relation.person_1_id, [...(partners.get(relation.person_1_id) ?? []), relation.person_2_id])
        partners.set(relation.person_2_id, [...(partners.get(relation.person_2_id) ?? []), relation.person_1_id])
      }
    }
    return { parents, biologicalParents, children, parentChildren, siblings, partners }
  }, [treeRelations])
  const treeParentsOf = (personId: string) => treeRelationIndex.parents.get(personId) ?? []
  const treeChildrenOf = (personId: string) => treeRelationIndex.children.get(personId) ?? []
  const treeSiblingsOf = (personId: string) => new Set([
    ...treeRelationIndex.parents.get(personId)?.flatMap((parentId) => treeRelationIndex.parentChildren.get(parentId) ?? []) ?? [],
    ...(treeRelationIndex.siblings.get(personId) ?? []),
  ].filter((id) => id !== personId))
  const treeSelected = treePeople.find((person) => person.id === selectedId) ?? treePeople[0]
  const treePeopleById = useMemo(() => new Map(treePeople.map((person) => [person.id, person])), [treePeople])
  const treePersonContext = useMemo(() => Object.fromEntries(treePeople.map((person) => {
    const parents = treeRelationIndex.biologicalParents.get(person.id)?.map((id) => treePeopleById.get(id)).filter((candidate): candidate is Person => Boolean(candidate)) ?? []
    const partners = treeRelationIndex.partners.get(person.id)?.map((id) => treePeopleById.get(id)).filter((candidate): candidate is Person => Boolean(candidate)) ?? []
    if (parents.length) return [person.id, `Child of ${parents.map(displayName).join(' & ')}`]
    if (partners.length) return [person.id, `Partner of ${partners.map(displayName).join(' & ')}`]
    return [person.id, '']
  })), [treePeople, treePeopleById, treeRelationIndex])
  const displayedTreeDepth = treeDepth
  useEffect(() => {
    if (view === 'tree' && treePeople.length && !treePersonIds.has(selectedId)) setSelectedId(treePeople[0].id)
  }, [selectedId, setSelectedId, treePeople, treePersonIds, view])

  async function savePerson(e: FormEvent) {
    e.preventDefault(); if (!client || !familyId || !user || !isAdmin) return
    setError(''); setStatus('')
    const splitNames = (value: string) => [...new Set(value.split(/[\n,;]/).map((name) => name.trim()).filter(Boolean))]
    const payload = { given_names: form.given_names.trim(), surname: form.surname.trim(), maiden_or_previous_names: splitNames(form.maiden_or_previous_names), alternate_names: splitNames(form.alternate_names), birth_date: form.birth_date || null, birth_date_end: form.birth_date_end || null, birth_date_text: form.birth_date_text.trim() || null, birth_date_precision: form.birth_date_precision, death_date: form.death_date || null, death_date_end: form.death_date_end || null, death_date_text: form.death_date_text.trim() || null, death_date_precision: form.death_date_precision, living_status: form.living_status, biography: form.biography.trim(), residence_location_id: form.residence_location_id || null }
    const result = editingId ? await client.from('family_members').update(payload).eq('family_id', familyId).eq('id', editingId) : await client.from('family_members').insert({ ...payload, family_id: familyId, sensitivity: 'sensitive', moderation_status: 'approved', created_by: user.id })
    if (result.error) { setError('The record was not saved. The database policy may have rejected this change.'); return }
    invalidatePrivateSessionCache(); setStatus(editingId ? 'Profile updated.' : 'Profile added with restrictive privacy settings.'); setForm(emptyForm); setEditingId(''); setShowPersonEditor(false); await load()
  }
  async function saveRelationship(e: FormEvent) {
    e.preventDefault(); if (!client || !familyId || !user || !isAdmin) return
    const unknownParent = relationshipForm.type === 'unknown-parent'
    const { error: relationError } = await client.from('family_relationships').insert({ family_id: familyId, person_1_id: unknownParent ? null : relationshipForm.person1 || null, person_2_id: relationshipForm.person2, relationship_type: unknownParent ? 'parent' : relationshipForm.type, confidence: unknownParent ? 'unknown' : 'known', sensitivity: 'sensitive', moderation_status: 'approved', created_by: user.id })
    if (relationError) { setError('Relationship was not saved. Check that two different profiles are selected.'); return }
    invalidatePrivateSessionCache(); setStatus('Relationship added with sensitive privacy settings.'); setRelationshipForm({ type: 'parent', person1: '', person2: '' }); setShowRelationshipEditor(false); await load()
  }
  async function saveEvent(e: FormEvent) {
    e.preventDefault(); if (!client || !familyId || !user || !isAdmin) return
    const { data, error: eventError } = await client.from('family_events').insert({ family_id: familyId, event_type: eventForm.type, title: eventForm.title.trim(), description: eventForm.description.trim(), event_date: eventForm.date || null, event_date_text: eventForm.dateText.trim() || null, event_date_precision: eventForm.date ? 'exact' : eventForm.dateText ? 'approximate' : 'unknown', place_text: eventForm.place.trim() || null, sensitivity: 'sensitive', moderation_status: 'approved', created_by: user.id }).select('id').single()
    if (eventError || !data) { setError('Life event could not be saved.'); return }
    const { error: linkError } = await client.from('family_event_people').insert({ family_id: familyId, event_id: data.id, family_member_id: eventForm.person, role: 'principal' })
    if (linkError) { setError('The event was saved, but its profile link failed. Ask an administrator to review the event before retrying.'); return }
    invalidatePrivateSessionCache(); setStatus('Life event added.'); setEventForm({ person: '', type: 'birth', title: '', date: '', dateText: '', place: '', description: '' }); setShowEventEditor(false); await load()
  }
  function beginEdit(person: Person) {
    setEditingId(person.id); setShowPersonEditor(true); setForm({ given_names: person.given_names, surname: person.surname, maiden_or_previous_names: person.maiden_or_previous_names.join(', '), alternate_names: person.alternate_names.join(', '), birth_date: person.birth_date ?? '', birth_date_end: person.birth_date_end ?? '', birth_date_text: person.birth_date_text ?? '', birth_date_precision: person.birth_date_precision, death_date: person.death_date ?? '', death_date_end: person.death_date_end ?? '', death_date_text: person.death_date_text ?? '', death_date_precision: person.death_date_precision, living_status: person.living_status, biography: person.biography, residence_location_id: person.residence_location_id ?? '' })
    document.getElementById('person-editor')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  async function importFile(file?: File) {
    if (!file) return
    if (!isLoopbackImport()) { setError('For privacy, family GEDCOM files are only available in the loopback-only local archive environment. Nothing was read or sent. Start it with npm run dev:local-archive.'); return }
    setError(''); setStatus(''); setPreview(null); setFilename(file.name); setGedcomText(''); setStagedImport(null); setDuplicateResolutions({}); setImportConfirmed(false)
    if (file.name.toLocaleLowerCase() !== 'todd family tree.ged') { setError('Only the configured Ancestry family tree file is active. Other GEDCOM originals remain archived and are not imported.'); return }
    if (file.size > 10 * 1024 * 1024) { setError('For safety, preview files are limited to 10 MB.'); return }
    setImportBusy(true)
    try { const text = await file.text(); setGedcomText(text); setPreview(parseGedcom(text, existingImportPeople)) } catch { setError('This file could not be read as text.') } finally { setImportBusy(false) }
  }
  async function scanFamilyTrees() {
    if (!client || !isAdmin) return
    setTreeScanBusy(true); setError(''); setStatus('')
    try {
      const files = await scanLocalFamilyTrees(client)
      setTreeFiles(files)
      const pending = files.filter((file) => file.state === 'new' || file.state === 'modified').length
      setStatus(pending ? `Found ${pending} new or modified GEDCOM ${pending === 1 ? 'file' : 'files'} for review.` : 'No new or modified GEDCOM files were found in the local family archive.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The local family archive could not be scanned.') }
    finally { setTreeScanBusy(false) }
  }
  async function synchronizeFamilyTrees() {
    if (!client || !isAdmin) return
    setTreeScanBusy(true); setError(''); setStatus('Creating a local backup and synchronizing Ancestry changes…'); setTreeSyncSummary(null)
    try {
      const result = await syncLocalFamilyTrees(client)
      setTreeSyncSummary(result)
      const files = await scanLocalFamilyTrees(client)
      setTreeFiles(files)
      invalidatePrivateSessionCache()
      await load()
      setStatus(result.changed_files ? `Sync complete: ${result.new_individuals} new individuals, ${result.updated_individuals} updated individuals, ${result.updated_relationships} relationship changes, and ${result.new_events ?? 0} new life events.${result.issues ? ` ${result.issues} items need attention in Family Record Review.` : ''}` : (result.message ?? 'No new or modified GEDCOM files were found.'))
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Local Ancestry synchronization stopped safely.') }
    finally { setTreeScanBusy(false) }
  }
  async function previewFamilyTreeFile(file: LocalFamilyTreeFile) {
    if (!client) return
    setImportBusy(true); setError(''); setStatus(''); setStagedImport(null); setDuplicateResolutions({}); setImportConfirmed(false)
    try {
      const result = await readLocalFamilyTree(client, file)
      setFilename(result.filename); setGedcomText(result.gedcomText); setPreview(parseGedcom(result.gedcomText, existingImportPeople))
      document.querySelector('.import-workspace')?.scrollIntoView({ behavior:'smooth', block:'start' })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The local GEDCOM could not be previewed.') }
    finally { setImportBusy(false) }
  }
  async function stageImport() {
    if (!isLoopbackImport()) { setError('Import is blocked because Supabase is not loopback-only.'); return }
    if (!client || !familyId || !filename || !preview || preview.errors.length || !importConfirmed) return
    setImportBusy(true); setError(''); setStatus('')
    let backup: { path:string; bytes:number; sha256:string }
    try { backup=await backupLocalFamilyTreeDatabase(client) }
    catch (cause) { setImportBusy(false); setError(cause instanceof Error ? cause.message : 'A verified local database backup is required before staging.'); return }
    const { data, error: invokeError } = await client.functions.invoke('import-family-gedcom', { body: { action: 'preview', family_id: familyId, source_filename: filename, gedcom_text: gedcomText } })
    setImportBusy(false)
    if (invokeError || data?.error) { setError(data?.error ?? 'Secure staging is unavailable. Confirm the Phase 3 and Phase 4C migrations and local Edge Function are running.'); return }
    const stableXrefMatches = (data.stable_xref_matches ?? {}) as Record<string,string>
    const next = { id: data.import_id as string, duplicateFile: Boolean(data.duplicate_file), status: String(data.status ?? 'preview'), duplicates: (data.duplicates ?? []) as ImportDuplicate[], stableXrefMatches, profileUpdatePreview:(data.profile_update_preview ?? {profiles_to_update:0,manual_field_conflicts:0}) as {profiles_to_update:number;manual_field_conflicts:number} }
    setStagedImport(next); setDuplicateResolutions(stableXrefMatches); setStatus(next.duplicateFile ? 'This exact file hash has already been staged or imported; duplicate commit is blocked.' : `Backup verified at ${backup.path} · SHA-256 ${backup.sha256}. Staged preview is ready. Stable source identifiers are preselected; review every name-based candidate before committing.`)
    await load()
  }
  async function commitImport() {
    if (!isLoopbackImport()) { setError('Commit is blocked because Supabase is not loopback-only.'); return }
    if (!client || !familyId || !stagedImport || stagedImport.duplicateFile) return
    if (stagedImport.duplicates.some((duplicate) => !duplicateResolutions[duplicate.xref])) { setError('Resolve every possible existing person before commit.'); return }
    setImportBusy(true); setError(''); setStatus('')
    const { data, error: invokeError } = await client.functions.invoke('import-family-gedcom', { body: { action: 'commit', family_id: familyId, import_id: stagedImport.id, duplicate_resolutions: duplicateResolutions } })
    setImportBusy(false)
    if (invokeError || data?.error) { setError(data?.error ?? 'Import commit failed. No genuine family data has been imported.'); return }
    invalidatePrivateSessionCache(); setStatus(`Local GEDCOM sync committed. Added ${data.result?.created_members ?? 0} people; updated ${data.updated_profiles ?? 0} profiles from unchanged source-controlled fields; left ${data.conflicting_fields_left_unchanged ?? 0} manual edits untouched; added ${data.added_events_for_existing_profiles ?? 0} events to matched profiles; consolidated ${data.consolidated_duplicate_events ?? 0} exact duplicate events; flagged ${data.conflicting_event_dates ?? 0} event date conflicts for Family Record Review.${data.completion_warnings?.length ? ` ${data.completion_warnings.length} additional item(s) need review.` : ''}`); setStagedImport(null); setPreview(null); setFilename(''); setGedcomText(''); await load()
  }
  async function rollbackImport(importId: string) {
    if (!client || !familyId || !window.confirm('Roll back only the records created by this GEDCOM import?')) return
    setImportBusy(true); setError(''); setStatus('')
    const { data, error: invokeError } = await client.functions.invoke('import-family-gedcom', { body: { action: 'rollback', family_id: familyId, import_id: importId } })
    setImportBusy(false)
    if (invokeError || data?.error) { setError(data?.error ?? 'Rollback was blocked. Review any family links added after this import.'); return }
    invalidatePrivateSessionCache()
    setStatus('Importer-created records were rolled back; import history was retained.'); await load()
  }

  return <section className="archive-page">
    {view !== 'profile' && <div className="archive-heading"><div><p className="eyebrow">Family archive · Scottish branches</p><h1>{view === 'tree' ? 'Family tree' : view === 'directory' ? 'Family members' : 'GEDCOM import preview'}</h1><p>{view === 'tree' ? 'Follow parent, child and partner connections through the generations.' : view === 'directory' ? 'Search the family archive and open individual profiles.' : 'Review a local file before any records are written.'}</p></div><div className="archive-heading-actions">{(view === 'tree' || view === 'directory') && effectiveRole !== 'read_only' && <button type="button" className="archive-quiet-action" onClick={() => onNavigate('family-member-requests')}>Add a Missing Relative</button>}{view !== 'import' && isAdmin && <button className="archive-quiet-action" onClick={() => onNavigate('administration')}>Administration ↗</button>}</div></div>}
    {view === 'profile' && <><div className="archive-profile-toolbar"><button type="button" className="archive-quiet-action" onClick={() => window.history.state?.previousRoute ? window.history.back() : onNavigate('family-members')}>← Back</button><button type="button" className="archive-quiet-action" onClick={() => onNavigate('family-tree')}>View in family tree ↗</button></div>{loading ? <p className="archive-empty">Loading family profile…</p> : selected ? <Profile person={selected} all={people} residences={residences} parents={parentsOf(selected.id)} children={childrenOf(selected.id)} siblings={[...siblingsOf(selected.id)]} relationships={relations} spouses={spousesOf(selected.id)} spouseStatuses={Object.fromEntries(spousesOf(selected.id).map((id) => [id, maritalStatusForPair(selected.id, id, sourceFamilyGroups, treeRelations)]))} events={events} client={client} familyId={familyId} mediaSessionScope={`${user?.id ?? 'signed-out'}:${actualRole}:${effectiveRole}`} isAdmin={isAdmin} onSelect={openPersonProfile} onOpenMedia={onOpenMedia} onProfileUpdated={() => { invalidatePrivateSessionCache(); void load() }} onProfilePhotoChange={(url) => setProfilePhotos((current) => ({ ...current, [selected.id]: url ?? '' }))} onNavigate={onNavigate} /> : <div className="archive-empty"><h2>Profile unavailable</h2><p>This family record is not visible in the current archive session.</p></div>}</>}
    {error && <p className="archive-alert" role="alert">{error}</p>}{status && <p className="archive-status" role="status">{status}</p>}
    {view === 'tree' && <>
      <div className="tree-toolbar"><p>Unified family tree · select a person to refocus the tree or use View Profile for their full profile.</p><PersonAutocomplete people={treePeople} selectedId={treeSelected?.id ?? ''} photoByPerson={profilePhotos} contextByPerson={treePersonContext} onSelect={setSelectedId} /><label>View<select aria-label="Family tree view" value={treeMode} onChange={(e) => setTreeMode(e.target.value as typeof treeMode)}><option value="extended">Full family tree</option><option value="ancestors">Ancestors</option><option value="descendants">Descendants</option><option value="immediate">Immediate family</option></select></label><label>Generations<select aria-label="Generations each way" value={treeDepth} onChange={(e) => setTreeDepth(Number(e.target.value))}>{[1,2,3,4,5,6,7,8,9,10].map((count) => <option key={count} value={count}>{count}</option>)}</select></label><button onClick={() => onNavigate('family-members')}>Family directory ↗</button></div>
      {loading ? <p className="archive-empty">Loading approved family records…</p> : !treePeople.length ? <div className="archive-empty"><span>♧</span><h2>No family records available</h2><p>Check the local archive and approved family records.</p></div> : <TreeDiagram people={treePeople} relations={treeRelations} sourceFamilyGroups={sourceFamilyGroups} selected={treeSelected} depth={displayedTreeDepth} mode={treeMode} fitKey={`todd-tree:${treeSelected?.id ?? 'none'}:${treeMode}:${displayedTreeDepth}`} parentsOf={treeParentsOf} childrenOf={treeChildrenOf} siblingsOf={(id) => [...treeSiblingsOf(id)]} photoByPerson={profilePhotos} onSelect={setSelectedId} onOpenProfile={openTreeProfile} />}
    </>}
    {view === 'directory' && <>
      {isAdmin && <div className="directory-admin-actions" aria-label="Family record administration">
        <button type="button" className="archive-quiet-action" aria-expanded={showPersonEditor} onClick={() => { if (showPersonEditor) { setShowPersonEditor(false); setEditingId(''); setForm(emptyForm) } else { setEditingId(''); setForm(emptyForm); setShowPersonEditor(true) } }}>{showPersonEditor ? 'Close profile form' : 'Add a Family Profile'}</button>
        <button type="button" className="archive-quiet-action" aria-expanded={showRelationshipEditor} onClick={() => setShowRelationshipEditor(value => !value)}>{showRelationshipEditor ? 'Close relationship form' : 'Add a Family Relationship'}</button>
        <button type="button" className="archive-quiet-action" aria-expanded={showEventEditor} onClick={() => setShowEventEditor(value => !value)}>{showEventEditor ? 'Close life event form' : 'Add a Life Event'}</button>
      </div>}
      {isAdmin && showPersonEditor && <form className="archive-editor" id="person-editor" onSubmit={(e) => void savePerson(e)}><div className="archive-editor-title"><div><p className="eyebrow">Administrator tools</p><h2>{editingId ? 'Edit family profile' : 'Add a family profile'}</h2></div><button type="button" className="archive-text-action" onClick={() => { setShowPersonEditor(false); setEditingId(''); setForm(emptyForm) }}>Close</button></div><p>Family archive people are separate from website login accounts. New profiles default to sensitive and unknown living status.</p><div className="archive-form-grid"><label>Given names<input required value={form.given_names} onChange={(e) => setForm({ ...form, given_names: e.target.value })} /></label><label>Surname<input required value={form.surname} onChange={(e) => setForm({ ...form, surname: e.target.value })} /></label><label>Maiden or previous names<input value={form.maiden_or_previous_names} onChange={(e) => setForm({ ...form, maiden_or_previous_names: e.target.value })} placeholder="Separate names with commas" /></label><label>Alternative names<input value={form.alternate_names} onChange={(e) => setForm({ ...form, alternate_names: e.target.value })} placeholder="Also searched in the directory" /></label><label>Birth date<input type="date" value={form.birth_date} onChange={(e) => setForm({ ...form, birth_date: e.target.value, birth_date_precision: e.target.value ? 'exact' : 'unknown' })} /></label><label>Birth date end<input type="date" value={form.birth_date_end} onChange={(e) => setForm({ ...form, birth_date_end: e.target.value, birth_date_precision: e.target.value ? 'between' : form.birth_date_precision })} /></label><label>Birth date note<input placeholder="e.g. About 1900" value={form.birth_date_text} onChange={(e) => setForm({ ...form, birth_date_text: e.target.value })} /></label><label>Birth precision<select value={form.birth_date_precision} onChange={(e) => setForm({ ...form, birth_date_precision: e.target.value })}>{['unknown','exact','approximate','before','after','between','year','month'].map((item) => <option key={item}>{item}</option>)}</select></label><label>Death date<input type="date" value={form.death_date} onChange={(e) => setForm({ ...form, death_date: e.target.value, death_date_precision: e.target.value ? 'exact' : 'unknown' })} /></label><label>Death date end<input type="date" value={form.death_date_end} onChange={(e) => setForm({ ...form, death_date_end: e.target.value, death_date_precision: e.target.value ? 'between' : form.death_date_precision })} /></label><label>Death date note<input placeholder="Optional date detail" value={form.death_date_text} onChange={(e) => setForm({ ...form, death_date_text: e.target.value })} /></label><label>Living status<select value={form.living_status} onChange={(e) => setForm({ ...form, living_status: e.target.value })}><option value="unknown">Unknown (private)</option><option value="living">Living (private)</option><option value="deceased">Deceased</option></select></label><fieldset className="archive-wide archive-location-fieldset"><legend>Family location</legend><p>Use current residence for living members or last known residence for deceased members. Do not use a birth or death place as a substitute.</p><label>{form.living_status === 'deceased' ? 'Last known residence' : form.living_status === 'living' ? 'Current residence' : 'Residence (living status unknown)'}<select value={form.residence_location_id} onChange={(e) => setForm({ ...form, residence_location_id: e.target.value })}><option value="">No residence recorded</option>{residences.filter((place) => place.location_kind === 'residence' && place.moderation_status === 'approved').map((place) => <option key={place.id} value={place.id}>{[place.label, place.region, place.country].filter(Boolean).join(', ')}{place.sensitivity === 'sensitive' ? ' · administrator only' : ''}</option>)}</select></label><small>To add a city, region, country or map position, use Administration → Family Locations.</small></fieldset><label className="archive-wide">Biography<textarea rows={3} value={form.biography} onChange={(e) => setForm({ ...form, biography: e.target.value })} /></label></div><button className="archive-primary">{editingId ? 'Save profile' : 'Add profile'}</button></form>}
      {isAdmin && showRelationshipEditor && <form className="archive-editor" onSubmit={(e) => void saveRelationship(e)}><div className="archive-editor-title"><div><p className="eyebrow">Connections</p><h2>Add a family relationship</h2></div><button type="button" className="archive-text-action" onClick={() => setShowRelationshipEditor(false)}>Close</button></div><div className="archive-form-grid"><label>Relationship<select value={relationshipForm.type} onChange={(e) => setRelationshipForm({ ...relationshipForm, type: e.target.value })}><option value="parent">Parent of</option><option value="step_parent">Step-parent of</option><option value="adoptive_parent">Adoptive parent of</option><option value="guardian">Guardian of</option><option value="spouse">Spouse of</option><option value="partner">Partner of</option><option value="unknown-parent">Unknown parent of</option></select></label>{relationshipForm.type !== 'unknown-parent' && <label>First person<select required value={relationshipForm.person1} onChange={(e) => setRelationshipForm({ ...relationshipForm, person1: e.target.value })}><option value="">Choose profile</option>{people.map((p) => <option key={p.id} value={p.id}>{p.given_names} {p.surname}</option>)}</select></label>}<label>{relationshipForm.type.includes('parent') ? 'Child' : 'Second person'}<select required value={relationshipForm.person2} onChange={(e) => setRelationshipForm({ ...relationshipForm, person2: e.target.value })}><option value="">Choose profile</option>{people.map((p) => <option key={p.id} value={p.id}>{p.given_names} {p.surname}</option>)}</select></label></div><button className="archive-primary">Save relationship</button></form>}
      {isAdmin && showEventEditor && <form className="archive-editor" onSubmit={(e) => void saveEvent(e)}><div className="archive-editor-title"><div><p className="eyebrow">Birth · marriage · death · milestones</p><h2>Add a life event</h2></div><button type="button" className="archive-text-action" onClick={() => setShowEventEditor(false)}>Close</button></div><div className="archive-form-grid"><label>Event type<select value={eventForm.type} onChange={(e) => setEventForm({ ...eventForm, type: e.target.value })}>{['birth','marriage','partnership','divorce','death','residence','education','occupation','military_service','migration','achievement','other'].map((type) => <option key={type}>{type}</option>)}</select></label><label>Linked person<select required value={eventForm.person} onChange={(e) => setEventForm({ ...eventForm, person: e.target.value })}><option value="">Choose profile</option>{people.map((p) => <option key={p.id} value={p.id}>{p.given_names} {p.surname}</option>)}</select></label><label>Title<input required value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} /></label><label>Date<input type="date" value={eventForm.date} onChange={(e) => setEventForm({ ...eventForm, date: e.target.value })} /></label><label>Date note<input placeholder="Approximate or incomplete date" value={eventForm.dateText} onChange={(e) => setEventForm({ ...eventForm, dateText: e.target.value })} /></label><label>Place<input value={eventForm.place} onChange={(e) => setEventForm({ ...eventForm, place: e.target.value })} /></label><label className="archive-wide">Details<textarea rows={2} value={eventForm.description} onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })} /></label></div><button className="archive-primary">Save event</button></form>}
      <div className="directory-controls"><label className="directory-search"><span>⌕</span><input aria-label="Search family members" placeholder="Search names…" value={query} onChange={(e) => { setQuery(e.target.value); if (directoryFilterKind !== 'all') setDirectoryFilterKind('search') }} /></label><span>{filtered.length} {filtered.length === 1 ? 'record' : 'records'}</span>{(query || directoryFilterKind !== 'all') && <button type="button" className="archive-quiet-action" onClick={() => { setQuery(''); setDirectoryFilterKind('all'); try { window.sessionStorage.removeItem('todd-family-statistics-filter'); window.sessionStorage.removeItem('todd-family-statistics-filter-kind') } catch { /* The directory stays searchable. */ } }}>Clear filter</button>}</div>
      {loading ? <p className="archive-empty">Loading family directory…</p> : <div className="directory-grid">{filtered.map((person) => <article key={person.id} data-person-id={person.id} className={`directory-card ${selectedId === person.id ? 'is-selected' : ''}`}><button className="directory-open" aria-label={`Open profile for ${displayName(person)}`} onClick={() => openPersonProfile(person.id)}><span className="tree-avatar">{profilePhotos[person.id] ? <img src={profilePhotos[person.id]} alt="" loading="lazy" /> : personInitials(person)}</span><span className="directory-info"><strong>{displayName(person)}</strong><small>{displayDate(person.birth_date, person.birth_date_text, person.birth_date_precision, person.birth_date_end)}{person.death_date || person.death_date_end || person.death_date_text ? ` – ${displayDate(person.death_date, person.death_date_text, person.death_date_precision, person.death_date_end)}` : ''}</small></span></button>{isAdmin && <button className="archive-edit-link" onClick={() => beginEdit(person)}>Edit</button>}</article>)}{!filtered.length && <div className="archive-empty"><span>◉</span><h2>{query ? 'No matching names' : 'No visible profiles yet'}</h2><p>{query ? 'Try another spelling or clear your search.' : 'Records only appear here when the archive policies allow this account to see them.'}</p></div>}</div>}
    </>}
    {view === 'import' && <div className="import-workspace">
      <div className="import-privacy"><strong>Local archive · loopback only</strong><p>The file stays within this computer. Preview validation runs in this browser; staging and commit use only the loopback Supabase service. No media is uploaded. Possible duplicate names remain separate unless you explicitly resolve them.</p></div>
      {isAdmin && localArchiveSyncEnabled() && <section className="import-results" aria-label="Synchronize family trees"><div className="archive-editor-title"><div><p className="eyebrow">Local family archive</p><h2>Sync Family Trees</h2></div><button type="button" className="archive-primary" onClick={() => void synchronizeFamilyTrees()} disabled={treeScanBusy || importBusy}>{treeScanBusy ? 'Backing up and syncing…' : 'Sync Family Trees'}</button></div><p className="admin-hint">The configured Ancestry family tree GEDCOM is the sole authoritative genealogy source. Sync checks that source, backs up the local database, and automatically reconciles safe updates. Other source originals remain archived unchanged. Website content and manually created profiles are preserved; only genuine identity ambiguities remain in Family Record Review.</p>{treeSyncSummary && <div className="import-summary" role="status"><div><strong>{treeSyncSummary.new_individuals}</strong><small>new individuals</small></div><div><strong>{treeSyncSummary.updated_individuals}</strong><small>profiles updated</small></div><div><strong>{treeSyncSummary.duplicate_profiles_reconciled ?? 0}</strong><small>confirmed duplicates reconciled</small></div><div><strong>{treeSyncSummary.updated_relationships}</strong><small>relationship changes</small></div><div><strong>{treeSyncSummary.historical_information_corrected ?? 0}</strong><small>historical corrections</small></div><div><strong>{treeSyncSummary.manually_created_profiles_preserved ?? 0}</strong><small>manual profiles preserved</small></div><div><strong>{treeSyncSummary.issues}</strong><small>genuine issues for review</small></div></div>}<button type="button" className="archive-quiet-action" onClick={() => void scanFamilyTrees()} disabled={treeScanBusy}>{treeScanBusy ? 'Checking…' : 'Scan without syncing'}</button>{treeFiles.map((file) => <article className="import-history-row" key={`${file.relativePath}:${file.sha256 ?? file.sizeBytes}`}><div><strong>{file.relativePath}</strong><small>{file.state === 'too_large' ? 'Over 10 MB · cannot sync' : `${file.state === 'new' ? 'New' : file.state === 'modified' ? 'Modified since last sync' : 'Already synchronized'} · ${(file.sizeBytes / 1024).toFixed(1)} KB · ${new Date(file.modifiedAt).toLocaleString()}`}</small></div>{file.state !== 'too_large' && file.state !== 'imported' && <button type="button" className="archive-edit-link" disabled={importBusy || treeScanBusy} onClick={() => void previewFamilyTreeFile(file)}>Preview file</button>}</article>)}{!treeFiles.length && <p className="profile-muted">Only the configured Ancestry family tree GEDCOM is synchronized; other source originals remain archived unchanged.</p>}</section>}
      <label className="gedcom-drop"><input type="file" accept=".ged,.gedcom,text/plain" onChange={(e) => void importFile(e.target.files?.[0])} /><span>⇧</span><strong>{importBusy ? 'Reading local file…' : 'Choose a local GEDCOM file'}</strong><small>GEDCOM 5.5/5.5.1 · Maximum 10 MB</small><em>{filename || 'No file selected'}</em></label>
      {preview && <div className="import-results"><div className="import-summary"><div><strong>{preview.people.length}</strong><small>individuals</small></div><div><strong>{preview.families.length}</strong><small>family groups</small></div><div><strong>{preview.errors.length}</strong><small>validation errors</small></div><div><strong>{preview.duplicates.length}</strong><small>possible local matches</small></div></div><h2>Local import preview</h2><p className="admin-hint">No data has been staged or committed yet. Review parsed relationships, dates, notes, citations, and possible matches. Matching names are never merged automatically.</p>{preview.errors.length > 0 && <section className="import-message import-error"><h3>Validation errors</h3><ul>{preview.errors.map((item, i) => <li key={i}>{item}</li>)}</ul></section>}{preview.warnings.length > 0 && <section className="import-message"><h3>Review warnings</h3><ul>{preview.warnings.map((item, i) => <li key={i}>{item}</li>)}</ul></section>}{preview.duplicates.length > 0 && <section className="import-message import-warn"><h3>Possible existing matches</h3><ul>{preview.duplicates.map((item) => <li key={item.incoming}>{item.incoming} may match “{item.existing}”. No records are merged automatically.</li>)}</ul></section>}<div className="import-people">{preview.people.map((person) => <article key={person.xref}><span className="record-monogram">{person.givenNames[0] ?? '?'}{person.surname[0] ?? ''}</span><div><strong>{person.givenNames} {person.surname || '(surname unknown)'}</strong><small>{person.xref} · Born {person.birth?.rawDate || 'unknown'}{person.birth?.place ? ` · ${person.birth.place}` : ''}</small><small>{person.familiesAsSpouse.length} spouse family groups · {person.familyAsChild.length} parent family groups · {person.sources.length} citations · {person.media.length} media refs</small></div></article>)}</div><label className="import-confirm"><input type="checkbox" checked={importConfirmed} onChange={(e) => setImportConfirmed(e.target.checked)} /> I reviewed this local preview. Potential matches must be individually reviewed before the update is committed.</label><button className="archive-primary" disabled={importBusy || preview.errors.length > 0 || !importConfirmed} onClick={() => void stageImport()}>{importBusy ? 'Staging…' : 'Stage reviewed local sync'}</button></div>}
      {stagedImport && <section className="import-results"><h2>Secure preview {stagedImport.duplicateFile ? 'already exists' : 'ready for review'}</h2><p className="admin-hint">Import ID {stagedImport.id} · status {stagedImport.status}. Exact original GEDCOM identifiers are preselected. Name-based candidates require your review; no profile is merged automatically. Duplicate file hashes cannot be committed a second time.</p><div className="import-summary"><div><strong>{stagedImport.profileUpdatePreview.profiles_to_update}</strong><small>source-safe profile updates</small></div><div><strong>{stagedImport.profileUpdatePreview.manual_field_conflicts}</strong><small>manual fields preserved</small></div><div><strong>{stagedImport.duplicates.length}</strong><small>identity resolutions</small></div></div>{stagedImport.duplicates.map((duplicate) => <label className="archive-form-grid import-duplicate" key={duplicate.xref}>Resolve {duplicate.xref}{stagedImport.stableXrefMatches[duplicate.xref] && <small>Matched to the earlier profile using its original GEDCOM identifier.</small>}<select value={duplicateResolutions[duplicate.xref] ?? ''} onChange={(e) => setDuplicateResolutions({ ...duplicateResolutions, [duplicate.xref]: e.target.value })}><option value="">Choose after reviewing</option>{duplicate.candidates.map((person) => <option key={person.id} value={person.id}>{person.given_names} {person.surname}{person.birth_date ? ` · ${person.birth_date}` : ''}</option>)}<option value="separate">Keep as a separate profile (reviewed)</option></select></label>)}<button className="archive-primary" disabled={importBusy || stagedImport.duplicateFile || stagedImport.status !== 'preview' || stagedImport.duplicates.some((duplicate)=>!duplicateResolutions[duplicate.xref])} onClick={() => void commitImport()}>{importBusy ? 'Committing…' : 'Approve and commit local sync'}</button></section>}
      <section className="import-results"><h2>Import history</h2>{loading ? <p>Loading import history…</p> : importHistory.length ? importHistory.map((item) => <article className="import-history-row" key={item.id}><div><strong>{item.source_filename}</strong><small>{item.status} · {new Date(item.created_at).toLocaleString()} · {item.id}</small></div>{item.status === 'committed' && <button className="archive-edit-link" disabled={importBusy} onClick={() => void rollbackImport(item.id)}>Rollback</button>}</article>) : <p className="profile-muted">No GEDCOM imports have been staged.</p>}</section>
    </div>}
  </section>
}

function Profile({ person, all, residences, parents, children, siblings, relationships, spouses, spouseStatuses, events, client, familyId, mediaSessionScope, isAdmin, onSelect, onOpenMedia, onProfileUpdated, onProfilePhotoChange, onNavigate }: { person: Person; all: Person[]; residences: Residence[]; parents: string[]; children: string[]; siblings: string[]; relationships: Relation[]; spouses: string[]; spouseStatuses: Record<string, MaritalStatus>; events: Event[]; client: ReturnType<typeof useAuth>['client']; familyId?: string; mediaSessionScope: string; isAdmin: boolean; onSelect: (id: string) => void; onOpenMedia: (id: string, associatedPhotoIds?: string[]) => void; onProfileUpdated: () => void; onProfilePhotoChange: (url: string | null) => void; onNavigate: (page: string) => void }) {
  const { user: currentUser } = useAuth()
  const [linkedMedia, setLinkedMedia] = useState<Array<{ id: string; title: string; story: string; kind: string; url?: string; profile: boolean }>>([])
  const [linkedStories, setLinkedStories] = useState<Array<{id:string;title:string;body:string;story_date:string|null;story_date_text:string|null;place_text:string|null}>>([])
  const [availableMedia, setAvailableMedia] = useState<Array<{ id: string; title: string; kind: string; url?: string; tags: string[]; people: string[]; searchNames: string[]; filename: string; filenameExact: boolean }>>([])
  const [photoPickerOpen, setPhotoPickerOpen] = useState(false)
  const [photoSearch, setPhotoSearch] = useState('')
  const [photoFilter, setPhotoFilter] = useState<'all'|'tagged'|'untagged'>('all')
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([])
  const [photoSaveBusy, setPhotoSaveBusy] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [eventMedia, setEventMedia] = useState<Record<string, Array<{ id: string; title: string; url?: string }>>>({})
  const [mediaState, setMediaState] = useState<'loading'|'ready'|'error'>('loading')
  const [editingProfile, setEditingProfile] = useState(false)
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileMessage, setProfileMessage] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileDraft, setProfileDraft] = useState({ given_names: person.given_names, surname: person.surname, maiden_or_previous_names: person.maiden_or_previous_names.join(', '), alternate_names: person.alternate_names.join(', '), birth_date: person.birth_date ?? '', birth_date_end: person.birth_date_end ?? '', birth_date_text: person.birth_date_text ?? '', birth_date_precision: person.birth_date_precision, death_date: person.death_date ?? '', death_date_end: person.death_date_end ?? '', death_date_text: person.death_date_text ?? '', death_date_precision: person.death_date_precision, living_status: person.living_status, biography: person.biography ?? '', residence_location_id: person.residence_location_id ?? '' })
  const currentResidence = residences.find((item) => item.id === person.residence_location_id)
  const [residenceDraft, setResidenceDraft] = useState<ResidenceDraft>(() => residenceDraftFromRecord(currentResidence))
  const loadedForPerson = useRef<string | null>(null)
  useEffect(() => {
    let active = true
    async function loadMedia() {
      if (!client || !familyId) { setLinkedMedia([]); setEventMedia({}); setMediaState('ready'); return }
      if (loadedForPerson.current !== person.id) setMediaState('loading')
      const eventIds = events.map((event) => event.id)
      const [peopleResult, profileResult, eventResult, availableResult] = await Promise.all([
        client.from('family_media_people').select('media_id,family_media_references!inner(id,title,media_kind,historical_story,thumbnail_object_path)').eq('family_id', familyId).eq('family_member_id', person.id),
        client.from('family_member_profile_media').select('media_id,family_media_references!inner(thumbnail_object_path)').eq('family_id', familyId).eq('family_member_id', person.id).maybeSingle(),
        eventIds.length ? client.from('family_media_events').select('event_id,media_id,family_media_references!inner(id,title,thumbnail_object_path)').eq('family_id', familyId).in('event_id', eventIds) : Promise.resolve({ data: [], error: null }),
        client.from('family_media_references').select('id,title,media_kind,historical_story,object_path,thumbnail_object_path,original_filename').eq('family_id', familyId).eq('media_kind', 'photo').order('created_at', { ascending: false }),
      ])
      if (peopleResult.error || profileResult.error || eventResult.error || availableResult.error) { if (active && loadedForPerson.current !== person.id) setMediaState('error'); return }
      try {
        const mediaRows = (peopleResult.data ?? []).map((row: any) => row.family_media_references)
        const profileId = profileResult.data?.media_id
        const eventRows = eventResult.data ?? []
        const eventMediaRows = eventRows.map((row: any) => ({ eventId: row.event_id, media: row.family_media_references }))
        const availableIds = (availableResult.data ?? []).map((row: any) => row.id)
        const [tagResult, associationResult] = await Promise.all([
          availableIds.length ? client.from('family_media_tag_reviews').select('media_id,tag_text').eq('family_id', familyId).in('media_id', availableIds) : Promise.resolve({ data: [], error: null }),
          availableIds.length ? client.from('family_media_people').select('media_id,family_member_id').eq('family_id', familyId).in('media_id', availableIds) : Promise.resolve({ data: [], error: null }),
        ])
        const tagsByMedia = new Map<string, string[]>()
        for (const tag of tagResult.data ?? []) tagsByMedia.set(tag.media_id, [...(tagsByMedia.get(tag.media_id) ?? []), tag.tag_text])
        const namesByMedia = new Map<string, string[]>()
        const searchNamesByMedia = new Map<string, string[]>()
        for (const association of associationResult.data ?? []) {
          const taggedPerson = all.find((entry) => entry.id === association.family_member_id)
          if (taggedPerson) {
            namesByMedia.set(association.media_id, [...(namesByMedia.get(association.media_id) ?? []), displayName(taggedPerson)])
            searchNamesByMedia.set(association.media_id, [...(searchNamesByMedia.get(association.media_id) ?? []), displayName(taggedPerson), ...taggedPerson.maiden_or_previous_names, ...taggedPerson.alternate_names])
          }
        }
        const uniqueRows = [...new Map([...(availableResult.data ?? []), ...mediaRows, ...eventMediaRows.map((entry: any) => entry.media)].map((row: any) => [row.id, row])).values()]
        const thumbnailUrls = uniqueRows.length ? await createCachedFamilyMediaThumbnailUrlMaps(client, familyId, uniqueRows.map((row: any) => row.id), mediaSessionScope) : {}
        const displayUrls = thumbnailUrls as Record<string, string | undefined>
        const withUrls = mediaRows.map((row: any) => ({ id: row.id, title: row.title, story: row.historical_story ?? '', kind: row.media_kind, url: displayUrls[row.id], profile: row.id === profileId }))
        const availableWithUrls = (availableResult.data ?? []).filter((row: any) => row.media_kind === 'photo').map((row: any) => ({ id: row.id, title: row.title || 'Untitled archive item', kind: row.media_kind, url: displayUrls[row.id], tags: tagsByMedia.get(row.id) ?? [], people: namesByMedia.get(row.id) ?? [], searchNames: searchNamesByMedia.get(row.id) ?? [], filename: row.original_filename || `${row.title || 'Untitled'}${String(row.object_path ?? '').match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? ''}`, filenameExact: Boolean(row.original_filename) }))
        const eventMap: Record<string, Array<{ id: string; title: string; url?: string }>> = {}
        for (const eventId of eventIds) {
          const rows = eventMediaRows.filter((row: any) => row.eventId === eventId).map((row: any) => row.media)
          eventMap[eventId] = rows.map((row: any) => ({ id: row.id, title: row.title, url: displayUrls[row.id] }))
        }
        if (active) { setLinkedMedia(withUrls); setAvailableMedia(availableWithUrls); setEventMedia(eventMap); loadedForPerson.current = person.id; setMediaState('ready') }
      } catch { if (active && loadedForPerson.current !== person.id) setMediaState('error') }
    }
    void loadMedia()
    return () => { active = false }
  }, [client, familyId, mediaSessionScope, person.id, events])
  const profilePhoto = linkedMedia.find((media) => media.profile) ?? linkedMedia.find((media) => media.kind === 'photo')
  async function togglePhotoPicker() {
    if (photoPickerOpen) { setPhotoPickerOpen(false); return }
    setSelectedPhotoIds(linkedMedia.filter((item) => item.kind === 'photo').map((item) => item.id))
    setPhotoPickerOpen(true)
    if (client && familyId && availableMedia.length) {
      void createCachedFamilyMediaThumbnailUrlMaps(client, familyId, availableMedia.map((item) => item.id), mediaSessionScope).then((urls) => {
        setAvailableMedia((current) => current.map((item) => ({ ...item, url: urls[item.id] })))
      }).catch(() => { /* The current preview list remains visible if renewal fails. */ })
    }
  }
  async function setPrimary(media: { id: string; url?: string } | null) {
    if (!client || !familyId || !isAdmin) return
    setPhotoError('')
    const result = media
      ? await client.from('family_member_profile_media').upsert({ family_id: familyId, family_member_id: person.id, media_id: media.id, updated_by: currentUser?.id }, { onConflict: 'family_id,family_member_id' })
      : await client.from('family_member_profile_media').delete().eq('family_id', familyId).eq('family_member_id', person.id)
    if (result.error) { setPhotoError('The primary photograph change was rejected by the local archive policy.'); return }
    setLinkedMedia((current) => current.map((entry) => ({ ...entry, profile: entry.id === media?.id })))
    onProfilePhotoChange(media?.url ?? null)
  }
  async function toggleLinked(media: { id: string; title: string; story: string; kind: string; url?: string; profile: boolean }, linked: boolean) {
    if (!client || !familyId || !isAdmin) return
    setPhotoError('')
    const result = linked
      ? await client.from('family_media_people').upsert({ family_id: familyId, media_id: media.id, family_member_id: person.id, role: 'depicted' }, { onConflict: 'media_id,family_member_id', ignoreDuplicates: true })
      : await client.from('family_media_people').delete().eq('family_id', familyId).eq('media_id', media.id).eq('family_member_id', person.id)
    if (result.error) { setPhotoError('The person tag could not be saved.'); return }
    if (linked) setLinkedMedia((current) => current.some((entry) => entry.id === media.id) ? current : [...current, { ...media, profile: false }])
    else { setLinkedMedia((current) => current.filter((entry) => entry.id !== media.id || entry.profile)); if (media.profile) await setPrimary(null) }
  }
  const relationshipLabel = (value: string) => ({ parent: 'Parent', step_parent: 'Step-parent', adoptive_parent: 'Adoptive parent', guardian: 'Guardian', spouse: 'Spouse', partner: 'Partner', sibling: 'Sibling', child: 'Child' }[value.toLowerCase()] ?? value.replaceAll('_', ' '))
  const parentKinds: Record<string, string> = { parent: 'Parent', step_parent: 'Step-parent', adoptive_parent: 'Adoptive parent', guardian: 'Guardian' }
  const childKinds: Record<string, string> = { parent: 'Child', step_parent: 'Step-child', adoptive_parent: 'Adopted child', guardian: 'Ward' }
  useEffect(() => {
    let active = true
    if (!client || !familyId) { setLinkedStories([]); return }
    void client.from('family_story_people').select('family_stories!inner(id,title,body,story_date,story_date_text,place_text,status)').eq('family_id', familyId).eq('family_member_id', person.id).eq('family_stories.status', 'published').then(({ data }) => {
      if (active) setLinkedStories((data ?? []).map((row: any) => row.family_stories).filter(Boolean))
    })
    return () => { active = false }
  }, [client, familyId, person.id])
  const parentEntries = parents.flatMap((id) => { const kinds = relationships.filter((relation) => relation.person_1_id === id && relation.person_2_id === person.id && relation.relationship_type in parentKinds).map((relation) => parentKinds[relation.relationship_type]); return (kinds.length ? [...new Set(kinds)] : ['Parent']).map((kind) => ({ kind, id })) })
  const childEntries = children.flatMap((id) => { const kinds = relationships.filter((relation) => relation.person_1_id === person.id && relation.person_2_id === id && relation.relationship_type in childKinds).map((relation) => childKinds[relation.relationship_type]); return (kinds.length ? [...new Set(kinds)] : ['Child']).map((kind) => ({ kind, id })) })
  const kinRows: Array<{ kind: string; id: string; caption?: string }> = [...parentEntries, ...spouses.map((id) => ({ kind: spouseStatuses[id]?.label ?? (spouses.length > 1 ? 'Partner' : 'Spouse'), id, caption: spouseStatuses[id]?.caption })), ...siblings.map((id) => ({ kind: 'Sibling', id })), ...childEntries]
  const kin = [...new Map(kinRows.map((row) => [`${row.kind}:${row.id}:${row.caption ?? ''}`, row])).values()]
  const profileTitle = displayName(person)
  const profileResidenceIsVisible = Boolean(currentResidence && currentResidence.moderation_status === 'approved' && (isAdmin || currentResidence.sensitivity === 'general'))
  useEffect(() => {
    const residence = residences.find((item) => item.id === person.residence_location_id)
    setProfileDraft({ given_names: person.given_names, surname: person.surname, maiden_or_previous_names: person.maiden_or_previous_names.join(', '), alternate_names: person.alternate_names.join(', '), birth_date: person.birth_date ?? '', birth_date_end: person.birth_date_end ?? '', birth_date_text: person.birth_date_text ?? '', birth_date_precision: person.birth_date_precision, death_date: person.death_date ?? '', death_date_end: person.death_date_end ?? '', death_date_text: person.death_date_text ?? '', death_date_precision: person.death_date_precision, living_status: person.living_status, biography: person.biography ?? '', residence_location_id: person.residence_location_id ?? '' })
    setResidenceDraft(residenceDraftFromRecord(residence))
    setEditingProfile(false); setProfileError(''); setProfileMessage('')
  }, [person.id, residences])
  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    if (!client || !familyId || !isAdmin || profileSaving) return
    setProfileSaving(true); setProfileError(''); setProfileMessage('')
    let residenceId = profileDraft.residence_location_id || null
    let newlyCreatedResidenceId: string | null = null
    if (residenceDraft.label.trim()) {
      if (!residenceId) {
        const latitude = Number(residenceDraft.latitude), longitude = Number(residenceDraft.longitude)
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) {
          setProfileError('Choose a Geoapify address suggestion to set its map position, or leave residence blank.'); setProfileSaving(false); return
        }
        if (residenceDraft.addressDisplayMode === 'full_address' && !residenceDraft.formattedAddress.trim()) { setProfileError('Select a full address before choosing full-address visibility.'); setProfileSaving(false); return }
        const publicPrecision = residenceDraft.mapZoom >= 14 ? 1 : 2
        const { data, error: residenceError } = await client.from('family_locations').insert({ family_id: familyId, label: residenceDraft.label.trim(), region: residenceDraft.region.trim() || null, country: residenceDraft.country.trim() || null, latitude: Number(latitude.toFixed(publicPrecision)), longitude: Number(longitude.toFixed(publicPrecision)), sensitivity: 'sensitive', moderation_status: 'approved', location_kind: 'residence', address_display_mode: residenceDraft.addressDisplayMode, display_address: residenceDraft.addressDisplayMode === 'full_address' ? residenceDraft.formattedAddress.trim() : null }).select('id').single()
        if (residenceError || !data) { setProfileError('The private residence could not be saved. Your profile changes were not saved.'); setProfileSaving(false); return }
        newlyCreatedResidenceId = data.id; residenceId = data.id
        const { error: addressError } = await client.from('family_location_private_details').insert({ family_id: familyId, location_id: data.id, formatted_address: residenceDraft.formattedAddress.trim() || `${residenceDraft.addressLine1}, ${residenceDraft.label}, ${residenceDraft.country}`.replace(/^, |, $/g, ''), address_line1: residenceDraft.addressLine1 || null, address_line2: residenceDraft.addressLine2 || null, street: residenceDraft.street || null, house_number: residenceDraft.houseNumber || null, postcode: residenceDraft.postcode || null, exact_latitude: latitude, exact_longitude: longitude, updated_by: currentUser?.id ?? null })
        if (addressError) { await client.from('family_locations').delete().eq('family_id', familyId).eq('id', data.id); setProfileError('Private address details could not be saved. Your profile was not changed.'); setProfileSaving(false); return }
      }
    } else residenceId = null
    const payload = { given_names: profileDraft.given_names.trim(), surname: profileDraft.surname.trim(), maiden_or_previous_names: profileDraft.maiden_or_previous_names.split(',').map((name) => name.trim()).filter(Boolean), alternate_names: profileDraft.alternate_names.split(',').map((name) => name.trim()).filter(Boolean), birth_date: profileDraft.birth_date || null, birth_date_end: profileDraft.birth_date_end || null, birth_date_text: profileDraft.birth_date_text.trim() || null, birth_date_precision: profileDraft.birth_date_precision, death_date: profileDraft.death_date || null, death_date_end: profileDraft.death_date_end || null, death_date_text: profileDraft.death_date_text.trim() || null, death_date_precision: profileDraft.death_date_precision, living_status: profileDraft.living_status, biography: profileDraft.biography.trim(), residence_location_id: residenceId }
    const { data: updatedProfile, error: updateError } = await client.from('family_members').update(payload).eq('family_id', familyId).eq('id', person.id).select('id').maybeSingle()
    if (updateError || !updatedProfile) {
      if (newlyCreatedResidenceId) await client.from('family_locations').delete().eq('family_id', familyId).eq('id', newlyCreatedResidenceId)
      setProfileError('The profile could not be saved. Your changes remain in this form; check administrator access and try again.'); setProfileSaving(false); return
    }
    setProfileSaving(false); setProfileMessage('Profile saved.'); setEditingProfile(false); onProfileUpdated()
  }
  return <aside id="family-tree-person-profile" className="person-profile" data-person-id={person.id} aria-label={`${profileTitle} profile`}>
    <div className="profile-heading"><button type="button" className="profile-portrait" onClick={() => profilePhoto && onOpenMedia(profilePhoto.id)} aria-label={profilePhoto ? profilePhoto.profile ? 'Open primary photograph' : 'Open linked family photograph' : 'No photograph available'}>{profilePhoto ? <img src={profilePhoto.url} alt="" /> : <span>{personInitials(person)}</span>}</button><div><p className="eyebrow">Family profile · {person.living_status === 'deceased' ? 'Remembered' : 'Private record'}</p><h2>{profileTitle}</h2><p>{displayDate(person.birth_date, person.birth_date_text, person.birth_date_precision, person.birth_date_end)}{person.death_date || person.death_date_end || person.death_date_text ? ` – ${displayDate(person.death_date, person.death_date_text, person.death_date_precision, person.death_date_end)}` : ''}</p>{profileResidenceIsVisible && currentResidence && <p className="profile-residence">{person.living_status === 'deceased' ? 'Last known residence' : person.living_status === 'living' ? 'Current residence' : 'Residence (living status unconfirmed)'}: {isAdmin && currentResidence.privateAddress?.formattedAddress ? currentResidence.privateAddress.formattedAddress : currentResidence.address_display_mode === 'full_address' && currentResidence.display_address ? currentResidence.display_address : [currentResidence.label, currentResidence.region, currentResidence.country].filter(Boolean).join(', ')}</p>}{isAdmin && <button type="button" className="archive-quiet-action profile-edit-trigger" aria-expanded={editingProfile} onClick={() => { setEditingProfile((open) => !open); setProfileError(''); setProfileMessage('') }}>{editingProfile ? 'Close profile editor' : 'Edit Profile'}</button>}</div></div>
    {profileMessage && <p className="admin-success" role="status">{profileMessage}</p>}{profileError && <p className="admin-error" role="alert">{profileError}</p>}
    {isAdmin && editingProfile && <form className="profile-edit-form" onSubmit={(event) => void saveProfile(event)}><div><p className="eyebrow">Administrator tools</p><h3>Edit family profile</h3></div><div className="profile-edit-grid"><label>Given names<input required value={profileDraft.given_names} onChange={(event) => setProfileDraft({ ...profileDraft, given_names: event.target.value })} /></label><label>Surname<input required value={profileDraft.surname} onChange={(event) => setProfileDraft({ ...profileDraft, surname: event.target.value })} /></label><label>Maiden or previous names<input value={profileDraft.maiden_or_previous_names} onChange={(event) => setProfileDraft({ ...profileDraft, maiden_or_previous_names: event.target.value })} /></label><label>Alternative names<input value={profileDraft.alternate_names} onChange={(event) => setProfileDraft({ ...profileDraft, alternate_names: event.target.value })} /></label><label>Birth date<input type="date" value={profileDraft.birth_date} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date: event.target.value })} /></label><label>Birth date end<input type="date" value={profileDraft.birth_date_end} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date_end: event.target.value })} /></label><label>Birth date precision<select value={profileDraft.birth_date_precision} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date_precision: event.target.value })}>{['unknown','exact','approximate','before','after','between','year','month'].map((item) => <option key={`birth-${item}`}>{item}</option>)}</select></label><label>Birth date note<input value={profileDraft.birth_date_text} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date_text: event.target.value })} placeholder="Approximate or incomplete date" /></label><label>Death date<input type="date" value={profileDraft.death_date} onChange={(event) => setProfileDraft({ ...profileDraft, death_date: event.target.value })} /></label><label>Death date end<input type="date" value={profileDraft.death_date_end} onChange={(event) => setProfileDraft({ ...profileDraft, death_date_end: event.target.value })} /></label><label>Death date precision<select value={profileDraft.death_date_precision} onChange={(event) => setProfileDraft({ ...profileDraft, death_date_precision: event.target.value })}>{['unknown','exact','approximate','before','after','between','year','month'].map((item) => <option key={`death-${item}`}>{item}</option>)}</select></label><label>Death date note<input value={profileDraft.death_date_text} onChange={(event) => setProfileDraft({ ...profileDraft, death_date_text: event.target.value })} placeholder="Approximate or incomplete date" /></label><label>Living status<select value={profileDraft.living_status} onChange={(event) => setProfileDraft({ ...profileDraft, living_status: event.target.value })}><option value="unknown">Unknown (private)</option><option value="living">Living (private)</option><option value="deceased">Deceased</option></select></label><label className="profile-edit-biography">Biography<textarea rows={5} value={profileDraft.biography} onChange={(event) => setProfileDraft({ ...profileDraft, biography: event.target.value })} /></label></div><fieldset className="profile-edit-residence"><legend>{profileDraft.living_status === 'deceased' ? 'Last known residence' : profileDraft.living_status === 'living' ? 'Current residence' : 'Residence (living status unknown)'}</legend><ResidenceLocationPicker id={`profile-residence-${person.id}`} value={residenceDraft} existing={residences.map((place) => ({ ...residenceDraftFromRecord(place), id: place.id, sensitivity: place.sensitivity, moderation_status: place.moderation_status }))} selectedExistingId={profileDraft.residence_location_id} lockSelectedExistingDetails={Boolean(profileDraft.residence_location_id)} onExistingSelect={(id) => setProfileDraft((current) => ({ ...current, residence_location_id: id }))} onChange={setResidenceDraft} /><div className="profile-edit-map"><ResidenceMapPreview value={residenceDraft} onCoordinateSelect={(latitude, longitude) => { setProfileDraft((current) => ({ ...current, residence_location_id: '' })); setResidenceDraft((current) => ({ ...current, latitude: latitude.toFixed(6), longitude: longitude.toFixed(6) })) }} /></div><p>Select a worldwide address suggestion or adjust the map marker. New profile residences are administrator-only by default; use Family Locations to manage visibility or edit an existing shared residence.</p><button type="button" className="archive-text-action" onClick={() => { setProfileDraft((current) => ({ ...current, residence_location_id: '' })); setResidenceDraft({ ...emptyResidenceDraft }) }}>Clear residence</button></fieldset><div className="profile-edit-actions"><button className="archive-primary" disabled={profileSaving}>{profileSaving ? 'Saving…' : 'Save profile'}</button><button type="button" className="archive-quiet-action" disabled={profileSaving} onClick={() => setEditingProfile(false)}>Cancel</button></div></form>}
    {(person.maiden_or_previous_names.length > 0 || person.alternate_names.length > 0) && <p className="profile-muted">Also known as: {[...person.maiden_or_previous_names, ...person.alternate_names].map((name) => name.trim()).join(', ')}</p>}{person.biography && <p className="profile-bio">{person.biography}</p>}
    <h3>Family connections</h3>{kin.length ? <div className="connection-list">{kin.map(({ kind, id, caption }) => { const relative = all.find((item) => item.id === id); return relative ? <button key={`${kind}-${id}`} onClick={() => onSelect(id)}><small>{relationshipLabel(kind)}</small><strong>{displayName(relative)}</strong>{caption && <span className="connection-status-date">{caption}</span>}</button> : null })}</div> : <p className="profile-muted">No visible relationships have been recorded.</p>}
    <h3>Life events and timeline</h3>{events.length ? <ol className="profile-events">{events.map((event) => { const readableTitle = readableEventTitle(event.title, event.event_type); const readableType = readableEventTitle(event.event_type, event.event_type); return <li key={event.id}><span>{readableTitle === readableType || readableType === 'Other' ? 'Life event' : readableType}</span><strong>{readableTitle}</strong><small>{displayDate(event.event_date, event.event_date_text, event.event_date_precision, event.event_date_end)}{event.place_text ? ` · ${event.place_text}` : ''}</small>{eventMedia[event.id]?.length ? <div className="profile-event-media">{eventMedia[event.id].map((media) => <button key={media.id} onClick={() => onOpenMedia(media.id)} aria-label={`Open ${media.title}`}><img src={media.url} alt="" loading="lazy" /><span>{media.title}</span></button>)}</div> : null}</li> })}</ol> : <p className="profile-muted">No visible birth, marriage, death, or other events have been recorded.</p>}
    {linkedStories.length > 0 && <section className="profile-linked-stories"><h3>Family stories</h3>{linkedStories.map(story => <article key={story.id}><strong>{story.title}</strong><small>{story.story_date_text || story.story_date || 'Date not recorded'}{story.place_text ? ` · ${story.place_text}` : ''}</small><p>{story.body.slice(0,220)}{story.body.length > 220 ? '…' : ''}</p><button type="button" onClick={() => onNavigate('family-stories')}>Read in Family Stories ↗</button></article>)}</section>}
    <div className="profile-gallery-heading"><h3>Photographs and recordings</h3><span>{linkedMedia.length} linked</span></div>
    {isAdmin && mediaState === 'ready' && availableMedia.length > 0 && <div className="profile-photo-actions"><button type="button" onClick={() => void togglePhotoPicker()} aria-expanded={photoPickerOpen}>{photoPickerOpen ? 'Close photograph picker' : 'Choose photographs to link'}</button>{profilePhoto && <button className="archive-text-action" onClick={() => void setPrimary(null)}>Remove primary photograph</button>}</div>}
    {isAdmin && photoPickerOpen && <section className="profile-photo-picker" aria-label={`Choose photographs for ${profileTitle}`}>
      <div className="profile-photo-picker-tools"><label>Search photographs<input type="search" value={photoSearch} onChange={(event) => setPhotoSearch(event.target.value)} placeholder="Search tags, names or filename" /></label><label>Tag status<select value={photoFilter} onChange={(event) => setPhotoFilter(event.target.value as typeof photoFilter)}><option value="all">All photographs</option><option value="tagged">Tagged</option><option value="untagged">Untagged</option></select></label><span>{selectedPhotoIds.length} selected</span></div>
      {availableMedia.some((item) => !item.filenameExact) && <p className="profile-muted">Some earlier media imports did not retain exact source filenames; those labels use the saved archive title and file extension.</p>}
      <div className="profile-photo-picker-grid">{availableMedia.filter((item) => {
        const tagged = item.tags.length > 0
        if (photoFilter === 'tagged' && !tagged || photoFilter === 'untagged' && tagged) return false
        const haystack = [item.title, item.filename, ...item.tags, ...item.searchNames].join(' ').toLocaleLowerCase()
        return haystack.includes(photoSearch.trim().toLocaleLowerCase())
      }).map((item) => <article className="profile-photo-choice" key={item.id} data-media-id={item.id}>
        <label className="profile-photo-choice-select"><input type="checkbox" checked={selectedPhotoIds.includes(item.id)} onChange={(event) => setSelectedPhotoIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /><span>Link this photograph</span></label>
        <button type="button" className="profile-photo-choice-preview" onClick={() => onOpenMedia(item.id, linkedMedia.filter((media) => media.kind === 'photo').map((media) => media.id))} aria-label={`Open ${item.filename}`}><span className="profile-media-thumb">{item.url ? <img src={item.url} alt="" loading="lazy" decoding="async" /> : <span className="profile-media-placeholder" aria-hidden="true">▧</span>}</span><span>Open photograph</span></button>
        <div className="profile-photo-choice-copy"><strong>{item.tags.length ? item.tags.join(' · ') : 'No Finder tags'}</strong>{item.people.length > 0 && <span>Associated with {item.people.join(', ')}</span>}<small>{item.filename}</small></div>
      </article>)}</div>
      <button type="button" className="archive-primary" disabled={photoSaveBusy || !selectedPhotoIds.some((id) => !linkedMedia.some((item) => item.id === id))} onClick={async () => {
        if (!client || !familyId) return
        const newIds = selectedPhotoIds.filter((id) => !linkedMedia.some((item) => item.id === id))
        if (!newIds.length) return
        setPhotoSaveBusy(true); setPhotoError('')
        try {
          const { error: linkError } = await client.from('family_media_people').upsert(newIds.map((mediaId) => ({ family_id: familyId, media_id: mediaId, family_member_id: person.id, role: 'depicted' })), { onConflict: 'media_id,family_member_id', ignoreDuplicates: true })
          if (linkError) { setPhotoError('The selected photograph links could not be saved.'); return }
          const additions = availableMedia.filter((item) => newIds.includes(item.id)).map((item) => ({ id: item.id, title: item.title, story: '', kind: item.kind, url: item.url, profile: false }))
          setLinkedMedia((current) => [...current, ...additions]); setPhotoPickerOpen(false); setPhotoSearch('')
        } catch { setPhotoError('The selected photograph links could not be saved.') } finally { setPhotoSaveBusy(false) }
      }}>{photoSaveBusy ? 'Saving…' : 'Link selected photographs'}</button>
      <p className="profile-muted">Existing links are preserved; this action only adds the selected photographs.</p>
    </section>}
    {photoError && <p className="archive-alert" role="alert">{photoError}</p>}
    {mediaState === 'loading' ? <p className="profile-muted">Loading private media…</p> : mediaState === 'error' ? <p className="profile-muted" role="status">Linked media could not be loaded under the current privacy settings.</p> : linkedMedia.length ? <div className="profile-media-grid">{linkedMedia.map((media) => <article key={media.id}><button className="profile-media-open" onClick={() => onOpenMedia(media.id, linkedMedia.filter((item) => item.kind === 'photo').map((item) => item.id))} aria-label={`Open ${media.kind === 'video' ? 'video' : 'photograph'}: ${media.title}`}><span className="profile-media-thumb">{media.url ? <img src={media.url} alt="" loading="lazy" decoding="async" /> : <span className="profile-media-placeholder" aria-hidden="true">{media.kind === 'video' ? '▷' : '▧'}</span>}{media.kind === 'video' && <span className="profile-video-play" aria-hidden="true">▶</span>}</span><span className="profile-media-title">{media.title}</span>{media.profile && <small>Primary portrait</small>}{media.kind === 'video' && <small>Video recording</small>}</button>{isAdmin && <div className="profile-media-actions">{!media.profile && media.kind === 'photo' && <button onClick={() => void setPrimary({ id: media.id, url: media.url })}>Set primary portrait</button>}<button onClick={() => void toggleLinked(media, false)}>Remove link</button></div>}</article>)}</div> : <p className="profile-muted">No media is linked to this profile yet.</p>}
  </aside>
}

function TreeCard({ person, selected, photo, relationLabel, onSelect, onOpenProfile, onZoomToPerson, canCollapse, collapsed, onToggle }: { person: Person; selected: boolean; photo?: string; relationLabel?: string; onSelect: (id: string) => void; onOpenProfile: (id: string) => void; onZoomToPerson: (id: string) => void; canCollapse: boolean; collapsed: boolean; onToggle: (id: string) => void }) {
  const name = displayName(person)
  const year = (date: string | null, text: string | null) => (date ?? text ?? '').match(/(?:^|\D)(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})(?:\D|$)/)?.[1] ?? ''
  const birth = year(person.birth_date, person.birth_date_text)
  const hasDeath = Boolean(person.death_date || person.death_date_end || person.death_date_text || person.living_status === 'deceased')
  const death = hasDeath ? year(person.death_date, person.death_date_text) : ''
  const lifeYears = birth && death ? `${birth}–${death}` : birth ? `${birth}–${hasDeath ? '?' : 'Living'}` : death ? `?–${death}` : hasDeath ? 'Dates unknown' : 'Living'
  const placeholder = person.source_sex === 'M' ? 'male' : person.source_sex === 'F' ? 'female' : 'neutral'
  return <div className={`tree-node ${selected ? 'selected' : ''}`} data-person-id={person.id}><button className="tree-person" onClick={() => onSelect(person.id)} onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); onZoomToPerson(person.id) }} aria-label={`Make ${name} the Starting Person, ${lifeYears}`} aria-pressed={selected}><span className="tree-avatar">{photo ? <img src={photo} alt="" loading="lazy" /> : <span className={`tree-placeholder tree-placeholder-${placeholder}`} aria-hidden="true"><svg viewBox="0 0 100 100" focusable="false">{person.source_sex === 'F' ? <><circle cx="50" cy="39" r="20" fill="#e49a7c"/><path d="M25 43c-5-25 9-38 26-38 17 0 28 14 24 39-5-5-8-13-9-22-10 7-24 10-41 9z" fill="#963d27"/><circle cx="78" cy="30" r="9" fill="#963d27"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#b7563b"/></> : person.source_sex === 'M' ? <><circle cx="50" cy="40" r="19" fill="#79abc0"/><path d="M31 38c1-19 11-29 25-27 12 1 18 10 17 24-7-5-16-9-26-9-4 6-9 10-16 12z" fill="#3d4966"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#465875"/></> : <><circle cx="50" cy="38" r="19" fill="#aab7bd"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#687781"/></>}</svg></span>}</span><span className="tree-person-copy"><strong title={name}>{name}</strong>{relationLabel && <em className="tree-person-relation">{relationLabel}</em>}<small className="tree-life-dates" title={hasDeath && !death ? 'Death recorded; year unavailable' : undefined}>{lifeYears}</small></span></button><button type="button" className="tree-profile-button" onClick={(event) => { event.stopPropagation(); onOpenProfile(person.id) }} aria-label={`View profile for ${name}`} title="View profile">↗</button>{canCollapse && <button type="button" className="tree-branch-toggle" onClick={(event) => { event.stopPropagation(); onToggle(person.id); }} aria-label={`${collapsed ? 'Expand' : 'Collapse'} family branch for ${name}`} aria-expanded={!collapsed}>{collapsed ? '⌄' : '⌃'}</button>}</div>
}

function TreeDiagram({ people, relations, sourceFamilyGroups, selected, depth, mode, fitKey, parentsOf, childrenOf, siblingsOf, photoByPerson, onSelect, onOpenProfile }: { people: Person[]; relations: Relation[]; sourceFamilyGroups: SourceFamilyGroup[]; selected?: Person; depth: number; mode: 'extended'|'ancestors'|'descendants'|'immediate'; fitKey: string; parentsOf: (id: string) => string[]; childrenOf: (id: string) => string[]; siblingsOf: (id: string) => string[]; photoByPerson: Record<string, string>; onSelect: (id: string) => void; onOpenProfile: (id: string) => void }) {
  type FamilyUnit = FamilyDisplayUnit & { marriages: MaritalEventDate[]; divorces: MaritalEventDate[]; separations: MaritalEventDate[] }
  type TreeDatum = { unit: FamilyUnit | null; children?: TreeDatum[]; viaChildId?: string }
  type Positioned = { key: string; unit: FamilyUnit; x: number; y: number; width: number; depth: number; parentKey?: string; side: 'tree'|'ancestor'; viaChildId?: string }
  const cardWidth = 100, cardHeight = 155, partnerGap = 6, generationGap = 172, familyGap = 36, boardMargin = 36, minimumTreeScale = 0.1, maximumTreeScale = 3
  const frameRef = useRef<HTMLDivElement>(null), boardRef = useRef<HTMLDivElement>(null), explorerRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const pinchRef = useRef<{ distance: number; midpoint: { x: number; y: number } } | null>(null)
  const [zoom, setZoom] = useState(() => readTreeCanvasOnReturn(fitKey)?.zoom ?? 1)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(readTreeCanvasOnReturn(fitKey)?.collapsed ?? []))
  const [fitTransition, setFitTransition] = useState(false)
  const [manualView, setManualView] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [fullScreen, setFullScreen] = useState(false)
  const zoomRef = useRef(zoom); zoomRef.current = zoom
  const manualViewRef = useRef(false); manualViewRef.current = manualView
  const pendingCanvasRestoreRef = useRef<SavedTreeCanvas | null>(null)
  const hasInitialSelection = useRef(false)

  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])
  const birthOrder = (left: string, right: string) => {
    const a = peopleById.get(left), b = peopleById.get(right)
    if (a?.birth_date && b?.birth_date && a.birth_date !== b.birth_date) return a.birth_date.localeCompare(b.birth_date)
    if (a?.birth_date && !b?.birth_date) return -1
    if (!a?.birth_date && b?.birth_date) return 1
    return displayName(a ?? ({} as Person)).localeCompare(displayName(b ?? ({} as Person)))
  }
  const familyUnits = useMemo(() => {
    const grouped = new Map<string, FamilyUnit>()
    const sourceGroupsByParents = new Map<string, SourceFamilyGroup[]>()
    for (const group of sourceFamilyGroups) {
      const key = group.parents.slice().sort().join('|')
      sourceGroupsByParents.set(key, [...(sourceGroupsByParents.get(key) ?? []), group])
    }
    const biologicalParentsByChild = new Map<string, Set<string>>()
    const biologicalChildrenByParent = new Map<string, Set<string>>()
    for (const relation of relations) if (relation.relationship_type === 'parent' && relation.person_1_id) {
      const parents = biologicalParentsByChild.get(relation.person_2_id) ?? new Set<string>()
      parents.add(relation.person_1_id); biologicalParentsByChild.set(relation.person_2_id, parents)
      const children = biologicalChildrenByParent.get(relation.person_1_id) ?? new Set<string>()
      children.add(relation.person_2_id); biologicalChildrenByParent.set(relation.person_1_id, children)
    }
    const sourceEdges = new Set(sourceFamilyGroups.flatMap((group) => group.children.flatMap((child) => group.parents.map((parent) => `${child}:${parent}`))))
    const add = (id: string, parentIds: string[], childIds: string[]) => {
      const parents = [...new Set(parentIds)].filter((personId) => peopleById.has(personId)).sort()
      const children = [...new Set(childIds)].filter((personId) => peopleById.has(personId)).sort(birthOrder)
      if (!parents.length) return
      const key = `family:${parents.join('|')}`
      const previous = grouped.get(key)
      const childParents = { ...(previous?.childParents ?? {}) }
      for (const childId of children) {
        const recordedParents = biologicalParentsByChild.get(childId)
        childParents[childId] = [...new Set([...(childParents[childId] ?? []), ...(recordedParents ? [...recordedParents] : parents)].filter((parentId) => parents.includes(parentId)))]
      }
      grouped.set(key, { id: previous ? `${previous.id}+${id}` : id, parents, children: [...new Set([...(previous?.children ?? []), ...children])].sort(birthOrder), childParents, marriages: previous?.marriages ?? [], divorces: previous?.divorces ?? [], separations: previous?.separations ?? [] })
    }
    const validPersonIds = new Set(peopleById.keys())
    for (const group of mergeCanonicalFamilyUnits(sourceFamilyGroups, validPersonIds)) {
      const records = sourceGroupsByParents.get(group.parents.join('|')) ?? []
      // Member RPC responses intentionally omit raw GEDCOM XREFs. Family-unit
      // identity must therefore come from the mapped profile IDs, which are
      // shared across administrator and member responses. Using sourceXrefs
      // here made every member unit's ID empty, so traversal treated all
      // descendants as already placed and rendered only the starting parents.
      grouped.set(`family:${group.parents.join('|')}`, { id: group.id, parents: group.parents, children: group.children.sort(birthOrder), childParents: Object.fromEntries(group.children.map((childId) => [childId, group.parents])), marriages: records.flatMap((item) => item.marriage ? [item.marriage] : []), divorces: records.flatMap((item) => item.divorce ? [item.divorce] : []), separations: records.flatMap((item) => item.separation ? [item.separation] : []) })
    }
    const relationshipChildren = new Map<string, string[]>()
    for (const [childId, sourceParents] of biologicalParentsByChild) {
      const parentIds = [...sourceParents].filter((id) => peopleById.has(id)).sort()
      if (!parentIds.length || parentIds.some((id) => sourceEdges.has(`${childId}:${id}`))) continue
      const key = parentIds.join('|')
      relationshipChildren.set(key, [...(relationshipChildren.get(key) ?? []), childId])
    }
    for (const [key, childIds] of relationshipChildren) add(`relationship:${key}`, key.split('|'), childIds)
    for (const relation of relations.filter((item) => ['spouse','partner'].includes(item.relationship_type) && item.person_1_id)) {
      const parentIds = [relation.person_1_id!, relation.person_2_id].sort()
      if (!grouped.has(`family:${parentIds.join('|')}`)) {
        const leftChildren = biologicalChildrenByParent.get(parentIds[0]) ?? new Set<string>()
        const sharedChildren = [...(biologicalChildrenByParent.get(parentIds[1]) ?? new Set<string>())].filter((child) => leftChildren.has(child))
        add(`partnership:${parentIds.join('|')}`, parentIds, sharedChildren)
      }
    }
    return coalesceSolePartnershipChildren([...grouped.values()], relations)
  }, [sourceFamilyGroups, relations, peopleById])
  const familyIndex = useMemo(() => {
    const byParent = new Map<string, FamilyUnit[]>(), byChild = new Map<string, FamilyUnit[]>()
    for (const unit of familyUnits) {
      for (const id of unit.parents) byParent.set(id, [...(byParent.get(id) ?? []), unit])
      for (const id of unit.children) byChild.set(id, [...(byChild.get(id) ?? []), unit])
    }
    return { byParent, byChild }
  }, [familyUnits])
  const solo = (id: string): FamilyUnit => ({ id: `person:${id}`, parents: [id], children: [], childParents: {}, marriages: [], divorces: [], separations: [] })
  const parentFamilies = selected ? familyIndex.byChild.get(selected.id) ?? [] : []
  const selectedUnions = selected ? familyIndex.byParent.get(selected.id) ?? [] : []
  const birthParentIds = selected ? [...new Set(relations.filter((relation) => relation.relationship_type === 'parent' && relation.person_2_id === selected.id && relation.person_1_id).map((relation) => relation.person_1_id!))] : []
  const fallbackChildren = selected ? [...new Set([selected.id, ...siblingsOf(selected.id)])].sort(birthOrder) : []
  const fallbackBirth = selected && birthParentIds.length ? { id: `recorded-parents:${birthParentIds.slice().sort().join('|')}`, parents: birthParentIds, children: fallbackChildren, childParents: Object.fromEntries(fallbackChildren.map((childId) => [childId, birthParentIds])), marriages: [], divorces: [], separations: [] } : null
  const baseFamilies: FamilyUnit[] = mode === 'descendants'
    ? (selectedUnions.length ? selectedUnions : selected ? [solo(selected.id)] : [])
    : parentFamilies.length ? parentFamilies : fallbackBirth ? [fallbackBirth] : selectedUnions.length ? selectedUnions : selected ? [solo(selected.id)] : []

  const layoutFinishedAt = useRef(0)
  const layout = useMemo(() => {
    const startedAt = import.meta.env.DEV ? performance.now() : 0
    if (!selected || !baseFamilies.length) return { nodes: [] as Positioned[], lines: [] as Array<{ d: string; kind: string; dashed?: boolean; label?: string }>, width: 720, height: 360 }
    const widthOf = (unit: FamilyUnit) => Math.max(cardWidth, unit.parents.length * cardWidth + Math.max(0, unit.parents.length - 1) * partnerGap)
    const unitCollapsed = (unit: FamilyUnit) => unit.parents.some((id) => collapsed.has(id))
    const placedDescendantUnits = new Set(baseFamilies.map((unit) => unit.id))
    const childUnits = (unit: FamilyUnit, path: Set<string>) => unit.children.flatMap((personId) => {
      if (!peopleById.has(personId) || path.has(personId)) return []
      // In the default immediate-family view, show siblings as individual cards.
      // Expanding every sibling's unions creates a long row of unrelated branches
      // and makes the selected person's own household hard to follow.
      if (mode === 'immediate' && personId !== selected.id) return [{ family: solo(personId), childId: personId }]
      const unions = familyIndex.byParent.get(personId) ?? []
      return (unions.length ? unions : [solo(personId)])
        .filter((family) => !placedDescendantUnits.has(family.id))
        .map((family) => { placedDescendantUnits.add(family.id); return { family, childId: personId } })
    }).sort((a, b) => birthOrder(a.childId, b.childId) || a.family.id.localeCompare(b.family.id))
    const descendantData = (unit: FamilyUnit, level: number, path: Set<string>, viaChildId?: string): TreeDatum => {
      const maxDepth = mode === 'immediate' ? 2 : depth
      if (mode === 'ancestors' && level >= 1) return { unit, viaChildId }
      if (mode === 'immediate' && level >= 1 && !unit.parents.includes(selected.id)) return { unit, viaChildId }
      if (level >= maxDepth || unitCollapsed(unit)) return { unit, viaChildId }
      const nextPath = new Set(path); unit.parents.forEach((id) => nextPath.add(id))
      const children = childUnits(unit, nextPath).flatMap(({ family: childUnit, childId }) => {
        const isSelectedBranch = childUnit.parents.includes(selected.id)
        if (mode === 'ancestors' && !isSelectedBranch) return []
        if (childUnit.parents.every((id) => nextPath.has(id)) && !childUnit.children.length) return []
        return [descendantData(childUnit, level + 1, nextPath, childId)]
      })
      return { unit, children, viaChildId }
    }
    const virtual: TreeDatum = { unit: null, children: baseFamilies.map((unit) => descendantData(unit, 0, new Set())) }
    const separation = (a: HierarchyPointNode<TreeDatum>, b: HierarchyPointNode<TreeDatum>) => ((a.data.unit ? widthOf(a.data.unit) : 0) + (b.data.unit ? widthOf(b.data.unit) : 0)) / 2 + familyGap
    const descendantTree = tree<TreeDatum>().nodeSize([1, generationGap]).separation(separation)(hierarchy(virtual, (node) => node.children))
    const positions: Positioned[] = []
    const keyByDesc = new WeakMap<object, string>()
    for (const node of descendantTree.descendants()) {
      if (!node.data.unit) { keyByDesc.set(node, 'tree:root'); continue }
      const key = `tree:${node.ancestors().reverse().map((item) => item.data.unit?.id ?? 'root').join('/')}`
      keyByDesc.set(node, key)
      const y = mode === 'descendants' ? node.y - generationGap : node.y - generationGap * 2
      positions.push({ key, unit: node.data.unit, x: node.x, y, width: widthOf(node.data.unit), depth: node.depth, parentKey: node.parent ? keyByDesc.get(node.parent) : undefined, side: 'tree', viaChildId: node.data.viaChildId })
    }
    const ancestorEdges: Array<{ upperKey: string; lowerKey: string }> = []
    const placedAncestorUnits = new Set(baseFamilies.map((unit) => unit.id))
    if (mode !== 'descendants') for (const rootUnit of baseFamilies) {
      const rootNode = positions.find((node) => node.side === 'tree' && node.unit.id === rootUnit.id)
      if (!rootNode || !rootUnit.parents.length) continue
      const buildAncestors = (unit: FamilyUnit, remaining: number, branch: Set<string>): TreeDatum => {
        if (remaining <= 0 || unitCollapsed(unit)) return { unit }
        const candidates = unit.parents.flatMap((id) => familyIndex.byChild.get(id) ?? []).filter((candidate) => !branch.has(candidate.id))
        const unique = [...new Map(candidates.map((candidate) => [candidate.id, candidate])).values()]
          .filter((candidate) => !placedAncestorUnits.has(candidate.id))
          .sort((a, b) => birthOrder(a.parents[0], b.parents[0]))
        for (const candidate of unique) placedAncestorUnits.add(candidate.id)
        return { unit, children: unique.map((candidate) => buildAncestors(candidate, remaining - 1, new Set([...branch, candidate.id]))) }
      }
      const ancestorTree = tree<TreeDatum>().nodeSize([1, generationGap]).separation(separation)(hierarchy(buildAncestors(rootUnit, mode === 'immediate' ? 1 : depth, new Set([rootUnit.id])), (node) => node.children))
      const ancestorKeys = new WeakMap<object, string>()
      for (const node of ancestorTree.descendants()) {
        if (!node.data.unit) continue
        const key = `ancestor:${rootUnit.id}:${node.ancestors().reverse().map((item) => item.data.unit?.id ?? 'root').join('/')}`
        ancestorKeys.set(node, key)
        if (node.depth === 0) continue
        const lowerNode = node.parent
        const lowerKey = node.depth === 1 ? rootNode.key : lowerNode ? ancestorKeys.get(lowerNode) : undefined
        const x = node.x - ancestorTree.x + rootNode.x
        positions.push({ key, unit: node.data.unit, x, y: rootNode.y - node.depth * generationGap, width: widthOf(node.data.unit), depth: -node.depth, parentKey: lowerKey, side: 'ancestor' })
        if (lowerKey) ancestorEdges.push({ upperKey: key, lowerKey })
      }
    }
    const minX = Math.min(...positions.map((node) => node.x - node.width / 2)), maxX = Math.max(...positions.map((node) => node.x + node.width / 2))
    const minY = Math.min(...positions.map((node) => node.y)), maxY = Math.max(...positions.map((node) => node.y))
    const width = Math.max(600, maxX - minX + boardMargin * 2), height = Math.max(340, maxY - minY + cardHeight + boardMargin * 2)
    const offsetX = boardMargin - minX, offsetY = boardMargin - minY
    const positioned = positions.map((node) => ({ ...node, x: node.x + offsetX, y: node.y + offsetY }))
    const byKey = new Map(positioned.map((node) => [node.key, node]))
    const lines: Array<{ d: string; kind: string; dashed?: boolean; label?: string }> = []
    const connect = (one: Positioned, two: Positioned, kind = 'branch', oneX = one.x, twoX = two.x) => {
      const upper = one.y < two.y ? one : two, lower = one.y < two.y ? two : one
      if (lower.y <= upper.y + cardHeight) return
      const mid = upper.y + cardHeight + (lower.y - upper.y - cardHeight) / 2
      const upperX = upper === one ? oneX : twoX, lowerX = lower === one ? oneX : twoX
      lines.push({ d: `M ${upperX} ${upper.y + cardHeight} V ${mid} H ${lowerX} V ${lower.y}`, kind })
    }
    for (const node of positioned.filter((item) => item.side === 'tree' && item.parentKey)) {
      const parent = byKey.get(node.parentKey!)
      if (parent) {
        const childId = node.viaChildId
        const knownParents = childId ? parent.unit.childParents[childId] ?? [] : []
        const parentId = knownParents.length === 1 ? knownParents[0] : undefined
        const cardCenterX = (position: Positioned, personId: string | undefined) => {
          if (!personId) return position.x
          const index = position.unit.parents.indexOf(personId)
          return index < 0 ? position.x : position.x - position.width / 2 + index * (cardWidth + partnerGap) + cardWidth / 2
        }
        connect(parent, node, 'branch', cardCenterX(parent, parentId), cardCenterX(node, childId))
      }
    }
    for (const edge of ancestorEdges) {
      const upper = byKey.get(edge.upperKey), lower = byKey.get(edge.lowerKey)
      if (upper && lower) connect(upper, lower)
    }
    for (const node of positioned) if (node.unit.parents.length > 1) {
      const left = node.x - node.width / 2
      for (let index = 0; index < node.unit.parents.length - 1; index += 1) {
        const x1 = left + index * (cardWidth + partnerGap) + cardWidth, x2 = x1 + partnerGap
        const status = maritalStatusForPair(node.unit.parents[index], node.unit.parents[index + 1], sourceFamilyGroups, relations)
        lines.push({ d: `M ${x1} ${node.y + cardHeight / 2} H ${x2}`, kind: 'partner', dashed: status.former || status.separated, label: [status.label, status.caption].filter(Boolean).join(' · ') })
      }
    }
    const cardPositions = new Map<string, Array<{ x: number; y: number }>>()
    for (const node of positioned) node.unit.parents.forEach((personId, index) => cardPositions.set(personId, [...(cardPositions.get(personId) ?? []), { x: node.x - node.width / 2 + index * (cardWidth + partnerGap) + cardWidth / 2, y: node.y }]))
    for (const relation of relations) {
      if (!relation.person_1_id || !['step_parent','adoptive_parent','guardian'].includes(relation.relationship_type)) continue
      const parents = cardPositions.get(relation.person_1_id), children = cardPositions.get(relation.person_2_id)
      const parent = parents?.[0], child = children?.filter((item) => item.y > (parent?.y ?? Number.POSITIVE_INFINITY)).sort((a, b) => a.y - b.y)[0]
      if (!parent || !child || child.y <= parent.y + cardHeight) continue
      const kind = relation.relationship_type === 'step_parent' ? 'step-parent' : relation.relationship_type === 'adoptive_parent' ? 'adoptive-parent' : 'guardian'
      lines.push({ d: `M ${parent.x} ${parent.y + cardHeight} V ${child.y}`, kind })
    }
    if (import.meta.env.DEV) {
      layoutFinishedAt.current = performance.now()
      performance.measure('family-tree-layout', { start: startedAt, end: layoutFinishedAt.current })
    }
    return { nodes: positioned, lines, width, height }
  }, [selected?.id, baseFamilies, familyIndex, peopleById, relations, collapsed, mode, depth])

  useLayoutEffect(() => {
    if (import.meta.env.DEV && layoutFinishedAt.current) performance.measure('family-tree-render-commit', { start: layoutFinishedAt.current, end: performance.now() })
  }, [layout])

  const relationshipLabels = useMemo(() => {
    if (!selected) return new Map<string, string>()
    const labels = calculateKinshipLabels(people, relations, sourceFamilyGroups, selected.id)
    const partners = [...new Set(sourceFamilyGroups.filter((group) => group.parents.includes(selected.id)).flatMap((group) => group.parents.filter((id) => id !== selected.id)))]
    for (const relation of relations) if (['spouse', 'partner'].includes(relation.relationship_type) && (relation.person_1_id === selected.id || relation.person_2_id === selected.id)) partners.push(relation.person_1_id === selected.id ? relation.person_2_id : relation.person_1_id!)
    for (const partnerId of new Set(partners)) {
      const status = maritalStatusForPair(selected.id, partnerId, sourceFamilyGroups, relations)
      labels.set(partnerId, [status.label, status.caption].filter(Boolean).join(' · '))
    }
    return labels
  }, [people, relations, sourceFamilyGroups, selected?.id])
  const toggleBranch = (id: string) => setCollapsed((current) => { const next = new Set(current); next.has(id) ? next.delete(id) : next.add(id); return next })
  const hasBranch = (id: string) => parentsOf(id).length > 0 || childrenOf(id).length > 0 || siblingsOf(id).length > 0
  const centerSelected = (behavior: ScrollBehavior = 'smooth') => {
    const frame = frameRef.current, card = frame?.querySelector<HTMLElement>(`[data-person-id="${CSS.escape(selected?.id ?? '')}"]`)
    if (!frame || !card) return
    const rect = card.getBoundingClientRect(), outer = frame.getBoundingClientRect()
    frame.scrollTo({ left: frame.scrollLeft + rect.left - outer.left - (outer.width - rect.width) / 2, top: frame.scrollTop + rect.top - outer.top - (outer.height - rect.height) / 2, behavior })
  }
  const zoomAround = (nextZoom: number, point?: { x: number; y: number }, behavior: ScrollBehavior = 'instant') => {
    const frame = frameRef.current
    const previous = zoomRef.current
    const clamped = Math.max(minimumTreeScale, Math.min(maximumTreeScale, nextZoom))
    if (!frame || Math.abs(clamped - previous) < 0.001) return
    const bounds = frame.getBoundingClientRect()
    const x = point?.x ?? bounds.left + bounds.width / 2
    const y = point?.y ?? bounds.top + bounds.height / 2
    const localX = x - bounds.left, localY = y - bounds.top
    const boardX = (frame.scrollLeft + localX) / previous
    const boardY = (frame.scrollTop + localY) / previous
    setManualView(true)
    setZoom(clamped)
    requestAnimationFrame(() => frame.scrollTo({ left: Math.max(0, boardX * clamped - localX), top: Math.max(0, boardY * clamped - localY), behavior }))
  }
  const zoomToPerson = (id: string) => {
    const frame = frameRef.current, card = frame?.querySelector<HTMLElement>(`[data-person-id="${CSS.escape(id)}"]`)
    if (!frame || !card) return
    const target = Math.max(1.25, Math.min(1.6, maximumTreeScale))
    const rect = card.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2
    zoomAround(target, { x: centerX, y: centerY }, 'smooth')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const updated = card.getBoundingClientRect(), view = frame.getBoundingClientRect()
      frame.scrollTo({ left: frame.scrollLeft + updated.left - view.left - (view.width - updated.width) / 2, top: frame.scrollTop + updated.top - view.top - (view.height - updated.height) / 2, behavior: 'smooth' })
    }))
  }
  const findMatches = useMemo(() => {
    const needle = findQuery.trim().toLocaleLowerCase()
    if (!needle) return []
    const ids = new Set(layout.nodes.flatMap((node) => node.unit.parents))
    return [...ids].map((id) => peopleById.get(id)).filter((person): person is Person => Boolean(person)).filter((person) => {
      const name = `${displayName(person)} ${person.maiden_or_previous_names.join(' ')} ${person.alternate_names.join(' ')}`.toLocaleLowerCase()
      const year = person.birth_date?.slice(0, 4) ?? person.birth_date_text ?? ''
      return `${name} ${year}`.includes(needle)
    }).slice(0, 30)
  }, [findQuery, layout.nodes, peopleById])
  const centerTree = (behavior: ScrollBehavior = 'instant') => {
    const frame = frameRef.current
    if (!frame) return
    frame.scrollTo({ left: Math.max(0, (frame.scrollWidth - frame.clientWidth) / 2), top: Math.max(0, (frame.scrollHeight - frame.clientHeight) / 2), behavior })
  }
  const fitToScreen = (behavior: ScrollBehavior = 'instant') => {
    const frame = frameRef.current
    if (!frame || !layout.nodes.length) return
    // Leave a real margin around the measured tree; the old 24px edge could
    // clip the lowest card after browser chrome and the relationship legend
    // changed the available viewport height.
    // The D3 board includes card and relationship-label extents. Leave enough
    // breathing room for browser scrollbar rounding and high-DPI transforms;
    // a 32px margin clipped the bottom edge by a few pixels in Safari.
    const fitPadding = 96
    setManualView(false)
    setZoom(Math.max(minimumTreeScale, Math.min(1, (frame.clientWidth - fitPadding) / layout.width, (frame.clientHeight - fitPadding) / layout.height)))
    requestAnimationFrame(() => requestAnimationFrame(() => centerTree(behavior)))
  }
  const resetView = () => { setCollapsed(new Set()); requestAnimationFrame(() => fitToScreen()) }
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const save = () => { try { window.sessionStorage.setItem(treeCanvasKey, JSON.stringify({ fitKey, zoom: zoomRef.current, collapsed: [...collapsed], scrollLeft: frame.scrollLeft, scrollTop: frame.scrollTop, fitted: true })) } catch { /* Saved canvas navigation is optional. */ } }
    frame.addEventListener('scroll', save, { passive: true }); save()
    return () => { save(); frame.removeEventListener('scroll', save) }
  }, [fitKey, collapsed, zoom])
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame || !layout.nodes.length) return
    let returningFromProfile = false
    try {
      returningFromProfile = window.sessionStorage.getItem('todd-family-tree-restore-canvas') === '1'
    } catch { /* The tree can still fit normally without session storage. */ }
    const saved = returningFromProfile ? readTreeCanvas(fitKey) : null
    const restoringSavedCanvas = Boolean(saved)
    if (saved) { pendingCanvasRestoreRef.current = saved; setZoom(saved.zoom) }
    else fitToScreen('instant')
    // The frame can report transient dimensions while the route, font metrics,
    // and browser scrollbar settle. Do not let those startup observations
    // overwrite a restored Back-navigation canvas or the initial fit.
    let settling = true
    const settleTimer = window.setTimeout(() => { settling = false }, 700)
    const observer = new ResizeObserver(() => {
      if (settling || restoringSavedCanvas || manualViewRef.current) return
      fitToScreen('instant')
    })
    observer.observe(frame)
    const onWindowResize = () => { if (!manualViewRef.current) fitToScreen('instant') }
    window.addEventListener('resize', onWindowResize)
    const consumeRestoreTimer = returningFromProfile
      ? window.setTimeout(() => { try { window.sessionStorage.removeItem('todd-family-tree-restore-canvas') } catch { /* Optional session state. */ } }, 1000)
      : undefined
    return () => { window.clearTimeout(settleTimer); if (consumeRestoreTimer) window.clearTimeout(consumeRestoreTimer); window.removeEventListener('resize', onWindowResize); observer.disconnect() }
  }, [fitKey, layout.width, layout.height])
  useLayoutEffect(() => {
    const saved = pendingCanvasRestoreRef.current
    const frame = frameRef.current
    if (!saved || !frame) return
    let frameId = 0, attempts = 0
    const restoreWhenScrollable = () => {
      attempts += 1
      const maxLeft = Math.max(0, frame.scrollWidth - frame.clientWidth)
      const maxTop = Math.max(0, frame.scrollHeight - frame.clientHeight)
      const extentsReady = maxLeft + 3 >= saved.scrollLeft && maxTop + 3 >= saved.scrollTop
      if (!extentsReady && attempts < 60) { frameId = requestAnimationFrame(restoreWhenScrollable); return }
      frame.scrollTo({ left: Math.min(saved.scrollLeft, maxLeft), top: Math.min(saved.scrollTop, maxTop), behavior: 'instant' })
      pendingCanvasRestoreRef.current = null
    }
    frameId = requestAnimationFrame(restoreWhenScrollable)
    return () => cancelAnimationFrame(frameId)
  }, [zoom, fitKey, layout.width, layout.height])
  useEffect(() => {
    if (!selected?.id) return
    if (!hasInitialSelection.current) { hasInitialSelection.current = true; return }
    setCollapsed(new Set())
    setFitTransition(true)
    const frame = requestAnimationFrame(() => fitToScreen('smooth'))
    const timer = window.setTimeout(() => setFitTransition(false), 650)
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer) }
  }, [selected?.id])
  useEffect(() => {
    const update = () => { setFullScreen(Boolean(document.fullscreenElement)); requestAnimationFrame(() => requestAnimationFrame(() => fitToScreen('instant'))) }
    document.addEventListener('fullscreenchange', update); return () => document.removeEventListener('fullscreenchange', update)
  }, [layout.width, layout.height])
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button,select,input,a')) return
    const frame = frameRef.current
    if (!frame) return
    dragRef.current = { x: event.clientX, y: event.clientY, left: frame.scrollLeft, top: frame.scrollTop }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer capture is optional. */ }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current, frame = frameRef.current
    if (!drag || !frame) return
    frame.scrollLeft = drag.left - (event.clientX - drag.x); frame.scrollTop = drag.top - (event.clientY - drag.y)
  }
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    zoomAround(zoomRef.current * Math.exp(-event.deltaY * 0.004), { x: event.clientX, y: event.clientY })
  }
  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 2) return
    event.preventDefault()
    const [a, b] = Array.from(event.touches)
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    const previous = pinchRef.current
    const midpoint = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
    if (previous) zoomAround(zoomRef.current * (distance / previous.distance), midpoint)
    pinchRef.current = { distance, midpoint }
  }

  return <div ref={explorerRef} className={`tree-explorer ${fullScreen ? 'tree-is-fullscreen' : ''}`}>
    <div className="tree-explorer-toolbar" role="toolbar" aria-label="Family tree navigation">
      <div className="tree-zoom-controls"><button type="button" aria-label="Zoom out" onClick={() => zoomAround(zoomRef.current - 0.1)}>−</button><span aria-live="polite">{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => zoomAround(zoomRef.current + 0.1)}>＋</button></div>
      <label className="tree-find-zoom"><span>Find &amp; Zoom</span><input type="search" list="tree-find-results" value={findQuery} onChange={(event) => setFindQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && findMatches[0]) { zoomToPerson(findMatches[0].id); setFindQuery('') } }} placeholder="Search people" aria-label="Find a person in this tree" /><datalist id="tree-find-results">{findMatches.map((person) => <option key={person.id} value={`${displayName(person)}${person.birth_date ? ` · ${person.birth_date.slice(0, 4)}` : ''}`} />)}</datalist><select aria-label="Search results" value="" onChange={(event) => { if (event.target.value) { zoomToPerson(event.target.value); setFindQuery('') } }}><option value="">{findQuery ? `${findMatches.length} matches` : 'Select a person'}</option>{findMatches.map((person) => <option key={person.id} value={person.id}>{displayName(person)}{person.birth_date ? ` · b. ${person.birth_date.slice(0, 4)}` : person.birth_date_text ? ` · b. ${person.birth_date_text}` : ''}</option>)}</select></label>
      <button type="button" aria-label="Fit to screen" onClick={() => fitToScreen()}>Fit to screen</button><button type="button" aria-label="Centre selected person" onClick={() => centerSelected()}>Centre selected</button><button type="button" aria-label="Reset view" onClick={resetView}>Reset view</button>
      <button type="button" onClick={() => { const node = explorerRef.current; if (!node) return; if (document.fullscreenElement) void document.exitFullscreen(); else void node.requestFullscreen().catch(() => undefined) }}>{fullScreen ? 'Exit full screen' : 'Full screen'}</button>
    </div>
    <div className="tree-pan-hint">Drag the chart to pan · select a person for their profile · use +/− to zoom</div>
    <div className="tree-relationship-legend" aria-label="Family tree relationship legend"><span><i className="partner" />Current marriage or partnership</span><span><i className="partner former" />Divorced or separated relationship</span><span><i />Recorded parent/child</span><span><i className="step" />Step-parent</span><span><i className="adoptive" />Adoptive parent or guardian</span></div>
    <div ref={frameRef} className={`tree-scroll tree-pan-frame ${fitTransition ? 'tree-selection-transition' : ''}`} onWheel={onWheel} onTouchStart={(event) => { if (event.touches.length === 2) { event.preventDefault(); const [a,b] = Array.from(event.touches); pinchRef.current = { distance: Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY), midpoint: { x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2 } } } }} onTouchMove={onTouchMove} onTouchEnd={() => { pinchRef.current = null }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { dragRef.current = null }} onPointerCancel={() => { dragRef.current = null }}>
      <div className="tree-board-scale" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
        <div ref={boardRef} className="tree-board tree-board-redesigned tree-hierarchy-board" style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}>
          <svg className="tree-link-layer" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-label="Recorded family connections">{layout.lines.map((line, index) => <path key={`${line.kind}-${index}`} d={line.d} className={`tree-link-${line.kind}${line.dashed ? ' tree-link-former' : ''}`}><title>{line.label ?? (line.kind === 'partner' ? 'Recorded spouse or partner' : 'Recorded family relationship')}</title></path>)}</svg>
          {layout.nodes.map((node) => <div key={node.key} className="tree-family-unit" style={{ left: node.x - node.width / 2, top: node.y, width: node.width }} data-family-unit={node.unit.id} data-family-node-key={node.key} data-parent-unit-key={node.parentKey ?? ''} data-parent-ids={node.unit.parents.join(' ')} data-child-ids={node.unit.children.join(' ')}>
            {node.unit.parents.map((id) => peopleById.get(id)).filter((person): person is Person => Boolean(person)).map((person) => <TreeCard key={`${node.key}:${person.id}`} person={person} selected={person.id === selected?.id} photo={photoByPerson[person.id]} relationLabel={relationshipLabels.get(person.id)} onSelect={onSelect} onOpenProfile={onOpenProfile} onZoomToPerson={zoomToPerson} canCollapse={hasBranch(person.id)} collapsed={node.unit.parents.some((parent) => collapsed.has(parent))} onToggle={toggleBranch} />)}
          </div>)}
        </div>
      </div>
    </div>
  </div>
}
