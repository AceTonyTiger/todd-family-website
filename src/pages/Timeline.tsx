import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { createFamilyMediaThumbnailUrls } from '../lib/privateMedia'
import { dedupeUpcomingDates, timelineDateLabel, timelineEventIcon, timelineYear, type TimelineDate } from '../lib/timeline'
import { timelineHistory } from '../data/timelineHistory'
import { classifyLifeStatus, type StatsEvent, type StatsPerson } from '../lib/familyStatistics'
import './timeline.css'

type Person = { id: string; given_names: string; surname: string; birth_date: string | null; birth_date_precision: string; death_date: string | null; death_date_text?: string | null; death_date_precision: string; living_status: string; moderation_status: string }
type EventPerson = { family_member_id: string; role?: string }
type Citation = { citation_detail: string; family_sources: { title: string; citation: string; url: string | null } | null }
type Event = TimelineDate & { id: string; title: string; event_type: string; place_text: string | null; location_id?: string | null; description: string; sensitivity: string; moderation_status: string; family_event_people: EventPerson[]; citations?: Citation[]; media?: Array<{ id: string; title: string; url?: string }> }
type ContextItem = { id: string; feature_key: string; title: string; description: string; body: string; event_date: string | null; event_date_text: string | null; event_date_precision: string; place_text: string | null; sensitivity: string; moderation_status: string; created_at: string; family_site_content_people: Array<{ family_member_id: string }>; family_site_content_media: Array<{ media_id: string }>; curated?: boolean; source_title?: string; source_url?: string }
type PlannedEvent = { id: string; title: string; description: string; body: string; event_date: string | null; event_date_text: string | null; event_date_precision: string; place_text: string | null; sensitivity: string; moderation_status: string }
type PhotoUrl = { id: string; title: string; url: string }
const PAGE_SIZE = 30
const batches = <T,>(items: T[], size = 75) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
const emptyContext = { title: '', description: '', body: '', event_date: '', event_date_text: '', event_date_precision: 'unknown', place_text: '', source_url: '' }
const emptyPlannedEvent = { title: '', description: '', event_date: '', event_date_text: '', place_text: '' }
const fullName = (person: Person) => `${person.given_names} ${person.surname}`.trim() || 'Name not recorded'
const familyEventTypes = ['birth', 'marriage', 'wedding', 'partnership', 'divorce', 'death', 'residence', 'education', 'occupation', 'military_service', 'migration', 'achievement', 'tradition', 'other']
const eventLabel = (type: string) => type.replaceAll('_', ' ').replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase())

