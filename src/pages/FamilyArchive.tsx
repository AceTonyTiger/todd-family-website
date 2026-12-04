Warning: truncated output (original token count: 31329)
Total output lines: 935

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { parseGedcom, type GedcomPreview } from '../lib/gedcom'
import { createFamilyMediaThumbnailUrlMaps } from '../lib/privateMedia'
import { compareReviewEventsChronologically } from '../lib/familyRecordReview'
import { backupLocalFamilyTreeDatabase, localArchiveSyncEnabled, readLocalFamilyTree, scanLocalFamilyTrees, syncLocalFamilyTrees, type LocalFamilyTreeFile, type LocalFamilyTreeSyncSummary } from '../lib/localArchiveSync'
import { emptyResidenceDraft, ResidenceLocationPicker, ResidenceMapPreview, type ResidenceDraft } from '../components/ResidenceLocationPicker'
import { PersonAutocomplete } from '../components/PersonAutocomplete'
import { hierarchy, tree, type HierarchyPointNode } from 'd3-hierarchy'
import { calculateKinshipLabels, mergeCanonicalFamilyUnits } from '../lib/familyTreeKinship'
import { maritalStatusForPair, type MaritalEventDate, type MaritalStatus } from '../lib/maritalStatus'

type Person = { id: string; given_names: string; surname: string; maiden_or_previous_names: string[]; alternate_names: string[]; birth_date: string | null; birth_date_end?: string | null; birth_date_text: string | null; birth_date_precision: string; death_date: string | null; death_date_end?: string | null; death_date_text: string | null; death_date_precision: string; living_status: string; biography: string; sensitivity: string; moderation_status: string; residence_location_id?: string | null; source_sex?: 'M'|'F'|'U' }
type Residence = { id: string; label: string; region: string | null; country: string | null; latitude: number | null; longitude: number | null; sensitivity: string; moderation_status: string; location_kind: string; address_display_mode: 'town_country' | 'full_address'; display_address: string | null; privateAddress?: Pick<ResidenceDraft, 'addressLine1'|'addressLine2'|'street'|'houseNumber'|'postcode'|'formattedAddress'|'latitude'|'longitude'> }
type Relation = { id: string; person_1_id: string | null; person_2_id: string; relationship_type: string; confidence: string; start_date?: string | null; end_date?: string | null; start_date_text?: string | null; end_date_text?: string | null; created_at?: string }
type SourceFamilyGroup = { xref: string; parents: string[]; children: string[]; marriage?: MaritalEventDate | null; divorce?: MaritalEventDate | null; separation?: MaritalEventDate | null }
type Event = { id: string; event_type: string; title: string; event_date: string | null; event_date_end: string | null; event_date_text: string | null; event_date_precision: string; place_text: string | null; description: string; family_event_people: Array<{ family_member_id: string; role: string }> }
type ImportHistory = { id: string; source_filename: string; status: string; created_at: string; summary?: Record<string, unknown> }
type ImportDuplicate = { xref: string; candidates: Array<{ id: string; given_names: string; surname: string; birth_date: string | null }> }
type ExistingImportPerson = Pick<Person, 'given_names'|'surname'|'birth_date'>