function nextOccurrence(dateValue: string | null | undefined, now: Date) {
  if (!dateValue || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return null
  const [, month, day] = dateValue.split('-').map(Number)
  const thisYear = new Date(Date.UTC(now.getUTCFullYear(), month - 1, day))
  const next = thisYear >= new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) ? thisYear : new Date(Date.UTC(now.getUTCFullYear() + 1, month - 1, day))
  const delta = Math.ceil((next.getTime() - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400000)
  return { date: next, days: delta }
}
function sourceFromBody(body: string) { return body.match(/(?:^|\n)Source:\s*(https?:\/\/\S+)/i)?.[1] ?? '' }

export function Timeline({ onNavigate, onOpenProfile, onOpenMedia }: { onNavigate: (page: string) => void; onOpenProfile: (id: string) => void; onOpenMedia: (id: string) => void }) {
  const { client, membership, user } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const admin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const familyId = membership?.family_id
  const [events, setEvents] = useState<Event[]>([])
  const [context, setContext] = useState<ContextItem[]>([])
  const [plannedEvents, setPlannedEvents] = useState<PlannedEvent[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [photoUrls, setPhotoUrls] = useState<PhotoUrl[]>([])
  const [portraitByPerson, setPortraitByPerson] = useState<Record<string, string>>({})
  const [eventPhotos, setEventPhotos] = useState<Record<string, PhotoUrl[]>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [contextVisible, setContextVisible] = useState(true)
  const [sort, setSort] = useState<'oldest' | 'newest'>('oldest')
  const [search, setSearch] = useState('')
  const [branch, setBranch] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [fromYear, setFromYear] = useState('')
  const [toYear, setToYear] = useState('')
  const [century, setCentury] = useState('all')
  const [decade, setDecade] = useState('all')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [expanded, setExpanded] = useState<string[]>([])
  const [contextForm, setContextForm] = useState(emptyContext)
  const [editingContextId, setEditingContextId] = useState('')
  const [contextFormOpen, setContextFormOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [contextError, setContextError] = useState('')
  const [plannedForm, setPlannedForm] = useState(emptyPlannedEvent)
  const [plannedFormOpen, setPlannedFormOpen] = useState(false)
  const [editingPlannedId, setEditingPlannedId] = useState('')
  const [plannedError, setPlannedError] = useState('')
  const [today] = useState(() => new Date())

  const load = useCallback(async () => {
    if (!client || !familyId) { setError(!client ? 'Your archive connection is unavailable. Sign in again to load the family timeline.' : 'No active family archive is linked to this account.'); setLoading(false); return }
    setError('')
    try {
    const [eventResult, peopleResult, contextResult, plannedResult, profileResult] = await Promise.all([
      // Keep the core query compatible with the previously working timeline. Optional
      // archive joins can be unavailable on older local schemas and must not hide events.
      client.from('family_events').select('id,title,event_type,event_date,event_date_end,event_date_text,event_date_precision,place_text,location_id,description,sensitivity,moderation_status,family_event_people(family_member_id,role)').eq('family_id', familyId).order('event_date', { ascending: true, nullsFirst: false }),
      client.from('family_members').select('id,given_names,surname,birth_date,birth_date_precision,death_date,death_date_text,death_date_precision,living_status,moderation_status').eq('family_id', familyId).order('surname').order('given_names'),
      client.from('family_site_content').select('id,feature_key,title,description,body,event_date,event_date_text,event_date_precision,place_text,sensitivity,moderation_status,created_at,family_site_content_people(family_member_id),family_site_content_media(media_id)').eq('family_id', familyId).eq('feature_key', 'timeline').order('event_date', { ascending: true, nullsFirst: false }),
      client.from('family_site_content').select('id,title,description,body,event_date,event_date_text,event_date_precision,place_text,sensitivity,moderation_status').eq('family_id', familyId).eq('feature_key', 'family-events').order('event_date', { ascending: true, nullsFirst: false }),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
    ])
    if (eventResult.error || peopleResult.error) { setError(`The family timeline could not be loaded: ${(eventResult.error ?? peopleResult.error)?.message ?? 'database request failed'}`); setLoading(false); return }
    if (contextResult.error) console.warn('Timeline historical-context request failed:', contextResult.error.message)
    if (plannedResult.error) setPlannedError(`Planned events could not be loaded: ${plannedResult.error.message}`)
    if (profileResult.error) console.warn('Timeline profile-photo links could not be loaded:', profileResult.error.message)
    let visiblePeople = (peopleResult.data ?? []) as Person[]
    let visibleEvents = (eventResult.data ?? []) as unknown as Event[]
    let visibleContext = (contextResult.data ?? []) as unknown as ContextItem[]
    let visiblePlanned = (plannedResult.data ?? []) as unknown as PlannedEvent[]
    if (actualRole !== 'administrator' || effectiveRole !== 'administrator') {
      visiblePeople = visiblePeople.filter(person => person.moderation_status === 'approved')
      const visibleIds = new Set(visiblePeople.map(person => person.id))
      visibleEvents = visibleEvents.filter(event => event.moderation_status === 'approved' && event.sensitivity === 'general' && !/\d/.test(event.place_text ?? '') && event.family_event_people.every(link => visibleIds.has(link.family_member_id))).map(event => ({ ...event, family_event_people: event.family_event_people.filter(link => visibleIds.has(link.family_member_id)) }))
      visibleContext = visibleContext.filter(item => item.moderation_status === 'approved' && item.sensitivity === 'general' && !/\d/.test(item.place_text ?? '')).map(item => ({ ...item, family_site_content_people: item.family_site_content_people.filter(link => visibleIds.has(link.family_member_id)) }))
      visiblePlanned = visiblePlanned.filter(item => item.moderation_status === 'approved' && item.sensitivity === 'general' && !/\d/.test(item.place_text ?? ''))
    }
    // Citations and event media are optional enrichments. Fetch them after the core
    // event list so a missing relationship cannot turn a healthy timeline into zero.
    const eventIds = visibleEvents.map(event => event.id)
    const eventIdBatches = batches(eventIds)
    const [citationResults, eventMediaResults] = eventIdBatches.length ? await Promise.all([
      Promise.all(eventIdBatches.map(ids => client.from('family_source_citations').select('event_id,citation_detail,family_sources(title,citation,url)').eq('family_id', familyId).in('event_id', ids))),
      Promise.all(eventIdBatches.map(ids => client.from('family_media_events').select('event_id,media_id,family_media_references!inner(id,title,media_kind)').eq('family_id', familyId).in('event_id', ids))),
    ]) : [[], []]
    for (const result of citationResults) if (result.error) console.warn('Timeline source citations could not be loaded:', result.error.message)
    for (const result of eventMediaResults) if (result.error) console.warn('Timeline event photo links could not be loaded:', result.error.message)
    const citationsByEvent: Record<string, Citation[]> = {}
    for (const row of citationResults.flatMap(result => result.data ?? []) as any[]) citationsByEvent[row.event_id] = [...(citationsByEvent[row.event_id] ?? []), { citation_detail: row.citation_detail, family_sources: row.family_sources }]
    const mediaByEvent: Record<string, Array<{ id: string; title: string }>> = {}
    for (const row of eventMediaResults.flatMap(result => result.data ?? []) as any[]) {
      const media = row.family_media_references
      if (media?.media_kind === 'photo') mediaByEvent[row.event_id] = [...(mediaByEvent[row.event_id] ?? []), { id: media.id, title: media.title }]
    }
    visibleEvents = visibleEvents.map(event => ({ ...event, citations: citationsByEvent[event.id] ?? [], media: mediaByEvent[event.id] ?? [] }))
    const primaryLinks = (profileResult.data ?? []).filter(link => visiblePeople.some(person => person.id === link.family_member_id))
    const eventMedia = visibleEvents.flatMap(event => (event.media ?? []).map(media => ({ eventId: event.id, mediaId: media.id, title: media.title })))
    const contextMediaIds = [...new Set(visibleContext.flatMap(item => item.family_site_content_media.map(link => link.media_id)))]
    const contextMediaResults = contextMediaIds.length ? await Promise.all(batches(contextMediaIds).map(ids => client.from('family_media_references').select('id,title,media_kind').eq('family_id', familyId).in('id', ids))) : []
    for (const result of contextMediaResults) if (result.error) console.warn('Timeline historical photographs could not be loaded:', result.error.message)
    const contextPhotos = contextMediaResults.flatMap(result => result.data ?? []).filter(media => media.media_kind === 'photo')
    const allMediaIds = [...new Set([...primaryLinks.map(link => link.media_id), ...eventMedia.map(row => row.mediaId), ...contextPhotos.map(row => row.id)])]
    const signed: Record<string, string> = {}
    // The signing function creates links sequentially. Keep each request small so
    // larger archives do not time out, and only sign the thumbnails used here.
    for (const mediaIds of batches(allMediaIds, 12)) {
      try { Object.assign(signed, await createFamilyMediaThumbnailUrls(client, familyId, mediaIds)) }
      catch (mediaError) { console.warn('Some Timeline photographs could not be loaded:', mediaError instanceof Error ? mediaError.message : 'media preview unavailable') }
    }
    const portraitMap: Record<string, string> = {}
    for (const row of primaryLinks) if (signed[row.media_id]) portraitMap[row.family_member_id] = signed[row.media_id]
    const eventPhotoMap: Record<string, PhotoUrl[]> = {}
    for (const row of eventMedia) if (signed[row.mediaId]) eventPhotoMap[row.eventId] = [...(eventPhotoMap[row.eventId] ?? []), { id: row.mediaId, title: row.title, url: signed[row.mediaId] }]
    let visiblePhotos: PhotoUrl[] = []
    if (contextPhotos.length) {
      for (const mediaIds of batches(contextPhotos.map(row => row.id).filter(id => !signed[id]), 12)) {
        try { Object.assign(signed, await createFamilyMediaThumbnailUrls(client, familyId, mediaIds)) }
        catch (mediaError) { console.warn('Some Timeline archive photographs could not be loaded:', mediaError instanceof Error ? mediaError.message : 'media preview unavailable') }
      }
      visiblePhotos = contextPhotos.flatMap(row => signed[row.id] ? [{ id: row.id, title: row.title, url: signed[row.id] }] : [])
    }
    setEvents(visibleEvents); setPeople(visiblePeople); setContext(visibleContext); setPlannedEvents(visiblePlanned); setPortraitByPerson(portraitMap); setEventPhotos(eventPhotoMap); setPhotoUrls(visiblePhotos); setLoading(false)
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : 'unexpected database error'
      setEvents([]); setPeople([]); setContext([]); setPlannedEvents([])
      setError(`The family timeline could not be loaded: ${detail}`)
      setLoading(false)
    }
  }, [client, familyId, actualRole, effectiveRole])

  useEffect(() => { setLoading(true); void load() }, [load])
  useEffect(() => {
    if (!client || !familyId) return
    const channel = client.channel(`timeline-${familyId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'family_events', filter: `family_id=eq.${familyId}` }, () => void load()).on('postgres_changes', { event: '*', schema: 'public', table: 'family_event_people', filter: `family_id=eq.${familyId}` }, () => void load()).on('postgres_changes', { event: '*', schema: 'public', table: 'family_relationships', filter: `family_id=eq.${familyId}` }, () => void load()).on('postgres_changes', { event: '*', schema: 'public', table: 'family_members', filter: `family_id=eq.${familyId}` }, () => void load()).on('postgres_changes', { event: '*', schema: 'public', table: 'family_site_content', filter: `family_id=eq.${familyId}` }, () => void load()).on('postgres_changes', { event: '*', schema: 'public', table: 'family_notice_posts', filter: `family_id=eq.${familyId}` }, () => void load()).subscribe()
    const refreshTimer = window.setInterval(() => void load(), 45_000)
    return () => { void client.removeChannel(channel); window.clearInterval(refreshTimer) }
  }, [client, familyId, load])

  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people])
  const branchOptions = useMemo(() => [...new Set(people.map(person => person.surname).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [people])
  const eventYears = useMemo(() => [...events.map(timelineYear), ...context.map(item => timelineYear({ event_date: item.event_date, event_date_text: item.event_date_text, event_date_precision: item.event_date_precision }))].filter((year): year is number => year !== null), [events, context])
  const eventCenturies = useMemo(() => [...new Set(eventYears.map(year => Math.floor((year - 1) / 100)))].sort((a, b) => a - b), [eventYears])
  const eventDecades = useMemo(() => [...new Set(eventYears.map(year => Math.floor(year / 10) * 10))].sort((a, b) => a - b), [eventYears])

  const merged = useMemo(() => {
    const familyItems = events.map(event => ({ key: `family:${event.id}`, kind: 'family' as const, event, year: timelineYear(event), sortDate: event.event_date ?? `${String(timelineYear(event) ?? 9999).padStart(4, '0')}-01-01`, title: event.title, type: event.event_type, date: timelineDateLabel(event), place: event.place_text, locationId: event.location_id, body: event.description, persons: event.family_event_people.map(link => link.family_member_id), citations: event.citations ?? [], photos: eventPhotos[event.id] ?? [] }))
    const curatedContext: ContextItem[] = timelineHistory.map(item => ({ id: item.id, feature_key: 'timeline', title: item.title, description: item.description, body: '', event_date: item.date, event_date_text: item.dateText || null, event_date_precision: item.precision, place_text: item.place, sensitivity: 'general', moderation_status: 'approved', created_at: '', family_site_content_people: [], family_site_content_media: [], curated: true, source_title: item.sourceTitle, source_url: item.sourceUrl }))
    const combinedContext = [...context, ...curatedContext]
    const contextItems = contextVisible ? combinedContext.map(item => { const date = { event_date: item.event_date, event_date_text: item.event_date_text, event_date_precision: item.event_date_precision }; return ({ key: `context:${item.id}`, kind: 'context' as const, context: item, curated: Boolean(item.curated), year: timelineYear(date), sortDate: item.event_date ?? `${String(timelineYear(date) ?? 9999).padStart(4, '0')}-01-01`, title: item.title, type: 'historical context', date: timelineDateLabel(date), place: item.place_text, locationId: null, body: item.description, persons: item.family_site_content_people.map(link => link.family_member_id), citations: item.curated ? [{ citation_detail: '', family_sources: { title: item.source_title ?? 'Historical source', citation: '', url: item.source_url ?? null } }] : item.body ? [{ citation_detail: item.body, family_sources: null }] : [], photos: item.family_site_content_media.flatMap(link => photoUrls.filter(photo => photo.id === link.media_id)) }) }) : []
    return [...familyItems, ...contextItems]
  }, [events, context, contextVisible, eventPhotos, photoUrls])

  const filtered = useMemo(() => {
    let filteredItems = merged
    const term = search.trim().toLocaleLowerCase()
    if (term) filteredItems = filteredItems.filter(item => `${item.title} ${item.place ?? ''} ${item.persons.map(id => fullName(peopleById.get(id) ?? { given_names: '', surname: '' } as Person)).join(' ')}`.toLocaleLowerCase().includes(term))
    if (branch !== 'all') filteredItems = filteredItems.filter(item => item.persons.some(id => peopleById.get(id)?.surname === branch))
    if (typeFilter !== 'all') filteredItems = filteredItems.filter(item => item.kind === 'family' && item.type === typeFilter)
    if (fromYear) filteredItems = filteredItems.filter(item => item.year !== null && item.year >= Number(fromYear))
    if (toYear) filteredItems = filteredItems.filter(item => item.year !== null && item.year <= Number(toYear))
    filteredItems = filteredItems.filter(item => {
      if (item.year === null) return century === 'all' && decade === 'all'
      if (century !== 'all' && Math.floor((item.year - 1) / 100) !== Number(century)) return false
      if (decade !== 'all' && Math.floor(item.year / 10) * 10 !== Number(decade)) return false
      return true
    })
    return filteredItems.sort((a, b) => {
      if (a.year === null && b.year !== null) return 1
      if (a.year !== null && b.year === null) return -1
      return (sort === 'oldest' ? 1 : -1) * ((a.year ?? 0) - (b.year ?? 0) || a.sortDate.localeCompare(b.sortDate) || a.title.localeCompare(b.title))
    })
  }, [merged, search, branch, typeFilter, fromYear, toYear, century, decade, sort, peopleById])

  const upcoming = useMemo(() => {
    const list: Array<{ key: string; type: 'birthday' | 'anniversary' | 'remembrance'; personIds: string[]; title: string; date: Date; days: number; dateKey: string }> = []
    const statusEvents = events as unknown as StatsEvent[]
    for (const person of people) {
      const lifeStatus = classifyLifeStatus(person as StatsPerson, statusEvents)
      const birth = lifeStatus === 'living' && person.birth_date_precision === 'exact' ? nextOccurrence(person.birth_date, today) : null
      if (birth) list.push({ key: `birthday-${person.id}`, type: 'birthday', personIds: [person.id], title: `${fullName(person)}’s birthday`, date: birth.date, days: birth.days, dateKey: person.birth_date!.slice(5) })
      if (lifeStatus === 'deceased') {
        const death = person.death_date_precision === 'exact' ? nextOccurrence(person.death_date, today) : null
        if (death) list.push({ key: `remember-${person.id}`, type: 'remembrance', personIds: [person.id], title: `Remembering ${fullName(person)}`, date: death.date, days: death.days, dateKey: person.death_date!.slice(5) })
      }
    }
    for (const relation of events.filter(event => ['marriage', 'wedding', 'anniversary'].includes(event.event_type))) {
      const occurrence = relation.event_date_precision === 'exact' ? nextOccurrence(relation.event_date, today) : null
      if (!occurrence) continue
      const personIds = relation.family_event_people.map(link => link.family_member_id)
      list.push({ key: `anniversary-${relation.id}`, type: 'anniversary', personIds, title: `${personIds.map(id => fullName(peopleById.get(id) ?? { given_names: '', surname: '' } as Person)).join(' & ')} anniversary`, date: occurrence.date, days: occurrence.days, dateKey: relation.event_date!.slice(5) })
    }
    const cleaned = dedupeUpcomingDates(list.map(row => ({ ...row, id: row.key, event_type: row.type, person_ids: row.personIds, date_key: row.dateKey })))
    return cleaned.sort((a, b) => a.days - b.days).slice(0, 8)
  }, [people, events, today, peopleById])

  const visiblePlannedEvents = useMemo(() => plannedEvents.filter(item => !item.event_date || item.event_date >= today.toISOString().slice(0, 10)).sort((a,b) => (a.event_date ?? '9999').localeCompare(b.event_date ?? '9999')), [plannedEvents, today])

  const resetContextForm = () => { setContextForm(emptyContext); setEditingContextId(''); setContextFormOpen(false); setContextError('') }
  const editContext = (item: ContextItem) => { setEditingContextId(item.id); setContextFormOpen(true); setContextForm({ title: item.title, description: item.description, body: item.body.replace(/(?:^|\n)Source:\s*https?:\/\/\S+/i, '').trim(), event_date: item.event_date ?? '', event_date_text: item.event_date_text ?? '', event_date_precision: item.event_date_precision, place_text: item.place_text ?? '', source_url: sourceFromBody(item.body) }) }
  async function saveContext(event: FormEvent) {
    event.preventDefault()
    if (!client || !familyId || !user || !admin) return
    if (!contextForm.source_url.trim() || !/^https:\/\//i.test(contextForm.source_url.trim())) { setContextError('Add a reliable source URL beginning with https://.'); return }
    setSaving(true); setContextError('')
    const body = `${contextForm.body.trim()}${contextForm.body.trim() ? '\n\n' : ''}Source: ${contextForm.source_url.trim()}`
    const base = { family_id: familyId, feature_key: 'timeline', title: contextForm.title.trim(), description: contextForm.description.trim(), body, event_date: contextForm.event_date || null, event_date_text: contextForm.event_date_text.trim() || null, event_date_precision: contextForm.event_date_precision, place_text: contextForm.place_text.trim() || null, sensitivity: 'general', moderation_status: 'approved', updated_by: user.id }
    const result = editingContextId ? await client.from('family_site_content').update(base).eq('family_id', familyId).eq('id', editingContextId) : await client.from('family_site_content').insert({ ...base, created_by: user.id })
    setSaving(false)
    if (result.error) { setContextError('The historical context event could not be saved.'); return }
    resetContextForm(); await load()
  }
  async function removeContext(item: ContextItem) {
    if (!admin || !client || !familyId || !window.confirm(`Remove historical context “${item.title}”?`)) return
    const result = await client.from('family_site_content').delete().eq('family_id', familyId).eq('id', item.id)
    if (result.error) setContextError('The historical context event could not be removed.')
    else await load()
  }
  async function savePlannedEvent(event: FormEvent) {
    event.preventDefault()
    if (!client || !familyId || !user || !admin) return
    setSaving(true); setPlannedError('')
    const base = { family_id: familyId, feature_key: 'family-events', title: plannedForm.title.trim(), description: plannedForm.description.trim(), body: '', event_date: plannedForm.event_date || null, event_date_text: plannedForm.event_date_text.trim() || null, event_date_precision: plannedForm.event_date ? 'exact' : plannedForm.event_date_text.trim() ? 'approximate' : 'unknown', place_text: plannedForm.place_text.trim() || null, sensitivity: 'general', moderation_status: 'approved', updated_by: user.id }
    const result = editingPlannedId ? await client.from('family_site_content').update(base).eq('family_id', familyId).eq('id', editingPlannedId) : await client.from('family_site_content').insert({ ...base, created_by: user.id })
    setSaving(false)
    if (result.error) { setPlannedError('The planned family event could not be saved.'); return }
    setPlannedForm(emptyPlannedEvent); setEditingPlannedId(''); setPlannedFormOpen(false); await load()
  }
  function editPlannedEvent(item: PlannedEvent) { setEditingPlannedId(item.id); setPlannedForm({ title: item.title, description: item.description, event_date: item.event_date ?? '', event_date_text: item.event_date_text ?? '', place_text: item.place_text ?? '' }); setPlannedFormOpen(true) }
  async function removePlannedEvent(item: PlannedEvent) {
    if (!admin || !client || !familyId || !window.confirm(`Remove planned event “${item.title}”?`)) return
    const result = await client.from('family_site_content').delete().eq('family_id', familyId).eq('id', item.id)
    if (result.error) setPlannedError('The planned family event could not be removed.')
    else await load()
  }

  const rangeLabel = (year: number | null) => year === null ? 'Date not established' : `${Math.floor(year / 100) * 100}s`
  const scrollMore = () => setVisibleCount(count => Math.min(filtered.length, count + PAGE_SIZE))
  useEffect(() => { setVisibleCount(PAGE_SIZE) }, [search, branch, typeFilter, fromYear, toYear, century, decade, contextVisible, sort])

  return <section className="timeline-page">
    <header className="timeline-banner"><div><p>Family history · Scottish roots · shared memory</p><h1>Through the Generations</h1><span>Family milestones alongside the history unfolding around them.</span></div></header>
    <div className="timeline-wrap">
      <section className="upcoming-dates"><div><p className="eyebrow">The next chapter</p><h2>Upcoming Family Dates</h2><p>Calculated dates come from family records. Planned gatherings are shown separately.</p></div>{upcoming.length ? <div className="upcoming-date-list">{upcoming.map(item => <button key={item.id} onClick={() => item.person_ids[0] && onOpenProfile(item.person_ids[0])}><i className={`upcoming-icon ${item.type}`}>{item.type === 'birthday' ? '✳' : item.type === 'anniversary' ? '♡' : '✝'}</i><span><strong>{item.title}</strong><small>{new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(item.date)} · {item.days === 0 ? 'Today' : `in ${item.days} days`}</small></span><b>↗</b></button>)}</div> : <p className="upcoming-empty">No upcoming birthdays, anniversaries or remembrance dates can be calculated from exact recorded dates.</p>}
        <div className="planned-events"><div className="planned-events-heading"><h3>Planned family events</h3>{admin&&<button className="timeline-admin-action" onClick={()=>{setPlannedError('');if(plannedFormOpen){setPlannedFormOpen(false);setEditingPlannedId('');setPlannedForm(emptyPlannedEvent)}else setPlannedFormOpen(true)}}>{plannedFormOpen?'Cancel':'+ Add gathering'}</button>}</div>
          {plannedError&&<p className="timeline-form-error" role="alert">{plannedError}</p>}
          {plannedFormOpen&&admin&&<form className="timeline-context-form planned-event-form" onSubmit={savePlannedEvent}><label>Event title<input required maxLength={180} value={plannedForm.title} onChange={event=>setPlannedForm({...plannedForm,title:event.target.value})}/></label><label>Date<input type="date" value={plannedForm.event_date} onChange={event=>setPlannedForm({...plannedForm,event_date:event.target.value})}/></label><label>Date note<input value={plannedForm.event_date_text} onChange={event=>setPlannedForm({...plannedForm,event_date_text:event.target.value})} placeholder="Date being arranged or approximate"/></label><label>Town or venue<input maxLength={180} value={plannedForm.place_text} onChange={event=>setPlannedForm({...plannedForm,place_text:event.target.value})}/></label><label className="wide">Details<textarea rows={3} value={plannedForm.description} onChange={event=>setPlannedForm({...plannedForm,description:event.target.value})}/></label><button className="timeline-admin-action" disabled={saving}>{saving?'Saving…':editingPlannedId?'Save event':'Save planned event'}</button></form>}
          {visiblePlannedEvents.length?<div className="planned-event-list">{visiblePlannedEvents.map(item=><article className="planned-event-card" key={item.id}><span className="planned-event-badge">Planned</span><h4>{item.title}</h4><p>{item.event_date?new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(`${item.event_date}T00:00:00Z`)):item.event_date_text||'Date to be confirmed'}</p>{item.place_text&&<p className="planned-event-place">⌖ {item.place_text}</p>}{item.description&&<p>{item.description}</p>}{admin&&<div className="planned-event-actions"><button onClick={()=>editPlannedEvent(item)}>Edit</button><button onClick={()=>void removePlannedEvent(item)}>Remove</button></div>}</article>)}</div>:<p className="upcoming-empty">No upcoming gatherings have been approved yet. Family members can suggest one through the Noticeboard.</p>}
        </div></section>
      <section className="timeline-controls" aria-label="Timeline filters"><label className="timeline-search">⌕<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search people, surnames, places or events" /></label>
        <label>Surname branch<select value={branch} onChange={event => setBranch(event.target.value)}><option value="all">All branches</option>{branchOptions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Family event<select value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="all">All event types</option>{familyEventTypes.map(type => <option key={type} value={type}>{eventLabel(type)}</option>)}</select></label>
        <label>From year<input type="number" value={fromYear} onChange={event => setFromYear(event.target.value)} placeholder="Any year" /></label><label>To year<input type="number" value={toYear} onChange={event => setToYear(event.target.value)} placeholder="Any year" /></label>
        <label>Century<select value={century} onChange={event => { setCentury(event.target.value); setDecade('all') }}><option value="all">All centuries</option>{eventCenturies.map(value => <option key={value} value={value}>{value * 100 + 1}–{(value + 1) * 100}</option>)}</select></label>
        <label>Decade<select value={decade} onChange={event => setDecade(event.target.value)}><option value="all">All decades</option>{eventDecades.filter(value => century === 'all' || Math.floor((value - 1) / 100) === Number(century)).map(value => <option key={value} value={value}>{value}s</option>)}</select></label>
        <label>Order<select value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="oldest">Oldest first</option><option value="newest">Newest first</option></select></label>
      </section>
      <div className="timeline-view-bar"><label className="history-toggle"><input type="checkbox" checked={contextVisible} onChange={event => setContextVisible(event.target.checked)} /> Show historical context</label><span>{filtered.length} timeline entr{filtered.length === 1 ? 'y' : 'ies'}</span><button onClick={() => { setSearch(''); setBranch('all'); setTypeFilter('all'); setFromYear(''); setToYear(''); setCentury('all'); setDecade('all') }}>Clear filters</button></div>
      {admin && <section className="timeline-admin"><div><p className="eyebrow">Historical context</p><h2>Scottish, British & world events</h2><p>Add a dated context entry with its source. Context entries live in the website history archive, separate from family tree records.</p></div><button className="timeline-admin-action" onClick={() => { if (contextFormOpen) resetContextForm(); else setContextFormOpen(true) }}>{contextFormOpen ? 'Cancel' : '+ Add historical event'}</button>
        {contextFormOpen && <form className="timeline-context-form" onSubmit={saveContext}><label>Event title<input required maxLength={180} value={contextForm.title} onChange={event => setContextForm({ ...contextForm, title: event.target.value })} /></label><label>Date<input type="date" value={contextForm.event_date} onChange={event => setContextForm({ ...contextForm, event_date: event.target.value, event_date_precision: event.target.value ? 'exact' : 'unknown' })} /></label><label>Date note<input value={contextForm.event_date_text} onChange={event => setContextForm({ ...contextForm, event_date_text: event.target.value, event_date_precision: event.target.value ? 'approximate' : contextForm.event_date_precision })} placeholder="Approximate, year, or partial date" /></label><label>Place<input value={contextForm.place_text} onChange={event => setContextForm({ ...contextForm, place_text: event.target.value })} /></label><label className="wide">Context<textarea rows={3} value={contextForm.description} onChange={event => setContextForm({ ...contextForm, description: event.target.value })} /></label><label className="wide">Reliable source URL<input type="url" required placeholder="https://" value={contextForm.source_url} onChange={event => setContextForm({ ...contextForm, source_url: event.target.value })} /></label><label className="wide">Source citation or notes<textarea rows={2} value={contextForm.body} onChange={event => setContextForm({ ...contextForm, body: event.target.value })} /></label>{contextError && <p role="alert">{contextError}</p>}<button className="timeline-admin-action" disabled={saving}>{saving ? 'Saving…' : editingContextId ? 'Save changes' : 'Save historical event'}</button></form>}
      </section>}
      {loading ? <p className="private-loading">Gathering the family timeline…</p> : error ? <div role="alert" className="timeline-error"><p>{error}</p><button onClick={() => { setLoading(true); void load() }}>Try loading again</button></div> : <div className="timeline-flow"><div className="timeline-count">{filtered.length} records in view</div>{filtered.slice(0, visibleCount).map((item, index) => {
        const prev = filtered[index - 1]
        const showYear = index === 0 || item.year !== prev?.year
        const names = item.persons.map(id => peopleById.get(id)).filter((person): person is Person => Boolean(person))
        const expandedItem = expanded.includes(item.key)
        return <div className="timeline-entry" key={item.key}>{showYear && <div className="timeline-year-marker"><span>{item.year ?? '—'}</span><small>{rangeLabel(item.year)}</small></div>}<div className={`timeline-event-card ${item.kind} type-${item.type.replaceAll('_', '-')}`}><div className="timeline-event-icon">{item.kind === 'context' ? '◈' : timelineEventIcon(item.type)}</div><div className="timeline-card-main"><div className="timeline-card-top"><span className="timeline-kind">{item.kind === 'context' ? 'Historical context' : eventLabel(item.type)}</span><time>{item.date}</time></div><h3>{item.title}</h3>{item.place && <button className="timeline-place" onClick={() => { if (item.locationId) { try { sessionStorage.setItem('todd-family-map-selected-location', item.locationId) } catch { /* Map opens at its default view. */ } }; onNavigate('family-map') }}>⌖ {item.place} <small>Open map ↗</small></button>}{names.length > 0 && <div className="timeline-people">{names.map(person => <button key={person.id} onClick={() => onOpenProfile(person.id)}>{portraitByPerson[person.id] ? <img src={portraitByPerson[person.id]} alt="" /> : <i>{`${person.given_names[0] ?? ''}${person.surname[0] ?? ''}`.toLocaleUpperCase()}</i>}<span>{fullName(person)}</span></button>)}</div>}
          {item.photos.length > 0 && <div className="timeline-photo-row">{item.photos.map(photo => <button key={photo.id} aria-label={`Open ${photo.title}`} onClick={() => onOpenMedia(photo.id)}><img src={photo.url} alt={photo.title} loading="lazy" /></button>)}</div>}
          {(item.body || item.citations.length > 0 || admin && item.kind === 'context') && <button className="timeline-expand" aria-expanded={expandedItem} onClick={() => setExpanded(current => expandedItem ? current.filter(key => key !== item.key) : [...current, item.key])}>{expandedItem ? 'Hide details' : 'Details & sources'} <span>{expandedItem ? '−' : '+'}</span></button>}
          {expandedItem && <div className="timeline-details">{item.body && <p>{item.body.replace(/(?:^|\n)Source:\s*https?:\/\/\S+/i, '').trim()}</p>}{item.citations.map((citation, citationIndex) => { const url = citation.family_sources?.url ?? sourceFromBody(citation.citation_detail); return <div className="timeline-source" key={citationIndex}><strong>{citation.family_sources?.title ?? 'Historical source'}</strong><span>{citation.citation_detail.replace(/(?:^|\n)Source:\s*https?:\/\/\S+/i, '').trim() || citation.family_sources?.citation}</span>{url && <a href={url} target="_blank" rel="noreferrer">View source ↗</a>}</div>})}{item.kind === 'context' && item.citations.length === 0 && <p className="no-source">No source citation is recorded for this entry.</p>}{item.kind === 'context' && admin && 'context' in item && !item.curated && <div className="timeline-context-actions"><button onClick={() => editContext(item.context)}>Edit context</button><button onClick={() => void removeContext(item.context)}>Remove context</button></div>}</div>}
          </div></div></div>
      })}{!filtered.length && <div className="timeline-empty"><span>◷</span><h2>No events match these filters</h2><p>Try a broader date range or clear the filters to see all recorded events.</p></div>}{visibleCount < filtered.length && <button className="timeline-load-more" onClick={scrollMore}>Show more events <span>({filtered.length - visibleCount} remaining)</span></button>}</div>}
    </div>
  </section>
}