const emptyForm = { given_names: '', surname: '', maiden_or_previous_names: '', alternate_names: '', birth_date: '', birth_date_end: '', birth_date_text: '', birth_date_precision: 'unknown', death_date: '', death_date_end: '', death_date_text: '', death_date_precision: 'unknown', living_status: 'unknown', biography: '', residence_location_id: '' }
const supabaseEnvironmentUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
// Version the saved controls so the old full-tree default does not override
// the full-family starting view for returning browsers.
const familyTreeUiKey = 'todd-family-tree-ui-state-v3'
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
  const [profilePhotos, setProfilePhotos] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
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
  // Start with the entire connected tree; users can narrow the view with the
  // existing controls and their choices persist for the current session.
  const [treeDepth, setTreeDepth] = useState(() => readTreeUi()?.treeDepth ?? 10)
  const [treeMode, setTreeMode] = useState<'extended'|'ancestors'|'descendants'|'immediate'>(() => readTreeUi()?.treeMode ?? 'extended')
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
    const [{ data: memberRows, error: memberError }, { data: relationRows, error: relationError }, profileResult, linkedPhotoResult, residenceResult, privateResidenceResult, { data: sourceLayout }] = await Promise.all([
      client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,alternate_names,birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision,living_status,biography,sensitivity,moderation_status,residence_location_id').eq('family_id', familyId).order('surname').order('given_names'),
      client.from('family_relationships').select('id,person_1_id,person_2_id,relationship_type,confidence,start_date,end_date,start_date_text,end_date_text,created_at,moderation_status').eq('family_id', familyId),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
      client.from('family_media_people').select('family_member_id,media_id,family_media_references!inner(media_kind)').eq('family_id', familyId),
      client.from('family_locations').select('id,label,region,country,latitude,longitude,sensitivity,moderation_status,location_kind,address_display_mode,display_address').eq('family_id', familyId).eq('location_kind', 'residence').order('label'),
      isAdmin ? client.from('family_location_private_details').select('location_id,formatted_address,address_line1,address_line2,street,house_number,postcode,exact_latitude,exact_longitude').eq('family_id', familyId) : Promise.resolve({ data: [], error: null }),
      client.rpc('get_family_tree_source_layout', { p_family_id: familyId }),
    ])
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
      ))
      const loadedPeople = approvedMemberRows as Person[]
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
        const thumbnailUrls = mediaByPerson.size ? await createFamilyMediaThumbnailUrlMaps(client, familyId, [...mediaByPerson.values()]) : {}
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
  useEffect(() => { void load() }, [client, familyId, view])
  useEffect(() => {
    if (!client || !familyId || view === 'import') return
    let active = true
    const refresh = async () => {
      const [primaryResult, linkedResult] = await Promise.all([
        client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
        client.from('family_media_people').select('family_member_id,media_id,family_media_references!inner(media_kind)').eq('family_id', familyId),
      ])
      if (!active || primaryResult.error || linkedResult.error) return
      const primaryByPerson = new Map((primaryResult.data ?? []).map((row) => [row.family_member_id, row.media_id]))
      const fallbackByPerson = new Map<string, string>()
      for (const row of linkedResult.data ?? []) { const mediaReference = row.family_media_references as unknown as { media_kind: string } | null; if (mediaReference?.media_kind === 'photo' && !fallbackByPerson.has(row.family_member_id)) fallbackByPerson.set(row.family_member_id, row.media_id) }
      const mediaByPerson = new Map(people.flatMap((person) => { const id = primaryByPerson.get(person.id) ?? fallbackByPerson.get(person.id); return id ? [[person.id, id] as const] : [] }))
      try {
        const thumbnailUrls = mediaByPerson.size ? await createFamilyMediaThumbnailUrlMaps(client, familyId, [...mediaByPerson.values()]) : {}
        if (active) setProfilePhotos(Object.fromEntries([...mediaByPerson.entries()].flatMap(([personId, mediaId]) => {
          const url = thumbnailUrls[mediaId]
          return url ? [[personId, url]] : []
        })))
      } catch { if (active) setProfilePhotos({}) }
    }
    const timer = window.setInterval(() => { void refresh() }, 45_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [client, familyId, people, view])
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
  const filtered = useMemo(() => people.filter((person) => [person.given_names, person.surname, ...person.maiden_or_previous_names, ...person.alternate_names].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [people, query])
  const parentsOf = (personId: string) => relations.filter((relation) => ['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_2_id === personId && relation.person_1_id).map((relation) => relation.person_1_id!)
  const childrenOf = (personId: string) => relations.filter((relation) => ['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_1_id === personId).map((relation) => relation.person_2_id)
  const siblingsOf = (personId: string) => new Set([...parentsOf(personId).flatMap((parentId) => childrenOf(parentId)), ...relations.filter((relation) => relation.relationship_type === 'sibling' && (relation.person_1_id === personId || relation.person_2_id === personId)).map((relation) => relation.person_1_id === personId ? relation.person_2_id : relation.person_1_id!)].filter((id) => id !== personId))
  const spousesOf = (personId: string) => relations.filter((relation) => ['spouse', 'partner'].includes(relation.relationship_type) && (relation.person_1_id === personId || relation.person_2_id === personId)).map((relation) => relation.person_1_id === personId ? relation.person_2_id : relation.person_1_id!).filter(Boolean)
  // The profile ID is the canonical archive identity. Deduplicate only repeated
  // rows for that same ID; same-name people remain separate profiles.
  const treePeople = useMemo(() => [...new Map(people.map((person) => [person.id, person])).values()], [people])
  const treePersonIds = useMemo(() => new Set(treePeople.map((person) => person.id)), [treePeople])
  const treeRelations = useMemo(() => relations.filter((relation) => treePersonIds.has(relation.person_2_id) && (!relation.person_1_id || treePersonIds.has(relation.person_1_id))), [relations, treePersonIds])
  const treeParentsOf = (personId: string) => treeRelations.filter((relation) => ['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_2_id === personId && relation.person_1_id).map((relation) => relation.person_1_id!)
  const treeChildrenOf = (personId: string) => treeRelations.filter((relation) => ['parent','step_parent','adoptive_parent','guardian'].includes(relation.relationship_type) && relation.person_1_id === personId).map((relation) => relation.person_2_id)
  const treeSiblingsOf = (personId: string) => {
    const recordedParents = treeRelations.filter((relation) => relation.relationship_type === 'parent' && relation.person_2_id === personId && relation.person_1_id).map((relation) => relation.person_1_id!)
    const sharedParentChildren = treeRelations.filter((relation) => relation.relationship_type === 'parent' && relation.person_1_id && recordedParents.includes(relation.person_1_id)).map((relation) => relation.person_2_id)
    const explicitlyLinked = treeRelations.filter((relation) => relation.relationship_type === 'sibling' && (relation.person_1_id === personId || relation.person_2_id === personId)).map((relation) => relation.person_1_id === personId ? relation.person_2_id : relation.person_1_id!)
    return new Set([...sharedParentChildren, ...explicitlyLinked].filter((id) => id !== personId))
  }
  const treeSelected = treePeople.find((person) => person.id === selectedId) ?? treePeople[0]
  const treePersonContext = useMemo(() => Object.fromEntries(treePeople.map((person) => {
    const parents = treeRelations.filter((relation) => relation.relationship_type === 'parent' && relation.person_2_id === person.id && relation.person_1_id).map((relation) => treePeople.find((candidate) => candidate.id === relation.person_1_id)).filter((candidate): candidate is Person => Boolean(candidate))
    const partners = treeRelations.filter((relation) => ['spouse', 'partner'].includes(relation.relationship_type) && (relation.person_1_id === person.id || relation.person_2_id === person.id)).map((relation) => treePeople.find((candidate) => candidate.id === (relation.person_1_id === person.id ? relation.person_2_id : relation.person_1_id))).filter((candidate): candidate is Person => Boolean(candidate))
    if (parents.length) return [person.id, `Child of ${parents.map(displayName).join(' & ')}`]
    if (partners.length) return [person.id, `Partner of ${partners.map(displayName).join(' & ')}`]
    return [person.id, '']
  })), [treePeople, treeRelations])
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
    setStatus(editingId ? 'Profile updated.' : 'Profile added with restrictive privacy settings.'); setForm(emptyForm); setEditingId(''); setShowPersonEditor(false); await load()
  }
  async function saveRelationship(e: FormEvent) {
    e.preventDefault(); if (!client || !familyId || !user || !isAdmin) return
    const unknownParent = relationshipForm.type === 'unknown-parent'
    const { error: relationError } = await client.from('family_relationships').insert({ family_id: familyId, person_1_id: unknownParent ? null : relationshipForm.person1 || null, person_2_id: relationshipForm.person2, relationship_type: unknownParent ? 'parent' : relationshipForm.type, confidence: unknownParent ? 'unknown' : 'known', sensitivity: 'sensitive', moderation_status: 'approved', created_by: user.id })
    if (relationError) { setError('Relationship was not saved. Check that two different profiles are selected.'); return }
    setStatus('Relationship added with sensitive privacy settings.'); setRelationshipForm({ type: 'parent', person1: '', person2: '' }); setShowRelationshipEditor(false); await load()
  }
  async function saveEvent(e: FormEvent) {
    e.preventDefault(); if (!client || !familyId || !user || !isAdmin) return
    const { data, error: eventError } = await client.from('family_events').insert({ family_id: familyId, event_type: eventForm.type, title: eventForm.title.trim(), description: eventForm.description.trim(), event_date: eventForm.date || null, event_date_text: eventForm.dateText.trim() || null, event_date_precision: eventForm.date ? 'exact' : eventForm.dateText ? 'approximate' : 'unknown', place_text: eventForm.place.trim() || null, sensitivity: 'sensitive', moderation_status: 'approved', created_by: user.id }).select('id').single()
    if (eventError || !data) { setError('Life event could not be saved.'); return }
    const { error: linkError } = await client.from('family_event_people').insert({ family_id: familyId, event_id: data.id, family_member_id: eventForm.person, role: 'principal' })
    if (linkError) { setError('The event was saved, but its profile link failed. Ask an administrator to review the event before retrying.'); return }
    setStatus('Life event added.'); setEventForm({ person: '', type: 'birth', title: '', date: '', dateText: '', place: '', description: '' }); setShowEventEditor(false); await load()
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
    setStatus(`Local GEDCOM sync committed. Added ${data.result?.created_members ?? 0} people; updated ${data.updated_profiles ?? 0} profiles from unchanged source-controlled fields; left ${data.conflicting_fields_left_unchanged ?? 0} manual edits untouched; added ${data.added_events_for_existing_profiles ?? 0} events to matched profiles; consolidated ${data.consolidated_duplicate_events ?? 0} exact duplicate events; flagged ${data.conflicting_event_dates ?? 0} event date conflicts for Family Record Review.${data.completion_warnings?.length ? ` ${data.completion_warnings.length} additional item(s) need review.` : ''}`); setStagedImport(null); setPreview(null); setFilename(''); setGedcomText(''); await load()
  }
  async function rollbackImport(importId: string) {
    if (!client || !familyId || !window.confirm('Roll back only the records created by this GEDCOM import?')) return
    setImportBusy(true); setError(''); setStatus('')
    const { data, error: invokeError } = await client.functions.invoke('import-family-gedcom', { body: { action: 'rollback', family_id: familyId, import_id: importId } })
    setImportBusy(false)
    if (invokeError || data?.error) { setError(data?.error ?? 'Rollback was blocked. Review any family links added after this import.'); return }
    setStatus('Importer-created records were rolled back; import history was retained.'); await load()
  }

  return <section className="archive-page">
    {view !== 'profile' && <div className="archive-heading"><div><p className="eyebrow">Family archive · Scottish branches</p><h1>{view === 'tree' ? 'Family tree' : view === 'directory' ? 'Family members' : 'GEDCOM import preview'}</h1><p>{view === 'tree' ? 'Follow parent, child and partner connections through the generations.' : view === 'directory' ? 'Search the family archive and open individual profiles.' : 'Review a local file before any records are written.'}</p></div>{view !== 'import' && isAdmin && <button className="archive-quiet-action" onClick={() => onNavigate('administration')}>Administration ↗</button>}</div>}
    {view === 'profile' && <><div className="archive-profile-toolbar"><button type="button" className="archive-quiet-action" onClick={() => window.history.state?.previousRoute ? window.history.back() : onNavigate('family-members')}>← Back</button><button type="button" className="archive-quiet-action" onClick={() => onNavigate('family-tree')}>View in family tree ↗</button></div>{loading ? <p className="archive-empty">Loading family profile…</p> : selected ? <Profile person={selected} all={people} residences={residences} parents={parentsOf(selected.id)} children={childrenOf(selected.id)} siblings={[...siblingsOf(selected.id)]} relationships={relations} spouses={spousesOf(selected.id)} spouseStatuses={Object.fromEntries(spousesOf(selected.id).map((id) => [id, maritalStatusForPair(selected.id, id, sourceFamilyGroups, treeRelations)]))} events={events} client={client} familyId={familyId} isAdmin={isAdmin} onSelect={openPersonProfile} onOpenMedia={onOpenMedia} onProfileUpdated={() => void load()} onProfilePhotoChange={(url) => setProfilePhotos((current) => ({ ...current, [selected.id]: url ?? '' }))} /> : <div className="archive-empty"><h2>Profile unavailable</h2><p>This family record is not visible in the current archive session.</p></div>}</>}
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
      {isAdmin && s…9329 tokens truncated…y_address ? currentResidence.display_address : [currentResidence.label, currentResidence.region, currentResidence.country].filter(Boolean).join(', ')}</p>}{isAdmin && <button type="button" className="archive-quiet-action profile-edit-trigger" aria-expanded={editingProfile} onClick={() => { setEditingProfile((open) => !open); setProfileError(''); setProfileMessage('') }}>{editingProfile ? 'Close profile editor' : 'Edit Profile'}</button>}</div></div>
    {profileMessage && <p className="admin-success" role="status">{profileMessage}</p>}{profileError && <p className="admin-error" role="alert">{profileError}</p>}
    {isAdmin && editingProfile && <form className="profile-edit-form" onSubmit={(event) => void saveProfile(event)}><div><p className="eyebrow">Administrator tools</p><h3>Edit family profile</h3></div><div className="profile-edit-grid"><label>Given names<input required value={profileDraft.given_names} onChange={(event) => setProfileDraft({ ...profileDraft, given_names: event.target.value })} /></label><label>Surname<input required value={profileDraft.surname} onChange={(event) => setProfileDraft({ ...profileDraft, surname: event.target.value })} /></label><label>Maiden or previous names<input value={profileDraft.maiden_or_previous_names} onChange={(event) => setProfileDraft({ ...profileDraft, maiden_or_previous_names: event.target.value })} /></label><label>Alternative names<input value={profileDraft.alternate_names} onChange={(event) => setProfileDraft({ ...profileDraft, alternate_names: event.target.value })} /></label><label>Birth date<input type="date" value={profileDraft.birth_date} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date: event.target.value })} /></label><label>Birth date end<input type="date" value={profileDraft.birth_date_end} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date_end: event.target.value })} /></label><label>Birth date precision<select value={profileDraft.birth_date_precision} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date_precision: event.target.value })}>{['unknown','exact','approximate','before','after','between','year','month'].map((item) => <option key={`birth-${item}`}>{item}</option>)}</select></label><label>Birth date note<input value={profileDraft.birth_date_text} onChange={(event) => setProfileDraft({ ...profileDraft, birth_date_text: event.target.value })} placeholder="Approximate or incomplete date" /></label><label>Death date<input type="date" value={profileDraft.death_date} onChange={(event) => setProfileDraft({ ...profileDraft, death_date: event.target.value })} /></label><label>Death date end<input type="date" value={profileDraft.death_date_end} onChange={(event) => setProfileDraft({ ...profileDraft, death_date_end: event.target.value })} /></label><label>Death date precision<select value={profileDraft.death_date_precision} onChange={(event) => setProfileDraft({ ...profileDraft, death_date_precision: event.target.value })}>{['unknown','exact','approximate','before','after','between','year','month'].map((item) => <option key={`death-${item}`}>{item}</option>)}</select></label><label>Death date note<input value={profileDraft.death_date_text} onChange={(event) => setProfileDraft({ ...profileDraft, death_date_text: event.target.value })} placeholder="Approximate or incomplete date" /></label><label>Living status<select value={profileDraft.living_status} onChange={(event) => setProfileDraft({ ...profileDraft, living_status: event.target.value })}><option value="unknown">Unknown (private)</option><option value="living">Living (private)</option><option value="deceased">Deceased</option></select></label><label className="profile-edit-biography">Biography<textarea rows={5} value={profileDraft.biography} onChange={(event) => setProfileDraft({ ...profileDraft, biography: event.target.value })} /></label></div><fieldset className="profile-edit-residence"><legend>{profileDraft.living_status === 'deceased' ? 'Last known residence' : profileDraft.living_status === 'living' ? 'Current residence' : 'Residence (living status unknown)'}</legend><ResidenceLocationPicker id={`profile-residence-${person.id}`} value={residenceDraft} existing={residences.map((place) => ({ ...residenceDraftFromRecord(place), id: place.id, sensitivity: place.sensitivity, moderation_status: place.moderation_status }))} selectedExistingId={profileDraft.residence_location_id} lockSelectedExistingDetails={Boolean(profileDraft.residence_location_id)} onExistingSelect={(id) => setProfileDraft((current) => ({ ...current, residence_location_id: id }))} onChange={setResidenceDraft} /><div className="profile-edit-map"><ResidenceMapPreview value={residenceDraft} onCoordinateSelect={(latitude, longitude) => { setProfileDraft((current) => ({ ...current, residence_location_id: '' })); setResidenceDraft((current) => ({ ...current, latitude: latitude.toFixed(6), longitude: longitude.toFixed(6) })) }} /></div><p>Select a worldwide address suggestion or adjust the map marker. New profile residences are administrator-only by default; use Family Locations to manage visibility or edit an existing shared residence.</p><button type="button" className="archive-text-action" onClick={() => { setProfileDraft((current) => ({ ...current, residence_location_id: '' })); setResidenceDraft({ ...emptyResidenceDraft }) }}>Clear residence</button></fieldset><div className="profile-edit-actions"><button className="archive-primary" disabled={profileSaving}>{profileSaving ? 'Saving…' : 'Save profile'}</button><button type="button" className="archive-quiet-action" disabled={profileSaving} onClick={() => setEditingProfile(false)}>Cancel</button></div></form>}
    {(person.maiden_or_previous_names.length > 0 || person.alternate_names.length > 0) && <p className="profile-muted">Also known as: {[...person.maiden_or_previous_names, ...person.alternate_names].map((name) => name.trim()).join(', ')}</p>}{person.biography && <p className="profile-bio">{person.biography}</p>}
    <h3>Family connections</h3>{kin.length ? <div className="connection-list">{kin.map(({ kind, id, caption }) => { const relative = all.find((item) => item.id === id); return relative ? <button key={`${kind}-${id}`} onClick={() => onSelect(id)}><small>{relationshipLabel(kind)}</small><strong>{displayName(relative)}</strong>{caption && <span className="connection-status-date">{caption}</span>}</button> : null })}</div> : <p className="profile-muted">No visible relationships have been recorded.</p>}
    <h3>Life events and timeline</h3>{events.length ? <ol className="profile-events">{events.map((event) => { const readableTitle = readableEventTitle(event.title, event.event_type); const readableType = readableEventTitle(event.event_type, event.event_type); return <li key={event.id}><span>{readableTitle === readableType || readableType === 'Other' ? 'Life event' : readableType}</span><strong>{readableTitle}</strong><small>{displayDate(event.event_date, event.event_date_text, event.event_date_precision, event.event_date_end)}{event.place_text ? ` · ${event.place_text}` : ''}</small>{eventMedia[event.id]?.length ? <div className="profile-event-media">{eventMedia[event.id].map((media) => <button key={media.id} onClick={() => onOpenMedia(media.id)} aria-label={`Open ${media.title}`}><img src={media.url} alt="" loading="lazy" /><span>{media.title}</span></button>)}</div> : null}</li> })}</ol> : <p className="profile-muted">No visible birth, marriage, death, or other events have been recorded.</p>}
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

function TreeCard({ person, selected, photo, relationLabel, onSelect, onOpenProfile, canCollapse, collapsed, onToggle }: { person: Person; selected: boolean; photo?: string; relationLabel?: string; onSelect: (id: string) => void; onOpenProfile: (id: string) => void; canCollapse: boolean; collapsed: boolean; onToggle: (id: string) => void }) {
  const name = displayName(person)
  const year = (date: string | null, text: string | null) => (date ?? text ?? '').match(/(?:^|\D)(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})(?:\D|$)/)?.[1] ?? ''
  const birth = year(person.birth_date, person.birth_date_text)
  const hasDeath = Boolean(person.death_date || person.death_date_end || person.death_date_text || person.living_status === 'deceased')
  const death = hasDeath ? year(person.death_date, person.death_date_text) : ''
  const lifeYears = birth && death ? `${birth}–${death}` : birth ? `${birth}–${hasDeath ? '?' : 'Living'}` : death ? `?–${death}` : hasDeath ? 'Dates unknown' : 'Living'
  const placeholder = person.source_sex === 'M' ? 'male' : person.source_sex === 'F' ? 'female' : 'neutral'
  return <div className={`tree-node ${selected ? 'selected' : ''}`} data-person-id={person.id}><button className="tree-person" onClick={() => onSelect(person.id)} aria-label={`Make ${name} the Starting Person, ${lifeYears}`} aria-pressed={selected}><span className="tree-avatar">{photo ? <img src={photo} alt="" loading="lazy" /> : <span className={`tree-placeholder tree-placeholder-${placeholder}`} aria-hidden="true"><svg viewBox="0 0 100 100" focusable="false">{person.source_sex === 'F' ? <><circle cx="50" cy="39" r="20" fill="#e49a7c"/><path d="M25 43c-5-25 9-38 26-38 17 0 28 14 24 39-5-5-8-13-9-22-10 7-24 10-41 9z" fill="#963d27"/><circle cx="78" cy="30" r="9" fill="#963d27"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#b7563b"/></> : person.source_sex === 'M' ? <><circle cx="50" cy="40" r="19" fill="#79abc0"/><path d="M31 38c1-19 11-29 25-27 12 1 18 10 17 24-7-5-16-9-26-9-4 6-9 10-16 12z" fill="#3d4966"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#465875"/></> : <><circle cx="50" cy="38" r="19" fill="#aab7bd"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#687781"/></>}</svg></span>}</span><span className="tree-person-copy"><strong title={name}>{name}</strong>{relationLabel && <em className="tree-person-relation">{relationLabel}</em>}<small className="tree-life-dates" title={hasDeath && !death ? 'Death recorded; year unavailable' : undefined}>{lifeYears}</small></span></button><button type="button" className="tree-profile-button" onClick={(event) => { event.stopPropagation(); onOpenProfile(person.id) }} aria-label={`View profile for ${name}`} title="View profile">↗</button>{canCollapse && <button type="button" className="tree-branch-toggle" onClick={(event) => { event.stopPropagation(); onToggle(person.id); }} aria-label={`${collapsed ? 'Expand' : 'Collapse'} family branch for ${name}`} aria-expanded={!collapsed}>{collapsed ? '⌄' : '⌃'}</button>}</div>
}

function TreeDiagram({ people, relations, sourceFamilyGroups, selected, depth, mode, fitKey, parentsOf, childrenOf, siblingsOf, photoByPerson, onSelect, onOpenProfile }: { people: Person[]; relations: Relation[]; sourceFamilyGroups: SourceFamilyGroup[]; selected?: Person; depth: number; mode: 'extended'|'ancestors'|'descendants'|'immediate'; fitKey: string; parentsOf: (id: string) => string[]; childrenOf: (id: string) => string[]; siblingsOf: (id: string) => string[]; photoByPerson: Record<string, string>; onSelect: (id: string) => void; onOpenProfile: (id: string) => void }) {
  type FamilyUnit = { id: string; parents: string[]; children: string[]; marriages: MaritalEventDate[]; divorces: MaritalEventDate[]; separations: MaritalEventDate[] }
  type TreeDatum = { unit: FamilyUnit | null; children?: TreeDatum[] }
  type Positioned = { key: string; unit: FamilyUnit; x: number; y: number; width: number; depth: number; parentKey?: string; side: 'tree'|'ancestor' }
  const cardWidth = 100, cardHeight = 155, partnerGap = 6, generationGap = 172, familyGap = 36, boardMargin = 36, minimumTreeScale = 0.025
  const frameRef = useRef<HTMLDivElement>(null), boardRef = useRef<HTMLDivElement>(null), explorerRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const [zoom, setZoom] = useState(() => readTreeCanvasOnReturn(fitKey)?.zoom ?? 1)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(readTreeCanvasOnReturn(fitKey)?.collapsed ?? []))
  const [fitTransition, setFitTransition] = useState(false)
  const [fullScreen, setFullScreen] = useState(false)
  const zoomRef = useRef(zoom); zoomRef.current = zoom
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
    const add = (id: string, parentIds: string[], childIds: string[]) => {
      const parents = [...new Set(parentIds)].filter((personId) => peopleById.has(personId)).sort()
      const children = [...new Set(childIds)].filter((personId) => peopleById.has(personId)).sort(birthOrder)
      if (!parents.length) return
      const key = `family:${parents.join('|')}`
      const previous = grouped.get(key)
      grouped.set(key, { id: previous ? `${previous.id}+${id}` : id, parents, children: [...new Set([...(previous?.children ?? []), ...children])].sort(birthOrder), marriages: previous?.marriages ?? [], divorces: previous?.divorces ?? [], separations: previous?.separations ?? [] })
    }
    const validPersonIds = new Set(peopleById.keys())
    for (const group of mergeCanonicalFamilyUnits(sourceFamilyGroups, validPersonIds)) {
      const records = sourceFamilyGroups.filter((item) => item.parents.slice().sort().join('|') === group.parents.join('|'))
      grouped.set(`family:${group.parents.join('|')}`, { id: group.sourceXrefs.join('+'), parents: group.parents, children: group.children.sort(birthOrder), marriages: records.flatMap((item) => item.marriage ? [item.marriage] : []), divorces: records.flatMap((item) => item.divorce ? [item.divorce] : []), separations: records.flatMap((item) => item.separation ? [item.separation] : []) })
    }
    const inSource = (child: string, parent: string) => sourceFamilyGroups.some((group) => group.children.includes(child) && group.parents.includes(parent))
    const relationshipChildren = new Map<string, string[]>()
    for (const relation of relations) {
      if (relation.relationship_type !== 'parent' || !relation.person_1_id) continue
      const parentIds = [...new Set(relations.filter((candidate) => candidate.relationship_type === 'parent' && candidate.person_2_id === relation.person_2_id && candidate.person_1_id).map((candidate) => candidate.person_1_id!))].filter((id) => peopleById.has(id)).sort()
      if (!parentIds.length || parentIds.some((id) => inSource(relation.person_2_id, id))) continue
      const key = parentIds.join('|')
      relationshipChildren.set(key, [...new Set([...(relationshipChildren.get(key) ?? []), relation.person_2_id])])
    }
    for (const [key, childIds] of relationshipChildren) add(`relationship:${key}`, key.split('|'), childIds)
    for (const relation of relations.filter((item) => ['spouse','partner'].includes(item.relationship_type) && item.person_1_id)) {
      const parentIds = [relation.person_1_id!, relation.person_2_id].sort()
      if (!grouped.has(`family:${parentIds.join('|')}`)) {
        const leftChildren = new Set(relations.filter((edge) => edge.relationship_type === 'parent' && edge.person_1_id === parentIds[0]).map((edge) => edge.person_2_id))
        const sharedChildren = relations.filter((edge) => edge.relationship_type === 'parent' && edge.person_1_id === parentIds[1] && leftChildren.has(edge.person_2_id)).map((edge) => edge.person_2_id)
        add(`partnership:${parentIds.join('|')}`, parentIds, sharedChildren)
      }
    }
    return [...grouped.values()]
  }, [sourceFamilyGroups, relations, peopleById])
  const familyIndex = useMemo(() => {
    const byParent = new Map<string, FamilyUnit[]>(), byChild = new Map<string, FamilyUnit[]>()
    for (const unit of familyUnits) {
      for (const id of unit.parents) byParent.set(id, [...(byParent.get(id) ?? []), unit])
      for (const id of unit.children) byChild.set(id, [...(byChild.get(id) ?? []), unit])
    }
    return { byParent, byChild }
  }, [familyUnits])
  const solo = (id: string): FamilyUnit => ({ id: `person:${id}`, parents: [id], children: [], marriages: [], divorces: [], separations: [] })
  const parentFamilies = selected ? familyIndex.byChild.get(selected.id) ?? [] : []
  const selectedUnions = selected ? familyIndex.byParent.get(selected.id) ?? [] : []
  const birthParentIds = selected ? [...new Set(relations.filter((relation) => relation.relationship_type === 'parent' && relation.person_2_id === selected.id && relation.person_1_id).map((relation) => relation.person_1_id!))] : []
  const fallbackBirth = selected && birthParentIds.length ? { id: `recorded-parents:${birthParentIds.slice().sort().join('|')}`, parents: birthParentIds, children: [...new Set([selected.id, ...siblingsOf(selected.id)])].sort(birthOrder), marriages: [], divorces: [], separations: [] } : null
  const baseFamilies: FamilyUnit[] = mode === 'descendants'
    ? (selectedUnions.length ? selectedUnions : selected ? [solo(selected.id)] : [])
    : parentFamilies.length ? parentFamilies : fallbackBirth ? [fallbackBirth] : selectedUnions.length ? selectedUnions : selected ? [solo(selected.id)] : []

  const layout = useMemo(() => {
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
    }).sort((a, b) => birthOrder(a.childId, b.childId) || a.family.id.localeCompare(b.family.id)).map((item) => item.family)
    const descendantData = (unit: FamilyUnit, level: number, path: Set<string>): TreeDatum => {
      const maxDepth = mode === 'immediate' ? 2 : depth
      if (mode === 'ancestors' && level >= 1) return { unit }
      if (mode === 'immediate' && level >= 1 && !unit.parents.includes(selected.id)) return { unit }
      if (level >= maxDepth || unitCollapsed(unit)) return { unit }
      const nextPath = new Set(path); unit.parents.forEach((id) => nextPath.add(id))
      const children = childUnits(unit, nextPath).flatMap((childUnit) => {
        const isSelectedBranch = childUnit.parents.includes(selected.id)
        if (mode === 'ancestors' && !isSelectedBranch) return []
        if (childUnit.parents.every((id) => nextPath.has(id)) && !childUnit.children.length) return []
        return [descendantData(childUnit, level + 1, nextPath)]
      })
      return { unit, children }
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
      positions.push({ key, unit: node.data.unit, x: node.x, y, width: widthOf(node.data.unit), depth: node.depth, parentKey: node.parent ? keyByDesc.get(node.parent) : undefined, side: 'tree' })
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
    const connect = (one: Positioned, two: Positioned, kind = 'branch') => {
      const upper = one.y < two.y ? one : two, lower = one.y < two.y ? two : one
      if (lower.y <= upper.y + cardHeight) return
      const mid = upper.y + cardHeight + (lower.y - upper.y - cardHeight) / 2
      lines.push({ d: `M ${upper.x} ${upper.y + cardHeight} V ${mid} H ${lower.x} V ${lower.y}`, kind })
    }
    for (const node of positioned.filter((item) => item.side === 'tree' && item.parentKey)) {
      const parent = byKey.get(node.parentKey!)
      if (parent) connect(parent, node)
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
    return { nodes: positioned, lines, width, height }
  }, [selected?.id, baseFamilies, familyIndex, peopleById, relations, collapsed, mode, depth])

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
      if (settling || restoringSavedCanvas) return
      fitToScreen('instant')
    })
    observer.observe(frame)
    const onWindowResize = () => fitToScreen('instant')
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

  return <div ref={explorerRef} className={`tree-explorer ${fullScreen ? 'tree-is-fullscreen' : ''}`}>
    <div className="tree-explorer-toolbar" role="toolbar" aria-label="Family tree navigation">
      <div className="tree-zoom-controls"><button type="button" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(minimumTreeScale, +(value - 0.1).toFixed(2)))}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(2, +(value + 0.1).toFixed(2)))}>＋</button></div>
      <button type="button" aria-label="Fit to screen" onClick={() => fitToScreen()}>Fit to screen</button><button type="button" aria-label="Centre selected person" onClick={() => centerSelected()}>Centre selected</button><button type="button" aria-label="Reset view" onClick={resetView}>Reset view</button>
      <button type="button" onClick={() => { const node = explorerRef.current; if (!node) return; if (document.fullscreenElement) void document.exitFullscreen(); else void node.requestFullscreen().catch(() => undefined) }}>{fullScreen ? 'Exit full screen' : 'Full screen'}</button>
    </div>
    <div className="tree-pan-hint">Drag the chart to pan · select a person for their profile · use +/− to zoom</div>
    <div className="tree-relationship-legend" aria-label="Family tree relationship legend"><span><i className="partner" />Current marriage or partnership</span><span><i className="partner former" />Divorced or separated relationship</span><span><i />Recorded parent/child</span><span><i className="step" />Step-parent</span><span><i className="adoptive" />Adoptive parent or guardian</span></div>
    <div ref={frameRef} className={`tree-scroll tree-pan-frame ${fitTransition ? 'tree-selection-transition' : ''}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { dragRef.current = null }} onPointerCancel={() => { dragRef.current = null }}>
      <div className="tree-board-scale" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
        <div ref={boardRef} className="tree-board tree-board-redesigned tree-hierarchy-board" style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}>
          <svg className="tree-link-layer" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-label="Recorded family connections">{layout.lines.map((line, index) => <path key={`${line.kind}-${index}`} d={line.d} className={`tree-link-${line.kind}${line.dashed ? ' tree-link-former' : ''}`}><title>{line.label ?? (line.kind === 'partner' ? 'Recorded spouse or partner' : 'Recorded family relationship')}</title></path>)}</svg>
          {layout.nodes.map((node) => <div key={node.key} className="tree-family-unit" style={{ left: node.x - node.width / 2, top: node.y, width: node.width }} data-family-unit={node.unit.id} data-family-node-key={node.key} data-parent-unit-key={node.parentKey ?? ''} data-parent-ids={node.unit.parents.join(' ')} data-child-ids={node.unit.children.join(' ')}>
            {node.unit.parents.map((id) => peopleById.get(id)).filter((person): person is Person => Boolean(person)).map((person) => <TreeCard key={`${node.key}:${person.id}`} person={person} selected={person.id === selected?.id} photo={photoByPerson[person.id]} relationLabel={relationshipLabels.get(person.id)} onSelect={onSelect} onOpenProfile={onOpenProfile} canCollapse={hasBranch(person.id)} collapsed={node.unit.parents.some((parent) => collapsed.has(parent))} onToggle={toggleBranch} />)}
          </div>)}
        </div>
      </div>
    </div>
  </div>
}
